// The OpenCode TUI compiles the Solid components in this entry point.
import { Plugin } from "@opencode/plugin/tui"
import { createSignal, For, Index, Show } from "solid-js"
import { QUOTA_RPC } from "./rpc.js"

const BAR_WIDTH = 36
const KEEPALIVE_MS = 120_000

type Meter = {
  title: string
  percent: number | null
  percentText: string
  tone: string
  amount: string
}
type Card = {
  title: string
  status: "loading" | "error" | "ready"
  message?: string
  meters?: Meter[]
  stale?: string
}
type View = {
  boot: string
  seq: number
  clock: string
  refreshing: boolean
  status: "loading" | "ready" | "error" | "empty"
  error?: string
  message?: string
  summary: { text: string; tone: string }[]
  providers: Card[]
}

export default Plugin.define({
  id: "quota-sidebar",
  setup(ctx) {
    const [settings, updateSettings] = ctx.storage.store("quota-sidebar", { initial: { open: true } })
    const open = () => settings.open !== false
    const [view, setView] = createSignal<View>()
    const [failed, setFailed] = createSignal(false)
    const quota = ctx.client.rpc(QUOTA_RPC)

    const muted = () => ctx.theme.text.muted
    const base = () => ctx.theme.text.base
    const ink = (tone: string) => {
      const text = ctx.theme.text
      if (tone === "danger") return text.feedback.error.base
      if (tone === "warning") return text.feedback.warning.base
      if (tone === "normal") return text.feedback.success.base
      return text.muted
    }

    function accept(next: View) {
      if (!next?.boot) return
      const current = view()
      if (current && current.boot === next.boot && next.seq < current.seq) return
      setView(next)
      setFailed(false)
    }
    async function load(method: "view" | "refresh") {
      const before = view()
      try {
        const next = await quota[method]({}) as View
        if (before !== view() && view()?.boot !== next.boot) return
        accept(next)
      } catch {
        if (before === view()) setFailed(true)
      }
    }
    const stop = quota.events.on("updated", event => accept(event.data as View))
    void load("view")
    const keepalive = setInterval(() => void load("view"), KEEPALIVE_MS)

    function MeterRow(props: { meter: Meter }) {
      const m = () => props.meter
      const filled = () => Math.max(0, Math.min(BAR_WIDTH, Math.round((m().percent ?? 0) / 100 * BAR_WIDTH)))
      return (
        <box>
          <box flexDirection="row" gap={1}>
            <text fg={base()} wrapMode="none" truncate flexGrow={1} flexShrink={1} minWidth={0}><b>{m().title}</b></text>
            <text fg={ink(m().tone)} wrapMode="none" flexShrink={0}>{m().percentText}</text>
          </box>
          <text wrapMode="none">
            <span style={{ fg: ink(m().tone) }}>{"━".repeat(filled())}</span>
            <span style={{ fg: muted() }}>{"─".repeat(BAR_WIDTH - filled())}</span>
          </text>
          <Show when={m().amount}><text fg={muted()} wrapMode="none" truncate>{m().amount}</text></Show>
        </box>
      )
    }

    function QuotaCard(props: { card: Card }) {
      const c = () => props.card
      return (
        <box>
          <Show when={c().status === "ready"} fallback={
            <>
              <text fg={base()} wrapMode="none" truncate><b>{c().title}</b></text>
              <text fg={c().status === "error" ? ink("danger") : muted()} wrapMode="none" truncate>{c().message}</text>
            </>
          }>
            <Index each={c().meters}>{meter => <MeterRow meter={meter()} />}</Index>
          </Show>
          <Show when={c().stale}><text fg={ink("warning")} wrapMode="none" truncate>{c().stale}</text></Show>
        </box>
      )
    }

    function Section() {
      const toggle = () => {
        void updateSettings(draft => { draft.open = draft.open === false })
          .catch(() => ctx.ui.toast.show({ message: "Could not save quota sidebar settings", variant: "error" }))
      }
      return (
        <box gap={1}>
          <box flexDirection="row" gap={1} onMouseDown={toggle}>
            <text fg={base()}>{open() ? "▼" : "▶"}</text>
            <text fg={base()} wrapMode="none" truncate>
              <b>{open() ? "Quota left" : "Left "}</b>
              <Show when={view() && !failed()} fallback={
                <span style={{ fg: failed() ? ink("warning") : muted() }}>{failed() ? " · Offline" : " · Loading…"}</span>
              }>
                <Show when={open()} fallback={
                  <For each={view()?.summary}>{p => <span style={{ fg: ink(p.tone) }}>{p.text}</span>}</For>
                }>
                  <span style={{ fg: muted() }}>{` · ${view()?.clock}${view()?.refreshing ? " · Refreshing" : ""}`}</span>
                </Show>
              </Show>
            </text>
          </box>
          <Show when={open()}>
            <Show when={failed()}>
              <text fg={ink("warning")}>Quota service unavailable</text>
            </Show>
            <Show when={!failed() && view()?.status === "error"}>
              <text fg={ink("danger")} wrapMode="none" truncate>{view()?.error}</text>
            </Show>
            <Show when={!failed() && view()?.status === "empty"}>
              <text fg={muted()}>{view()?.message}</text>
            </Show>
            <Show when={!failed() && view()?.status === "loading"}>
              <text fg={muted()}>Loading…</text>
            </Show>
            <Index each={view()?.providers}>{card => <QuotaCard card={card()} />}</Index>
          </Show>
        </box>
      )
    }

    const disposeSlot = ctx.ui.slot({ append: "sidebar.content", render: () => <Section /> })
    ctx.keymap.layer(() => ({
      commands: [{
        id: "quota-sidebar.refresh",
        title: "Refresh quota",
        group: "Quota",
        palette: true,
        slash: { name: "quota" },
        run: () => { void load("refresh") },
      }],
    }))

    return () => {
      clearInterval(keepalive)
      stop()
      disposeSlot()
    }
  },
})
