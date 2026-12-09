import type { ThemeMode } from "./palette.ts"

// The dashboard's state, one instance per dashboard: simulated telemetry for the ui-lab systems,
// the repo's checks, an event stream, and the UI's own state. Nothing here draws or reads a clock:
// `step(nowMs)` advances it, so the same seed and the same times give the same numbers.

export const TICK = 250
export const HISTORY = 256
export const MAX_EVENTS = 512
/** The clock the simulated stream starts at, 14:32:00, in seconds after midnight. */
const START_SECONDS = 52320
/** Ticks one `step` may catch up, so a long stall doesn't freeze the app replaying it. */
const MAX_CATCH_UP = 40

export type MetricId = "frame" | "feed" | "agent" | "events"
export type Good = "up" | "down" | "neutral"
export type SystemState = "ok" | "slow" | "starting" | "paused" | "down"
export type CheckResult = "pass" | "fail" | "running" | "queued"
export type EventLevel = "info" | "warn" | "error"
export type ViewId = "overview" | "systems" | "events" | "tokens"
export type LevelFilter = "all" | EventLevel

export const METRIC_IDS: readonly MetricId[] = ["frame", "feed", "agent", "events"]
export const VIEW_IDS: readonly ViewId[] = ["overview", "systems", "events", "tokens"]

export interface Metric {
  id: MetricId
  /** Upper-case name, like `FRAME`. */
  label: string
  unit: string
  /** Which way is good news, for the delta's color. */
  good: Good
  places: number
  /** Oldest first; the newest sample is at `HISTORY - 1`. */
  history: Float32Array
  value: number
  /** Percent change from a window 12 s back. */
  delta: number
  min: number
  p95: number
  max: number
}

export interface SystemRow {
  id: string
  path: string
  state: SystemState
  load: number
  p95Ms: number
  rate: number
  uptimeSec: number
  history: Float32Array
  /** Clock ticks left in `starting` or `down`. */
  wait: number
  base: number
  period: number
  latency: number
}

export interface Check {
  id: string
  result: CheckResult
  durationMs: number
  ranAgoSec: number
  /** Clock tick the last run finished at. */
  ranAt: number
  /** Clock tick a running check finishes at. */
  finishAt: number
}

export interface DashEvent {
  id: number
  timestamp: string
  system: string
  level: EventLevel
  message: string
}

export interface WindowStats {
  min: number
  p95: number
  max: number
}

export interface DashboardModel {
  metrics: Record<MetricId, Metric>
  systems: SystemRow[]
  checks: Check[]
  events: DashEvent[]
  /** Simulated ticks: data only moves while live. */
  ticks: number
  /** Clock ticks: always move, so checks and restarts finish while paused. */
  clockTicks: number
  /** Samples the plot shows, for each metric's min, p95 and max. */
  window: number

  view: ViewId
  metric: MetricId
  paused: boolean
  theme: ThemeMode
  /** Null follows the live edge; otherwise a column of the plot, 0 to its width less one. */
  scrubOffset: number | null
  filterText: string
  levelFilter: LevelFilter
  selectedSystemId: string
  systemDialogOpen: boolean
  helpDialogOpen: boolean
  selectedCheckId: string

  step: (nowMs: number) => boolean
  runCheck: (id: string) => boolean
  restartSystem: (id: string) => boolean
  toggleSystemPause: (id: string) => boolean
  setPaused: (paused: boolean) => void
  setTheme: (mode: ThemeMode) => void
  log: (system: string, level: EventLevel, message: string) => void
  system: (id: string) => SystemRow | undefined
  check: (id: string) => Check | undefined
  stamp: (clockTick: number) => string
  filteredEvents: () => DashEvent[]
  setWindow: (count: number) => void
}

export interface DashboardModelOptions {
  theme?: ThemeMode
  seed?: number
}

function two(value: number): string {
  return String(value).padStart(2, "0")
}

function metric(id: MetricId, label: string, unit: string, good: Good, places: number): Metric {
  return {
    id,
    label,
    unit,
    good,
    places,
    history: new Float32Array(HISTORY),
    value: 0,
    delta: 0,
    min: 0,
    p95: 0,
    max: 0,
  }
}

