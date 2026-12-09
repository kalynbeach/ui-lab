import {
  center,
  createKeymap,
  defaultGlyphs,
  Dialog,
  drawHelp,
  drawSparkline,
  type Frame,
  Input,
  type Key,
  type KeyHelpEntry,
  Listbox,
  matchesShortcut,
  mergeGlyphs,
  paint,
  type Rect,
  Slider,
  split,
  type StyleInput,
  Switch,
  Table,
  type TableColumn,
  type TableRow,
  Tabs,
  text,
  type Theme,
  truncate,
  widthOf,
} from "tui"
import {
  type Check,
  createDashboardModel,
  type DashboardModel,
  type DashEvent,
  type LevelFilter,
  METRIC_IDS,
  type Metric,
  type MetricId,
  type SystemState,
  TICK,
  VIEW_IDS,
  type ViewId,
} from "./model.ts"
import { createKevelleTheme, hex, KEVELLE_GLYPHS, type KevellePalette, paletteFor, type ThemeMode } from "./palette.ts"
import {
  drawBeam,
  drawDitherSwatches,
  drawOscilloscopePlot,
  drawPixelDigits,
  drawThinMeter,
  pixelDigitsWidth,
} from "./pixels.ts"

// The ui-lab dashboard: a view function and its keys, with no terminal of its own. The CLI in
// tui/dashboard.ts runs it with runApp, a test runs it with createTestApp, and a browser can run it
// in a worker. It reads no clock and no environment: the frame's time drives the simulation.

export interface DashboardOptions {
  theme?: ThemeMode
  reducedMotion?: boolean
  /** Called when a person or an agent changes the theme from inside the app. */
  onThemeChange?: (mode: ThemeMode) => void
  /** Called on `q` or Ctrl+C. */
  onQuit?: () => void
}

/** An agent step as `tui/agent` resolves it, typed here so this module doesn't import it. */
export interface AgentStepLike {
  ref: string
  component: string
  label: string
  action: string
  args: readonly string[]
}

export interface Dashboard {
  view: (frame: Frame) => void
  keys: (key: Key, frame: Frame) => boolean
  getTheme: () => ThemeMode
  /** Sets the theme from the host, without calling `onThemeChange`. */
  setTheme: (mode: ThemeMode) => void
  getModel: () => DashboardModel
  /** The agent policy: refuses steps that would quit the app, and logs each refusal. */
  allowAgentStep: (step: AgentStepLike) => boolean
  /** Advances the simulation to a time in ms. The view calls it with `frame.time`. */
  tick: (nowMs: number) => boolean
}

type Layout = "narrow" | "compact" | "wide"

const MIN_COLUMNS = 40
const MIN_ROWS = 20
const SQUARE = "■"
const HOLLOW = "□"

const VIEW_ITEMS = [
  { value: "overview", label: "Overview" },
  { value: "systems", label: "Systems" },
  { value: "events", label: "Events" },
  { value: "tokens", label: "Tokens" },
]
const METRIC_ITEMS = [
  { value: "frame", label: "FRAME" },
  { value: "feed", label: "FEED" },
  { value: "agent", label: "AGENT" },
  { value: "events", label: "EVENTS" },
]
const LEVEL_ITEMS = [
  { value: "all", label: "All" },
  { value: "info", label: "Info" },
  { value: "warn", label: "Warn" },
  { value: "error", label: "Error" },
]

const GLYPHS = mergeGlyphs(defaultGlyphs, KEVELLE_GLYPHS)
const THEMES: Record<ThemeMode, Theme> = {
  dark: createKevelleTheme("dark"),
  light: createKevelleTheme("light"),
}

const keymap = createKeymap([
  { keys: ["1", "2", "3", "4"], action: "view", description: "switch view" },
  { keys: "m", action: "metric", description: "next metric (M for the one before)" },
  { keys: ["left", "right", "home", "end"], action: "scrub", description: "scrub the plot" },
  { keys: ["p", "space"], action: "pause", description: "pause or resume" },
  { keys: "t", action: "theme", description: "dark or light theme" },
  { keys: "/", action: "filter", description: "filter events" },
  { keys: "?", action: "help", description: "these keys" },
  { keys: "escape", action: "escape", description: "close, back to live, clear" },
  { keys: ["q", "ctrl+c"], action: "quit", description: "quit" },
])

function entry(keys: string, description: string): KeyHelpEntry {
  return { action: description, keys: [keys], description }
}

const FOOTER: Record<ViewId, readonly KeyHelpEntry[]> = {
  overview: [entry("1-4", "view"), entry("m", "metric"), entry("← →", "scrub"), entry("p", "pause"), entry("?", "keys")],
  systems: [entry("1-4", "view"), entry("↑↓", "move"), entry("enter", "open"), entry("?", "keys"), entry("q", "quit")],
  events: [entry("/", "filter"), entry("esc", "clear"), entry("?", "keys"), entry("q", "quit")],
  tokens: [entry("1-4", "view"), entry("t", "theme"), entry("?", "keys"), entry("q", "quit")],
}
const FOOTER_NARROW: readonly KeyHelpEntry[] = [entry("?", "keys"), entry("q", "quit")]

const HELP_ROWS: readonly [string, string][] = [
  ["1-4", "Switch view"],
  ["m  M", "Next or previous metric"],
  ["← → Home End", "Scrub the plot"],
  ["p  Space", "Pause or resume"],
  ["t", "Dark or light theme"],
  ["/", "Filter events"],
  ["Enter", "Open a system, run a check"],
  ["Tab", "Next control"],
  ["Esc", "Close, back to live, clear"],
  ["q  Ctrl+C", "Quit"],
]

function isView(value: string): value is ViewId {
  return (VIEW_IDS as readonly string[]).includes(value)
}

function isMetric(value: string): value is MetricId {
  return (METRIC_IDS as readonly string[]).includes(value)
}

