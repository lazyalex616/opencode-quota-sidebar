// Desktop part: the quota section in the left sidebar and the account dialog.
// It draws what the quota-sidebar server part publishes over the `quota` RPC and
// never reads quota or credentials itself.
const plugin = require("@opencode/plugin")
const ui = require("@opencode/ui")
const style = require("./style")
const accounts = require("./accounts")

// Clients call `view` this often so the server knows someone is watching.
const KEEPALIVE_S = 120

module.exports = plugin.defineWindow((ctx) => {
  const Server = ctx.GetService("Server")
  const Store = ctx.GetService("Store")
  const Dialog = ctx.GetService("Dialog")
  const Menu = ctx.GetService("Menu")
  const Toast = ctx.GetService("Toast")
  const System = ctx.GetService("System")
  const changed = ctx.CreateSignal()
  const open = Store.Value("open", true)
  const names = Store.Value("show-names", false)
  const App = ctx.GetService("App")
  const language = Store.Value("language", "auto")
  const locale = () => {
    const mode = language.Get()
    if (mode === "zh" || mode === "en") return mode
    return /^(?:zh|zht)(?:[-_.]|$)/i.test(App?.Locale?.() || "") ? "zh" : "en"
  }
  const tr = (zh, en) => locale() === "zh" ? zh : en
  const translated = (data, field) =>
    data && (data[field + tr("Zh", "En")] || data[field]) || ""
  const localizedList = raw => {
    const current = raw[locale()] || raw
    return {
      ...current,
      error: translated(current, "error"),
      notice: translated(current, "notice"),
      rows: (current.rows || []).map(row => ({ ...row, ...row[locale()] })),
    }
  }
  let rawView = null
  let failed = false
  const lists = {}
  let dialogProvider = null

  // The RPC answer wraps the method output; events carry it as their data.
  const unwrap = (value) => value && typeof value === "object" && "output" in value ? value.output : value
  const payload = (event) => {
    const data = event && event.data
    return data && data.boot ? data : data && data.data
  }
  // A restarted service starts its sequence again; a late answer must not undo a newer push.
  const acceptView = (next) => {
    if (!next || typeof next !== "object" || !next.boot) return
    if (rawView && rawView.boot === next.boot && next.seq < rawView.seq) return
    if (rawView && rawView.boot !== next.boot) {
      for (const key of Object.keys(lists)) delete lists[key]
      if (dialogProvider) Dialog.Close()
    }
    rawView = next
    failed = false
    changed.Fire()
  }
  const acceptList = (next) => {
    if (!next || !next.provider || !next.boot) return
    if (rawView && next.boot !== "local" && next.boot !== rawView.boot) return
    const old = lists[next.provider]
    if (old && old.boot === next.boot && next.version < old.version) return
    lists[next.provider] = next
    changed.Fire()
  }
  const call = async (method, input = {}) => {
    const res = await Server.RpcAsync("quota", method, input)
    if (!res.ok) throw new Error(res.error || tr("额度服务未就绪", "Quota service unavailable"))
    return unwrap(res.json) || {}
  }
  const loadView = async (method = "view") => {
    const before = rawView
    try {
      const next = await call(method)
      if (before !== rawView && rawView.boot !== next.boot) return
      acceptView(next)
    } catch {
      if (before !== rawView) return
      failed = true
      changed.Fire()
    }
  }
  const loadList = async (provider, force = false) => {
    try {
      const list = await call("accounts", { provider, force })
      if (list.ok === false) throw new Error()
      acceptList(list)
    } catch {
      acceptList({ boot: "local", version: Number.MAX_SAFE_INTEGER, provider, rows: [],
        errorZh: "读不了账号列表", errorEn: "Could not load accounts" })
    }
  }

  Server.OnEvent("rpc.quota.updated").Connect((event) => acceptView(payload(event)))
  Server.OnEvent("rpc.quota.accounts").Connect((event) => acceptList(payload(event)))
  Server.Connected.Connect((up) => { if (up) task.spawn(() => loadView()) })
  task.spawn(() => loadView())
  const keepalive = () => {
    task.delay(KEEPALIVE_S, () => {
      task.spawn(() => loadView())
      keepalive()
    })
  }
  keepalive()

  function showAccounts(provider) {
    dialogProvider = provider
    delete lists[provider]
    changed.Fire()
    Dialog.Open("accounts", { provider })
    task.spawn(() => loadList(provider))
  }

  async function select(row) {
    const provider = dialogProvider
    if (row.active) { Dialog.Close(); return }
    if (row.state === "paused") { Toast.Error(tr(`${row.name} 已暂停查询`, `Checks paused for ${row.name}`), tr("先在 ⋯ 菜单里恢复查询再切换", "Resume checks from the account menu first.")); return }
    const progress = Toast.Show({ title: tr(`正在切换到 ${row.name}`, `Switching to ${row.name}`), variant: "loading", persistent: true })
    let result
    try { result = await call("select", { provider, id: row.id }) }
    catch { result = { ok: false } }
    progress.Dismiss()
    if (!result.ok) { Toast.Error(tr("没有切换", "Account unchanged"), translated(result, "error") || tr("切换失败", "Could not switch accounts")); return }
    const notes = []
    if (result.unread) notes.push(tr("它的额度还没读到", "Quota is still loading."))
    notes.push(translated(result, "scopeNote") || tr("仅在本机生效", "This change applies only to this device."))
    Toast.Success(result.changed
      ? tr(`已切换到 ${result.name}`, `Switched to ${result.name}`)
      : tr(`已经在用 ${result.name}`, `Already using ${result.name}`), notes.join(tr("，", " ")))
    Dialog.Close()
  }

  async function edit(row, action) {
    const provider = dialogProvider
    let name
    if (action === "rename") {
      name = await Dialog.PromptAsync({ title: tr("改名", "Rename"), body: [row.name, row.secondaryLabel].filter(Boolean).join(" · "), initial: row.name, confirmLabel: tr("保存", "Save") })
      if (!name || !name.trim() || name.trim() === row.name) { showAccounts(provider); return }
    }
    let result
    try { result = await call("edit", { provider, id: row.id, action, name }) }
    catch { result = { ok: false } }
    if (result.ok) {
      Toast.Success(action === "rename"
        ? tr(`已改名为 ${result.name}`, `Renamed to ${result.name}`)
        : result.paused
          ? tr(`${result.name} 已暂停查询`, `Checks paused for ${result.name}`)
          : tr(`${result.name} 已恢复查询`, `Checks resumed for ${result.name}`))
    } else Toast.Error(tr("没有修改", "No changes made"), translated(result, "error") || tr("修改失败", "Could not update account"))
    if (!Dialog.IsOpen("accounts")) showAccounts(provider)
  }

  ctx.AddDialog({
    id: "accounts",
    title: "Copilot / Cursor",
    size: "normal",
    layer: "standard",
    radius: 12,
    hideScrollbar: true,
    render: (v, props) => {
      const provider = (props.data && props.data.provider) || dialogProvider
      const list = localizedList(lists[provider] || { provider, rows: [], loading: true, version: 0 })
      const minute = Math.floor(System.Now() / 60000)
      return v.Memo("quota-accounts", `${provider}:${changed.Version()}:${minute}`, () => accounts.render(list, {
        tr,
        now: () => System.Now(),
        busy: list.busy,
        Menu,
        select,
        edit,
        refresh: () => task.spawn(() => loadList(provider, true)),
      }))
    },
    onDismiss: () => { dialogProvider = null },
  })

  // Desktop command labels are strings. Re-register only on a language change.
  let commands = []
  let commandLocale
  function registerCommands() {
    if (commandLocale === locale()) return
    commandLocale = locale()
    for (const cmd of commands) cmd?.Withdraw()
    const group = tr("额度", "Quota")
    const command = (id, title, name, run) => ctx.AddCommand({ id, title, group, slash: { name }, run })
    commands = [
      command("refresh", tr("刷新额度", "Refresh quota"), "quota", () => task.spawn(() => loadView("refresh"))),
      command("copilot", tr("Copilot 账号与额度", "Copilot accounts and quota"), "quota-copilot", () => showAccounts("copilot")),
      command("cursor", tr("Cursor 账号与额度", "Cursor accounts and quota"), "quota-cursor", () => showAccounts("cursor")),
      command("names", tr("显示或隐藏额度账号名", "Toggle account names"), "quota-names", () => names.Set(!names.Get())),
      ctx.AddCommand({
        id: "language",
        title: tr("切换额度面板语言", "Change quota language"),
        group,
        slash: { name: "quota-language", arguments: true },
        run: input => {
          const current = language.Get()
          const requested = typeof input === "string" ? input.trim().toLowerCase() : ""
          const next = requested || (current === "en" ? "zh" : current === "zh" ? "auto" : "en")
          if (!["auto", "zh", "en"].includes(next)) {
            Toast.Error(tr("请选择语言", "Choose a language"), "/quota-language en | zh | auto")
            return
          }
          language.Set(next)
          updateLanguage()
          Toast.Success(next === "auto" ? tr("额度面板跟随系统语言", "Quota language set to automatic")
            : tr("额度面板语言已切换为中文", "Quota language set to English"))
        },
      }),
    ]
  }
  function updateLanguage() {
    registerCommands()
    changed.Fire()
  }
  language.Changed?.Connect(updateLanguage)
  App?.LocaleChanged?.Connect(updateLanguage)
  registerCommands()

  const meter = (m, compact) => ui.col({ w: "full", gap: 5 }, [
    ui.row({ w: "full", gap: 6, align: "center" }, [
      ui.text(m.label, compact ? style.LINE : style.TITLE, { grow: 1, shrink: true, minW: 0 }),
      ui.text(m.percentText, style.FIGURE, { color: style.ink(m.tone) }),
    ]),
    style.track(m.percent, m.tone),
    ui.row({ w: "full", gap: 6 }, [
      ui.text(m.amount || m.resetHint, style.FAINT, { grow: 1, shrink: true, minW: 0 }),
      m.amount && m.resetHint ? ui.text(m.resetHint, style.FAINT) : null,
    ].filter(Boolean)),
  ])

  function card(c, showNames) {
    const lines = []
    if (c.status === "ready" && c.meters.length === 1) {
      const m = c.meters[0]
      const label = m.label && m.label !== c.title ? `${c.title} · ${m.label}` : c.title
      lines.push(meter({ ...m, label }, false))
    } else {
      lines.push(ui.text(c.title, style.TITLE))
      if (c.status === "ready") lines.push(...c.meters.map((m) => meter(m, true)))
      else lines.push(ui.text(c.message, style.LINE, { color: c.status === "error" ? "status-danger" : "text-muted" }))
    }
    if (showNames && c.name) lines.push(ui.text(c.name, style.FAINT))
    if (c.stale) lines.push(ui.text(c.stale, style.FAINT, { color: "status-warning" }))
    if (c.warning) lines.push(ui.text(c.warning, style.FAINT, { color: "status-warning" }))
    else if (c.expiry && c.expiry.warn) lines.push(ui.text(c.expiry.text, style.FAINT, { color: "status-warning" }))
    const frame = { key: `quota-card-${c.key}`, w: "full", px: 10, py: 9, gap: 6, radius: 8, fill: "surface-1" }
    if (!c.accounts) return ui.col(frame, lines)
    return ui.col(frame, {
      role: "button",
      label: tr(`${c.title} 账号`, `${c.title} accounts`),
      help: tr(`查看全部 ${c.title} 账号并切换`, `View and switch ${c.title} accounts`),
      hover: "surface-hover",
      press: "surface-press",
      hoverTransition: "instant",
      cursor: "pointer",
      onPress: () => showAccounts(c.key),
    }, lines)
  }

  function header(isOpen, view) {
    const tail = failed || !view
      ? ui.text(failed ? tr("离线", "Offline") : tr("读取中", "Loading…"), style.FAINT)
      : isOpen
        ? ui.text(view.clock.slice(-5), style.FAINT, { tabular: true })
        : ui.rich(view.summary.map((p) => ({ text: p.text, color: style.ink(p.tone) })), style.FAINT, { tabular: true })
    const refreshing = Boolean(view && view.refreshing && !failed)
    return ui.row({ key: "quota-header", w: "full", gap: 4, align: "center" }, [
      ui.row({
        key: "quota-toggle", grow: 1, shrink: true, minW: 0, gap: 6, py: 3, px: 4, radius: 6, align: "center",
        role: "button", label: isOpen ? tr("收起额度", "Collapse quota") : tr("展开额度", "Expand quota"),
        hover: "surface-hover", press: "surface-press", hoverTransition: "instant", cursor: "pointer",
        onPress: () => open.Set(!open.Get()),
      }, [
        ui.icon(isOpen ? "chevron-down" : "chevron-right", { size: 12, color: "icon-weak" }),
        ui.text(tr("额度", "Quota left"), style.TITLE),
        ui.box({ grow: 1, shrink: true, minW: 0 }, [tail]),
      ]),
      ui.row({
        key: "quota-refresh", pad: 4, radius: 6, role: "button", label: tr("刷新额度", "Refresh quota"), help: tr("刷新额度", "Refresh quota"),
        hover: "surface-hover", press: "surface-press", hoverTransition: "instant", cursor: "pointer",
        disabled: refreshing,
        onPress: () => task.spawn(() => loadView("refresh")),
      }, [ui.icon("refresh", { size: 13, color: "icon-weak", spin: refreshing })]),
    ])
  }

  ctx.AddSlot({
    id: "quota",
    at: "sidebar.section",
    render: (v) => {
      const isOpen = open.Get() !== false
      const showNames = names.Get() === true
      return v.Memo("quota", `${changed.Version()}:${open.Version()}:${names.Version()}`, () => {
        const view = rawView?.[locale()] || rawView
        const body = [header(isOpen, view)]
        if (isOpen) {
          if (failed) body.push(ui.text(tr("额度服务未就绪", "Quota service unavailable"), style.LINE, { px: 4, color: "status-warning" }))
          else if (!view || view.status === "loading") body.push(ui.row({ px: 4, gap: 8, align: "center" }, [ui.loader({ size: 12 }), ui.text(tr("读取中", "Loading…"), style.LINE)]))
          else if (view.status === "error") body.push(ui.text(view.error, style.LINE, { px: 4, color: "status-danger" }))
          else if (view.status === "empty") body.push(ui.text(view.message, style.LINE, { px: 4 }))
          if (view?.status === "ready") body.push(...view.providers.map((c) => card(c, showNames)))
        }
        return ui.col({ key: "quota-section", w: "full", px: 8, py: 6, gap: 6 }, body)
      })
    },
  })
})
