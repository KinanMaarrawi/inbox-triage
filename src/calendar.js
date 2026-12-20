/**
 * calendar.js: read-only calendar access for reply drafts.
 *
 * Uses only the calendar.readonly scope, so the script can't create, change or
 * delete events. Busy times never leave this file: the code works out your
 * FREE windows (working hours minus events) and only those reach the model,
 * so a draft can't reveal your schedule. Event titles, guests and descriptions
 * are never read.
 */

const FREE_MIN_MS_ = 30 * 60 * 1000;   // ignore gaps shorter than 30 min
const FREE_LEAD_MS_ = 60 * 60 * 1000;  // nothing sooner than an hour from now
const FREE_DAYS_ = 7;                  // working days to offer

/** Free windows as prompt lines, [] if none, or null if unavailable/disabled. */
function calendarFreeTimes_(cfg) {
  if (!cfg.draftUseCalendar) return null;
  const tz = Session.getScriptTimeZone();
  const now = Date.now();
  const end = new Date(now + 21 * 24 * 3600 * 1000);
  let events;
  try {
    events = CalendarApp.getDefaultCalendar().getEvents(new Date(now), end);
  } catch (e) {
    console.warn('Calendar unavailable: ' + e);
    return null;
  }
  const busy = [];
  events.forEach((ev) => {
    let declined = false;
    try {
      declined = ev.getMyStatus() === CalendarApp.GuestStatus.NO;
    } catch (e) {
      declined = false;
    }
    if (!declined) busy.push({ start: ev.getStartTime().getTime(), end: ev.getEndTime().getTime() }); // all-day events block the day
  });

  const days = parseWorkDays(cfg.workDays);
  const hours = parseWorkHours(cfg.workHours);
  const free = [];
  let used = 0;
  for (let k = 0; k < 21 && used < FREE_DAYS_; k++) {
    const dayStr = Utilities.formatDate(new Date(now + k * 24 * 3600 * 1000), tz, 'yyyy-MM-dd');
    const noon = Utilities.parseDate(dayStr + ' 12:00', tz, 'yyyy-MM-dd HH:mm');
    if (days.indexOf(Utilities.formatDate(noon, tz, 'EEE')) < 0) continue;
    used++;
    const window = {
      start: Math.max(Utilities.parseDate(dayStr + ' ' + hours.start, tz, 'yyyy-MM-dd HH:mm').getTime(), now + FREE_LEAD_MS_),
      end: Utilities.parseDate(dayStr + ' ' + hours.end, tz, 'yyyy-MM-dd HH:mm').getTime(),
    };
    if (window.end > window.start) freeWindows(window, busy, FREE_MIN_MS_).forEach((w) => free.push(w));
  }
  return groupByDay(
    free,
    (t) => Utilities.formatDate(new Date(t), tz, 'EEE d MMM'),
    (t) => Utilities.formatDate(new Date(t), tz, 'HH:mm'),
    FREE_DAYS_
  );
}

/** "Sun 20 Dec 2026, 12:30" in the script's time zone. */
function todayText_() {
  return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'EEE d MMM yyyy, HH:mm');
}

/** SETUP HELPER. Shows exactly what the draft AI would see from your calendar: free windows only. */
function printAvailability() {
  const cfg = getConfig_();
  const lines = calendarFreeTimes_(cfg);
  console.log('Today: ' + todayText_() + ' (' + Session.getScriptTimeZone() + ')');
  console.log('Working hours: ' + JSON.stringify(parseWorkHours(cfg.workHours)) + ', days: ' + parseWorkDays(cfg.workDays).join(' '));
  if (lines === null) console.log(cfg.draftUseCalendar ? 'Calendar unavailable (see warning above).' : 'DRAFT_USE_CALENDAR is false.');
  else if (!lines.length) console.log('No free time found.');
  else lines.forEach((l) => console.log('free ' + l));
}