function isLevel(value: string): value is LevelFilter {
  return value === "all" || value === "info" || value === "warn" || value === "error"
}

function rect(x: number, y: number, columns: number, rows: number): Rect {
  return { x, y, columns: Math.max(0, columns), rows: Math.max(0, rows) }
}

function formatValue(item: Metric, value: number): string {
  return value.toFixed(item.places)
}

function deltaText(item: Metric): string {
  const size = Math.abs(item.delta)
  const amount = size < 10 ? size.toFixed(1) : Math.min(999, Math.round(size)).toFixed(0)
  return `${item.delta >= 0 ? "▲" : "▼"} ${amount}%`
}

function uptime(seconds: number): string {
  const whole = Math.floor(seconds)
  if (whole < 60) {
    return `${whole}s`
  }
  if (whole < 3600) {
    return `${Math.floor(whole / 60)}m`
  }
  return `${Math.floor(whole / 3600)}h${String(Math.floor(whole / 60) % 60).padStart(2, "0")}`
}

function ago(seconds: number): string {
  return `${uptime(seconds)} ago`
}

function stateMark(state: SystemState): string {
  return state === "ok" || state === "slow" || state === "down" ? SQUARE : HOLLOW
}

function checkMark(result: Check["result"]): string {
  return result === "pass" || result === "fail" ? SQUARE : HOLLOW
}

export function createDashboard(options: DashboardOptions = {}): Dashboard {
  const model = createDashboardModel({ theme: options.theme })
  const reducedMotion = options.reducedMotion === true
  // A part to focus once it is drawn: `/` opens Events and focuses the filter in the same frame.
  let pendingFocus = ""

  function applyTheme(mode: ThemeMode): void {
    if (model.theme === mode) {
      return
    }
    model.setTheme(mode)
    options.onThemeChange?.(mode)
  }

  function setView(view: ViewId): void {
    model.view = view
  }

  function cycleMetric(step: number): void {
    const at = METRIC_IDS.indexOf(model.metric)
    model.metric = METRIC_IDS[(at + step + METRIC_IDS.length) % METRIC_IDS.length] ?? "frame"
  }

  // The plot drawn last, for the arrow keys when the slider isn't focused.
  let plotWidth = 0

  function scrubBy(key: Key): boolean {
    if (model.view !== "overview" || plotWidth <= 0) {
      return false
    }
    const last = plotWidth - 1
    const at = model.scrubOffset ?? last
    let next = at
    if (key.name === "left") {
      next = at - 1
    } else if (key.name === "right") {
      next = at + 1
    } else if (key.name === "home") {
      next = 0
    } else if (key.name === "end") {
      next = last
    } else {
      return false
    }
    next = Math.max(0, Math.min(last, next))
    model.scrubOffset = next >= last ? null : next
    return true
  }

  function keys(key: Key, frame: Frame): boolean {
    if (key.name === "mouse") {
      // Moves redraw, so the plot's hover reading follows the pointer.
      return key.mouse?.action === "move"
    }
    if (key.name === "char" && (key.text === "m" || key.text === "M")) {
      cycleMetric(key.text === "M" ? -1 : 1)
      return true
    }
    const action = keymap.handle(key)
    switch (action) {
      case "view": {
        const next = VIEW_IDS[Number(key.text) - 1]
        if (next) {
          setView(next)
        }
        return next !== undefined
      }
      case "scrub":
        return scrubBy(key)
      case "pause":
        model.setPaused(!model.paused)
        return true
      case "theme":
        applyTheme(model.theme === "dark" ? "light" : "dark")
        return true
      case "filter":
        setView("events")
        pendingFocus = "filter"
        frame.focus("filter")
        return true
      case "help":
        model.helpDialogOpen = true
        return true
      case "escape":
        if (model.scrubOffset !== null) {
          model.scrubOffset = null
          return true
        }
        if (model.filterText !== "") {
          model.filterText = ""
          if (model.view === "events") {
            pendingFocus = "events"
          }
          return true
        }
        return false
      case "quit":
        options.onQuit?.()
        return true
      default:
        return false
    }
  }

  function allowAgentStep(step: AgentStepLike): boolean {
    const quits = (shortcut: string) =>
      matchesShortcut(toKey(shortcut), "q") || matchesShortcut(toKey(shortcut), "ctrl+c")
    const pressesQuit = step.action === "press" && step.args.some(quits)
    // Typed text reaches the app's keys unless an input takes it, so `q` or `Q` typed anywhere else quits.
    const typesQuit =
      step.action === "type" && step.component !== "input" && step.args.join("").toLowerCase().includes("q")
    if (pressesQuit || typesQuit) {
      model.log("agent", "warn", "Step refused: quit")
      return false
    }
    return true
  }

  function view(frame: Frame): void {
    model.step(frame.time)
    const palette = paletteFor(model.theme)
    frame.theme = THEMES[model.theme]
    frame.glyphs = GLYPHS
    paint(frame, frame.rect, { fg: hex(palette.ink), bg: hex(palette.canvas) })

    const { columns, rows } = frame.rect
    if (columns < MIN_COLUMNS || rows < MIN_ROWS) {
      const note = "Needs 40 by 20."
      const x = Math.max(0, Math.floor((columns - widthOf(note)) / 2))
      text(frame, x, Math.floor(rows / 2), note, { fg: hex(palette.muted), bg: hex(palette.canvas) })
      return
    }
    const layout: Layout = columns < 80 ? "narrow" : columns >= 108 && rows >= 36 ? "wide" : "compact"
    const draw = new Painter(frame, palette, model, layout, reducedMotion)
    draw.screen({
      onView: setView,
      onMetric: (value) => {
        model.metric = value
      },
      onScrub: (value, width) => {
        model.scrubOffset = value >= width - 1 ? null : value
      },
      onLive: (live) => model.setPaused(!live),
      onDark: (dark) => applyTheme(dark ? "dark" : "light"),
      onFilter: (value) => {
        model.filterText = value
      },
      onLevel: (value) => {
        model.levelFilter = value
      },
      onOpenSystem: (id) => {
        model.selectedSystemId = id
        model.systemDialogOpen = true
      },
      onSystemAction: (action) => {
        if (action === "restart") {
          model.restartSystem(model.selectedSystemId)
        } else if (action === "pause") {
          model.toggleSystemPause(model.selectedSystemId)
        }
        model.systemDialogOpen = false
      },
      onRunCheck: (id) => {
        model.runCheck(id)
      },
    })
    plotWidth = draw.plotWidth
    if (pendingFocus && frame.focus(pendingFocus)) {
      pendingFocus = ""
    }
  }

  return {
    view,
    keys,
    getTheme: () => model.theme,
    setTheme: (mode: ThemeMode) => model.setTheme(mode),
    getModel: () => model,
    allowAgentStep,
    tick: (nowMs: number) => model.step(nowMs),
  }
}

