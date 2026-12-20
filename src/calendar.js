/**
 * calendar.js: read-only calendar access for reply drafts.
 *
 * Uses only the calendar.readonly scope, so the script can't create, change or
 * delete events even by mistake. Only busy TIMES go to the model (never event
 * titles, guests or descriptions), and only when you tap "Draft reply".
 */

/** Busy times for the next 14 days as prompt lines, [] if free, or null if unavailable/disabled. */
function calendarAvailability_(cfg) {
  if (!cfg.draftUseCalendar) return null;
  const tz = Session.getScriptTimeZone();
  const now = new Date();
  const end = new Date(now.getTime() + 14 * 24 * 3600 * 1000);
  let events;
  try {
    events = CalendarApp.getDefaultCalendar().getEvents(now, end);
  } catch (e) {
    console.warn('Calendar unavailable: ' + e);
    return null;
  }
  const items = [];
  events.forEach((ev) => {
    let declined = false;
    try {
      declined = ev.getMyStatus() === CalendarApp.GuestStatus.NO;
    } catch (e) {
      declined = false;
    }
    if (declined) return;
    items.push({ start: ev.getStartTime().getTime(), end: ev.getEndTime().getTime(), allDay: ev.isAllDayEvent() });
  });
  return groupBusyByDay(
    items,
    (t) => Utilities.formatDate(new Date(t), tz, 'EEE d MMM'),
    (t) => Utilities.formatDate(new Date(t), tz, 'HH:mm'),
    20
  );
}

/** "Sun 20 Dec 2026, 12:30" in the script's time zone. */
function todayText_() {
  return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'EEE d MMM yyyy, HH:mm');
}

/** SETUP HELPER. Shows exactly what the draft AI would see from your calendar (times only). */
function printAvailability() {
  const cfg = getConfig_();
  const lines = calendarAvailability_(cfg);
  console.log('Today: ' + todayText_() + ' (' + Session.getScriptTimeZone() + ')');
  console.log('Working hours: ' + cfg.workHours + ', days: ' + cfg.workDays);
  if (lines === null) console.log(cfg.draftUseCalendar ? 'Calendar unavailable (see warning above).' : 'DRAFT_USE_CALENDAR is false.');
  else if (!lines.length) console.log('No events in the next 14 days.');
  else lines.forEach((l) => console.log(l));
}
