/**
 * gemini.js: the AI calls.
 *   classifyWithAi_  sends only sender name/address, subject and the first
 *                    ~500 chars of plain text (links stripped).
 *   draftWithAi_     only when YOU tap "Draft reply": sends up to ~3000 chars
 *                    of the email plus your FREE windows, using GEMINI_DRAFT_MODEL
 *                    (a stronger model; falls back to GEMINI_MODEL), returns draft text.
 * Both return validated results or typed failures; they never throw.
 *
 * Classification result: { ok: true, value: { bucket, needsMe, why } }
 *                      | { ok: false, countsAsFailure: boolean, error: string }
 * countsAsFailure = true means "this email confused the model or the API
 * broke on it": three of those and the email goes to To Reply. Quota/config
 * problems don't count, so a rate limit never floods To Reply.
 */

const GEMINI_BASE_ = 'https://generativelanguage.googleapis.com/v1beta/models/';
const AI_SPACING_MS_ = 4000; // ≤ 15 requests/minute

let lastAiCallAt_ = 0;

/**
 * POST a generateContent request with spacing, daily cap and backoff.
 * Returns { ok: true, json } or { ok: false, countsAsFailure, error }.
 */
function geminiGenerate_(requestBody, cfg, model) {
  if (!cfg.geminiKey) return { ok: false, countsAsFailure: false, error: 'GEMINI_API_KEY not set' };
  if (aiPausedUntil_() > Date.now()) return { ok: false, countsAsFailure: false, error: 'AI paused (rate limit/config)' };
  if (aiCountToday_() >= cfg.aiDailyCap) return { ok: false, countsAsFailure: false, error: 'daily AI cap reached' };

  const useModel = model || cfg.geminiModel;
  const url = GEMINI_BASE_ + encodeURIComponent(useModel) + ':generateContent';
  const payload = JSON.stringify(requestBody);

  for (let attempt = 0; attempt <= 3; attempt++) {
    const wait = lastAiCallAt_ + AI_SPACING_MS_ - Date.now();
    if (wait > 0) Utilities.sleep(wait);
    lastAiCallAt_ = Date.now();
    bumpAiCount_();

    let code;
    let body;
    try {
      const resp = UrlFetchApp.fetch(url, {
        method: 'post',
        contentType: 'application/json',
        headers: { 'x-goog-api-key': cfg.geminiKey },
        payload: payload,
        muteHttpExceptions: true,
      });
      code = resp.getResponseCode();
      body = resp.getContentText();
    } catch (e) {
      // UrlFetchApp throws (rather than returning a status) for blocked URLs and network
      // failures. Neither is the email's fault, so don't count it toward the 3 strikes.
      if (attempt < 3) {
        Utilities.sleep(backoffMs(attempt));
        continue;
      }
      pauseAi_(15);
      notifyConfigProblem_('Gemini request failed: ' + String(e).slice(0, 200) + '. AI paused 15 min.', cfg);
      return { ok: false, countsAsFailure: false, error: 'fetch threw: ' + String(e).slice(0, 120) };
    }

    if (code === 200) {
      try {
        return { ok: true, json: JSON.parse(body) };
      } catch (e) {
        return { ok: false, countsAsFailure: true, error: 'API returned non-JSON' };
      }
    }
    if (isRetryableStatus(code) && attempt < 3) {
      Utilities.sleep(backoffMs(attempt));
      continue;
    }
    if (code === 429) {
      pauseAi_(15);
      return { ok: false, countsAsFailure: false, error: 'rate limited (429), pausing AI 15 min' };
    }
    if (model && model !== cfg.geminiModel && (code === 400 || code === 404)) {
      // The optional draft model is unavailable: let the caller fall back, don't pause sorting.
      return { ok: false, countsAsFailure: false, modelUnavailable: true, error: 'model ' + useModel + ' unavailable (HTTP ' + code + ')' };
    }
    if (code === 400 || code === 401 || code === 403 || code === 404) {
      // Wrong key / model name / API not enabled: a config problem, not the email's fault.
      pauseAi_(60);
      notifyConfigProblem_('Gemini returned HTTP ' + code + '. Check GEMINI_API_KEY and GEMINI_MODEL ("' +
        cfg.geminiModel + '"). AI paused for 1 hour; affected emails stay in the inbox.', cfg);
      return { ok: false, countsAsFailure: false, error: 'HTTP ' + code + ' (config?)' };
    }
    return { ok: false, countsAsFailure: true, error: 'HTTP ' + code };
  }
  return { ok: false, countsAsFailure: true, error: 'retries exhausted' };
}

function classifyWithAi_(email, cfg) {
  const r = geminiGenerate_(buildGeminiRequest(buildPrompt(email)), cfg);
  if (!r.ok) return r;
  const v = validateAiResult(extractGeminiText(r.json));
  return v.ok ? v : { ok: false, countsAsFailure: true, error: 'invalid model output: ' + v.error };
}

/** d: see buildDraftPrompt(). Returns { ok, value: draftText } or { ok: false, error }. */
function draftWithAi_(d, cfg) {
  const req = buildDraftRequest(buildDraftPrompt(d));
  let r = geminiGenerate_(req, cfg, cfg.draftModel);
  if (!r.ok && r.modelUnavailable) {
    console.warn(r.error + '; falling back to ' + cfg.geminiModel);
    r = geminiGenerate_(req, cfg);
  }
  if (!r.ok) return r;
  return validateDraft(extractGeminiText(r.json), firstName(d.ownerName));
}
