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
  DashboardModel,
  FRAME_WINDOW,
  type DashEvent,
  type LevelFilter,
  type Metric,
  type MetricId,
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
  pixelDigitsWidth,
} from "./pixels.ts"
import type { Host } from "./source.ts"

export interface DashboardOptions {
  host?: Host
  onCheck?: (id: string) => void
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
  allowAgentStep: (step: AgentStepLike) => boolean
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
  systems: [entry("1-4", "view"), entry("↑↓", "move"), entry("enter", "run/cancel"), entry("?", "keys"), entry("q", "quit")],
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
  ["Enter", "Run or cancel check"],
  ["Tab", "Next control"],
  ["Esc", "Close, back to live, clear"],
  ["q  Ctrl+C", "Quit"],
]

function isView(value: string): value is ViewId {
  return (VIEW_IDS as readonly string[]).includes(value)
}

function isLevel(value: string): value is LevelFilter {
  return value === "all" || value === "info" || value === "warn" || value === "error"
}

function rect(x: number, y: number, columns: number, rows: number): Rect {
  return { x, y, columns: Math.max(0, columns), rows: Math.max(0, rows) }
}

function formatValue(item: Metric, value: number): string {
  if (!item.count) return "-"
  return value.toFixed(value >= 100 ? 0 : value >= 10 ? 1 : item.places)
}

