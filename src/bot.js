/**
 * bot.js: two-way Telegram. A trigger runs pollTelegram() every minute and
 * picks up button taps and menu presses.
 *
 * Who can command it: only YOUR private chat (TELEGRAM_CHAT_ID). Anyone else
 * who finds the bot is ignored.
 * What it can do: the fixed BOT_ACTIONS in botcore.js, chosen by buttons.
 * There's no free-text command path. The email an alert is about is looked up
 * from the alert's Telegram message id, which we stored when we sent it;
 * buttons carry no email ids.
 * Polling instead of a webhook: Apps Script web apps can't read request headers,
 * so they can't verify Telegram's webhook secret. Polling needs no public URL.
 */

const STATUS_SEP_ = '\n\n— ';
const LINGER_MS_ = 45 * 1000; // after a tap, keep listening this long so the next tap is near-instant
const LONG_POLL_S_ = 20;

function pollTelegram() {
  const lock = LockService.getUserLock(); // separate from sortInbox's script lock, so taps aren't blocked by a long sort
  if (!lock.tryLock(1000)) return;
  try {
    const cfg = getConfig_();
    if (!cfg.telegramToken || !cfg.telegramChatId) return;
    const started = Date.now();
    if (!pollOnce_(cfg, 0)) return;
    // You're active: wait for the next tap with long polling instead of making you wait for the next minute.
    while (Date.now() - started < LINGER_MS_) {
      const left = Math.floor((LINGER_MS_ - (Date.now() - started)) / 1000);
      if (left < 2) break;
      pollOnce_(cfg, Math.min(LONG_POLL_S_, left));
    }
  } finally {
    lock.releaseLock();
  }
}

/** Fetch and handle one batch of updates. Returns how many there were. */
function pollOnce_(cfg, timeoutS) {
  const p = props_();
  const offset = parseInt(p.getProperty('tgOffset'), 10) || 0;
  const updates = tgCall_('getUpdates', {
    offset: offset || null,
    timeout: timeoutS,
    allowed_updates: ['message', 'callback_query'],
  }, cfg) || [];
  updates.forEach((u) => {
    // Advance the offset BEFORE acting: an action runs at most once, even if we crash.
    p.setProperty('tgOffset', String(u.update_id + 1));
    try {
      handleUpdate_(u, cfg);
    } catch (e) {
      console.error('Telegram update failed: ' + e);
    }
  });
  return updates.length;
}

function isOwnerChat_(chat, from, cfg) {
  return !!chat && chat.type === 'private' &&
    String(chat.id) === String(cfg.telegramChatId) &&
    (!from || String(from.id) === String(cfg.telegramChatId));
}

function handleUpdate_(u, cfg) {
  if (u.callback_query) return handleButton_(u.callback_query, cfg);
  if (u.message) return handleMessage_(u.message, cfg);
}

/** The alert text without any earlier status line. */
function alertBase_(msg) {
  return String(msg.text || '').split(STATUS_SEP_)[0];
}

function handleButton_(q, cfg) {
  const msg = q.message;
  if (!msg || !isOwnerChat_(msg.chat, q.from, cfg)) {
    answerCallback_(q.id, 'Not allowed.', cfg);
    return;
  }
  const action = BOT_ACTIONS.indexOf(q.data) >= 0 ? q.data : null;
  if (!action) {
    answerCallback_(q.id, 'Unknown action.', cfg);
    return;
  }
  const base = alertBase_(msg);

  if (action === 'draft') {
    answerCallback_(q.id, '✍️ On it…', cfg); // stops the button spinner right away
    // Show progress on the alert itself (buttons hidden so it can't be tapped twice) and in a reply.
    editTelegramText_(msg.message_id, base + STATUS_SEP_ + actionStatusLine('drafting'), { inline_keyboard: [] }, cfg);
    const working = sendTelegram_('✍️ Writing a reply' + (cfg.draftUseCalendar ? ' and checking your calendar' : '') +
      '… (usually 5–20 seconds)', cfg, null, msg.message_id);
    let res;
    try {
      res = performAction_(msg.message_id, 'draft', cfg);
    } catch (e) {
      console.error('Draft failed: ' + e);
      res = { ok: false, toast: 'Something went wrong while drafting. Nothing was saved.' };
    }
    // Keep the "working" message (so you can see it happened) and send the result separately.
    if (working) editTelegramText_(working, res.ok ? '✅ Draft ready (below).' : '❌ Draft failed.', null, cfg);
    sendTelegram_(res.ok ? res.followUp : '⚠️ ' + res.toast, cfg, null, msg.message_id);
    editTelegramText_(msg.message_id, base + STATUS_SEP_ + actionStatusLine(res.ok ? 'draft' : 'draftFailed'), alertKeyboard(), cfg);
    return;
  }

  const res = performAction_(msg.message_id, action, cfg);
  answerCallback_(q.id, res.ok ? res.toast : res.toast.slice(0, 190), cfg);
  if (res.ok) editTelegramText_(msg.message_id, base + STATUS_SEP_ + res.status, res.keyboard, cfg);
  else sendTelegram_('⚠️ ' + res.toast, cfg, null, msg.message_id);
}

