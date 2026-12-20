// Only display fields cross the RPC boundary. Both clients render the same data.
import { MINUTE, localMinute, resetCountdown } from "./lib/time.mjs";
import { TITLES, PROVIDERS, amountLine, collapsedSummary } from "./readings.mjs";

export function ageText(at, now = Date.now()) {
  const minutes = Math.floor((now - at) / MINUTE);
  if (!Number.isFinite(minutes) || minutes < 1) return "just now";
  return minutes < 60 ? `${minutes}m ago` : `${Math.floor(minutes / 60)}h ago`;
}

function meter(key, reading, now) {
  const label = reading.period || TITLES[key];
  const resetHint = resetCountdown(reading, now);
  return {
    label,
    title: [TITLES[key], reading.period, resetHint].filter(Boolean).join(" · "),
    percent: reading.unlimited ? 100 : Math.max(0, Math.min(100, reading.percent)),
    percentText: reading.percentText ?? "—",
    tone: reading.tone ?? "muted",
    amount: amountLine(reading),
    resetHint,
  };
}

function card(key, reading, now) {
  const base = { key, title: TITLES[key] };
  if (!reading) return { ...base, status: "loading", message: "Loading…" };
  if (reading.switching) {
    // Preserve the previous number of rows, never its values.
    const meters = Array.from({ length: reading.slots || 1 }, () => ({
      title: base.title, label: base.title, percent: null, percentText: "Loading…",
      tone: "muted", amount: key === "openai" ? "" : "Refreshing quota",
      resetHint: key === "openai" ? "Refreshing quota" : "",
    }));
    return { ...base, status: "ready", loading: true, meters };
  }
  if (reading.error) {
    const message = reading.expired ? "Sign in again" : reading.blocked ? "Check your sign-in" : "Quota unavailable";
    return { ...base, status: "error", message };
  }
  return {
    ...base,
    status: "ready",
    meters: (reading.windows ?? [reading]).map(w => meter(key, w, now)),
    stale: reading.stale ? `Refresh failed · updated ${ageText(reading.readAt, now)}` : "",
  };
}

const muted = text => ({ text, tone: "muted" });

export function buildView(data, now = Date.now(), seq = 0, boot = "", refreshing = false) {
  const base = { boot, seq, at: now, clock: localMinute(now), refreshing };
  if (!data) return { ...base, status: "loading", summary: [muted(" · Loading…")], providers: [] };
  if (data.error) {
    return { ...base, status: "error", error: "Quota unavailable", summary: [muted(" · Unavailable")], providers: [] };
  }

  // A minute tick can cross a reset before the next network response.
  for (const key of PROVIDERS) {
    const r = data[key];
    if (r?.stale && (r.windows ?? [r]).some(w => Number.isFinite(w.resetMs) && w.resetMs <= now)) {
      data = { ...data, [key]: { error: "Reset due" } };
    }
  }
  const providers = PROVIDERS.filter(key => !data[key]?.disconnected).map(key => card(key, data[key], now));
  if (!providers.length) {
    return { ...base, status: "empty", message: "Connect Copilot, Cursor or OpenAI", summary: [muted(" · No connections")], providers };
  }
  const parts = collapsedSummary(data, (text, tone) => ({ text, tone }));
  const summary = Array.isArray(parts) ? parts.map(p => typeof p === "string" ? muted(p) : p) : [muted(parts)];
  return { ...base, status: "ready", summary, providers };
}