function deltaText(item: Metric): string {
  if (item.delta === null) return ""
  const size = Math.abs(item.delta)
  if (size < 0.05) return ""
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

function checkMark(result: Check["result"]): string {
  return result === "pass" || result === "fail" ? SQUARE : HOLLOW
}

export function createDashboard(options: DashboardOptions = {}): Dashboard {
  const model = new DashboardModel(options.host ?? "local", options.theme ?? "dark", options.onCheck)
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
    const items = model.metrics
    const at = items.findIndex((item) => item.id === model.metric)
    model.metric = items[(at + step + items.length) % items.length].id
    model.scrubOffset = null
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
    if (step.ref === "checks" || (step.action === "press" && step.args.some((key) => key.toLowerCase() === "enter"))) {
      model.log("agent", "warn", "Run checks from the terminal")
      return false
    }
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
    const start = performance.now()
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
        model.scrubOffset = null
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
      onRunCheck: (id) => {
        model.runCheck(id)
      },
    })
    model.recordFrame(frame.time, performance.now() - start)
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
    const warmingUp = this.model.fpsReadyAt === null || this.frame.time < this.model.fpsReadyAt
    const fps = this.reducedMotion || this.model.paused || this.model.view !== "overview" || warmingUp
      ? "" : ` · ${this.frame.fps} fps`
    const source = this.layout === "wide" ? ` · ${this.model.host}` : ""
    const rest = ` · ${this.model.theme}${source}${fps}`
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
        items: this.model.metrics.map((item) => ({ value: item.id, label: item.label })),
        value: this.model.metric,
        style: this.ground(),
        onValueChange: (value) => {
          const item = this.model.metrics.find((entry) => entry.id === value)
          if (item) handlers?.onMetric(item.id)
        },
      },
      (root) => Tabs.List(root, tabs),
    )
    const item = this.model.metrics.find((entry) => entry.id === this.model.metric)!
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
    if (item.delta === null || Math.abs(item.delta) < 1 || item.id === "output") {
      return p.muted
    }
    const better = item.delta < 0
    return better ? p.success : p.destructive
  }

  metricCards(area: Rect): void {
    const p = this.palette
    const handlers = this.handlers
    const wide = this.layout === "wide"
    const cards = split(area, "columns", this.model.metrics.map(() => -1), 1)
    Tabs.Root(
      this.frame,
      {
        id: "metric",
        label: "Metric",
        items: this.model.metrics.map((item) => ({ value: item.id, label: item.label })),
        value: this.model.metric,
        style: this.ground(),
        onValueChange: (value) => {
          const item = this.model.metrics.find((entry) => entry.id === value)
          if (item) handlers?.onMetric(item.id)
        },
      },
      (root) =>
        Tabs.List(root, area, (list) => {
          this.model.metrics.forEach((item, index) => {
            const card = cards[index]
            const id = item.id
            if (!card) {
              return
            }
            Tabs.Item(
              list,
              card,
              (part) => {
                const open = this.model.metric === id
                const bg = open ? p.raised : p.well
                const focused = open && part.focusWithin
                paint(this.frame, card, { bg: hex(bg) })
                const inner = rect(card.x + 1, card.y, card.columns - 2, card.rows)
                const label = `${open ? SQUARE : HOLLOW} ${item.label}`
                const labelColor = focused ? p.signalBright : open ? p.signal : p.muted
                const delta = inner.columns >= 15 ? deltaText(item) : ""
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
                if (wide && item.count >= 32 && spark.x > inner.x + digits + 1) {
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
              { value: id, label: item.label },
            )
          })
        }),
    )
  }

  plot(head: Rect, area: Rect, axis: Rect): void {
    const p = this.palette
    const frame = this.frame
    const model = this.model
    const item = model.metrics.find((entry) => entry.id === model.metric)!
    const width = Math.max(1, area.columns)
    this.plotWidth = width
    model.setWindow(width)
    const history = item.history
    const values = history.subarray(history.length - Math.min(item.count, width + 1))
    const floor = item.id === "frame" || item.id === "page" ? 2 : 0.1
    const span = Math.max(floor, (item.max - item.min) * 1.3, item.max * 0.01)
    const low = Math.max(0, (item.min + item.max - span) / 2)
    const high = low + span

    const timing = item.id === "frame" || item.id === "draw"
    const pointer = frame.pointer
    const hovering =
      !model.helpDialogOpen &&
      pointer.x >= area.x &&
      pointer.x < area.x + area.columns &&
      pointer.y >= area.y &&
      pointer.y < area.y + area.rows
    const scrub = model.scrubOffset === null ? null : Math.min(width - 1, model.scrubOffset)
    const cursor = hovering ? pointer.x - area.x : scrub

    const process = item.id === "cpu" || item.id === "memory"
    const title = `${process ? "TUI " : ""}${item.label} ${item.unit}`
    let reading: string
    const last = history.length - 1
    if (!item.count) {
      reading = "Waiting for samples"
    } else if (cursor !== null) {
      const back = width - 1 - cursor
      const age = item.times[last] - item.times[last - back]
      const when = back === 0 ? "now" : `-${(age / 1000).toFixed(2)}s`
      reading = back >= item.count ? "No sample" : `${when}  ${formatValue(item, history[last - back])} ${item.unit}`
    } else if (this.layout === "narrow") {
      reading = `p95 ${formatValue(item, item.p95)}`
    } else {
      reading = `min ${formatValue(item, item.min)} · p95 ${formatValue(item, item.p95)} · max ${formatValue(item, item.max)}`
    }
    const phase = timing ? (frame.time - item.times[last]) / FRAME_WINDOW : (performance.now() - item.times[last]) / TICK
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
            phase: model.paused || cursor !== null ? undefined : phase,
            reducedMotion: this.reducedMotion,
          })
        }),
    )

    const faint = this.ink(p.faint)
    const length = Math.min(width, item.count)
    if (length > 1) {
      const seconds = (item.times[last] - item.times[last - length + 1]) / 1000
      const age = `-${seconds.toFixed(1)}s`
      if (length >= age.length + 5) text(frame, axis.x + width - length, axis.y, age, faint, axis)
    }
    text(frame, axis.x + width - 3, axis.y, model.paused ? "end" : "now", faint, axis)
  }

  systemLines(area: Rect): void {
    const p = this.palette
    this.model.systems.slice(0, area.rows).forEach((row, index) => {
      const y = area.y + index
      text(this.frame, area.x, y, row.id.toUpperCase(), this.ink(p.signal), area)
      text(this.frame, area.x + 8, y, truncate(row.value, area.columns - 8), this.ink(p.ink), area)
    })
  }

  systemsSummary(area: Rect): void {
    const [title, rest] = split(area, "rows", [1, -1])
    this.rule(title, "SYSTEMS", this.model.host === "local" ? "local · CPU and RSS for TUI" : "browser")
    this.systemLines(rest)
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
    const [status, , checks, , logs] = split(body, "rows", [this.model.systems.length + 1, 1, 8, 1, -1])
    this.systemsSummary(status)
    this.checksTable(checks)
    if (logs.rows > 1) this.eventsTail(logs)
  }

  checksTable(area: Rect): void {
    const [title, list] = split(area, "rows", [1, -1])
    if (!title || !list) {
      return
    }
    this.rule(title, this.model.host === "browser" ? "ROUTE CHECKS" : "CHECKS", "Enter runs or cancels")
    const narrow = this.layout === "narrow"
    const columns: TableColumn[] = narrow
      ? [{ label: "Check" }, { label: "Result", width: 12 }]
      : [
          { label: "Check" },
          { label: "Result", width: 12 },
          { label: "Time", width: 7, align: "right" },
          { label: "Ran", width: 9, align: "right" },
        ]
    const rows: TableRow[] = this.model.checks.map((item) => {
      const result = `${checkMark(item.result)} ${item.result}`
      const elapsed = performance.now() - item.changedAt
      const duration = item.result === "running" ? elapsed : item.durationMs
      const time = item.result === "idle" ? "" : duration < 1000 ? `${Math.round(duration)}ms` : `${(duration / 1000).toFixed(1)}s`
      return {
        value: item.id,
        cells: narrow
          ? [item.id, result]
          : [item.id, result, time, item.result === "idle" || item.result === "running" ? "" : ago(elapsed / 1000)],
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
        autoFocus: true,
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
      : [{ label: "Time", width: 8 }, { label: "Source", width: 13 }, { label: "Level", width: 5 }, { label: "Message" }]
    const rows: TableRow[] = []
    for (let index = shown.length - 1; index >= 0; index--) {
      const event = shown[index]
      if (!event) {
        continue
      }
      rows.push({
        value: String(event.id),
        cells: narrow
          ? [event.timestamp, event.level, event.system + " " + event.message]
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
          text(this.frame, inner.x, inner.y + inner.rows - 1, "Frame interval · Draw time", this.ink(p.faint, p.raised), inner)
        }),
    )
  }
}
