// The account dialog: every Copilot or Cursor account with its live quota, the one
// in use marked, and a click to switch. Pause, resume and rename sit in each row's menu.
const ui = require("@opencode/ui")
const style = require("./style")

// A frame, not a row: only frames take a right click. Nothing pressable sits inside
// it, so a click can never both open a menu and switch the account.
const ROW = Object.freeze({
  direction: "row", w: "full", minH: 52, px: 12, py: 8, gap: 12, radius: 8, align: "center",
  hover: "surface-hover", press: "surface-press", hoverTransition: "instant",
})

function ageText(at, now, tr) {
  const minutes = Math.floor((now - at) / 60000)
  if (!Number.isFinite(minutes) || minutes < 1) return tr("刚刚", "just now")
  if (minutes < 60) return tr(`${minutes} 分钟前`, `${minutes}m ago`)
  return minutes < 1440
    ? tr(`${Math.floor(minutes / 60)} 小时前`, `${Math.floor(minutes / 60)}h ago`)
    : tr(`${Math.floor(minutes / 1440)} 天前`, `${Math.floor(minutes / 1440)}d ago`)
}

function status(list, now, tr) {
  if (list.error) return { text: list.error, tone: "danger" }
  if (list.busy) return { text: tr("正在切换账号……", "Switching accounts…"), tone: "muted" }
  if (list.loading) {
    const progress = `已查询 ${list.done || 0}/${list.total || 0}`
    const age = list.cachedSince && ageText(list.cachedSince, now, tr)
    const cached = age ? tr(`，先显示 ${age}的缓存`, ` · cached ${age}`) : ""
    return { text: tr(progress, `Checking ${list.done || 0}/${list.total || 0}`) + cached, tone: "muted" }
  }
  if (list.readAt) {
    const age = ageText(list.readAt, now, tr)
    return { text: tr(`${age}查询`, `Updated ${age}`), tone: "muted" }
  }
  return { text: "", tone: "muted" }
}

function row(r, env) {
  const tr = env.tr
  const loading = r.state === "loading"
  const dim = r.state === "paused" || (loading && !r.cached)
  const name = [ui.text(r.name, style.TITLE, { shrink: true, minW: 0 })]
  if (r.secondaryLabel) name.push(ui.text(r.secondaryLabel, style.FAINT, { mono: true }))
  if (r.active) name.push(style.badge(tr("使用中", "Active"), "accent"))
  if (r.local) name.push(style.badge(tr("仅本机", "Local"), "subtle"))
  const meta = [r.amount, r.reset].filter(Boolean).join(" · ")
  const sub = r.detail ? ui.text(r.detail, style.LINE, { color: r.state === "paused" ? "text-muted" : "status-danger" })
    : ui.text(meta || (loading ? tr("查询中", "Checking…") : ""), style.LINE)

  const figure = loading && !r.cached
    ? ui.loader({ size: 14 })
    : ui.text(r.percentText, style.BIG, { color: r.cached ? "text-weak" : style.ink(r.tone) })
  const right = ui.col({ w: 96, gap: 6, align: "end" }, [
    figure,
    r.state === "ready" || r.cached ? style.track(r.percent, r.cached ? "muted" : r.tone, 3) : ui.box({ h: 3 }),
  ])

  const props = {
    key: `quota-account-${r.id}`,
    role: "button",
    label: `${r.name} ${r.percentText}`,
    selected: r.active,
    opacity: dim ? 0.55 : null,
    disabled: Boolean(env.busy),
    onPress: () => env.select(r),
  }
  if (r.editable) {
    props.onContextMenu = async (event) => {
      const picked = await env.Menu.OpenAsync({
        x: event.x, y: event.y, label: r.name,
        items: [
          { kind: "group", title: [r.name, r.secondaryLabel].filter(Boolean).join(" · ") },
          { id: "rename", title: tr("改名", "Rename"), icon: "edit" },
          r.paused ? { id: "resume", title: tr("恢复查询", "Resume checks") } : { id: "pause", title: tr("暂停查询", "Pause checks"), enabled: !r.active },
        ],
      })
      if (picked) env.edit(r, picked)
    }
  }

  return ui.frame(ROW, props, [
    ui.col({ grow: 1, shrink: true, minW: 0, gap: 4 }, [
      ui.row({ gap: 6, align: "center", minW: 0 }, name),
      sub,
    ]),
    right,
  ])
}

/** The dialog body. `list` is the server's snapshot for one provider. */
function render(list, env) {
  const now = env.now()
  const tr = env.tr
  const line = status(list, now, tr)
  const rows = (list.rows || []).map((r) => row(r, env))
  const body = rows.length
    ? ui.col({ w: "full", gap: 2, px: 8, maxH: 460, scrollY: true }, rows)
    : ui.col({ w: "full", px: 16, py: 24, align: "center" }, [
      list.loading || !list.version ? ui.loader({ size: 16 }) : ui.text(list.error || tr("没有可显示的账号", "No accounts to show"), style.LINE),
    ])
  const footer = [
    ui.text(line.text, style.LINE, { color: line.tone === "danger" ? "status-danger" : "text-muted", grow: 1, shrink: true, minW: 0 }),
    ui.button({
      key: "quota-accounts-refresh", text: tr("重新查询", "Refresh"), icon: "refresh", variant: "ghost-muted", size: "small",
      loading: Boolean(list.loading), disabled: Boolean(list.loading || list.busy), onPress: env.refresh,
    }),
  ]
  const children = [
    ui.dialogHeader({ title: list.provider === "copilot" ? tr("Copilot 账号", "Copilot accounts") : tr("Cursor 账号", "Cursor accounts"),
      description: (list.rows || []).some(r => r.editable)
        ? tr("点账号切换，右键可暂停或改名", "Select an account to switch. Right-click to pause or rename.")
        : tr("点账号切换", "Select an account to switch."),
      wrapTitle: false }),
  ]
  if (list.notice) children.push(ui.text(list.notice, style.LINE, { px: 16, wrap: true, noWrap: false }))
  children.push(body)
  children.push(ui.row({ key: "quota-accounts-footer", w: "full", px: 16, py: 12, gap: 8, align: "center" }, footer))
  return ui.col({ key: "quota-accounts", w: "full", gap: 8, fill: "bg-base" }, children)
}

module.exports = { render }