function handleMessage_(m, cfg) {
  if (!isOwnerChat_(m.chat, m.from, cfg)) return; // strangers get silence
  const cmd = parseSlashCommand(m.text) || parseMenuText(m.text);
  if (cmd === 'start' || cmd === 'help') return sendTelegram_(helpText(), cfg, menuKeyboard());
  if (cmd === 'status') return sendTelegram_(statusText_(cfg), cfg, menuKeyboard());
  if (cmd === 'digest') return sendDigest_(cfg);
  // Buttons only: typed text never triggers an action.
  return sendTelegram_('I work with buttons: tap the ones under an alert, or use the menu below.', cfg, menuKeyboard(), m.message_id);
}

/**
 * Do one action on the email behind a Telegram alert.
 * Returns { ok, toast, status, keyboard, followUp }.
 */
function performAction_(tgMessageId, action, cfg) {
  const alert = getAlert_(tgMessageId);
  if (!alert) return { ok: false, toast: 'I don\'t know which email that was (not an alert, or older than 30 days).' };
  let thread = null;
  try {
    thread = GmailApp.getThreadById(alert.threadId);
  } catch (e) {
    thread = null;
  }
  if (!thread) return { ok: false, toast: 'That email no longer exists.' };
  const subject = thread.getFirstMessageSubject();
  const logRow = (what) => writeLogRows_([[new Date(), 'telegram', '', alert.fromEmail, subject, 'you', alert.bucket, '', what, action]]);

  if (action === 'archive' || action === 'notImportant') {
    if (alert.done === 'archive' || alert.done === 'notImportant') return { ok: false, toast: 'Already archived. Tap Undo to bring it back.' };
    botArchive_(thread);
    const learn = action === 'notImportant' && canLearnSender(alert);
    if (learn) setLearnedRules_(addLearnedRule(getLearnedRules_(), alert.fromEmail, learnedBucketFor(alert.bucket), Date.now()));
    markAlertDone_(tgMessageId, learn ? 'notImportant' : 'archive');
    logRow(learn ? 'archived + sender filed quietly from now on' : 'archived');
    const statusKey = action === 'notImportant' && !learn ? 'notImportantNoLearn' : action;
    return { ok: true, toast: action === 'archive' ? '📥 Archived' : '🔕 Archived and muted', status: actionStatusLine(statusKey, alert.fromEmail), keyboard: undoKeyboard() };
  }

  if (action === 'undo') {
    if (alert.done !== 'archive' && alert.done !== 'notImportant') return { ok: false, toast: 'Nothing to undo.' };
    botUndo_(thread, alert.toReply);
    if (alert.done === 'notImportant' && alert.fromEmail) setLearnedRules_(removeLearnedRule(getLearnedRules_(), alert.fromEmail));
    markAlertDone_(tgMessageId, null);
    logRow('undo');
    return { ok: true, toast: '↩️ Back in your inbox', status: actionStatusLine('undo'), keyboard: alertKeyboard() };
  }

  if (action === 'draft') {
    let message = null;
    try {
      message = GmailApp.getMessageById(alert.messageId);
    } catch (e) {
      message = null;
    }
    if (!message) return { ok: false, toast: 'Could not find that message.' };
    const sender = parseSender(message.getFrom());
    const r = draftWithAi_({
      fromName: sender.name, fromEmail: sender.email, subject: message.getSubject(),
      body: message.getPlainBody(), ownerName: ownerName_(cfg),
      today: todayText_(), timeZone: Session.getScriptTimeZone(), style: cfg.draftStyle,
      freeTimes: calendarFreeTimes_(cfg),
    }, cfg);
    if (!r.ok) return { ok: false, toast: 'Could not draft a reply (' + r.error + '). Nothing was saved. Tap Draft reply to try again.' };
    const linksRemoved = r.value.includes('[link removed]');
    botSaveDraft_(message, r.value);
    logRow('draft saved');
    return {
      ok: true, toast: 'Draft saved', status: actionStatusLine('draft'), keyboard: alertKeyboard(),
      followUp: '📝 Draft saved in Gmail → Drafts. It is NOT sent: open it, edit if needed, and send it yourself.' +
        (linksRemoved ? '\n(Links the AI wrote were removed. Add any you want yourself.)' : '') +
        (mentionsTimes(r.value) ? '\n🕒 It mentions days or times: check them against your calendar before sending.' : '') +
        '\n\n' + defang(r.value.length > 1500 ? r.value.slice(0, 1499) + '…' : r.value), // keep line breaks
    };
  }
  return { ok: false, toast: 'Unknown action.' };
}

function statusText_(cfg) {
  return formatStatus({
    now: Date.now(),
    dryRun: cfg.dryRun,
    model: cfg.geminiModel,
    aiToday: aiCountToday_(),
    aiCap: cfg.aiDailyCap,
    aiPausedUntil: aiPausedUntil_(),
    lastRun: getLastRun_(),
    triggers: ScriptApp.getProjectTriggers().map((t) => t.getHandlerFunction()),
    learned: getLearnedRules_().length,
    toReply: GmailApp.search('in:inbox label:' + labelSearchName(TO_REPLY), 0, 100).length,
  });
}