/** A shortcut as a key, for `matchesShortcut`: enough for the agent policy's quit check. */
function toKey(shortcut: string): Key {
  const parts = shortcut.toLowerCase().split("+")
  const name = parts[parts.length - 1] ?? ""
  const single = name.length === 1
  return {
    name: single ? "char" : (name as Key["name"]),
    text: single ? name : "",
    base: name,
    ctrl: parts.includes("ctrl"),
    alt: parts.includes("alt"),
    shift: parts.includes("shift"),
    event: "press",
    alone: true,
  } as Key
}

interface Handlers {
  onView: (view: ViewId) => void
  onMetric: (metric: MetricId) => void
  onScrub: (value: number, width: number) => void
  onLive: (live: boolean) => void
  onDark: (dark: boolean) => void
  onFilter: (value: string) => void
  onLevel: (value: LevelFilter) => void
  onOpenSystem: (id: string) => void
  onSystemAction: (action: string) => void
  onRunCheck: (id: string) => void
}

/** Draws one frame of the dashboard. Made fresh for each frame; holds no state between them. */
class Painter {
  frame: Frame
  palette: KevellePalette
  model: DashboardModel
  layout: Layout
  reducedMotion: boolean
  plotWidth = 0
  handlers: Handlers | null = null

  constructor(frame: Frame, palette: KevellePalette, model: DashboardModel, layout: Layout, reducedMotion: boolean) {
    this.frame = frame
    this.palette = palette
    this.model = model
    this.layout = layout
    this.reducedMotion = reducedMotion
  }

  /** A text style on a ground: the ground is the canvas unless given. */
  ink(fg: number, bg: number = this.palette.canvas, bold = false): number {
    return this.frame.styles.style({ fg: hex(fg), bg: hex(bg), bold })
  }

  /** The style prop every component root gets, so its text keeps the ground under it. */
  ground(bg: number = this.palette.canvas): StyleInput {
    const style: StyleInput = { bg: hex(bg) }
    return style
  }

  screen(handlers: Handlers): void {
    this.handlers = handlers
    const frame = this.frame
    const layout = this.layout
    const page =
      layout === "wide"
        ? rect(2, 1, frame.rect.columns - 4, frame.rect.rows - 2)
        : layout === "compact"
          ? rect(1, 1, frame.rect.columns - 2, frame.rect.rows - 2)
          : rect(1, 0, frame.rect.columns - 2, frame.rect.rows)

    let body: Rect
    let footer: Rect
    if (layout === "narrow") {
      const [title, tabs, beam, rest, foot] = split(page, "rows", [1, 1, 1, -1, 1])
      if (!title || !tabs || !beam || !rest || !foot) {
        return
      }
      this.wordmark(title, true)
      this.viewTabs(tabs)
      drawBeam(frame, beam, this.palette, this.model.paused)
      body = rest
      footer = foot
    } else {
      const sizes = layout === "wide" ? [1, 1, 1, -1, 1] : [1, 1, 0, -1, 1]
      const [title, beam, , rest, foot] = split(page, "rows", sizes)
      if (!title || !beam || !rest || !foot) {
        return
      }
      const after = this.wordmark(title, false)
      this.viewTabs(rect(after + 2, title.y, 35, 1))
      this.status(title, after + 39)
      drawBeam(frame, beam, this.palette, this.model.paused)
      body = rest
      footer = foot
    }

    switch (this.model.view) {
      case "overview":
        this.overview(body)
        break
      case "systems":
        this.systems(body)
        break
      case "events":
        this.events(body)
        break
      case "tokens":
        this.tokens(body)
        break
    }
    this.footer(footer)
    this.systemDialog()
    this.helpDialog()
  }

  wordmark(row: Rect, narrow: boolean): number {
    const p = this.palette
    const end = text(this.frame, row.x, row.y, "ui-lab", this.ink(p.ink, p.canvas, true), row)
    if (narrow) {
      const live = this.model.paused ? `${HOLLOW} paused` : `${SQUARE} live`
      text(this.frame, row.x + row.columns - widthOf(live), row.y, live, this.ink(this.model.paused ? p.faint : p.signal), row)
    }
    return end
  }

  status(row: Rect, from: number): void {
    const p = this.palette
    const fps = this.reducedMotion ? "" : ` · ${this.frame.fps > 0 ? Math.min(99, this.frame.fps) : 30} fps`
    const rest = ` · ${this.model.theme} · sim${fps}`
    const live = this.model.paused ? `${HOLLOW} paused` : `${SQUARE} live`
    const width = widthOf(live) + widthOf(rest)
    const x = row.x + row.columns - width
    if (x < from) {
      return
    }
    const after = text(this.frame, x, row.y, live, this.ink(this.model.paused ? p.faint : p.signal), row)
    text(this.frame, after, row.y, rest, this.ink(p.muted), row)
  }

