// The host owns the connections. Clients receive short-lived row handles, never
// credential IDs or login material. Preferences are local to this plugin.
import { createHash, randomUUID } from "node:crypto";
import { readActive } from "./providers.mjs";

export const FRESH_MS = 60_000;
const integrations = new Map([["copilot", "github-copilot"], ["cursor", "cursor"]]);
const credits = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const hash = (...fields) => createHash("sha256").update(JSON.stringify(fields)).digest("hex");
const storageKey = id => "account-" + hash("github-copilot", id);
const oauth = c => c?.type === "credential" && c.method === "oauth" && typeof c.id === "string" && c.id;

const errors = {
  inventory: ["Could not load accounts", "无法读取账号列表"],
  missing: ["Refresh the list and try again", "请刷新列表后重试"],
  busy: ["An account change is in progress", "正在修改账号，请稍候"],
  blocked: ["Check this sign-in in OpenCode", "请在 OpenCode 中检查此账号的登录状态"],
  paused: ["Resume quota checks first", "请先恢复额度查询"],
  active: ["Switch accounts before pausing", "请先切换到其他账号再暂停查询"],
  switch: ["Could not confirm the account switch", "未能确认账号切换结果"],
  edit: ["Could not save account preferences", "无法保存账号偏好设置"],
  name: ["Enter a name of up to 80 characters", "请输入不超过 80 个字符的名称"],
  unsupported: ["Account action unavailable", "此账号操作不可用"],
};
const fail = key => ({ ok: false, error: errors[key][0], errorZh: errors[key][1] });

function cleanName(value) {
  if (typeof value !== "string") return "";
  const name = value.trim();
  if (name.length > 80 || /[\p{Cc}\p{Cf}]/u.test(name)) return "";
  if (/(?:^|\s)(?:bearer |token |gh[pousr]_|github_pat_|eyJ[\w-]+\.)/i.test(name)) return "";
  return name;
}

function label(connection, fallback = "") {
  const name = cleanName(connection?.label);
  return name && name !== connection.id ? name : fallback;
}

async function preferences(host, provider, connection) {
  if (provider !== "copilot" || !host.storage?.get) return {};
  const saved = await host.storage.get(storageKey(connection.id));
  return { alias: cleanName(saved?.alias), paused: saved?.paused === true };
}

async function inventory(host, provider) {
  const integrationID = integrations.get(provider);
  const api = host.integration;
  const info = api.get
    ? (await api.get({ integrationID })).data
    : (await api.list({})).data.find(item => item.id === integrationID);
  if (!info || info.id !== integrationID || !Array.isArray(info.connections)) throw Error();
  const active = await api.connection.active(integrationID);
  const seen = new Set();
  const connections = info.connections.filter(connection => {
    if (!oauth(connection) || connection.experimental?.identity || seen.has(connection.id)) return false;
    seen.add(connection.id);
    return true;
  });
  return { connections, activeID: oauth(active) ? active.id : undefined };
}

function row(entry, zh) {
  const { id, name, active, paused, editable, loading, reading } = entry;
  const known = Number.isFinite(reading?.percent);
  const state = paused ? "paused" : loading ? "loading" : known ? "ready" : "error";
  const format = reading?.unit === "USD" ? dollars : credits;
  const balance = known && Number.isFinite(reading.remaining) ? format.format(reading.remaining) : "";
  const total = known && Number.isFinite(reading.total) ? " / " + format.format(reading.total) : "";
  const detail = paused ? (zh ? "已暂停查询" : "Paused")
    : state === "error" ? (zh ? "额度读取失败" : "Quota unavailable") : "";
  return {
    id, name, active, paused, editable, state, local: true, cached: loading && known,
    percent: known ? reading.percent : 0, percentText: reading?.percentText ?? "-",
    tone: reading?.tone ?? "muted", detail,
    amount: balance ? (zh ? "剩余 " : "Remaining ") + balance + total : "",
    reset: reading?.resetText ? (zh ? "重置 " : "Resets ") + reading.resetText : "",
  };
}

