import { createHash, randomUUID } from "node:crypto";
import { MINUTE } from "./lib/time.mjs";
import { readActive, sidebarReading, interpretOpenai } from "./lib/providers.mjs";
import { mergeReadings } from "./readings.mjs";
import { watchQuota } from "./refresh.mjs";
import { QUOTA_RPC } from "./rpc.js";
import { buildView } from "./view.mjs";
import { COPILOT_HEADER, copilotHeader, openaiFrame, nextReadAt, shown } from "./live.mjs";

const integrations = { copilot: "github-copilot", cursor: "cursor", openai: "openai" };
const digest = value => createHash("sha256").update(value).digest("hex");
const HUB = Symbol.for("@doomsday616/opencode-quota-sidebar/0.1.0");

function createHub() {
  const boot = randomUUID();
  const clients = new Set();
  const first = () => clients.values().next().value;
  const bindings = new Map();
  let data = null;
  let seq = 0;
  let refreshing = false;
  let lastSeen = 0;
  let cursorFirst = 0;
  let cursorTimer;
  const wanted = () => clients.size > 0 && Date.now() - lastSeen < 5 * MINUTE;
  const view = () => buildView(data, Date.now(), seq, boot, refreshing);
  function publish() {
    seq++;
    first()?.emit(view());
  }

  // OpenCode owns sign-in and token renewal. Resolve just the active OAuth
  // connection for this provider. No database, disk, environment or IPC fallback.
  async function read(key, current) {
    const id = integrations[key];
    const api = first()?.connection;
    const connection = await api.active(id);
    if (!current()) return;
    if (connection?.type !== "credential" || connection.method !== "oauth") {
      bindings.delete(key);
      return { disconnected: true };
    }
    const value = await api.resolve(connection);
    if (!current()) return;
    if (value?.type !== "oauth" || !value.access) {
      bindings.delete(key);
      return { error: "Sign in again", blocked: true };
    }
    const account = value.metadata?.accountID ?? value.metadata?.accountId ?? value.accountId;
    const token = digest(value.access);
    const owner = typeof account === "string" ? digest(account) : null;
    const old = bindings.get(key);
    if (old?.token !== token || old?.owner !== owner || old?.id !== connection.id) bindings.delete(key);
    const result = await readActive({ [id]: { id: connection.id, value } }, undefined, [key]);
    if (!current()) return;
    const card = result[key];
    if (card?.blocked || !card?.accountKey) bindings.delete(key);
    else if (!bindings.has(key)) bindings.set(key, { token, owner, id: connection.id });
    return card;
  }

  function display(key, reading) {
    data = mergeReadings(data, { [key]: reading });
    publish();
  }

  const reader = watchQuota({
    wanted, read, display,
    onSwitch(key) {
      bindings.delete(key);
      if (key === "cursor") { clearTimeout(cursorTimer); cursorFirst = 0; }
      const old = data?.[key];
      display(key, { switching: true, slots: old?.windows?.length || old?.slots || 1 });
    },
    onBusy(busy) { refreshing = busy; publish(); },
  });
  const clock = setInterval(() => { if (wanted()) publish(); }, MINUTE);

  function live(key, reading) {
    const card = data?.[key];
    if (!wanted() || !reading || reading.error || !card?.accountKey || card.blocked || reader.settling(key)) return;
    const next = sidebarReading({ accountKey: card.accountKey, unit: card.unit, ...reading });
    reader.seen(key);
    if (shown(next) !== shown(card)) display(key, next);
  }

  return {
    attach(client) {
      clients.add(client);
      return () => {
        if (!clients.delete(client) || clients.size) return;
        clearInterval(clock);
        clearTimeout(cursorTimer);
        reader.dispose();
        bindings.clear();
        delete globalThis[HUB];
      };
    },
    open(force) {
      lastSeen = Date.now();
      if (force) reader.refresh();
      else reader.check();
      return view();
    },
    changed(event) {
      const key = Object.keys(integrations).find(k => integrations[k] === event.data?.integrationID);
      if (!key) return;
      // Token renewal can itself emit an update. Re-resolve the active
      // credential only on the next pass if the selection did not change.
      if (event.type === "credential.updated") {
        if (bindings.get(key)?.id === event.data.credentialID) bindings.delete(key);
        return;
      }
      reader.selectionChanged(key);
    },
    copilot({ request, response }) {
      const binding = bindings.get("copilot");
      if (!binding) return;
      const auth = request.headers.get("authorization")?.replace(/^(bearer|token)\s+/i, "");
      if (!auth || digest(auth) !== binding.token) return;
      live("copilot", copilotHeader(response.headers.get(COPILOT_HEADER)));
    },
    handshake(headers) {
      const binding = bindings.get("openai");
      if (!binding?.owner) return;
      const h = new Headers(headers);
      const auth = h.get("authorization")?.replace(/^bearer\s+/i, "");
      if (!auth || digest(auth) !== binding.token) return;
      const account = h.get("chatgpt-account-id");
      if (!account || digest(account) === binding.owner) return binding;
    },
    frame(frame, binding) {
      if (!binding || binding !== bindings.get("openai")) return;
      const body = openaiFrame(frame);
      if (body) live("openai", interpretOpenai(body));
    },
    cursor() {
      if (!wanted() || reader.settling("cursor")) return;
      const now = Date.now();
      cursorFirst ||= now;
      const at = nextReadAt({ now, first: cursorFirst, lastRead: reader.readAt("cursor") });
      clearTimeout(cursorTimer);
      cursorTimer = setTimeout(() => {
        cursorFirst = 0;
        reader.refresh(["cursor"]);
      }, Math.max(0, at - now));
    },
  };
}

