// Shared by the Node reader and the Bun sidebar. Only instants have a time zone.
export const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const two = n => String(n).padStart(2, "0");

export function localMinute(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

// Check the calendar part before Date.parse can roll February 30 into March.
// A date without a time is a calendar label, never midnight in some guessed zone.
export function quotaTime(raw) {
  let ms;
  if (typeof raw === "number") {
    ms = raw < 1e12 ? raw * 1000 : raw;
  } else if (typeof raw === "string" && /^\d{4}-\d\d-\d\d(?:$|T)/i.test(raw)) {
    const date = raw.slice(0, 10);
    const day = new Date(date);
    if (!Number.isFinite(+day) || !day.toISOString().startsWith(date)) return null;
    if (raw === date) return { text: date, ms: null };
    if (!/(?:Z|[+-]\d\d:?\d\d)$/i.test(raw)) return null;
    ms = Date.parse(raw);
  }
  if (!(ms > 0) || !Number.isFinite(+new Date(ms))) return null;
  return { text: localMinute(ms), ms };
}

// Evaluate each instant's offset separately: a local calendar day can be 23 or 25 hours.
const localDay = ms => Math.floor((ms - new Date(ms).getTimezoneOffset() * MINUTE) / DAY);

export function resetCountdown({ resetMs, resetText }, now = Date.now()) {
  if (Number.isFinite(resetMs)) {
    const left = resetMs - now;
    if (left <= 0) return "Reset due";
    if (left >= DAY) return `Resets in ${Math.floor(left / DAY)}d`;
    if (left >= HOUR) return `Resets in ${Math.floor(left / HOUR)}h`;
    return "Resets in <1h";
  }
  if (!/^\d{4}-\d\d-\d\d$/.test(resetText)) return "";
  const days = Date.parse(resetText) / DAY - localDay(now);
  return days > 0 ? `Resets in ${days}d` : days === 0 ? "Resets today" : "Reset due";
}