  viewTabs(area: Rect): void {
    const handlers = this.handlers
    Tabs.Root(
      this.frame,
      {
        id: "view",
        label: "View",
        items: VIEW_ITEMS,
        value: this.model.view,
        style: this.ground(),
        onValueChange: (value) => {
          if (isView(value)) {
            handlers?.onView(value)
          }
        },
      },
      (root) => Tabs.List(root, area),
    )
  }

  /** A section title, then a hairline to the right edge or to `right`'s text. */
  rule(area: Rect, title: string, right = "", rightStyle?: number): void {
    const p = this.palette
    const end = text(this.frame, area.x, area.y, title, this.ink(p.muted, p.canvas, true), area)
    const tail = right ? widthOf(right) + 1 : 0
    const lineStart = end + 1
    const lineEnd = area.x + area.columns - tail
    if (lineEnd > lineStart) {
      text(this.frame, lineStart, area.y, "─".repeat(lineEnd - lineStart - (tail ? 1 : 0)), this.ink(p.hairline), area)
    }
    if (right) {
      text(this.frame, area.x + area.columns - widthOf(right), area.y, right, rightStyle ?? this.ink(p.muted), area)
    }
  }

  // Overview

  overview(body: Rect): void {
    if (this.layout === "narrow") {
      this.overviewNarrow(body)
      return
    }
    const wide = this.layout === "wide"
    const sizes = wide ? [4, 1, 1, 15, 1, 1, -1] : [4, 0, 1, -1, 1, 0, 7]
    const [cards, , head, plot, axis, , bottom] = split(body, "rows", sizes)
    if (!cards || !head || !plot || !axis || !bottom) {
      return
    }
    this.metricCards(cards)
    this.plot(head, plot, axis)
    const [left, right] = split(bottom, "columns", [-3, -2], 2)
    if (left && right) {
      this.systemsSummary(left)
      this.eventsTail(right)
    }
  }

  overviewNarrow(body: Rect): void {
    const rows = body.rows
    const systems = rows >= 24 ? 7 : rows >= 18 ? 4 : 0
    const [tabs, digits, head, plot, axis, list] = split(body, "rows", [1, 3, 1, -1, 1, systems])
    if (!tabs || !digits || !head || !plot || !axis || !list) {
      return
    }
    const p = this.palette
    const handlers = this.handlers
    Tabs.Root(
      this.frame,
      {
        id: "metric",
        label: "Metric",
        items: METRIC_ITEMS,
        value: this.model.metric,
        style: this.ground(),
        onValueChange: (value) => {
          if (isMetric(value)) {
            handlers?.onMetric(value)
          }
        },
      },
      (root) => Tabs.List(root, tabs),
    )
    const item = this.model.metrics[this.model.metric]
    const value = formatValue(item, item.value)
    const width = drawPixelDigits(this.frame, digits.x, digits.y, value, p.ink, p.canvas)
    text(this.frame, digits.x + width + 2, digits.y + 2, item.unit, this.ink(p.muted), digits)
    const delta = deltaText(item)
    text(this.frame, digits.x + digits.columns - widthOf(delta), digits.y, delta, this.ink(this.deltaColor(item)), digits)
    this.plot(head, plot, axis)
    if (list.rows > 1) {
      const [title, rest] = split(list, "rows", [1, -1])
      if (title && rest) {
        this.rule(title, "SYSTEMS")
        this.systemLines(rest)
      }
    }
  }

  deltaColor(item: Metric): number {
    const p = this.palette
    if (item.good === "neutral" || Math.abs(item.delta) < 1) {
      return p.muted
    }
    const better = item.good === "up" ? item.delta > 0 : item.delta < 0
    return better ? p.success : p.destructive
  }

  metricCards(area: Rect): void {
    const p = this.palette
    const handlers = this.handlers
    const wide = this.layout === "wide"
    const cards = split(area, "columns", [-1, -1, -1, -1], 1)
    Tabs.Root(
      this.frame,
      {
        id: "metric",
        label: "Metric",
        items: METRIC_ITEMS,
        value: this.model.metric,
        style: this.ground(),
        onValueChange: (value) => {
          if (isMetric(value)) {
            handlers?.onMetric(value)
          }
        },
      },
      (root) =>
        Tabs.List(root, area, (list) => {
          METRIC_ITEMS.forEach((tab, index) => {
            const card = cards[index]
            const id = tab.value as MetricId
            if (!card) {
              return
            }
            Tabs.Item(
              list,
              card,
              (part) => {
                const item = this.model.metrics[id]
                const open = this.model.metric === id
                const bg = open ? p.raised : p.well
                const focused = open && part.focusWithin
                paint(this.frame, card, { bg: hex(bg) })
                const inner = rect(card.x + 1, card.y, card.columns - 2, card.rows)
                const label = `${open ? SQUARE : HOLLOW} ${item.label}`
                const labelColor = focused ? p.signalBright : open ? p.signal : p.muted
                const delta = deltaText(item)
                const after = text(this.frame, inner.x, inner.y, label, this.ink(labelColor, bg, open), inner)
                // The unit only when it leaves a cell before the delta.
                if (widthOf(label) + 1 + widthOf(item.unit) + 1 + widthOf(delta) <= inner.columns) {
                  text(this.frame, after + 1, inner.y, item.unit, this.ink(p.faint, bg), inner)
                }
                text(this.frame, inner.x + inner.columns - widthOf(delta), inner.y, delta, this.ink(this.deltaColor(item), bg), inner)
                const value = formatValue(item, item.value)
                const digits = Math.min(pixelDigitsWidth(value), inner.columns)
                drawPixelDigits(this.frame, inner.x, inner.y + 1, value, open ? p.ink : p.muted, bg)
                const spark = rect(inner.x + inner.columns - 8, inner.y + 2, 8, 2)
                if (wide && spark.x > inner.x + digits + 1) {
                  const values: number[] = []
                  const history = item.history
                  for (let step = 7; step >= 0; step--) {
                    const end = history.length - step * 4
                    values.push(((history[end - 1] ?? 0) + (history[end - 2] ?? 0) + (history[end - 3] ?? 0) + (history[end - 4] ?? 0)) / 4)
                  }
                  // Scaled to its own samples, with room below, so a steady value reads as a low line.
                  const lo = Math.min(...values)
                  const hi = Math.max(...values)
                  const room = Math.max(hi - lo, Math.abs(hi) * 0.02, 1e-3)
                  drawSparkline(this.frame, spark, values, {
                    min: lo - room * 0.6,
                    max: hi + room * 0.1,
                    style: { fg: hex(open ? p.signal : p.faint), bg: hex(bg) },
                  })
                }
              },
              tab,
            )
          })
        }),
    )
  }