export default {
  id: "quota-sidebar",
  async setup(ctx) {
    // Saved OAuth connections belong to the service. All locations share a
    // reader, while model hooks and their socket bindings belong to a location.
    const hub = globalThis[HUB] ??= createHub();
    let registration;
    const detach = hub.attach({
      connection: ctx.integration.connection,
      emit: payload => { void registration?.events.emit("updated", payload).catch(() => {}); },
    });
    const controller = new AbortController();
    const hooks = [];
    const sockets = new Map();
    const socketKey = input => input.sessionID && input.kind && input.sessionID + ":" + input.kind;
    const hook = async (name, providerID, fn) => {
      try {
        hooks.push(await ctx.session.hook(name, input => {
          try { fn(input); } catch { /* Never interrupt a model request. */ }
        }, { providerID }));
      } catch { /* Polling remains available on hosts without the hook. */ }
    };
    function dispose() {
      controller.abort();
      detach();
      sockets.clear();
      for (const h of hooks.splice(0)) void h.dispose().catch(() => {});
      return registration?.dispose();
    }
    try {
      registration = await ctx.rpc.register(QUOTA_RPC, {
        view: async () => hub.open(false),
        refresh: async () => hub.open(true),
      });
      void (async () => {
        try {
          const types = ["credential.switched", "credential.updated"];
          for await (const event of ctx.event.subscribe({ types, signal: controller.signal })) {
            if (controller.signal.aborted) break;
            hub.changed(event);
          }
        } catch { /* Aborted on unload. */ }
      })();
      await hook("http.response", "github-copilot", input => hub.copilot(input));
      await hook("experimental.ws.handshake", "openai", input => {
        const key = socketKey(input);
        if (!key) return;
        sockets.delete(key);
        const binding = hub.handshake(input.headers);
        if (!binding) return;
        if (sockets.size >= 256) sockets.delete(sockets.keys().next().value);
        sockets.set(key, binding);
      });
      await hook("experimental.ws.receive", "openai", input => hub.frame(input.frame, sockets.get(socketKey(input))));
      await hook("model.request", "cursor", () => hub.cursor());
    } catch (error) {
      await dispose();
      throw error;
    }
    return dispose;
  },
};
