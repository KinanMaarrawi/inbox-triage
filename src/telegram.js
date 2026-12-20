/**
 * telegram.js: outbound notifications only, as plain text (no Markdown/HTML
 * parsing, link previews off), so email-controlled text can't format or
 * smuggle anything into the message.
 */

const TELEGRAM_BASE_ = 'https://api.telegram.org/bot';

function sendTelegram_(text, cfg) {
  const c = cfg || getConfig_();
  if (!c.telegramToken || !c.telegramChatId) {
    console.log('Telegram not configured; would have sent:\n' + text);
    return false;
  }
  try {
    const resp = UrlFetchApp.fetch(TELEGRAM_BASE_ + c.telegramToken + '/sendMessage', {
      method: 'post',
      payload: {
        chat_id: c.telegramChatId,
        text: text,
        link_preview_options: JSON.stringify({ is_disabled: true }),
      },
      muteHttpExceptions: true,
    });
    if (resp.getResponseCode() !== 200) {
      console.warn('Telegram HTTP ' + resp.getResponseCode()); // never log the URL: it contains the token
      return false;
    }
    return true;
  } catch (e) {
    console.warn('Telegram send failed');
    return false;
  }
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
 */
function printChatId() {
  const token = props_().getProperty('TELEGRAM_BOT_TOKEN');
  if (!token) throw new Error('Set the TELEGRAM_BOT_TOKEN Script Property first.');
  let resp;
  try {
    resp = UrlFetchApp.fetch(TELEGRAM_BASE_ + token + '/getUpdates', { muteHttpExceptions: true });
  } catch (e) {
    // Re-throw without the URL: Apps Script's error text would include the bot token.
    throw new Error('Could not reach Telegram (' + String(e).replace(/bot[^/\s]+/g, 'bot<token>') + ')');
  }
  if (resp.getResponseCode() !== 200) throw new Error('Telegram HTTP ' + resp.getResponseCode() + ' (is the token right?)');
  const updates = JSON.parse(resp.getContentText()).result || [];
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
  console.log('Put your chat ID in the TELEGRAM_CHAT_ID Script Property, then run sendTestTelegram.');
}

/** SETUP HELPER. Sends a test message. */
function sendTestTelegram() {
  const ok = sendTelegram_('✅ inbox-triage can reach you.');
  console.log(ok ? 'Sent. Check Telegram.' : 'Failed. Check TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID.');
}
