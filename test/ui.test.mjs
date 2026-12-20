import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { sidebarReading } from "../lib/providers.mjs";
import { buildView } from "../view.mjs";

const now = 1_800_000_000_000;
const view = (data, seq = 1, boot = "a", busy = false) => buildView(data, now, seq, boot, busy);
const readings = {
  copilot: sidebarReading({ percent: 81, unit: "AI Credits", used: 19, total: 100 }, now),
  cursor: sidebarReading({ percent: 44, unit: "USD", used: 56, total: 100 }, now),
  openai: sidebarReading({ percent: 70, windows: [
    { percent: 73, period: "5h", reset: now + 7_200_000 },
    { percent: 70, period: "7d", reset: now + 172_800_000 },
  ] }, now),
};
const disconnected = { disconnected: true };
const summaryText = snapshot => snapshot.summary.map(p => p.text).join("");

test("RPC exposes display fields only, even on failure", () => {
  const tag = "omitted-value";
  const snapshot = view({
    copilot: { ...readings.copilot, accountKey: tag, label: tag, name: tag, stale: true, staleError: tag },
    cursor: { blocked: true, error: tag },
    openai: { error: tag },
  });
  assert.doesNotMatch(JSON.stringify(snapshot), /omitted-value/);
  assert.doesNotMatch(JSON.stringify(view({ error: tag })), /omitted-value/);
  assert.match(snapshot.providers[0].stale, /Refresh failed/);
  assert.equal(snapshot.providers[1].status, "error");
  assert.equal(snapshot.providers[2].status, "error");
});

test("inactive providers are hidden in both views, with instructions for a fresh install", () => {
  const snapshot = view({ copilot: disconnected, cursor: disconnected, openai: readings.openai });
  assert.deepEqual(snapshot.providers.map(p => p.key), ["openai"]);
  assert.match(summaryText(snapshot), /70(\.00)?%/);
  assert.doesNotMatch(summaryText(snapshot), /73(\.00)?%/);
  assert.deepEqual(snapshot.providers[0].meters.map(m => m.label), ["5h", "7d"]);
  assert.deepEqual(snapshot.providers[0].meters.map(m => m.resetHint), ["Resets in 2h", "Resets in 2d"]);
  const empty = view({ copilot: disconnected, cursor: disconnected, openai: disconnected });
  assert.equal(empty.providers.length, 0);
  assert.match(empty.message, /Connect/);
});

test("an expired window removes the stale reading from both layouts", () => {
  const data = { ...readings, openai: { ...readings.openai, stale: true, readAt: now - 120_000 } };
  assert.match(view(data).providers[2].stale, /2m ago/);
  const after = buildView(data, now + 7_200_000);
  assert.equal(after.providers[2].status, "error");
  assert.doesNotMatch(JSON.stringify(after), /70\.00%|73\.00%/);
  assert.equal(data.openai.stale, true);
});

// Execute the shipped Desktop components with a minimal host. Track the rows
// declared by the components, independent of fonts and display scaling.
function windowPlugin(task) {
  const ui = new Proxy({}, {
    get(_, kind) {
      return (...args) => {
        const children = Array.isArray(args.at(-1)) ? args.pop() : [];
        const text = typeof args[0] === "string" ? args.shift() : undefined;
        return { kind, text, props: Object.assign({}, ...args), children };
      };
    },
  });
  const modules = { "@opencode/plugin": { defineWindow: define => define }, "@opencode/ui": ui };
  for (const name of ["style", "accounts", "init"]) {
    const module = { exports: {} };
    const require = key => { assert(Object.hasOwn(modules, key), key); return modules[key] };
    const source = readFileSync(new URL(`../gui/${name}.js`, import.meta.url), "utf8");
    runInNewContext(source, { module, require, task }, { filename: `gui/${name}.js` });
    modules["./" + name] = module.exports;
  }
  return modules["./init"];
}

function height({ kind, props: p, children }) {
  if (Number.isFinite(p.h)) return p.h;
  if (kind === "text") return p.lineHeight;
  const contents = kind === "row" ? Math.max(0, ...children.map(height))
    : children.reduce((sum, c) => sum + height(c), 0) + Math.max(0, children.length - 1) * (p.gap || 0);
  return 2 * (p.py ?? p.pad ?? 0) + contents;
}

