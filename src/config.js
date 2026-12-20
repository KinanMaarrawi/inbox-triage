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
 * Written by the script:
 *   INSTALL_EPOCH, LOG_SHEET_ID, seen:*, fail:*, aiCount:*, aiPausedUntil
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
