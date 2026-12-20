import { MINUTE } from "./lib/time.mjs";
import { PROVIDERS } from "./readings.mjs";

export const REFRESH_MS = 3 * MINUTE;
const SWITCH_DELAY_MS = 350;

// Each provider owns a request and a switch timer. A late reply cannot
// publish after a switch, even if the user has already switched back.
export function watchQuota({ read, display, wanted, onSwitch, onBusy }) {
  const tasks = new Map();
  const settling = new Map();
  const lastRead = new Map();
  let stopped = false;
  let busy = false;

  function notify() {
    const next = !stopped && (tasks.size > 0 || settling.size > 0);
    if (next !== busy) { busy = next; onBusy(next); }
  }

  function discard(key) {
    clearTimeout(tasks.get(key)?.timeout);
    tasks.delete(key);
  }

  function refresh(keys = PROVIDERS) {
    if (stopped || !wanted()) return;
    for (const key of keys) {
      if (tasks.has(key) || settling.has(key)) continue;
      const task = {};
      tasks.set(key, task);
      lastRead.set(key, Date.now());
      notify();
      const current = () => !stopped && tasks.get(key) === task;
      const finish = reading => {
        if (!current()) return;
        discard(key);
        display(key, reading);
        notify();
      };
      task.timeout = setTimeout(() => finish({ error: "Timed out" }), MINUTE);
      Promise.resolve().then(() => current() && read(key, current))
        .then(finish, () => finish({ error: "Quota unavailable" }));
    }
  }

  function check() {
    const now = Date.now();
    refresh(PROVIDERS.filter(key => now - (lastRead.get(key) || 0) >= REFRESH_MS));
  }

  const timer = setInterval(check, MINUTE);
  return {
    refresh, check,
    seen(key) {
      discard(key);
      lastRead.set(key, Date.now());
      notify();
    },
    readAt: key => lastRead.get(key) || 0,
    settling: key => settling.has(key),
    selectionChanged(key) {
      if (stopped) return;
      discard(key);
      lastRead.delete(key);
      const first = !settling.has(key);
      clearTimeout(settling.get(key));
      settling.set(key, setTimeout(() => {
        settling.delete(key);
        refresh([key]);
        notify();
      }, SWITCH_DELAY_MS));
      if (first) onSwitch(key);
      notify();
    },
    dispose() {
      stopped = true;
      clearInterval(timer);
      for (const key of tasks.keys()) discard(key);
      for (const handle of settling.values()) clearTimeout(handle);
      settling.clear();
    },
  };
}