function system(id: string, path: string, base: number, period: number, latency: number): SystemRow {
  return {
    id,
    path,
    state: "ok",
    load: base * 100,
    p95Ms: latency,
    rate: 0,
    uptimeSec: 0,
    history: new Float32Array(HISTORY),
    wait: 0,
    base,
    period,
    latency,
  }
}

function check(id: string, durationMs: number, ranAt: number, result: CheckResult): Check {
  return { id, result, durationMs, ranAgoSec: 0, ranAt, finishAt: 0 }
}

function push(history: Float32Array, value: number): void {
  history.copyWithin(0, 1)
  history[HISTORY - 1] = value
}

/** The mean of `count` samples ending `back` samples before the newest. */
function mean(history: Float32Array, back: number, count: number): number {
  let sum = 0
  for (let index = 0; index < count; index++) {
    sum += history[HISTORY - 1 - back - index] ?? 0
  }
  return sum / count
}

/** Min, p95 and max of the newest `count` samples. */
export function windowStats(history: Float32Array, count: number): WindowStats {
  const size = Math.max(1, Math.min(HISTORY, Math.floor(count)))
  const sorted = Array.from(history.subarray(HISTORY - size)).sort((a, b) => a - b)
  return {
    min: sorted[0] ?? 0,
    p95: sorted[Math.min(size - 1, Math.floor(size * 0.95))] ?? 0,
    max: sorted[size - 1] ?? 0,
  }
}

