/**
 * telegram.js: the Telegram Bot API transport. Messages are plain text (no
 * Markdown/HTML parsing, link previews off) and email-controlled text is
 * defanged before it gets here, so nothing an email says becomes a link.
 *
 * Only the API methods in TELEGRAM_METHODS_ can be called.
 */

const TELEGRAM_BASE_ = 'https://api.telegram.org/bot';
const TELEGRAM_METHODS_ = ['sendMessage', 'editMessageText', 'answerCallbackQuery', 'getUpdates', 'getMe', 'getWebhookInfo', 'setMyCommands'];

/** Call a Bot API method. Returns the parsed `result`, or null. Never logs the URL (it holds the token). */
function tgCall_(method, payload, cfg) {
  if (TELEGRAM_METHODS_.indexOf(method) < 0) throw new Error('Telegram method not allowed: ' + method);
  const c = cfg || getConfig_();
  if (!c.telegramToken) return null;
  const body = {};
  Object.keys(payload || {}).forEach((k) => {
    const v = payload[k];
    if (v !== undefined && v !== null) body[k] = typeof v === 'object' ? JSON.stringify(v) : String(v);
  });
  try {
    const resp = UrlFetchApp.fetch(TELEGRAM_BASE_ + c.telegramToken + '/' + method, {
      method: 'post',
      payload: body,
      muteHttpExceptions: true,
    });
    const json = JSON.parse(resp.getContentText() || '{}');
    if (resp.getResponseCode() !== 200 || !json.ok) {
      console.warn('Telegram ' + method + ' HTTP ' + resp.getResponseCode() + ': ' + String(json.description || '').slice(0, 120));
      return null;
    }
    return json.result;
  } catch (e) {
    console.warn('Telegram ' + method + ' failed: ' + String(e).replace(/bot[^/\s]+/g, 'bot<token>').slice(0, 200));
    return null;
  }
}

/** Send a message to your chat. Returns the Telegram message_id, or null. */
function sendTelegram_(text, cfg, replyMarkup, replyToMessageId) {
  const c = cfg || getConfig_();
  if (!c.telegramToken || !c.telegramChatId) {
    console.log('Telegram not configured; would have sent:\n' + text);
    return null;
  }
  const result = tgCall_('sendMessage', {
    chat_id: c.telegramChatId,
    text: String(text).slice(0, 4096),
    link_preview_options: { is_disabled: true },
    reply_markup: replyMarkup || null,
    reply_parameters: replyToMessageId ? { message_id: Number(replyToMessageId), allow_sending_without_reply: true } : null,
  }, c);
  return result && result.message_id ? result.message_id : null;
}

function editTelegramText_(messageId, text, replyMarkup, cfg) {
  const c = cfg || getConfig_();
  return tgCall_('editMessageText', {
    chat_id: c.telegramChatId,
    message_id: Number(messageId),
    text: String(text).slice(0, 4096),
    link_preview_options: { is_disabled: true },
    reply_markup: replyMarkup || { inline_keyboard: [] },
  }, c);
}

function answerCallback_(callbackId, text, cfg) {
  return tgCall_('answerCallbackQuery', { callback_query_id: callbackId, text: text ? String(text).slice(0, 190) : null }, cfg);
}

/** Send at most one config warning per hour. */
function notifyConfigProblem_(message, cfg) {
  const p = props_();
  const last = parseInt(p.getProperty('lastConfigWarning'), 10) || 0;
  if (Date.now() - last < 3600 * 1000) return;
  p.setProperty('lastConfigWarning', String(Date.now()));
  console.warn(message);
  sendTelegram_('⚠️ inbox-triage: ' + message, cfg);
}

/**
 * SETUP HELPER. Run once from the editor after you've sent your bot any
 * message on Telegram. Prints the chat ID(s) to the execution log.
 * (Run it before install(): once pollTelegram runs, it consumes the updates.)
 */
function printChatId() {
  const token = props_().getProperty('TELEGRAM_BOT_TOKEN');
  if (!token) throw new Error('Set the TELEGRAM_BOT_TOKEN Script Property first.');
  const updates = tgCall_('getUpdates', {}, { telegramToken: token });
  if (updates === null) throw new Error('Could not reach Telegram. Is the token right?');
  const chats = {};
  updates.forEach((u) => {
    const m = u.message || u.edited_message || u.channel_post;
    if (m && m.chat) chats[m.chat.id] = [m.chat.first_name, m.chat.last_name, m.chat.title, m.chat.username && '@' + m.chat.username].filter(Boolean).join(' ');
  });
  const ids = Object.keys(chats);
  if (!ids.length) {
    console.log('No messages found. Open your bot in Telegram, press Start / send "hi", then run printChatId again.');
    return;
  }
  ids.forEach((id) => console.log('Chat ID: ' + id + '   (' + chats[id] + ')'));
  console.log('Put YOUR chat ID (the one with your own name/@username) in the TELEGRAM_CHAT_ID Script Property, then run sendTestTelegram.');
  if (ids.length > 1) console.log('⚠️ More than one chat has messaged this bot. Anyone can message a bot; only use the ID you recognise as your own.');
}

/** SETUP HELPER. Sends a test message. */
function sendTestTelegram() {
  const id = sendTelegram_('✅ inbox-triage can reach you. Send /help to see what I can do.');
  console.log(id ? 'Sent. Check Telegram.' : 'Failed. Check TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID.');
}
