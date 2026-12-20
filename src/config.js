/**
 * config.js: Script Properties (settings + secrets) and small persisted state.
 *
 * Settings you set yourself (Project Settings → Script Properties):
 *   GEMINI_API_KEY       secret
 *   GEMINI_MODEL         e.g. gemini-3.5-flash-lite (default if unset)
 *   TELEGRAM_BOT_TOKEN   secret
 *   TELEGRAM_CHAT_ID     from printChatId()
 *   DRY_RUN              "true" / "false"  (unset = true, the safe default)
 *   AI_DAILY_CAP         optional, max Gemini requests per day (default 200)
 *   MAX_THREADS_PER_RUN  optional (default 20)
 *   OWNER_NAME           optional, your first name for signing drafts
 *   TELEGRAM_POLL_MINUTES optional, 1 (default) / 5 / 10: how often button taps are picked up
 *   DIGEST_HOUR          optional, 0-23 (default 8), in the time zone set in appsscript.json
 *   GEMINI_DRAFT_MODEL   optional, default gemini-3.8-flash: stronger model used only for drafts
 *   DRAFT_STYLE          optional, one line about how you write, e.g. "casual, short, no exclamation marks"
 *   DRAFT_USE_CALENDAR   optional, "true" (default) / "false": let drafts check your free/busy times
 *   WORK_HOURS           optional, default "09:00-18:00": when drafts may propose meetings
 *   WORK_DAYS            optional, default "Mon-Fri" (e.g. "Sun-Thu")
 * Written by the script:
 *   INSTALL_EPOCH, LOG_SHEET_ID, LEARNED_RULES, seen:*, fail:*, aiCount:*, aiPausedUntil,
 *   tg:* (alert message → email), tgOffset, lastRun
 */

function props_() {
  return PropertiesService.getScriptProperties();
}

function getConfig_() {
  const p = props_().getProperties();
  return {
    dryRun: parseBool(p.DRY_RUN, true),
    geminiKey: p.GEMINI_API_KEY || '',
    geminiModel: (p.GEMINI_MODEL || DEFAULT_GEMINI_MODEL).trim(),
    telegramToken: p.TELEGRAM_BOT_TOKEN || '',
    telegramChatId: p.TELEGRAM_CHAT_ID || '',
    aiDailyCap: parseInt(p.AI_DAILY_CAP, 10) || 200,
    maxThreads: parseInt(p.MAX_THREADS_PER_RUN, 10) || 20,
    installEpoch: parseInt(p.INSTALL_EPOCH, 10) || 0,
    ownerName: (p.OWNER_NAME || '').trim(),
    draftUseCalendar: parseBool(p.DRAFT_USE_CALENDAR, true),
    draftModel: (p.GEMINI_DRAFT_MODEL || DEFAULT_DRAFT_MODEL).trim(),
    draftStyle: (p.DRAFT_STYLE || '').trim(),
    workHours: (p.WORK_HOURS || '09:00-18:00').trim(),
    workDays: (p.WORK_DAYS || 'Mon-Fri').trim(),
    pollMinutes: [1, 5, 10].indexOf(parseInt(p.TELEGRAM_POLL_MINUTES, 10)) >= 0 ? parseInt(p.TELEGRAM_POLL_MINUTES, 10) : 1,
  };
}

/* "seen" records: which message of a thread we last handled (separate for dry runs). */
function seenKey_(threadId, dryRun) {
  return 'seen:' + (dryRun ? 'dry' : 'live') + ':' + threadId;
}

function getSeen_(threadId, dryRun) {
  return props_().getProperty(seenKey_(threadId, dryRun));
}

function markSeen_(threadId, messageId, dryRun) {
  props_().setProperty(seenKey_(threadId, dryRun), makeSeenRecord(messageId, Date.now()));
}

/* AI failure counters per message. */
function incrementFailure_(messageId) {
  const key = 'fail:' + messageId;
  const n = (parseInt(props_().getProperty(key), 10) || 0) + 1;
  props_().setProperty(key, String(n));
  return n;
}

function clearFailure_(messageId) {
  props_().deleteProperty('fail:' + messageId);
}

/* Daily Gemini request counter (keyed by date in the script's time zone). */
function todayKey_() {
  return 'aiCount:' + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
}

function aiCountToday_() {
  return parseInt(props_().getProperty(todayKey_()), 10) || 0;
}

function bumpAiCount_() {
  props_().setProperty(todayKey_(), String(aiCountToday_() + 1));
}

function aiPausedUntil_() {
  return parseInt(props_().getProperty('aiPausedUntil'), 10) || 0;
}

function pauseAi_(minutes) {
  props_().setProperty('aiPausedUntil', String(Date.now() + minutes * 60 * 1000));
}

/* Senders you marked "Not important" in Telegram. */
function getLearnedRules_() {
  return parseLearnedRules(props_().getProperty('LEARNED_RULES'));
}

function setLearnedRules_(rules) {
  props_().setProperty('LEARNED_RULES', JSON.stringify(rules));
}

/* Telegram alert message id → which email it is about. */
function saveAlert_(telegramMessageId, record) {
  props_().setProperty('tg:' + telegramMessageId, makeAlertRecord(record, Date.now()));
}

function getAlert_(telegramMessageId) {
  return parseAlertRecord(props_().getProperty('tg:' + telegramMessageId));
}

function markAlertDone_(telegramMessageId, action) {
  const raw = props_().getProperty('tg:' + telegramMessageId);
  if (!raw) return;
  const o = JSON.parse(raw);
  o.done = action;
  props_().setProperty('tg:' + telegramMessageId, JSON.stringify(o));
}

function setLastRun_(handled, errors) {
  props_().setProperty('lastRun', JSON.stringify({ at: Date.now(), handled: handled, errors: errors }));
}

function getLastRun_() {
  try {
    return JSON.parse(props_().getProperty('lastRun') || 'null');
  } catch (e) {
    return null;
  }
}

/** Drop old state so Script Properties (500 KB total) never fills up. Runs daily. */
function pruneState_() {
  const all = props_().getProperties();
  const now = Date.now();
  const today = todayKey_();
  let removed = 0;
  Object.keys(all).forEach((k) => {
    let drop = false;
    if (k.indexOf('seen:') === 0) {
      const r = parseSeenRecord(all[k]);
      drop = !r || now - r.at > 60 * 24 * 3600 * 1000; // 60 days
    } else if (k.indexOf('tg:') === 0) {
      const r = parseAlertRecord(all[k]);
      drop = !r || now - r.at > 30 * 24 * 3600 * 1000; // buttons older than 30 days stop working
    } else if (k.indexOf('aiCount:') === 0) {
      drop = k !== today;
    } else if (k === 'aiPausedUntil') {
      drop = parseInt(all[k], 10) < now;
    }
    if (drop) {
      props_().deleteProperty(k);
      removed++;
    }
  });
  return removed;
}
