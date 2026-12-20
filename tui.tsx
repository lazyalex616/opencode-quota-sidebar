// Terminal part: the quota section in the session sidebar, written like OpenCode's
// own sidebar sections (packages/tui/src/feature-plugins/sidebar/mcp.tsx), and the
// account lists in OpenCode's own select dialog. It draws what the server part
// publishes over the `quota` RPC and never reads quota or credentials itself.
// The host compiles this TSX with its Solid transform; nothing is built here.
import { Plugin } from "@opencode/plugin/tui"
import { createMemo, createSignal, For, Index, Show } from "solid-js"
import { QUOTA_RPC } from "./rpc.js"

/** Bar cells, inside the sidebar's 42 columns and its padding. */
const BAR_WIDTH = 36
// Clients call `view` this often so the server knows someone is watching.
const KEEPALIVE_MS = 120_000
function terminalLanguage() {
  let system = ""
  try { system = Intl.DateTimeFormat().resolvedOptions().locale } catch {}
  for (const locale of [process.env.LC_ALL, process.env.LC_MESSAGES, process.env.LANG, system]) {
    if (!locale || /^(?:C|POSIX)(?:[.@]|$)/i.test(locale)) continue
    return /^zh(?:[-_.@]|$)/i.test(locale) ? "zh" : "en"
  }
  return "en"
}