  plot(head: Rect, area: Rect, axis: Rect): void {
    const p = this.palette
    const frame = this.frame
    const model = this.model
    const item = model.metrics[model.metric]
    const width = Math.max(1, area.columns)
    this.plotWidth = width
    model.setWindow(width)
    const history = item.history
    const values = history.subarray(Math.max(0, history.length - width))
    const span = Math.max(1e-3, item.max - item.min)
    const low = item.min - span * 0.15
    const high = item.max + span * 0.15

    const pointer = frame.pointer
    const hovering =
      !(model.systemDialogOpen || model.helpDialogOpen) &&
      pointer.x >= area.x &&
      pointer.x < area.x + area.columns &&
      pointer.y >= area.y &&
      pointer.y < area.y + area.rows
    const scrub = model.scrubOffset === null ? null : Math.min(width - 1, model.scrubOffset)
    const cursor = hovering ? pointer.x - area.x : scrub

    const title = `${item.label} ${item.unit}`
    let reading: string
    if (cursor !== null) {
      const back = width - 1 - cursor
      const sampleIndex = Math.max(0, values.length - 1 - back)
      const clampedBack = Math.max(0, values.length - 1 - sampleIndex)
      const sample = values[sampleIndex] ?? 0
      const when = clampedBack === 0 ? "now" : `-${((clampedBack * TICK) / 1000).toFixed(1)}s`
      reading = `${when}  ${formatValue(item, sample)} ${item.unit}`
    } else if (this.layout === "narrow") {
      reading = `p95 ${formatValue(item, item.p95)}`
    } else {
      reading = `min ${formatValue(item, item.min)} · p95 ${formatValue(item, item.p95)} · max ${formatValue(item, item.max)}`
    }
    this.rule(head, title, reading, this.ink(cursor !== null ? p.ink : p.muted))

    const handlers = this.handlers
    Slider.Root(
      frame,
      {
        id: "scrub",
        label: "Scrub",
        min: 0,
        max: Math.max(1, width - 1),
        step: 1,
        value: scrub ?? width - 1,
        showValue: false,
        autoFocus: true,
        style: this.ground(p.well),
        onValueChange: (value) => handlers?.onScrub(value, width),
      },
      (root) =>
        Slider.Content(root, area, () => {
          drawOscilloscopePlot(frame, area, values, {
            palette: p,
            min: low,
            max: high,
            cursor,
            reducedMotion: this.reducedMotion,
          })
        }),
    )

    const faint = this.ink(p.faint)
    const seconds = (width * TICK) / 1000
    text(frame, axis.x, axis.y, `-${seconds.toFixed(0)}s`, faint, axis)
    const middle = `-${(seconds / 2).toFixed(0)}s`
    text(frame, axis.x + Math.floor((axis.columns - widthOf(middle)) / 2), axis.y, middle, faint, axis)
    text(frame, axis.x + axis.columns - 3, axis.y, "now", faint, axis)
  }

  systemLines(area: Rect): void {
    const p = this.palette
    this.model.systems.slice(0, area.rows).forEach((row, index) => {
      const y = area.y + index
      const line = rect(area.x, y, area.columns, 1)
      text(this.frame, area.x, y, stateMark(row.state), this.ink(this.stateColor(row.state)), line)
      text(this.frame, area.x + 2, y, row.id, this.ink(p.ink), line)
      text(this.frame, area.x + 10, y, row.state, this.ink(this.stateColor(row.state)), line)
      const load = `${Math.round(row.load)}%`.padStart(4)
      text(this.frame, area.x + area.columns - 4, y, load, this.ink(p.muted), line)
    })
  }

  stateColor(state: SystemState): number {
    const p = this.palette
    switch (state) {
      case "ok":
        return p.success
      case "slow":
        return p.warning
      case "down":
        return p.destructive
      case "starting":
        return p.signal
      default:
        return p.faint
    }
  }

  systemsSummary(area: Rect): void {
    const p = this.palette
    const [title, rest] = split(area, "rows", [1, -1])
    if (!title || !rest) {
      return
    }
    this.rule(title, "SYSTEMS")
    const wide = this.layout === "wide"
    this.model.systems.slice(0, rest.rows).forEach((row, index) => {
      const y = rest.y + index
      const line = rect(rest.x, y, rest.columns, 1)
      const color = this.stateColor(row.state)
      text(this.frame, line.x, y, stateMark(row.state), this.ink(color), line)
      text(this.frame, line.x + 2, y, row.id, this.ink(p.ink), line)
      let x = line.x + 10
      if (wide) {
        text(this.frame, x, y, truncate(row.path, 19), this.ink(p.faint), line)
        x += 21
      }
      text(this.frame, x, y, row.state, this.ink(color), line)
      x += 9
      const right = line.x + line.columns
      const p95 = `${row.p95Ms.toFixed(1)} ms`.padStart(8)
      const load = `${Math.round(row.load)}%`.padStart(4)
      text(this.frame, right - 8, y, p95, this.ink(p.muted), line)
      text(this.frame, right - 13, y, load, this.ink(p.ink), line)
      const meter = rect(x, y, right - 14 - x, 1)
      if (meter.columns >= 6) {
        drawThinMeter(this.frame, meter, row.load / 100, p)
      }
    })
  }

