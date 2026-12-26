import type { ThemeMode } from "./palette.ts"
import { CHECKS, ROUTES, type CheckResult, type EventLevel, type Host, type Update } from "./source.ts"

export const TICK = 250
export const FRAME_WINDOW = 100
const HISTORY = 256
const MAX_EVENTS = 512
export const VIEW_IDS = ["overview", "systems", "events", "tokens"] as const
export type ViewId = (typeof VIEW_IDS)[number]
export type LevelFilter = "all" | EventLevel
export type MetricId = "frame" | "draw" | "cpu" | "memory" | "page" | "output"

export interface Metric {
  id: MetricId
  label: string
  unit: string
  places: number
  history: Float32Array
  times: Float64Array
  count: number
  value: number
  delta: number | null
  min: number
  p95: number
  max: number
}

export interface Check {
  id: string
  result: CheckResult
  durationMs: number
  changedAt: number
}

export interface DashEvent {
  id: number
  timestamp: string
  system: string
  level: EventLevel
  message: string
}

function metric(id: MetricId, label: string, unit: string, places: number): Metric {
  return {
    id, label, unit, places,
    history: new Float32Array(HISTORY),
    times: new Float64Array(HISTORY),
    count: 0, value: 0, delta: null, min: 0, p95: 0, max: 0,
  }
}

function stats(item: Metric, width: number) {
  if (!item.count) return
  const sorted = item.history.slice(HISTORY - Math.min(width, item.count)).sort()
  item.min = sorted[0]
  item.p95 = sorted[Math.ceil(sorted.length * 0.95) - 1]
  item.max = sorted[sorted.length - 1]
}

function sample(item: Metric, value: number, now: number, width: number) {
  if (!Number.isFinite(value) || value < 0) return
  if (now - item.times[HISTORY - 1] > TICK * 3) item.count = 0
  item.history.copyWithin(0, 1)
  item.times.copyWithin(0, 1)
  item.history[HISTORY - 1] = value
  item.times[HISTORY - 1] = now
  item.count = Math.min(HISTORY, item.count + 1)
  item.value = value
  const back = item.id === "frame" || item.id === "draw" ? 10 : 4
  const previous = item.history[HISTORY - 1 - back]
  item.delta = item.count > back && previous > 0 ? (value / previous - 1) * 100 : null
  stats(item, width)
}

export class DashboardModel {
  host: Host
  theme: ThemeMode
  metrics: Metric[]
  systems: { id: string; value: string }[]
  checks: Check[]
  events: DashEvent[] = []
  view: ViewId = "overview"
  metric: MetricId = "frame"
  paused = false
  fpsReadyAt: number | null = 1000
  scrubOffset: number | null = null
  filterText = ""
  levelFilter: LevelFilter = "all"
  helpDialogOpen = false
  selectedCheckId: string
  private sequence = 0
  private width = 80
  private started = -1
  private hidden = false
  private frames = 0
  private drawing = 0
  private onCheck?: (id: string) => void

  constructor(host: Host, theme: ThemeMode, onCheck?: (id: string) => void) {
    this.host = host
    this.theme = theme
    this.onCheck = onCheck
    this.metrics = [metric("frame", "FRAME", "ms", 2), metric("draw", "DRAW", "ms", 2)]
    const ids = host === "local" ? ["git", "tree", "deps", "server"] : ["player", "audio", "agent"]
    this.systems = ids.map((id) => ({ id, value: "Waiting…" }))
    if (host === "local") {
      this.metrics.push(metric("cpu", "CPU", "%", 1), metric("memory", "RSS", "MiB", 1))
    } else {
      this.metrics.push(metric("page", "PAGE", "ms", 2), metric("output", "OUT", "KiB/s", 1))
    }
    const checks: readonly string[] = host === "local" ? CHECKS : ROUTES
    this.checks = checks.map((id): Check => ({ id, result: "idle", durationMs: 0, changedAt: 0 }))
    this.selectedCheckId = this.checks[0]?.id ?? ""
    this.log("tui", "info", `${host} session started`)
  }

  log(system: string, level: EventLevel, message: string) {
    const timestamp = new Date().toTimeString().slice(0, 8)
    this.events.push({ id: ++this.sequence, timestamp, system, level, message })
    if (this.events.length > MAX_EVENTS) this.events.shift()
  }

  update(change: Update) {
    switch (change.type) {
      case "event":
        this.log(change.source, change.level, change.message)
        break
      case "status": {
        const row = this.systems.find((entry) => entry.id === change.id)
        if (!row || row.value === change.value) return
        if (this.host === "local") {
          const state = change.value.split(" · ").slice(0, 2).join(" · ")
          if (row.id !== "server" || !row.value.startsWith(state)) this.log(row.id, "info", change.value)
        }
        row.value = change.value
        break
      }
      case "sample": {
        const item = this.metrics.find((entry) => entry.id === change.id)
        if (item && !this.paused && !this.hidden) sample(item, change.value, performance.now(), this.width)
        break
      }
      case "check": {
        const item = this.checks.find((entry) => entry.id === change.id)
        if (!item) return
        item.result = change.result
        item.durationMs = change.durationMs
        item.changedAt = performance.now()
        const detail = item.result === "running" ? "running" : `${item.result} · ${Math.round(item.durationMs)} ms`
        this.log(item.id, item.result === "fail" ? "error" : "info", detail)
        break
      }
    }
  }

  recordFrame(now: number, cost: number) {
    if (this.hidden) return
    this.fpsReadyAt ??= now + 1000
    if (this.paused || this.view !== "overview" || this.helpDialogOpen) {
      this.resetTiming()
      return
    }
    if (this.started < 0) {
      this.started = now
      return
    }
    if (now <= this.started) return
    this.frames++
    this.drawing += cost
    const elapsed = now - this.started
    if (elapsed < FRAME_WINDOW) return
    sample(this.metrics[0], elapsed / this.frames, now, this.width)
    sample(this.metrics[1], this.drawing / this.frames, now, this.width)
    this.started = now
    this.frames = 0
    this.drawing = 0
  }

  setWindow(width: number) {
    if (width === this.width) return
    this.width = width
    for (const item of this.metrics) stats(item, width)
  }

  runCheck(id: string) {
    if (this.checks.some((item) => item.id === id)) this.onCheck?.(id)
  }

  private resetTiming() {
    this.started = -1
    this.frames = 0
    this.drawing = 0
  }

  setHidden(hidden: boolean) {
    this.hidden = hidden
    if (hidden) {
      this.resetTiming()
      this.fpsReadyAt = null
    }
  }

  setPaused(paused: boolean) {
    if (this.paused === paused) return
    this.paused = paused
    this.resetTiming()
    this.log("tui", "info", paused ? "Plots paused" : "Plots resumed")
  }

  setTheme(mode: ThemeMode) {
    if (this.theme === mode) return
    this.theme = mode
    this.log("tui", "info", `Theme set to ${mode}`)
  }

  filteredEvents() {
    const query = this.filterText.trim().toLowerCase()
    return this.events.filter((item) =>
      (this.levelFilter === "all" || item.level === this.levelFilter) &&
      (item.message.toLowerCase().includes(query) || item.system.toLowerCase().includes(query)),
    )
  }
}