export default Plugin.define({
  id: "quota-sidebar",
  setup(ctx) {
    const [settings, updateSettings] = ctx.storage.store("quota-sidebar", { initial: { open: true, showNames: false, language: "auto" } })
    const open = () => settings.open !== false
    const showNames = () => settings.showNames === true
    const automatic = terminalLanguage()
    const locale = () => settings.language === "en" || settings.language === "zh" ? settings.language : automatic
    const tr = (zh: string, en: string) => locale() === "zh" ? zh : en
    const translated = (data: any, field: string) =>
      data && (data[field + tr("Zh", "En")] || data[field]) || ""
    const [snapshot, setView] = createSignal<any>(null)
    const view = createMemo(() => snapshot()?.[locale()] || snapshot())
    const [failed, setFailed] = createSignal(false)
    const [rawLists, setLists] = createSignal<Record<string, any>>({})
    const listOf = (provider: string) => {
      const raw = rawLists()[provider]
      return raw?.[locale()] || raw
    }
    const quota = ctx.client.rpc(QUOTA_RPC)

    const muted = () => ctx.theme.text.muted
    const base = () => ctx.theme.text.base
    const ink = (tone?: string) => {
      const text = ctx.theme.text
      if (tone === "danger") return text.feedback.error.base
      if (tone === "warning") return text.feedback.warning.base
      if (tone === "normal") return text.feedback.success.base
      return text.muted
    }
    const toast = (message: string, variant: "info" | "success" | "warning" | "error" = "info", title?: string) =>
      ctx.ui.toast.show({ title, message, variant })

    // A restarted service starts its sequence again; a late answer must not undo a newer push.
    const acceptView = (next: any) => {
      if (!next?.boot) return
      if (snapshot()?.boot === next.boot && snapshot().seq > next.seq) return
      if (snapshot() && snapshot().boot !== next.boot) setLists({})
      setFailed(false)
      setView(next)
    }
    const acceptList = (next: any) => {
      if (!next?.provider || !next.boot || (snapshot()?.boot && snapshot().boot !== next.boot)) return
      setLists((all) => {
        const old = all[next.provider]
        if (old && old.boot === next.boot && next.version < old.version) return all
        return { ...all, [next.provider]: next }
      })
    }
    const loadView = async (method: "view" | "refresh") => {
      const before = snapshot()
      try {
        const next: any = await quota[method]({})
        if (before !== snapshot() && snapshot()?.boot !== next.boot) return
        acceptView(next)
      } catch {
        if (before === snapshot()) setFailed(true)
      }
    }

    const stopView = quota.events.on("updated", (event: any) => acceptView(event.data))
    const stopLists = quota.events.on("accounts", (event: any) => acceptList(event.data))
    void loadView("view")
    const keepalive = setInterval(() => void loadView("view"), KEEPALIVE_MS)

    // ── Account lists ───────────────────────────────────────────────
    const rowOf = (provider: string, id: string) => {
      const row = listOf(provider)?.rows?.find((r: any) => r.id === id)
      return row && { ...row, ...row[locale()] }
    }

    // The select dialog copies its options once, so each footer is a function the
    // row renders reactively: numbers fill in while the dialog stays open.
    const footer = (provider: string, id: string) => () => {
      const r = rowOf(provider, id)
      if (!r) return ""
      if (r.state === "paused") return <span style={{ fg: muted() }}>{tr("暂停查询", "Paused")}</span>
      if (r.state === "loading" && !r.cached) return <span style={{ fg: muted() }}>{tr("查询中…", "Loading…")}</span>
      if (r.state === "error") return <span style={{ fg: ink("danger") }}>{r.detail || tr("读取失败", "Unavailable")}</span>
      return [
        r.amount ? <span style={{ fg: muted() }}>{`${r.amount}  `}</span> : null,
        <span style={{ fg: r.cached ? muted() : ink(r.tone) }}>{r.percentText}</span>,
      ]
    }

    function present(provider: string) {
      const list = listOf(provider)
      if (!list) return
      if (list.error && !list.rows?.length) { toast(translated(list, "error"), "error"); return }
      const rows: any[] = [...list.rows].sort((a, b) => Number(Boolean(b.active)) - Number(Boolean(a.active)))
      const actions: any[] = [
        { bind: "ctrl+r", title: tr("重新查询", "Refresh"), selection: "none", onTrigger: () => void reload(provider) },
      ]
      if (provider === "copilot") {
        actions.push({ bind: "ctrl+t", title: tr("暂停/恢复", "Pause or resume"), onTrigger: (id: string) => void editRow(provider, id) })
        actions.push({ bind: "ctrl+e", title: tr("改名", "Rename"), onTrigger: (id: string) => void editRow(provider, id, "rename") })
      }
      const picked = ctx.ui.dialog.select<string>({
        title: provider === "copilot" ? tr("Copilot 账号", "Copilot accounts") : tr("Cursor 账号", "Cursor accounts"),
        placeholder: tr("搜索账号 · 回车或点击切换", "Search accounts · Enter or click to switch"),
        current: rows.find((r) => r.active)?.id,
        options: rows.map((r) => ({
          title: r.name,
          value: r.id,
          description: [r.secondaryLabel, r.local ? tr("仅本机", "Local") : ""].filter(Boolean).join(" · "),
          searchText: r.secondaryLabel,
          category: r.active ? tr("使用中", "Active") : r.state === "paused" ? tr("已暂停查询", "Paused") : tr("其他账号", "Other accounts"),
          footer: footer(provider, r.id),
          searchFooter: footer(provider, r.id),
        })) as any,
        actions,
      })
      ctx.ui.dialog.set({ size: "large" })
      void picked.then((id) => { if (id !== undefined) void select(provider, id) })
    }

    async function showAccounts(provider: string) {
      try {
        const list: any = await quota.accounts({ provider })
        if (snapshot()?.boot && list.boot && list.boot !== snapshot().boot) return
        if (list.ok === false) { toast(translated(list, "error") || tr("无法查询", "Could not load accounts"), "error"); return }
        acceptList(list)
        present(provider)
      } catch {
        toast(tr("读不了账号列表", "Could not load accounts"), "error")
      }
    }

    async function reload(provider: string) {
      try { acceptList(await quota.accounts({ provider, force: true })) }
      catch { toast(tr("额度服务未就绪", "Quota service unavailable"), "error") }
    }

    async function select(provider: string, id: string) {
      const row = rowOf(provider, id)
      if (!row || row.active) return
      if (row.state === "paused") { toast(tr(`${row.name} 已暂停查询，先在列表里按 ctrl+t 恢复`, `Checks paused for ${row.name}. Press Ctrl+T to resume.`), "warning"); return }
      toast(tr(`正在切换到 ${row.name}`, `Switching to ${row.name}`))
      let result: any
      try { result = await quota.select({ provider, id }) } catch { result = { ok: false } }
      if (!result.ok) { toast(translated(result, "error") || tr("切换失败", "Could not switch accounts"), "error", tr("没有切换", "Account unchanged")); return }
      const notes: string[] = []
      if (result.unread) notes.push(tr("它的额度还没读到", "Quota is still loading."))
      notes.push(translated(result, "scopeNote") || tr("仅在本机生效", "This change applies only to this device."))
      toast(notes.join(tr("，", " ")), "success", result.changed
        ? tr(`已切换到 ${result.name}`, `Switched to ${result.name}`)
        : tr(`已经在用 ${result.name}`, `Already using ${result.name}`))
    }

    async function editRow(provider: string, id: string, action?: "rename") {
      const row = rowOf(provider, id)
      if (!row) return
      if (!row.editable) { toast(tr("这个账号不能暂停或改名", "This account cannot be paused or renamed."), "warning"); return }
      const kind = action ?? (row.paused ? "resume" : "pause")
      let name: string | undefined
      if (kind === "rename") {
        name = await ctx.ui.dialog.prompt({ title: tr("改名", "Rename"), description: [row.name, row.secondaryLabel].filter(Boolean).join(" · "), value: row.name })
        if (!name?.trim() || name.trim() === row.name) { void showAccounts(provider); return }
      }
      let result: any
      try { result = await quota.edit({ provider, id, action: kind, name }) } catch { result = { ok: false } }
      if (result.ok) toast(kind === "rename"
        ? tr(`已改名为 ${result.name}`, `Renamed to ${result.name}`)
        : result.paused
          ? tr(`${result.name} 已暂停查询`, `Checks paused for ${result.name}`)
          : tr(`${result.name} 已恢复查询`, `Checks resumed for ${result.name}`), "success")
      else toast(translated(result, "error") || tr("修改失败", "Could not update account"), "error", tr("没有修改", "No changes made"))
      if (kind === "rename") void showAccounts(provider)
    }

    // ── Sidebar section ─────────────────────────────────────────────
    function Bar(props: { percent: number; tone: string }) {
      const filled = () => Math.max(0, Math.min(BAR_WIDTH, Math.round(props.percent / 100 * BAR_WIDTH)))
      return (
        <text wrapMode="none">
          <span style={{ fg: ink(props.tone) }}>{"━".repeat(filled())}</span>
          <span style={{ fg: muted() }}>{"─".repeat(BAR_WIDTH - filled())}</span>
        </text>
      )
    }

    function Meter(props: { meter: any }) {
      const m = () => props.meter
      return (
        <box>
          <box flexDirection="row" gap={1}>
            <text fg={base()} wrapMode="none" truncate flexGrow={1} flexShrink={1} minWidth={0}><b>{m().terminalTitle || m().title}</b></text>
            <text fg={ink(m().tone)} wrapMode="none" flexShrink={0}>{m().percentText}</text>
          </box>
          <Bar percent={m().percent} tone={m().tone} />
          <Show when={m().amount}><text fg={muted()} wrapMode="none" truncate>{m().amount}</text></Show>
        </box>
      )
    }

    function Card(props: { card: any }) {
      const c = () => props.card
      return (
        // Release, not press, like OpenCode's own sidebar rows: a dialog opened on
        // press would take the release itself, and a release on a row selects it.
        <box onMouseUp={() => { if (c().accounts) void showAccounts(c().key) }}>
          <Show
            when={c().status === "ready"}
            fallback={
              <>
                <text fg={base()} wrapMode="none" truncate><b>{c().title}</b></text>
                <text fg={c().status === "error" ? ink("danger") : muted()} wrapMode="none" truncate>{c().message}</text>
              </>
            }
          >
            <Index each={c().meters}>{(m) => <Meter meter={m()} />}</Index>
          </Show>
          <Show when={showNames() && c().name}><text fg={muted()} wrapMode="none" truncate>{c().name}</text></Show>
          <Show when={c().expiry}>
            <text fg={c().expiry.warn ? ink("warning") : muted()} wrapMode="none" truncate>{c().expiry.text}</text>
          </Show>
          <Show when={c().stale}><text fg={ink("warning")} wrapMode="none" truncate>{c().stale}</text></Show>
          <Show when={c().warning}><text fg={ink("warning")} wrapMode="none" truncate>{c().warning}</text></Show>
        </box>
      )
    }

    function Section() {
      const providers = () => (view()?.status === "ready" ? view().providers : [])
      return (
        <box gap={1}>
          <box
            flexDirection="row"
            gap={1}
            onMouseDown={() => {
              void updateSettings((draft: any) => { draft.open = draft.open === false })
                .catch((error: unknown) => console.error("quota-sidebar: could not save open state", error))
            }}
          >
            <text fg={base()}>{open() ? "▼" : "▶"}</text>
            <text fg={base()} wrapMode="none" truncate>
              <b>{tr("额度", "Quota left")}</b>
              <Show
                when={view() && !failed()}
                fallback={<span style={{ fg: failed() ? ink("warning") : muted() }}>{` · ${failed() ? tr("离线", "Offline") : tr("读取中", "Loading…")}`}</span>}
              >
                <Show
                  when={open()}
                  fallback={<For each={view().summary}>{(p: any) => <span style={{ fg: ink(p.tone) }}>{p.text}</span>}</For>}
                >
                  <span style={{ fg: muted() }}>{` · ${view().clock.slice(-5)}${view().refreshing ? tr(" · 刷新中", " · Refreshing") : ""}`}</span>
                </Show>
              </Show>
            </text>
          </box>
          <Show when={open()}>
            <Show when={failed()}>
              <text fg={ink("warning")}>{tr("服务未就绪", "Quota service unavailable")}</text>
            </Show>
            <Show when={!failed() && view()?.status === "error"}>
              <text fg={ink("danger")} wrapMode="none" truncate>{view().error}</text>
            </Show>
            <Show when={!failed() && view()?.status === "empty"}>
              <text fg={muted()}>{view().message}</text>
            </Show>
            <Show when={!failed() && (!view() || view().status === "loading")}>
              <text fg={muted()}>{tr("读取中", "Loading…")}</text>
            </Show>
            <Index each={providers()}>{(card) => <Card card={card()} />}</Index>
          </Show>
        </box>
      )
    }

    const disposeSlot = ctx.ui.slot({ append: "sidebar.content", render: () => <Section /> })

    ctx.keymap.layer(() => ({
      commands: [{
        id: "quota-sidebar.language",
        title: tr("切换额度面板语言", "Change quota language"),
        group: tr("额度", "Quota"),
        palette: true,
        slash: { name: "quota-language", arguments: true },
        run: (input?: string) => {
          const requested = typeof input === "string" ? input.trim().toLowerCase() : ""
          const next = requested || (settings.language === "en" ? "zh" : settings.language === "zh" ? "auto" : "en")
          if (!["en", "zh", "auto"].includes(next)) {
            toast("/quota-language en | zh | auto", "warning")
            return
          }
          void updateSettings((draft: any) => { draft.language = next })
            .then(() => toast(next === "auto" ? tr("额度面板跟随系统语言", "Quota language set to automatic")
              : tr("额度面板语言已切换为中文", "Quota language set to English"), "success"))
            .catch(() => toast(tr("无法保存语言设置", "Could not save language"), "error"))
        },
      }, {
        id: "quota-sidebar.refresh",
        title: tr("刷新额度", "Refresh quota"),
        group: tr("额度", "Quota"),
        palette: true,
        slash: { name: "quota" },
        run: () => { void loadView("refresh") },
      }, {
        id: "quota-sidebar.copilot",
        title: tr("Copilot 账号与额度", "Copilot accounts and quota"),
        group: tr("额度", "Quota"),
        palette: true,
        slash: { name: "quota-copilot" },
        run: () => { void showAccounts("copilot") },
      }, {
        id: "quota-sidebar.cursor",
        title: tr("Cursor 账号与额度", "Cursor accounts and quota"),
        group: tr("额度", "Quota"),
        palette: true,
        slash: { name: "quota-cursor" },
        run: () => { void showAccounts("cursor") },
      }, {
        id: "quota-sidebar.names",
        title: showNames() ? tr("隐藏额度账号名", "Hide account names") : tr("显示额度账号名", "Show account names"),
        group: tr("额度", "Quota"),
        palette: true,
        slash: { name: "quota-names" },
        run: () => {
          void updateSettings((draft: any) => { draft.showNames = draft.showNames !== true })
            .catch((error: unknown) => console.error("quota-sidebar: could not save name setting", error))
        },
      }],
    }))

    return () => {
      clearInterval(keepalive)
      stopView()
      stopLists()
      disposeSlot()
    }
  },
})