/** "First Last @username (private)": enough to recognise your own account. */
function describeChat_(chat) {
  return [chat.first_name, chat.last_name, chat.title, chat.username && '@' + chat.username].filter(Boolean).join(' ') +
    ' (' + (chat.type || '?') + ')';
}

/** SETUP HELPER. Lists senders you marked "Not important" (and lets you see what was learned). */
function printLearnedRules() {
  const rules = getLearnedRules_();
  if (!rules.length) console.log('No learned senders yet.');
  rules.forEach((r) => console.log(r.address + ' → ' + r.bucket + ' (since ' + new Date(r.learned).toISOString().slice(0, 10) + ')'));
}

/** SETUP HELPER. Forget a learned sender: set the address below and run. */
function forgetLearnedSender() {
  const address = ''; // e.g. 'someone@example.com'
  if (!address) throw new Error('Edit forgetLearnedSender() and put the address in it first.');
  setLearnedRules_(removeLearnedRule(getLearnedRules_(), address));
  console.log('Forgot ' + address);
}

/**
 * SETUP HELPER. Checks every link between Telegram and this script and prints
 * what's wrong. Safe to run any time; never prints the token.
 */
function diagnose() {
  const cfg = getConfig_();
  const out = [];
  const ok = (good, msg) => out.push((good ? '✅ ' : '❌ ') + msg);

  ok(!!cfg.telegramToken, 'TELEGRAM_BOT_TOKEN is ' + (cfg.telegramToken ? 'set' : 'MISSING (Project Settings → Script Properties)'));
  ok(/^-?\d+$/.test(cfg.telegramChatId), 'TELEGRAM_CHAT_ID is ' + (cfg.telegramChatId ? (/^-?\d+$/.test(cfg.telegramChatId) ? 'set (' + cfg.telegramChatId + ')' : 'not a number: "' + cfg.telegramChatId + '"') : 'MISSING (run printChatId)'));

  const triggers = ScriptApp.getProjectTriggers().map((t) => t.getHandlerFunction());
  ['sortInbox', 'pollTelegram', 'dailyDigest'].forEach((h) =>
    ok(triggers.indexOf(h) >= 0, 'trigger ' + h + (triggers.indexOf(h) >= 0 ? ' installed' : ' MISSING (run install)')));
  ok(!!cfg.installEpoch, 'install() ' + (cfg.installEpoch ? 'has run' : 'has NOT run yet'));
  ok(!!cfg.geminiKey, 'GEMINI_API_KEY is ' + (cfg.geminiKey ? 'set' : 'MISSING'));
  out.push('ℹ️ DRY_RUN = ' + cfg.dryRun);

  if (cfg.telegramToken) {
    const me = tgCall_('getMe', {}, cfg);
    ok(!!me, me ? 'token works: bot is @' + me.username + '. Make sure that is the bot you are messaging.' : 'token REJECTED by Telegram (revoked or mistyped? paste the newest one from BotFather)');
    if (me) {
      const hook = tgCall_('getWebhookInfo', {}, cfg);
      ok(!hook || !hook.url, hook && hook.url ? 'a webhook is set on this bot, which blocks polling' : 'no webhook (good, polling can work)');
      // getUpdates WITHOUT an offset only peeks; it doesn't mark anything as read.
      const ups = tgCall_('getUpdates', {}, cfg) || [];
      const chats = {};
      ups.forEach((u) => {
        const m = u.message || (u.callback_query && u.callback_query.message);
        if (m && m.chat) chats[m.chat.id] = describeChat_(m.chat);
      });
      const ids = Object.keys(chats);
      out.push('ℹ️ messages waiting to be picked up: ' + ups.length);
      ids.forEach((id) => out.push('   from chat ' + id + ': ' + chats[id] + (String(id) === String(cfg.telegramChatId) ? ' (this is your TELEGRAM_CHAT_ID)' : '')));
      if (ids.length && cfg.telegramChatId && ids.indexOf(String(cfg.telegramChatId)) < 0) {
        // Anyone can message a bot, so never suggest an ID taken from incoming messages.
        ok(false, 'none of those messages come from your TELEGRAM_CHAT_ID (' + cfg.telegramChatId + '). If one of the chats ' +
          'above is YOUR OWN account (check the name/@username), put that ID in TELEGRAM_CHAT_ID. ' +
          'Anyone can message a bot: never use an ID you don\'t recognise, or that person controls the bot.');
      }
      if (ups.length && triggers.indexOf('pollTelegram') >= 0) {
        out.push('ℹ️ messages are waiting even though pollTelegram is installed: check ☰ Executions for red pollTelegram runs.');
      }
      if (cfg.telegramChatId) {
        const sent = sendTelegram_('🩺 diagnose: if you can read this, sending works.', cfg);
        ok(!!sent, sent ? 'test message sent to your chat' : 'could not send to TELEGRAM_CHAT_ID (wrong id, or you never pressed Start on the bot)');
      }
    }
  }
  console.log(out.join('\n'));
}
