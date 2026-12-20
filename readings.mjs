export const TITLES = { copilot: "Copilot", cursor: "Cursor", openai: "OpenAI" };
export const PROVIDERS = Object.keys(TITLES);

const credits = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export function amountLine({ used, total, unit, unlimited }) {
  if (unlimited || !unit || !Number.isFinite(total)) return "";
  const format = unit === "USD" ? dollars : credits;
  const amount = n => Number.isFinite(n) ? format.format(n) : "—";
  return `${amount(used)} / ${amount(total)}${unit === "AI Credits" ? " AI credits" : ""}`;
}

// Partial responses must leave other providers untouched. An unavailable
// reading can only reuse a known matching account within its current window.
export function mergeReadings(previous, next, now = Date.now()) {
  if (next.error) return next;
  const merged = previous?.error ? {} : { ...previous };
  for (const k of PROVIDERS) {
    const fresh = next[k];
    if (!fresh) continue;
    const old = merged[k];
    const same = fresh.accountKey && old?.accountKey === fresh.accountKey;
    const keep = fresh.error && same && !fresh.blocked && !old.error &&
      !(old.windows ?? [old]).some(w => Number.isFinite(w.resetMs) && w.resetMs <= now);
    merged[k] = keep ? { ...old, stale: true } : fresh;
  }
  return merged;
}

export function collapsedSummary(data, span) {
  const items = PROVIDERS.filter(k => !data[k]?.disconnected).map(key => {
    const r = data[key];
    if (r?.switching || !r) return span("…", "muted");
    if (r.blocked || r.error) return span("—", r.blocked ? "muted" : "danger");
    if (r.stale) return span(`~${r.percentText}`, "warning");
    return span(r.percentText ?? "—", r.tone);
  });
  return ["(", ...items.flatMap((item, i) => i === 0 ? [item] : [" / ", item]), ")"];
}
