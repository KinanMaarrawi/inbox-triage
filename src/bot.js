/**
 * bot.js: two-way Telegram. A trigger runs pollTelegram() every minute and
 * picks up button taps and replies.
 *
 * Who can command it: only messages from YOUR private chat (TELEGRAM_CHAT_ID).
 * Anyone else who finds the bot is ignored.
 * What it can do: the fixed BOT_ACTIONS in botcore.js. Typed text is mapped to
 * one of them by a keyword parser, not by an AI. The email an alert is about
 * is looked up from the alert's Telegram message id, which we stored when we
 * sent it; buttons carry no email ids.
 * Polling instead of a webhook: Apps Script web apps can't read request headers,
 * so they can't verify Telegram's webhook secret. Polling needs no public URL.
 */

const STATUS_SEP_ = '\n\n— ';

function pollTelegram() {
  const lock = LockService.getUserLock(); // separate from sortInbox's script lock, so taps aren't blocked by a long sort
  if (!lock.tryLock(1000)) return;
  try {
    const cfg = getConfig_();
    if (!cfg.telegramToken || !cfg.telegramChatId) return;
    const p = props_();
    const offset = parseInt(p.getProperty('tgOffset'), 10) || 0;
    const updates = tgCall_('getUpdates', {
      offset: offset || null,
      timeout: 0,
      allowed_updates: ['message', 'callback_query'],
    }, cfg);
    if (!updates || !updates.length) return;
    updates.forEach((u) => {
      // Advance the offset BEFORE acting: an action runs at most once, even if we crash.
      p.setProperty('tgOffset', String(u.update_id + 1));
      try {
        handleUpdate_(u, cfg);
      } catch (e) {
        console.error('Telegram update failed: ' + e);
      }
    });
  } finally {
    lock.releaseLock();
  }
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
  answerCallback_(q.id, action === 'draft' ? 'Drafting…' : null, cfg); // stop the spinner right away
  const res = performAction_(msg.message_id, action, '', cfg);
  if (res.ok) {
    editTelegramText_(msg.message_id, String(msg.text || '').split(STATUS_SEP_)[0] + STATUS_SEP_ + res.status, res.keyboard, cfg);
  }
  if (res.followUp) sendTelegram_(res.followUp, cfg, null, msg.message_id);
  else if (!res.ok) sendTelegram_('⚠️ ' + res.toast, cfg, null, msg.message_id);
}

function handleMessage_(m, cfg) {
  if (!isOwnerChat_(m.chat, m.from, cfg)) return; // strangers get silence
  const text = String(m.text || '');

  const slash = parseSlashCommand(text);
  if (slash === 'start' || slash === 'help') return sendTelegram_(helpText(), cfg);
  if (slash === 'status') return sendTelegram_(statusText_(cfg), cfg);
  if (slash === 'digest') return sendDigest_(cfg);

  const target = m.reply_to_message;
  if (!target) {
    return sendTelegram_('To act on an email, reply to its alert (swipe left on it) or tap its buttons. /help for more.', cfg);
  }
  const cmd = parseCommand(text);
  if (!cmd.action) {
    return sendTelegram_('I didn\'t get that. Try "archive", "not important", "undo" or "draft a reply saying …".', cfg, null, m.message_id);
  }
  if (cmd.action === 'draft') sendTelegram_('✍️ Drafting…', cfg, null, m.message_id);
  const res = performAction_(target.message_id, cmd.action, cmd.instruction || '', cfg);
  if (res.ok && target.from && target.from.is_bot) {
    editTelegramText_(target.message_id, String(target.text || '').split(STATUS_SEP_)[0] + STATUS_SEP_ + res.status, res.keyboard, cfg);
  }
  sendTelegram_(res.followUp || (res.ok ? res.status : '⚠️ ' + res.toast), cfg, null, m.message_id);
}

/**
 * Do one action on the email behind a Telegram alert.
 * Returns { ok, toast, status, keyboard, followUp }.
 */
function performAction_(tgMessageId, action, instruction, cfg) {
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
    return { ok: true, toast: 'Done', status: actionStatusLine(statusKey, alert.fromEmail), keyboard: undoKeyboard() };
  }

  if (action === 'undo') {
    if (alert.done !== 'archive' && alert.done !== 'notImportant') return { ok: false, toast: 'Nothing to undo.' };
    botUndo_(thread, alert.toReply);
    if (alert.done === 'notImportant' && alert.fromEmail) setLearnedRules_(removeLearnedRule(getLearnedRules_(), alert.fromEmail));
    markAlertDone_(tgMessageId, null);
    logRow('undo');
    return { ok: true, toast: 'Undone', status: actionStatusLine('undo'), keyboard: alertKeyboard() };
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
      body: message.getPlainBody(), instruction: instruction, ownerName: cfg.ownerName,
    }, cfg);
    if (!r.ok) return { ok: false, toast: 'Could not draft a reply (' + r.error + '). Nothing was saved.' };
    const linksRemoved = r.value.includes('[link removed]');
    botSaveDraft_(message, r.value);
    logRow('draft saved' + (instruction ? ' (instruction: ' + instruction.slice(0, 100) + ')' : ''));
    return {
      ok: true, toast: 'Draft saved', status: actionStatusLine('draft'), keyboard: alertKeyboard(),
      followUp: '📝 Draft saved in Gmail → Drafts. It is NOT sent; open it, edit, and send it yourself.' +
        (linksRemoved ? '\n(Links/addresses the AI wrote were removed. Add any you want yourself.)' : '') +
        '\n\n' + defang(clip(r.value, 1500)),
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