export function createDashboardModel(options: DashboardModelOptions = {}): DashboardModel {
  let seed = (options.seed ?? 11) >>> 0
  function random(): number {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }

  const metrics: Record<MetricId, Metric> = {
    frame: metric("frame", "FRAME", "ms", "down", 1),
    feed: metric("feed", "FEED", "kHz", "up", 1),
    agent: metric("agent", "AGENT", "ms", "down", 1),
    events: metric("events", "EVENTS", "/s", "neutral", 1),
  }
  const systems: SystemRow[] = [
    system("audio", "lib/audio", 0.46, 17, 2.1),
    system("scope", "lib/scope", 0.38, 23, 3.4),
    system("screen", "lib/screen", 0.57, 29, 6.2),
    system("player", "components/wave-player", 0.31, 37, 4.8),
    system("agent", "components/wave-player/agent", 0.24, 43, 8.9),
    system("tui", "tui/dashboard", 0.42, 19, 2.6),
  ]
  const checks: Check[] = [
    check("lint", 2400, -1440, "pass"),
    check("typecheck", 5100, -1440, "pass"),
    check("test", 8800, -1200, "pass"),
    check("build", 31000, -2400, "pass"),
    check("kevelle:check", 900, -960, "pass"),
    check("contrast", 400, -960, "pass"),
    check("wave-player:check", 12000, -240, "queued"),
  ]
  const events: DashEvent[] = []
  // Events logged on each of the last few ticks, for the events rate.
  const recent = new Float32Array(8)
  let nextEventId = 1
  let clock = 0
  let lastNow = -1
  let frameSpike = 0
  let feedDip = 0
  let agentSpike = 0

  function stamp(clockTick: number): string {
    const seconds = START_SECONDS + Math.floor((clockTick * TICK) / 1000)
    return `${two(Math.floor(seconds / 3600) % 24)}:${two(Math.floor(seconds / 60) % 60)}:${two(seconds % 60)}`
  }

  function log(systemId: string, level: EventLevel, message: string): void {
    events.push({ id: nextEventId++, timestamp: stamp(model.clockTicks), system: systemId, level, message })
    if (events.length > MAX_EVENTS) {
      events.splice(0, events.length - MAX_EVENTS)
    }
    recent[0] = (recent[0] ?? 0) + 1
  }

  function refreshStats(item: Metric): void {
    item.value = mean(item.history, 0, 4)
    const before = mean(item.history, 48, 12)
    item.delta = before ? ((mean(item.history, 0, 12) - before) / before) * 100 : 0
    const stats = windowStats(item.history, model.window)
    item.min = stats.min
    item.p95 = stats.p95
    item.max = stats.max
  }

  const CHATTER: readonly (readonly [string, string])[] = [
    ["audio", "Sample rate 48 kHz"],
    ["audio", "Gain staged at -6 dB"],
    ["scope", "Trigger armed"],
    ["scope", "Trace resampled 256 pt"],
    ["screen", "Resized to 120 by 36"],
    ["player", "Track loaded 03:42"],
    ["player", "Peaks cached 2048 pt"],
    ["player", "Seek to 01:12"],
    ["agent", "Snapshot 31 components"],
    ["agent", "Tool call play in 6 ms"],
    ["tui", "Keymap rebuilt"],
    ["tui", "Frame drawn in 2.4 ms"],
  ]

  /** One tick of the simulated stream: only while live. */
  function simTick(): void {
    model.ticks++
    const t = model.ticks

    frameSpike = frameSpike * 0.6 + (random() < 0.03 ? 2 + random() * 7 : 0)
    const frameMs = 6.9 + 0.5 * Math.sin(t / 17) + 0.25 * Math.sin(t / 5.3) + (random() - 0.5) * 0.4 + frameSpike
    push(metrics.frame.history, frameMs)
    if (frameMs > 12 && frameSpike > 4.5) {
      log("screen", "warn", `Frame took ${frameMs.toFixed(1)} ms`)
    }

    const dipping = random() < 0.012
    feedDip = feedDip * 0.55 + (dipping ? 5 + random() * 9 : 0)
    const feed = 48.0 + 0.04 * Math.sin(t / 23) + (random() - 0.5) * 0.04 - feedDip
    push(metrics.feed.history, feed)
    if (dipping) {
      log("audio", "warn", `Underrun, feed ${feed.toFixed(1)} kHz`)
    }

    const spiking = random() < 0.01
    agentSpike = agentSpike * 0.75 + (spiking ? 22 + random() * 8 : 0)
    const agentMs = 9 + 4 * Math.sin(t / 29) + (random() - 0.5) * 1.2 + agentSpike
    push(metrics.agent.history, Math.max(1, agentMs))
    if (spiking) {
      log("agent", "warn", `p95 over budget ${agentMs.toFixed(0)} ms`)
    }

    if (random() < 0.28) {
      const pick = CHATTER[Math.floor(random() * CHATTER.length)] ?? CHATTER[0]
      if (pick) {
        log(pick[0], "info", pick[1])
      }
    }

    for (let index = 0; index < systems.length; index++) {
      const row = systems[index]
      if (!row) {
        continue
      }
      if (row.state === "paused" || row.state === "down" || row.state === "starting") {
        row.load = row.state === "starting" ? row.load * 0.5 + 8 : 0
        row.rate = 0
      } else {
        const wave = row.base + 0.18 * Math.sin(t / row.period + index) + (random() - 0.5) * 0.06
        row.load = Math.max(2, Math.min(99, wave * 100))
        row.p95Ms = row.latency * (1 + row.load / 180) + random() * 0.4
        row.rate = Math.round(120 + row.load * 9 + random() * 20)
        row.uptimeSec += TICK / 1000
        row.state = row.load > 84 || row.p95Ms > row.latency * 1.6 ? "slow" : "ok"
        if (random() < 0.0008) {
          row.state = "down"
          row.wait = 12
          log(row.id, "error", "Lost device, retrying")
        }
      }
      push(row.history, row.load)
    }
  }

  /** One tick of the clock: checks and restarts finish whether or not the data is live. */
  function clockTick(): void {
    model.clockTicks++
    recent.copyWithin(1, 0)
    recent[0] = 0
    if (!model.paused) {
      simTick()
    }
    let logged = 0
    for (let index = 1; index < recent.length; index++) {
      logged += recent[index] ?? 0
    }
    if (!model.paused) {
      // Events a second, over the last 7 ticks, smoothed.
      const rate = (logged / (recent.length - 1)) * (1000 / TICK)
      const last = metrics.events.history[HISTORY - 1] ?? 0
      push(metrics.events.history, last * 0.8 + rate * 0.2)
      for (const id of METRIC_IDS) {
        refreshStats(metrics[id])
      }
    }
    for (const row of systems) {
      if (row.state === "starting" || row.state === "down") {
        row.wait--
        if (row.wait <= 0) {
          if (row.state === "down") {
            row.state = "starting"
            row.wait = 8
          } else {
            row.state = "ok"
            log(row.id, "info", `Started ${row.id}`)
          }
        }
      }
    }
    for (const item of checks) {
      if (item.result === "running" && model.clockTicks >= item.finishAt) {
        item.result = "pass"
        item.ranAt = model.clockTicks
        log("tui", "info", `Check ${item.id} passed`)
      }
      item.ranAgoSec = Math.max(0, Math.floor(((model.clockTicks - item.ranAt) * TICK) / 1000))
    }
  }

  const model: DashboardModel = {
    metrics,
    systems,
    checks,
    events,
    ticks: 0,
    clockTicks: 0,
    window: 96,

    view: "overview",
    metric: "frame",
    paused: false,
    theme: options.theme ?? "dark",
    scrubOffset: null,
    filterText: "",
    levelFilter: "all",
    selectedSystemId: "audio",
    systemDialogOpen: false,
    helpDialogOpen: false,
    selectedCheckId: "lint",

    step(nowMs: number): boolean {
      if (lastNow < 0 || nowMs < lastNow) {
        lastNow = nowMs
        return false
      }
      clock = Math.min(clock + nowMs - lastNow, TICK * MAX_CATCH_UP)
      lastNow = nowMs
      let moved = false
      while (clock >= TICK) {
        clock -= TICK
        clockTick()
        moved = true
      }
      return moved
    },

    runCheck(id: string): boolean {
      const item = model.check(id)
      if (!item || item.result === "running") {
        return false
      }
      item.result = "running"
      item.finishAt = model.clockTicks + Math.max(2, Math.min(12, Math.round(item.durationMs / 1000)))
      model.selectedCheckId = id
      log("tui", "info", `Check ${id} started`)
      return true
    },

    restartSystem(id: string): boolean {
      const row = model.system(id)
      if (!row) {
        return false
      }
      log(row.id, "info", `Restart asked for ${row.id}`)
      row.state = "starting"
      row.wait = 8
      row.uptimeSec = 0
      return true
    },

    toggleSystemPause(id: string): boolean {
      const row = model.system(id)
      if (!row) {
        return false
      }
      if (row.state === "paused") {
        row.state = "ok"
        log(row.id, "info", `Resumed ${row.id}`)
      } else {
        row.state = "paused"
        log(row.id, "info", `Paused ${row.id}`)
      }
      return true
    },

    setPaused(paused: boolean): void {
      if (model.paused === paused) {
        return
      }
      model.paused = paused
      log("tui", "info", paused ? "Telemetry paused" : "Telemetry resumed")
    },

    setTheme(mode: ThemeMode): void {
      if (model.theme === mode) {
        return
      }
      model.theme = mode
      log("tui", "info", `Theme set to ${mode}`)
    },

    log,
    system: (id: string) => systems.find((row) => row.id === id),
    check: (id: string) => checks.find((item) => item.id === id),
    stamp,

    filteredEvents(): DashEvent[] {
      const query = model.filterText.trim().toLowerCase()
      const level = model.levelFilter
      return events.filter(
        (item) =>
          (level === "all" || item.level === level) &&
          (query === "" ||
            item.message.toLowerCase().includes(query) ||
            item.system.toLowerCase().includes(query)),
      )
    },

    setWindow(count: number): void {
      const next = Math.max(8, Math.min(HISTORY, Math.floor(count)))
      if (next === model.window) {
        return
      }
      model.window = next
      for (const id of METRIC_IDS) {
        refreshStats(metrics[id])
      }
    },
  }

  // What the last minute looked like before the first frame: full histories, a short event tail.
  for (let index = 0; index < HISTORY + 40; index++) {
    clockTick()
  }
  events.splice(0, Math.max(0, events.length - 40))
  for (const id of METRIC_IDS) {
    refreshStats(metrics[id])
  }
  return model
}