  eventsTail(area: Rect): void {
    const p = this.palette
    const [title, rest] = split(area, "rows", [1, -1])
    if (!title || !rest) {
      return
    }
    const events = this.model.events
    this.rule(title, "EVENTS", `${events.length}`)
    const shown = events.slice(Math.max(0, events.length - rest.rows))
    shown.forEach((event, index) => {
      const y = rest.y + index
      const line = rect(rest.x, y, rest.columns, 1)
      let x = text(this.frame, line.x, y, event.timestamp, this.ink(p.faint), line) + 1
      x = text(this.frame, x, y, event.system.padEnd(6), this.ink(this.levelColor(event)), line) + 1
      text(this.frame, x, y, truncate(event.message, Math.max(0, line.x + line.columns - x)), this.ink(p.ink), line)
    })
  }

  levelColor(event: DashEvent): number {
    const p = this.palette
    return event.level === "error" ? p.destructive : event.level === "warn" ? p.warning : p.muted
  }

  // Systems

  tableProps() {
    return { typeahead: false, spaceSelects: false, style: this.ground() }
  }

  systems(body: Rect): void {
    const wide = this.layout === "wide"
    if (wide) {
      const [top, , trace] = split(body, "rows", [9, 1, -1])
      if (!top || !trace) {
        return
      }
      const [left, right] = split(top, "columns", [-3, -2], 2)
      if (!left || !right) {
        return
      }
      this.systemsTable(left)
      this.checksTable(right)
      this.systemTrace(trace)
      return
    }
    const [systemsArea, , checksArea] = split(body, "rows", [8, 1, -1])
    if (systemsArea && checksArea) {
      this.systemsTable(systemsArea)
      this.checksTable(checksArea)
    }
  }

  systemsTable(area: Rect): void {
    const [title, list] = split(area, "rows", [1, -1])
    if (!title || !list) {
      return
    }
    this.rule(title, "SYSTEMS")
    const narrow = this.layout === "narrow"
    const columns: TableColumn[] = narrow
      ? [{ label: "System", width: 8 }, { label: "State" }, { label: "Load", width: 5, align: "right" }]
      : [
          { label: "System", width: 8 },
          { label: "Path" },
          { label: "State", width: 10 },
          { label: "Load", width: 5, align: "right" },
          { label: "p95", width: 8, align: "right" },
          { label: "Up", width: 6, align: "right" },
        ]
    const rows: TableRow[] = this.model.systems.map((row) => {
      const state = `${stateMark(row.state)} ${row.state}`
      const load = `${Math.round(row.load)}%`
      return {
        value: row.id,
        cells: narrow
          ? [row.id, state, load]
          : [row.id, row.path, state, load, `${row.p95Ms.toFixed(1)} ms`, uptime(row.uptimeSec)],
      }
    })
    const handlers = this.handlers
    Table.Root(
      this.frame,
      {
        id: "systems",
        label: "Systems",
        columns,
        rows,
        value: "",
        highlighted: this.model.selectedSystemId,
        autoFocus: true,
        ...this.tableProps(),
        onHighlight: (value) => {
          this.model.selectedSystemId = value
        },
        onValueChange: (value) => {
          if (value) {
            handlers?.onOpenSystem(value)
          }
        },
      },
      (root) => Table.Content(root, list),
    )
  }

  checksTable(area: Rect): void {
    const [title, list] = split(area, "rows", [1, -1])
    if (!title || !list) {
      return
    }
    this.rule(title, "CHECKS")
    const narrow = this.layout === "narrow"
    const columns: TableColumn[] = narrow
      ? [{ label: "Check" }, { label: "Result", width: 10 }]
      : [
          { label: "Check" },
          { label: "Result", width: 10 },
          { label: "Time", width: 7, align: "right" },
          { label: "Ran", width: 9, align: "right" },
        ]
    const rows: TableRow[] = this.model.checks.map((item) => {
      const result = `${checkMark(item.result)} ${item.result}`
      return {
        value: item.id,
        cells: narrow
          ? [item.id, result]
          : [item.id, result, `${(item.durationMs / 1000).toFixed(1)} s`, item.result === "queued" ? "" : ago(item.ranAgoSec)],
      }
    })
    const handlers = this.handlers
    Table.Root(
      this.frame,
      {
        id: "checks",
        label: "Checks",
        columns,
        rows,
        value: "",
        highlighted: this.model.selectedCheckId,
        ...this.tableProps(),
        onHighlight: (value) => {
          this.model.selectedCheckId = value
        },
        onValueChange: (value) => {
          if (value) {
            handlers?.onRunCheck(value)
          }
        },
      },
      (root) => Table.Content(root, list),
    )
  }

  systemTrace(area: Rect): void {
    const row = this.model.system(this.model.selectedSystemId) ?? this.model.systems[0]
    if (!row) {
      return
    }
    const [head, plot, axis] = split(area, "rows", [1, -1, 1])
    if (!head || !plot || !axis || plot.rows < 2) {
      return
    }
    const p = this.palette
    this.rule(head, `${row.id.toUpperCase()} load %`, `${row.path} · ${Math.round(row.load)}%`)
    const values = row.history.subarray(Math.max(0, row.history.length - plot.columns))
    drawOscilloscopePlot(this.frame, plot, values, {
      palette: p,
      min: 0,
      max: 100,
      cursor: null,
      reducedMotion: this.reducedMotion,
    })
    const seconds = (plot.columns * TICK) / 1000
    text(this.frame, axis.x, axis.y, `-${seconds.toFixed(0)}s`, this.ink(p.faint), axis)
    text(this.frame, axis.x + axis.columns - 3, axis.y, "now", this.ink(p.faint), axis)
  }