export function createAccounts({ ctx, emit, boot, onSelected = () => {} }) {
  const context = typeof ctx === "function" ? ctx : () => ctx;
  const lists = new Map();
  let disposed = false;
  for (const provider of integrations.keys()) {
    lists.set(provider, { items: [], version: 0, request: 0, busy: "", error: "" });
  }

  function snapshot(provider) {
    const s = lists.get(provider);
    if (!s || disposed) return fail("unsupported");
    const items = s.items;
    const pending = items.filter(e => e.loading);
    const times = items.map(e => e.reading?.readAt).filter(Number.isFinite);
    const cached = pending.map(e => e.reading?.readAt).filter(Number.isFinite);
    const result = {
      boot, provider, version: s.version, busy: s.busy, notice: "",
      loading: pending.length > 0, done: items.length - pending.length, total: items.length,
      readAt: times.length ? Math.min(...times) : 0,
      cachedSince: cached.length ? Math.min(...cached) : null,
    };
    const render = zh => ({ ...result, error: s.error ? errors[s.error][zh ? 1 : 0] : "",
      rows: items.map(e => row(e, zh)) });
    return { ...render(false), zh: render(true) };
  }

  function changed(provider) {
    const s = lists.get(provider);
    if (disposed) return;
    s.version++;
    try { emit(snapshot(provider)); } catch { /* A closing window can miss this update. */ }
  }

  // Resolve again before reusing a cached result. A connection ID can survive a
  // token rotation or team change. The raw credential lives only in this call.
  async function read(host, provider, entry, previous, force, current) {
    const value = await host.integration.connection.resolve(entry.connection);
    if (!current()) return;
    if (value?.type !== "oauth" || !value.access) return { blocked: true };
    const integrationID = integrations.get(provider);
    const key = hash(entry.connection.id, value.access, value.metadata, value.enterpriseUrl, value.enterpriseURL);
    const old = previous?.cache;
    const valid = old?.key === key && (!old.reading?.resetMs || old.reading.resetMs > Date.now());
    if (valid && old.reading && !old.reading.error) {
      entry.reading = old.reading;
      if (force || Date.now() - old.reading.readAt >= FRESH_MS) changed(provider);
    }
    if (!force && valid && (old.pending || Date.now() - old.at < FRESH_MS)) {
      entry.cache = old;
      return old.pending ?? old.reading;
    }
    const login = { id: entry.connection.id, value };
    const cache = entry.cache = { key };
    cache.pending = readActive({ [integrationID]: login }, undefined, [provider]).then(results => {
      cache.at = Date.now();
      cache.reading = results[provider];
      delete cache.pending;
      return cache.reading;
    });
    return cache.pending;
  }

  async function open(provider, force = false) {
    const s = lists.get(provider);
    if (!s || disposed) return fail("unsupported");
    if (s.busy) return snapshot(provider);
    const request = ++s.request;
    const host = context();
    const latest = () => !disposed && request === s.request;
    const old = new Map(s.items.map(e => [e.connection.id, e]));
    try {
      const { connections, activeID } = await inventory(host, provider);
      if (!latest()) return snapshot(provider);
      const items = await Promise.all(connections.map(async (connection, index) => {
        const saved = await preferences(host, provider, connection);
        const active = activeID === connection.id;
        const paused = !active && Boolean(saved.paused);
        const name = saved.alias || label(connection, (provider === "copilot" ? "Copilot " : "Cursor ") + (index + 1));
        return {
          id: old.get(connection.id)?.id ?? randomUUID(), name, connection, active, paused,
          editable: provider === "copilot" && Boolean(host.storage?.get && host.storage?.set),
          loading: !paused && connection.status?.status !== "needs_auth",
        };
      }));
      if (!latest()) return snapshot(provider);
      s.items = items;
      s.error = "";
    } catch {
      if (!latest()) return snapshot(provider);
      s.error = "inventory";
      s.items = [];
    }
    // An overlapping inventory refresh can be dropped after an activation.
    // Keep reads for the displayed list alive until a newer list replaces it.
    const displayed = s.items;
    const current = () => !disposed && displayed === s.items;
    changed(provider);
    const queue = displayed.filter(e => e.loading);
    async function worker() {
      while (current() && queue.length) {
        const entry = queue.shift();
        let result;
        try {
          result = await read(host, provider, entry, old.get(entry.connection.id), force, current);
        } catch { result = { error: true }; }
        if (!current()) return;
        entry.reading = result;
        entry.loading = false;
        if (!s.items.some(e => e.loading)) {
          const rank = e => e.paused ? -2 : e.reading?.percent ?? -1;
          s.items.sort((a, b) => rank(b) - rank(a));
        }
        changed(provider);
      }
    }
    for (let i = 0; i < 4 && queue.length; ++i) void worker();
    return snapshot(provider);
  }

  // Revalidate the handle on every change, so a client cannot supply an
  // unrelated native ID or select a connection removed since the picker opened.
  async function change(provider, id, action, name) {
    const s = lists.get(provider);
    if (disposed || !s) return fail("unsupported");
    if (s.busy) return fail("busy");
    const entry = s.items.find(e => e.id === id);
    if (!entry) return fail("missing");
    const host = context();
    s.busy = id;
    changed(provider);
    let refresh = false;
    try {
      const { connections, activeID } = await inventory(host, provider);
      const connection = connections.find(c => c.id === entry.connection.id);
      if (!connection || disposed || !s.items.includes(entry)) return fail("missing");
      const saved = await preferences(host, provider, connection);
      if (disposed || !s.items.includes(entry)) return fail("missing");
      const active = activeID === connection.id;
      if (action === "select") {
        if (saved.paused && !active) return fail("paused");
        if (connection.status?.status === "needs_auth" || entry.reading?.blocked) return fail("blocked");
        if (!active) {
          await host.credential.activate({ credentialID: connection.id });
          const selected = await host.integration.connection.active(integrations.get(provider));
          if (!oauth(selected) || selected.id !== connection.id) return fail("switch");
          if (!disposed) {
            try { onSelected(provider); } catch { /* Activation already succeeded. */ }
          }
        }
        // Never let an inventory request from before this switch put the old
        // active flag back. The list may also have changed during activation.
        ++s.request;
        for (const item of s.items) item.active = item.id === id;
        return { ok: true, name: entry.name, changed: !active, shared: false, published: false,
          unread: !Number.isFinite(entry.reading?.percent) };
      }
      if (!entry.editable) return fail("unsupported");
      if (action === "rename") {
        saved.alias = cleanName(name);
        if (!saved.alias) return fail("name");
      } else if (action === "pause" || action === "resume") {
        if (action === "pause" && active) return fail("active");
        saved.paused = action === "pause";
      } else return fail("unsupported");
      await host.storage.set(storageKey(connection.id), saved);
      refresh = true;
      return { ok: true, name: saved.alias || entry.name, paused: saved.paused };
    } catch {
      return fail(action === "select" ? "switch" : "edit");
    } finally {
      s.busy = "";
      changed(provider);
      if (refresh && !disposed) void open(provider);
    }
  }

  return {
    open, snapshot,
    select: (provider, id) => change(provider, id, "select"),
    edit: (provider, id, action, name) => ["rename", "pause", "resume"].includes(action)
      ? change(provider, id, action, name) : Promise.resolve(fail("unsupported")),
    async displayName(provider, connection) {
      if (disposed || !oauth(connection)) return "";
      try { return (await preferences(context(), provider, connection)).alias || label(connection); }
      catch { return label(connection); }
    },
    dispose() { disposed = true; lists.clear(); },
  };
}
