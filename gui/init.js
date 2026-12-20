// OpenCode Desktop supplies these modules and scopes tasks to the window.
const plugin = require("@opencode/plugin")
const ui = require("@opencode/ui")
const style = require("./style")

const KEEPALIVE_S = 120
const serviceError = "Quota service unavailable"
const button = {
  role: "button", hover: "surface-hover", press: "surface-press",
  hoverTransition: "instant", cursor: "pointer", radius: 6,
}

function meter(m, label, compact) {
  return ui.col({ w: "full", gap: 5 }, [
    ui.row({ w: "full", gap: 6, align: "center" }, [
      ui.text(label, compact ? style.line : style.title, { grow: 1, shrink: true, minW: 0 }),
      ui.text(m.percentText, style.figure, { color: style.ink(m.tone) }),
    ]),
    style.track(m.percent, m.tone),
    ui.row({ w: "full", gap: 6 }, [
      ui.text(m.amount || m.resetHint, style.faint, { grow: 1, shrink: true, minW: 0 }),
      m.amount && m.resetHint ? ui.text(m.resetHint, style.faint) : null,
    ].filter(Boolean)),
  ])
}

function card(c) {
  const lines = []
  if (c.status === "ready" && c.meters.length === 1) {
    const m = c.meters[0]
    const label = m.label !== c.title ? `${c.title} · ${m.label}` : c.title
    lines.push(meter(m, label, false))
  } else {
    lines.push(ui.text(c.title, style.title))
    if (c.status === "ready") lines.push(...c.meters.map(m => meter(m, m.label, true)))
    else lines.push(ui.text(c.message, style.line, { color: c.status === "error" ? "status-danger" : "text-muted" }))
  }
  if (c.stale) lines.push(ui.text(c.stale, style.faint, { color: "status-warning" }))
  return ui.col({ key: `quota-card-${c.key}`, w: "full", px: 10, py: 9, gap: 6, radius: 8, fill: "surface-1" }, lines)
}

module.exports = plugin.defineWindow(ctx => {
  const Server = ctx.GetService("Server")
  const open = ctx.GetService("Store").Value("open", true)
  const changed = ctx.CreateSignal()
  let view = null
  let failed = false

  function accept(next) {
    if (!next || !next.boot) return
    if (view && view.boot === next.boot && next.seq < view.seq) return
    view = next
    failed = false
    changed.Fire()
  }

  async function load(method = "view") {
    const before = view
    try {
      const res = await Server.RpcAsync("quota", method, {})
      if (!res.ok || !res.json) throw new Error(serviceError)
      const next = res.json.output || res.json
      // An event from a restarted server can arrive before an older RPC reply.
      if (before !== view && view.boot !== next.boot) return
      accept(next)
    } catch {
      if (before !== view) return
      failed = true
      changed.Fire()
    }
  }

  const refresh = () => task.spawn(() => load("refresh"))
  Server.OnEvent("rpc.quota.updated").Connect(event => {
    const data = event && event.data
    accept(data && data.boot ? data : data && data.data)
  })
  Server.Connected.Connect(up => { if (up) task.spawn(() => load()) })
  task.spawn(() => load())
  function keepalive() {
    task.delay(KEEPALIVE_S, () => {
      task.spawn(() => load())
      keepalive()
    })
  }
  keepalive()
  ctx.AddCommand({ id: "refresh", title: "Refresh quota", group: "Quota", slash: { name: "quota" }, run: refresh })

  function header(isOpen) {
    const tail = failed || !view
      ? ui.text(failed ? "Offline" : "Loading…", style.faint, { color: failed ? "status-warning" : "text-faint" })
      : isOpen
        ? ui.text(view.clock, style.faint, { tabular: true })
        : ui.rich(view.summary.map(p => ({ text: p.text, color: style.ink(p.tone) })), style.faint, { tabular: true })
    const busy = Boolean(view && view.refreshing && !failed)
    return ui.row({ key: "quota-header", w: "full", gap: 4, align: "center" }, [
      ui.row({
        ...button,
        key: "quota-toggle", grow: 1, shrink: true, minW: 0, gap: 6, py: 3, px: 4, align: "center",
        label: isOpen ? "Collapse quota" : "Expand quota",
        onPress: () => open.Set(!open.Get()),
      }, [
        ui.icon(isOpen ? "chevron-down" : "chevron-right", { size: 12, color: "icon-weak" }),
        ui.text("Quota left", style.title),
        ui.box({ grow: 1, shrink: true, minW: 0 }, [tail]),
      ]),
      ui.row({
        ...button,
        key: "quota-refresh", pad: 4, label: "Refresh quota", help: "Refresh quota",
        disabled: busy, onPress: refresh,
      }, [ui.icon("refresh", { size: 13, color: "icon-weak", spin: busy })]),
    ])
  }

  ctx.AddSlot({
    id: "quota",
    at: "sidebar.section",
    render: v => {
      const isOpen = open.Get() !== false
      return v.Memo("quota", `${changed.Version()}:${open.Version()}`, () => {
        const body = [header(isOpen)]
        if (isOpen) {
          if (failed) body.push(ui.text(serviceError, style.line, { px: 4, color: "status-warning" }))
          else if (!view || view.status === "loading") {
            body.push(ui.row({ px: 4, gap: 8, align: "center" }, [ui.loader({ size: 12 }), ui.text("Loading…", style.line)]))
          } else if (view.status === "error") body.push(ui.text(view.error, style.line, { px: 4, color: "status-danger" }))
          else if (view.status === "empty") body.push(ui.text(view.message, style.line, { px: 4 }))
          if (view && view.status === "ready") body.push(...view.providers.map(card))
        }
        return ui.col({ key: "quota-section", w: "full", px: 8, py: 6, gap: 6 }, body)
      })
    },
  })
})