async function desktop(snapshot = view(readings)) {
  let event, slot, version = 0, languageChanged, locale = "en";
  const store = new Map();
  const commands = new Map();
  let reply = () => ({ ok: true, json: { output: snapshot } });
  const calls = [];
  const services = {
    Server: {
      OnEvent: key => {
        if (key === "rpc.quota.accounts") return { Connect() {} };
        assert.equal(key, "rpc.quota.updated");
        return { Connect: fn => { event = fn } };
      },
      Connected: { Connect() {} },
      RpcAsync: async (id, method) => {
        calls.push([id, method]);
        return reply();
      },
    },
    App: { Locale: () => locale, LocaleChanged: { Connect: fn => { languageChanged = fn; } } },
    Toast: { Success() {}, Error() {} },
    Store: {
      Value: (key, initial) => {
        store.set(key, initial);
        return { Get: () => store.get(key), Set: v => { store.set(key, v); version++; }, Version: () => version };
      },
    },
  };
  windowPlugin({ spawn: fn => Promise.resolve().then(fn), delay() {} })({
    GetService: name => services[name],
    AddSlot: value => { slot = value },
    AddDialog() {},
    AddCommand: value => {
      commands.set(value.slash.name, value);
      return { Withdraw: () => { commands.delete(value.slash.name); } };
    },
    CreateSignal: () => ({ Version: () => version, Fire: () => { version++ } }),
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(slot.at, "sidebar.section");
  assert.ok(commands.has("quota"));
  const render = () => slot.render({ Memo: (_key, _version, render) => render() });
  return {
    render, calls,
    cards: () => Array.from(render().children).filter(c => c.props.key?.startsWith("quota-card-")),
    send: data => event({ data }),
    refresh: commands.get("quota").run,
    language: code => commands.get("quota-language").run(code),
    setHost: code => { locale = code; languageChanged(code); },
    respond: fn => { reply = fn },
  };
}

for (const [i, key] of ["copilot", "cursor", "openai"].entries()) {
  test(`Desktop keeps other cards in place during a native ${key} switch`, async () => {
    const host = await desktop();
    const before = host.cards();
    const pending = view({ ...readings, [key]: { switching: true, slots: readings[key].windows?.length || 1 } }, 2, "a", true);
    host.send({ data: pending });
    const during = host.cards();
    assert.equal(before.length, 3);
    assert.deepEqual(during.map(c => c.props.key), before.map(c => c.props.key));
    assert.deepEqual(during.map(height), before.map(height));
    for (let j = 0; j < before.length; j++) {
      if (j !== i) assert.equal(JSON.stringify(during[j]), JSON.stringify(before[j]));
    }
    assert.match(JSON.stringify(during[i]), /Loading/);
    assert.doesNotMatch(JSON.stringify(during[i]), /%|AI credits|\$/);
    assert(!summaryText(pending).includes(readings[key].percentText));
    host.send(view(readings, 1));
    assert.match(JSON.stringify(host.cards()[i]), /Loading/);
    host.send(view(readings, 3));
    assert.equal(JSON.stringify(host.cards()), JSON.stringify(before));
  });
}

test("Desktop keeps the collapsed setting and shows a stale service warning until recovery", async () => {
  const host = await desktop();
  const [toggle, refresh] = host.render().children[0].children;
  toggle.props.onPress();
  assert.equal(host.cards().length, 0);
  host.respond(() => ({ ok: false }));
  await refresh.props.onPress();
  assert.match(JSON.stringify(host.render()), /Offline/);
  host.send(view(readings, 2));
  assert.equal(host.cards().length, 0);
  host.render().children[0].children[0].props.onPress();
  assert.equal(host.cards().length, 3);
  assert.deepEqual(host.calls, [["quota", "view"], ["quota", "refresh"]]);
});

test("a pre-restart RPC response cannot overwrite the new service view", async () => {
  const host = await desktop();
  host.respond(() => {
    host.send(view({ ...readings, copilot: disconnected }, 1, "b"));
    return { ok: true, json: view(readings, 20, "a") };
  });
  await host.refresh();
  assert.deepEqual(host.cards().map(c => c.props.key), ["quota-card-cursor", "quota-card-openai"]);
});

test("Desktop switches languages instantly without another usage request", async () => {
  const data = { ...view(readings), zh: buildView(readings, now, 1, "a", false, "zh") };
  const host = await desktop(data);
  const body = () => JSON.stringify(host.render());
  assert.match(body(), /Resets in 2h/);
  host.setHost("zh-CN");
  assert.match(body(), /2 小时后重置/);
  host.language("en");
  assert.doesNotMatch(body(), /[\u4e00-\u9fff]/);
  host.setHost("zh");
  assert.match(body(), /Resets in 2h/);
  host.language("auto");
  assert.match(body(), /2 小时后重置/);
  host.setHost("de-DE");
  assert.match(body(), /Resets in 2h/);
  host.language("zh");
  assert.match(body(), /2 小时后重置/);
  assert.deepEqual(host.calls, [["quota", "view"]]);
});

test("every RPC view is JSON-safe even without a reset period", () => {
  for (const locale of ["en", "zh"]) {
    for (const data of [null, readings, { cursor: { switching: true } },
      { copilot: { error: "offline" } }, { openai: { disconnected: true } }]) {
      const output = buildView(data, now, 1, "demo", false, locale);
      assert.deepEqual(JSON.parse(JSON.stringify(output)), output);
    }
  }
});