  // Events

  events(body: Rect): void {
    const p = this.palette
    const narrow = this.layout === "narrow"
    const model = this.model
    const shown = model.filteredEvents()
    const count = `${shown.length} of ${model.events.length}`
    const handlers = this.handlers
    const [controls, second, , list] = split(body, "rows", [1, narrow ? 1 : 0, 1, -1])
    if (!controls || !second || !list) {
      return
    }
    const levelWidth = 24
    const countX = controls.x + controls.columns - widthOf(count)
    const fieldEnd = narrow ? countX - 2 : countX - levelWidth - 4
    text(this.frame, controls.x, controls.y, "/", this.ink(p.faint), controls)
    Input.Root(
      this.frame,
      {
        id: "filter",
        label: "Filter",
        value: model.filterText,
        placeholder: "Filter events",
        style: this.ground(p.well),
        onValueChange: (value) => handlers?.onFilter(value),
      },
      (root) => Input.Field(root, rect(controls.x + 2, controls.y, fieldEnd - controls.x - 2, 1)),
    )
    const levelArea = narrow ? rect(second.x, second.y, levelWidth, 1) : rect(fieldEnd + 2, controls.y, levelWidth, 1)
    Tabs.Root(
      this.frame,
      {
        id: "level",
        label: "Level",
        items: LEVEL_ITEMS,
        value: model.levelFilter,
        style: this.ground(),
        onValueChange: (value) => {
          if (isLevel(value)) {
            handlers?.onLevel(value)
          }
        },
      },
      (root) => Tabs.List(root, levelArea),
    )
    text(this.frame, countX, controls.y, count, this.ink(p.muted), controls)

    const columns: TableColumn[] = narrow
      ? [{ label: "Time", width: 8 }, { label: "Level", width: 5 }, { label: "Message" }]
      : [{ label: "Time", width: 8 }, { label: "System", width: 6 }, { label: "Level", width: 5 }, { label: "Message" }]
    const rows: TableRow[] = []
    for (let index = shown.length - 1; index >= 0; index--) {
      const event = shown[index]
      if (!event) {
        continue
      }
      rows.push({
        value: String(event.id),
        cells: narrow
          ? [event.timestamp, event.level, event.message]
          : [event.timestamp, event.system, event.level, event.message],
      })
    }
    Table.Root(
      this.frame,
      {
        id: "events",
        label: "Events",
        columns,
        rows,
        autoFocus: true,
        ...this.tableProps(),
      },
      (root) => Table.Content(root, list),
    )
    if (rows.length === 0 && list.rows > 1) {
      text(this.frame, list.x, list.y + 1, "No events match.", this.ink(p.muted), list)
    }
  }

  // Tokens

  tokens(body: Rect): void {
    const p = this.palette
    const narrow = this.layout === "narrow"
    // As many swatches a row as fit with their hex and a gap, in rows of even length.
    const fit = Math.max(1, Math.min(10, Math.floor((body.columns + 1) / 8)))
    const groups = Math.ceil(10 / fit)
    const perRow = Math.ceil(10 / groups)
    const groupRows = groups === 1 ? 3 : 2
    const [rampTitle, ramp, , colors, , ditherTitle, dither] = split(body, "rows", [
      1,
      groups * groupRows,
      1,
      narrow ? 9 : 6,
      1,
      1,
      3,
    ])
    if (!rampTitle || !ramp || !colors || !ditherTitle || !dither) {
      return
    }
    this.rule(rampTitle, "NEUTRAL", "10 steps")
    for (let group = 0; group < groups; group++) {
      const from = group * perRow
      this.rampRow(rect(ramp.x, ramp.y + group * groupRows, ramp.columns, groupRows), from, Math.min(10, from + perRow), perRow)
    }
    const signal: [string, number][] = [
      ["signal", p.signal],
      ["bright", p.signalBright],
      ["dim", p.signalDim],
      ["subtle", p.signalSubtle],
    ]
    const data: [string, number][] = [
      ["phosphor", p.data.phosphor],
      ["astral", p.data.astral],
      ["flame", p.data.flame],
      ["magenta", p.data.magenta],
      ["chrome", p.data.chrome],
    ]
    const status: [string, number][] = [
      ["success", p.success],
      ["warning", p.warning],
      ["danger", p.destructive],
    ]
    if (narrow) {
      const [left, right] = split(colors, "columns", [-1, -1], 1)
      if (left && right && colors.rows > 0) {
        const signalRows = Math.min(5, colors.rows)
        const statusRows = Math.max(0, colors.rows - signalRows)
        this.colorColumn(rect(left.x, left.y, left.columns, signalRows), "SIGNAL", signal)
        if (statusRows > 0) {
          this.colorColumn(rect(left.x, left.y + signalRows, left.columns, statusRows), "STATUS", status)
        }
        this.colorColumn(right, "DATA", data)
      }
    } else {
      const [a, b, c] = split(colors, "columns", [-1, -1, -1], 2)
      if (a && b && c) {
        this.colorColumn(a, "SIGNAL", signal)
        this.colorColumn(b, "DATA", data)
        this.colorColumn(c, "STATUS", status)
      }
    }
    if (ditherTitle.rows > 0 && dither.rows > 0) {
      this.rule(ditherTitle, "DITHER", "Bayer 4x4")
      drawDitherSwatches(this.frame, rect(dither.x, dither.y, Math.min(dither.columns, 60), dither.rows), p)
    }
  }

