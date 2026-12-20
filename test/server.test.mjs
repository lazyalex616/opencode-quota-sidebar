import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { on, EventEmitter } from "node:events";
import plugin from "../server.js";
import { mergeReadings } from "../readings.mjs";
import { nextReadAt } from "../live.mjs";

const tick = () => wait(0);
const account = "fixture-account";
const copilot = access => ({ type: "oauth", access });
const token = ["a", Buffer.from('{"sub":"example"}').toString("base64url"), "b"].join(".");
const limits = { account_id: account, rate_limit: { primary_window: { used_percent: 30 } } };
const premium = n => Response.json({ quota_snapshots: { premium_interactions: { percent_remaining: n } } });

async function host(t, identities = []) {
  const events = new EventEmitter();
  const updates = [];
  const hooks = {};
  const requests = [];
  const logins = {
    "github-copilot": copilot("fixture-a"),
    cursor: { type: "oauth", access: token },
    openai: { type: "oauth", access: "fixture-ai", metadata: { accountID: account } },
  };
  const replies = {
    "api.github.com": () => premium(60),
    "cursor.com": () => Response.json({ individualUsage: { overall: { enabled: true, remaining: 33, limit: 100 } } }),
    "chatgpt.com": () => Response.json(limits),
  };
  const fetch = globalThis.fetch;
  globalThis.fetch = async url => {
    const domain = new URL(url).hostname;
    requests.push(domain);
    return replies[domain]();
  };
  t.after(() => { globalThis.fetch = fetch; });
  let rpc;
  const dispose = await plugin.setup({
    integration: { connection: {
      async active(id) { return logins[id] && { id, type: "credential", method: "oauth", experimental: identities.includes(id) ? { identity: "external" } : undefined }; },
      async resolve(connection) { return logins[connection.id]; },
    } },
    rpc: { async register(definition, methods) {
      assert.deepEqual(Object.keys(definition.methods), ["view", "refresh", "accounts", "select", "edit"]);
      rpc = methods;
      return { events: { async emit(_, value) { updates.push(value); } }, async dispose() {} };
    } },
    session: { async hook(name, fn) { hooks[name] = fn; return { async dispose() { delete hooks[name]; } }; } },
    event: { async *subscribe({ signal }) {
      for await (const [event] of on(events, "update", { signal })) yield event;
    } },
  });
  t.after(dispose);
  const switchTo = async integrationID => {
    events.emit("update", { type: "credential.switched", data: { integrationID } });
    await tick();
  };
  await rpc.view();
  await tick();
  return { logins, replies, requests, rpc, hooks, switchTo, updates, events, last: () => updates.at(-1) };
}

test("a slow Copilot response cannot overwrite a newer account or blank other providers", async t => {
  const { rpc, logins, replies, requests, switchTo, last, updates } = await host(t);
  assert.deepEqual(last().providers.map(p => p.status), ["ready", "ready", "ready"]);
  const pending = Promise.withResolvers();
  replies["api.github.com"] = () => pending.promise;
  await rpc.refresh();
  await tick();
  const other = last().providers.slice(1);
  requests.length = 0;
  logins["github-copilot"] = copilot("fixture-b");
  replies["api.github.com"] = () => premium(12);
  await switchTo("github-copilot");
  await switchTo("github-copilot");
  assert.deepEqual(last().providers.slice(1), other);
  assert.equal(last().providers[0].meters[0].percent, null);
  assert.doesNotMatch(JSON.stringify(last()), /60\.00%/);
  await wait(425);
  pending.resolve(premium(99));
  await tick();
  assert.deepEqual(requests, ["api.github.com"]);
  assert.equal(last().providers[0].meters[0].percent, 12);
  assert.deepEqual(last().providers.slice(1), other);
  assert.doesNotMatch(JSON.stringify(updates), /fixture|accountKey|credential/);
});

test("live model hints must belong to the current login", async t => {
  const { hooks, last, switchTo, requests } = await host(t);
  const header = access => hooks["http.response"]({
    request: { headers: new Headers({ authorization: "Bearer " + access }) },
    response: { headers: new Headers({ "x-quota-snapshot-premium_interactions": "ent=100&rem=42&totRem=42" }) },
  });
  header("unrelated");
  assert.equal(last().providers[0].meters[0].percent, 60);
  header("fixture-a");
  assert.equal(last().providers[0].meters[0].percent, 42);
  const socket = { sessionID: "example", kind: "chat" };
  hooks["experimental.ws.handshake"]({ ...socket, headers: { authorization: "Bearer fixture-ai" } });
  const push = used_percent => hooks["experimental.ws.receive"]({ ...socket,
    frame: JSON.stringify({ type: "codex.rate_limits", rate_limits: { primary: { used_percent } } }) });
  push(82);
  assert.equal(last().providers[2].meters[0].percent, 18);
  assert.equal(requests.length, 3);
  await switchTo("openai");
  await wait(425);
  push(99);
  assert.equal(last().providers[2].meters[0].percent, 70);
});

test("a lost connection hides only the signed-out provider", async t => {
  const { logins, last, switchTo } = await host(t);
  delete logins.cursor;
  await switchTo("cursor");
  await wait(425);
  assert.deepEqual(last().providers.map(c => c.key), ["copilot", "openai"]);
});

test("a stale number never crosses a provider account, denial or reset", () => {
  const old = { cursor: { accountKey: "one", percent: 5, resetMs: 1234 } };
  const failure = { accountKey: "one", error: "offline" };
  const merge = (fields, now = 1200) => mergeReadings(old, { cursor: { ...failure, ...fields } }, now).cursor;
  assert.equal(merge({}).stale, true);
  assert.equal(merge({ accountKey: "two" }).percent, undefined);
  assert.equal(merge({ blocked: true }).percent, undefined);
  assert.equal(merge({}, 1234).percent, undefined);
});

test("Cursor turn polling has a minimum gap and a bounded delay", () => {
  assert.equal(nextReadAt({ now: 100_000, lastRead: 99_000 }), 159_000);
  assert.equal(nextReadAt({ now: 200_000, first: 90_000 }), 210_000);
});

test("shared logins are skipped and names never come from a request", async t => {
  const { requests, last, rpc } = await host(t, ["github-copilot", "openai"]);
  assert.deepEqual(requests, ["cursor.com"]);
  assert.deepEqual(last().providers.map(card => card.key), ["cursor"]);
  assert.equal((await rpc.select({ provider: "cursor", id: "native-id" })).ok, false);
  assert.equal((await rpc.accounts({ provider: "openai" })).ok, false);
  assert.equal((await rpc.edit({ provider: "copilot", action: "select", id: "123" })).ok, false);
});

test("rotation retires live reply bindings without starting a refresh loop", async t => {
  const { hooks, requests, events, last } = await host(t);
  const emit = async credentialID => {
    events.emit("update", { type: "credential.updated", data: { integrationID: "github-copilot", credentialID } });
    await tick();
  };
  const reply = n => hooks["http.response"]({
    request: { headers: new Headers({ authorization: "Bearer fixture-a" }) },
    response: { headers: new Headers({ "x-quota-snapshot-premium_interactions": "ent=100&rem=" + n + "&totRem=" + n }) },
  });
  await emit("unrelated");
  reply(38);
  assert.equal(last().providers[0].meters[0].percent, 38);
  await emit("github-copilot");
  reply(10);
  assert.equal(last().providers[0].meters[0].percent, 38);
  assert.equal(requests.length, 3);
});
