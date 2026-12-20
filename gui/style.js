const ui = require("@opencode/ui")

const colors = { normal: "status-success", warning: "status-warning", danger: "status-danger", muted: "text-weak" }
const ink = tone => colors[tone] || "text-weak"
const title = { size: 13, weight: "medium", lineHeight: 16, color: "text-chrome", noWrap: true, truncate: true }
const line = { size: 12, weight: "regular", lineHeight: 16, color: "text-muted", noWrap: true, truncate: true }
const faint = { size: 11, weight: "regular", lineHeight: 14, color: "text-faint", noWrap: true, truncate: true }
const figure = { size: 13, weight: "semibold", lineHeight: 16, tabular: true }

function track(percent, tone) {
  const f = Math.min(Math.max(Number(percent) || 0, 0), 100) / 100
  return ui.row({ w: "full", h: 4, radius: 2, fill: "surface-3", clip: true }, [
    ui.box({ h: 4, grow: f, fill: tone === "muted" ? "icon-weak" : ink(tone), radius: 2 }),
    ui.spacer({ grow: 1 - f }),
  ])
}

module.exports = { ink, title, line, faint, figure, track }