  /** Ramp steps `from` to `to` as painted swatches with the step on them and the hex under them. */
  rampRow(area: Rect, from: number, to: number, perRow: number): void {
    const p = this.palette
    const each = Math.min(12, Math.floor((area.columns + 1) / perRow))
    for (let index = from; index < to; index++) {
      const color = p.ramp[index] ?? 0
      const x = area.x + (index - from) * each
      const swatch = rect(x, area.y, each - 1, area.rows - 1)
      paint(this.frame, swatch, { bg: hex(color) })
      // The step in whichever ramp end reads on the swatch.
      const onLight = index >= 5 === (p.mode === "dark")
      const stepInk = onLight ? (p.mode === "dark" ? p.canvas : p.ink) : p.mode === "dark" ? p.ink : p.canvas
      text(this.frame, x, area.y, String(index + 1), this.ink(stepInk, color), swatch)
      text(this.frame, x, area.y + swatch.rows, hex(color), this.ink(p.muted), rect(x, area.y + swatch.rows, each - 1, 1))
    }
  }

  colorColumn(area: Rect, title: string, tokens: readonly [string, number][]): void {
    const p = this.palette
    text(this.frame, area.x, area.y, title, this.ink(p.muted, p.canvas, true), area)
    // Hex one cell after the column's longest name, so a narrow column keeps all seven digits.
    const hexAt = 3 + Math.max(...tokens.map(([name]) => widthOf(name))) + 1
    tokens.forEach(([name, color], index) => {
      const y = area.y + 1 + index
      if (y >= area.y + area.rows) {
        return
      }
      const line = rect(area.x, y, area.columns, 1)
      text(this.frame, area.x, y, "██", this.ink(color), line)
      text(this.frame, area.x + 3, y, name, this.ink(p.muted), line)
      text(this.frame, area.x + hexAt, y, hex(color), this.ink(p.ink), line)
    })
  }

  // Footer and dialogs

  footer(area: Rect): void {
    const p = this.palette
    const handlers = this.handlers
    const switches = 20
    const help = rect(area.x, area.y, area.columns - switches - 2, 1)
    drawHelp(this.frame, help, this.layout === "narrow" ? FOOTER_NARROW : FOOTER[this.model.view], {
      style: { fg: hex(p.muted), bg: hex(p.canvas) },
    })
    const x = area.x + area.columns - switches
    Switch.Root(
      this.frame,
      {
        id: "live",
        label: "Live",
        checked: !this.model.paused,
        style: this.ground(),
        onCheckedChange: (checked) => handlers?.onLive(checked),
      },
      (root) => Switch.Content(root, rect(x, area.y, 6, 1)),
    )
    Switch.Root(
      this.frame,
      {
        id: "dark",
        label: "Dark theme",
        checked: this.model.theme === "dark",
        style: this.ground(),
        onCheckedChange: (checked) => handlers?.onDark(checked),
      },
      (root) => Switch.Content(root, rect(x + 8, area.y, 12, 1)),
    )
  }

  systemDialog(): void {
    const p = this.palette
    const model = this.model
    const row = model.system(model.selectedSystemId)
    const handlers = this.handlers
    const box = center(this.frame.rect, Math.min(40, this.frame.rect.columns - 4), 9)
    Dialog.Root(
      this.frame,
      {
        id: "system",
        label: "System",
        open: model.systemDialogOpen && row !== undefined,
        title: row ? row.id : "",
        style: this.ground(p.raised),
        onOpenChange: (open) => {
          model.systemDialogOpen = open
        },
      },
      (root) =>
        Dialog.Content(root, box, (content) => {
          if (!row) {
            return
          }
          const inner = rect(content.rect.x + 1, content.rect.y, content.rect.columns - 2, content.rect.rows)
          text(this.frame, inner.x, inner.y, truncate(row.path, inner.columns), this.ink(p.muted, p.raised), inner)
          const at = text(this.frame, inner.x, inner.y + 1, `${stateMark(row.state)} ${row.state}`, this.ink(this.stateColor(row.state), p.raised), inner)
          text(this.frame, at, inner.y + 1, ` · ${Math.round(row.load)}% · ${row.p95Ms.toFixed(1)} ms`, this.ink(p.muted, p.raised), inner)
          Listbox.Root(
            this.frame,
            {
              id: "system-actions",
              label: "Actions",
              items: [
                { value: "restart", label: "Restart" },
                { value: "pause", label: row.state === "paused" ? "Resume" : "Pause" },
              ],
              value: "",
              style: this.ground(p.raised),
              onValueChange: (value) => handlers?.onSystemAction(value),
            },
            (menu) => Listbox.Content(menu, rect(content.rect.x, inner.y + 3, content.rect.columns, 2)),
          )
          text(this.frame, inner.x, inner.y + 6, "enter runs · esc closes", this.ink(p.faint, p.raised), inner)
        }),
    )
  }

  helpDialog(): void {
    const p = this.palette
    const model = this.model
    const height = HELP_ROWS.length + 4
    const box = center(this.frame.rect, Math.min(46, this.frame.rect.columns - 4), Math.min(height, this.frame.rect.rows - 2))
    Dialog.Root(
      this.frame,
      {
        id: "help",
        label: "Keys",
        open: model.helpDialogOpen,
        title: "Keys",
        style: this.ground(p.raised),
        onOpenChange: (open) => {
          model.helpDialogOpen = open
        },
      },
      (root) =>
        Dialog.Content(root, box, (content) => {
          const inner = rect(content.rect.x + 1, content.rect.y, content.rect.columns - 2, content.rect.rows)
          HELP_ROWS.forEach(([keys, description], index) => {
            const y = inner.y + index
            if (y >= inner.y + inner.rows - 2) {
              return
            }
            text(this.frame, inner.x, y, keys, this.ink(p.ink, p.raised, true), inner)
            text(this.frame, inner.x + 14, y, description, this.ink(p.muted, p.raised), inner)
          })
          text(this.frame, inner.x, inner.y + inner.rows - 1, "Numbers are simulated.", this.ink(p.faint, p.raised), inner)
        }),
    )
  }
}
