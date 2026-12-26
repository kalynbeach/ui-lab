import { createTestApp, type Frame } from "tui"
import { createAgent } from "tui/agent"
import { describe, expect, it, vi } from "vitest"
import { startClock } from "./dashboard/clock.ts"
import { TICK } from "./dashboard/model.ts"
import { DARK_PALETTE, hex, LIGHT_PALETTE, type ThemeMode } from "./dashboard/palette.ts"
import { drawPixelDigits } from "./dashboard/pixels.ts"
import { createDashboard, type DashboardOptions } from "./dashboard/view.ts"

function setup(columns = 80, rows = 24, options: DashboardOptions = {}, fps?: number) {
  const themes: ThemeMode[] = []
  let quits = 0
  const dashboard = createDashboard({
    onThemeChange: (mode) => themes.push(mode),
    onQuit: () => {
      quits++
    },
    ...options,
  })
  const app = createTestApp({ columns, rows, mouse: true, fps, view: dashboard.view, keys: dashboard.keys })
  return { app, dashboard, model: dashboard.getModel(), themes, quits: () => quits }
}

type TestApp = ReturnType<typeof setup>["app"]

function screen(app: TestApp): string {
  return app.screen().join("\n")
}

function at(app: TestApp, needle: string): { x: number; y: number } {
  const found = app.find(needle)
  if (!found) {
    throw new Error(`"${needle}" is not on the screen:\n${screen(app)}`)
  }
  return found
}

/** Moves the pointer to a cell, as a terminal reports a move with no button down. */
function hover(app: TestApp, x: number, y: number) {
  app.input(`\x1b[<35;${x + 1};${y + 1}M`)
}

describe("layout", () => {
  it("draws the wide layout at 108 by 36", () => {
    const { app } = setup(108, 36)
    const text = screen(app)
    expect(text).toContain("Overview  Systems  Events  Tokens")
    expect(text).toContain("■ live · dark · local")
    expect(text).toContain("Waiting for samples")
    expect(text).toContain("GIT")
    expect(text).toContain("■ Live  ■ Dark theme")
    // The plot is 15 rows: the chart's head, then the plot, then the axis.
    const head = at(app, "FRAME ms ─")
    const axis = at(app, "now")
    expect(axis.y - head.y - 1).toBe(15)
  })

  it("draws the compact layout at 80 by 24", () => {
    const { app } = setup(80, 24)
    const lines = app.screen()
    expect(lines).toHaveLength(24)
    expect(lines[1]).toContain("ui-lab   Overview  Systems  Events  Tokens")
    expect(lines[1]?.trimEnd().endsWith("dark")).toBe(true)
    for (const name of ["FRAME", "DRAW", "CPU", "RSS"]) {
      expect(lines[3]).toContain(name)
    }
    const text = lines.join("\n")
    expect(text).toContain("SYSTEMS")
    expect(text).toContain("EVENTS ─")
    expect(lines[22]).toContain("1-4 view")
    expect(lines[22]).toContain("■ Live  ■ Dark theme")
  })

  it("draws the narrow layout at 40 by 30", () => {
    const { app } = setup(40, 30)
    const lines = app.screen()
    expect(lines[0]).toMatch(/^ ui-lab +■ live$/)
    expect(lines[1]).toContain("Overview  Systems  Events  Tokens")
    expect(lines[3]).toContain("FRAME  DRAW  CPU  RSS")
    expect(lines.join("\n")).toContain("SYSTEMS")
    expect(lines[29]).toContain("? keys · q quit")
    expect(lines[29]).toContain("■ Live  ■ Dark theme")
  })

  it("asks for room below 40 by 20", () => {
    const { app } = setup(30, 15)
    expect(app.screen().join("\n").trim()).toBe("Needs 40 by 20.")
    app.resize(80, 24)
    expect(screen(app)).toContain("Overview")
  })
})

describe("theme", () => {
  it("draws Kevelle dark colors", () => {
    const { app } = setup()
    expect(app.cell(0, 0).bg).toBe("#000000")
    const live = at(app, "■ live")
    expect(app.cell(live.x, live.y).fg).toBe("#93f29a")
    const card = at(app, "■ FRAME")
    expect(app.cell(card.x, card.y)).toMatchObject({ fg: "#93f29a", bg: "#101010" })
  })

  it("draws Kevelle light colors", () => {
    const { app } = setup(80, 24, { theme: "light" })
    expect(app.cell(0, 0).bg).toBe("#ffffff")
    const live = at(app, "■ live")
    expect(app.cell(live.x, live.y).fg).toBe("#0004fd")
    expect(screen(app)).toContain("■ live · light")
  })

  it("keeps the grounds exact in pixel cells, so text over them has no seam", () => {
    for (const palette of [DARK_PALETTE, LIGHT_PALETTE]) {
      for (const ground of [palette.canvas, palette.well, palette.raised]) {
        const app = createTestApp({
          columns: 4,
          rows: 3,
          view: (frame: Frame) => {
            drawPixelDigits(frame, 0, 0, "1", palette.ink, ground)
          },
        })
        // The digit 1 leaves its third column unlit: both halves are the ground.
        expect(app.cell(2, 0)).toMatchObject({ fg: hex(ground), bg: hex(ground) })
      }
    }
  })
})

describe("keys", () => {
  it("switches views with 1 to 4 and with the tabs", () => {
    const { app, model } = setup()
    app.press("2")
    expect(model.view).toBe("systems")
    expect(screen(app)).toContain("CHECKS")
    app.press("3")
    expect(model.view).toBe("events")
    app.press("4")
    expect(model.view).toBe("tokens")
    expect(screen(app)).toContain("NEUTRAL")
    app.press("1")
    expect(model.view).toBe("overview")

    expect(app.focus("view")).toBe(true)
    app.press("right")
    expect(model.view).toBe("systems")
    const tab = at(app, "Events  Tokens")
    app.click(tab.x + 1, tab.y)
    expect(model.view).toBe("events")
  })

  it("cycles the metric with m and M", () => {
    const { app, model } = setup()
    app.press("m")
    expect(model.metric).toBe("draw")
    expect(screen(app)).toContain("DRAW ms ─")
    app.press("M")
    app.press("M")
    expect(model.metric).toBe("memory")
  })

  it("pauses and resumes with p and Space", () => {
    const { app, model } = setup(80, 24, {}, 30)
    app.press("p")
    expect(model.paused).toBe(true)
    expect(screen(app)).toContain("□ paused")
    model.update({ type: "sample", id: "cpu", value: 12 })
    expect(model.metrics[2].count).toBe(0)
    app.press("space")
    model.update({ type: "sample", id: "cpu", value: 17 })
    expect(model.metrics[2].value).toBe(17)
    expect(model.events.map((event) => event.message)).toEqual(
      expect.arrayContaining(["Plots paused", "Plots resumed"]),
    )
  })

  it("toggles the theme with t and reports it", () => {
    const { app, model, themes } = setup()
    app.press("t")
    expect(model.theme).toBe("light")
    expect(app.cell(0, 0).bg).toBe("#ffffff")
    app.press("t")
    expect(themes).toEqual(["light", "dark"])
    expect(model.events.at(-1)?.message).toBe("Theme set to dark")
  })

  it("quits with q and Ctrl+C", () => {
    const { app, quits } = setup()
    app.press("q")
    app.press("ctrl+c")
    expect(quits()).toBe(2)
  })

  it("scrubs the plot with the keys and goes back to live with Escape", () => {
    const { app, model } = setup(80, 24, {}, 60)
    app.advance(250)
    app.advance(250)
    expect(app.focused()).toBe("scrub/content")
    app.press("left")
    expect(model.scrubOffset).not.toBeNull()
    const head = at(app, "FRAME ms ─")
    expect(app.screen()[head.y]).toContain("-0.25s  250 ms")
    app.press("home")
    expect(model.scrubOffset).toBe(0)
    app.press("end")
    expect(model.scrubOffset).toBeNull()
    app.press("left")
    app.press("escape")
    expect(model.scrubOffset).toBeNull()
  })

  it("scrubs with a click and previews on hover", () => {
    const { app, model } = setup()
    const head = at(app, "FRAME ms ─")
    const top = head.y + 1
    hover(app, head.x + 20, top + 1)
    expect(model.scrubOffset).toBeNull()
    expect(app.screen()[head.y]).toContain("Waiting for samples")
    app.click(head.x + 10, top + 1)
    expect(model.scrubOffset).toBe(10)
  })

  it("ignores the plot under an open dialog", () => {
    const { app, model } = setup()
    const head = at(app, "FRAME ms ─")
    app.press("?")
    expect(model.helpDialogOpen).toBe(true)
    expect(screen(app)).toContain("Frame interval")
    app.click(head.x + 3, head.y + 2)
    expect(model.scrubOffset).toBeNull()
    app.press("escape")
    expect(model.helpDialogOpen).toBe(false)
  })

  it("closes a dialog, then goes live, then clears the filter on Escape", () => {
    const { app, model } = setup()
    model.filterText = "frame"
    app.press("left")
    app.press("?")
    app.press("escape")
    expect(model.helpDialogOpen).toBe(false)
    expect(model.scrubOffset).not.toBeNull()
    app.press("escape")
    expect(model.scrubOffset).toBeNull()
    expect(model.filterText).toBe("frame")
    app.press("escape")
    expect(model.filterText).toBe("")
  })
})

describe("systems view", () => {
  it("runs and cancels the highlighted check without inferring a result from elapsed time", () => {
    const calls: string[] = []
    const { app, model } = setup(80, 24, { onCheck: id => calls.push(id) }, 60)
    app.press("2")
    expect(app.focused()).toBe("checks/content")
    expect(screen(app)).not.toContain("pass")
    app.press("down")
    app.press("enter")
    expect(calls).toEqual(["typecheck"])
    model.update({ type: "check", id: "typecheck", result: "running", durationMs: 0 })
    app.advance(TICK * 200)
    expect(screen(app)).toContain("□ running")
    app.press("enter")
    expect(calls).toEqual(["typecheck", "typecheck"])
    model.update({ type: "check", id: "typecheck", result: "cancelled", durationMs: 1300 })
    app.advance(250)
    expect(screen(app)).toContain("cancelled")
    expect(screen(app)).toContain("1.3s")
  })

  it("shows actual browser sources and route checks", () => {
    const { app, model } = setup(108, 36, { host: "browser" })
    model.update({ type: "status", id: "audio", value: "44.1 kHz" })
    model.update({ type: "check", id: "/ui", result: "fail", durationMs: 72 })
    app.press("2")
    expect(screen(app)).toContain("44.1 kHz")
    expect(screen(app)).toContain("/wave-player")
    expect(screen(app)).toContain("■ fail")
    expect(screen(app)).not.toContain("typecheck")
  })
})

describe("events view", () => {
  it("filters events as the filter is typed", () => {
    const { app, model } = setup()
    model.log("screen", "info", "frame ready")
    app.press("/")
    expect(model.view).toBe("events")
    expect(app.focused()).toBe("filter/field")
    app.type("frame")
    expect(model.filterText).toBe("frame")
    const shown = model.filteredEvents()
    expect(shown.length).toBeGreaterThan(0)
    expect(shown.length).toBeLessThan(model.events.length)
    expect(screen(app)).toContain(`${shown.length} of ${model.events.length}`)
    app.type("zzz")
    expect(screen(app)).toContain("No events match.")
    app.press("escape")
    expect(model.filterText).toBe("")
    expect(app.focused()).toBe("events/content")
  })

  it("filters by level with the level tabs", () => {
    const { app, model } = setup()
    model.log("server", "warn", "Unreachable")
    app.press("3")
    const warn = at(app, "Warn")
    app.click(warn.x, warn.y)
    expect(model.levelFilter).toBe("warn")
    const shown = model.filteredEvents()
    expect(shown.length).toBeGreaterThan(0)
    expect(shown.every((event) => event.level === "warn")).toBe(true)
    expect(screen(app)).not.toMatch(/\binfo\b/)
  })

  it("types into the filter instead of running keys", () => {
    const { app, model, quits } = setup()
    app.press("/")
    app.type("q1t")
    expect(model.filterText).toBe("q1t")
    expect(model.view).toBe("events")
    expect(model.theme).toBe("dark")
    expect(quits()).toBe(0)
  })
})

describe("tokens view", () => {
  it("shows the ramp, the color tokens and the dither scale", () => {
    const { app } = setup()
    app.press("4")
    const text = screen(app)
    for (const color of ["#030303", "#6e7275", "#fafafa", "#93f29a", "#4785ff", "#2aa240", "#f5594a"]) {
      expect(text).toContain(color)
    }
    for (const label of ["SIGNAL", "DATA", "STATUS", "12%", "25%", "50%", "75%", "ramp"]) {
      expect(text).toContain(label)
    }
    // Each ramp swatch is painted in its own color, above its hex.
    const first = at(app, "#030303")
    expect(app.cell(first.x + 2, first.y - 1).bg).toBe("#030303")
  })
})

describe("agent", () => {
  it("lists the labeled controls", () => {
    const { app, dashboard } = setup()
    const agent = createAgent(app, { allow: dashboard.allowAgentStep })
    const components = agent.snapshot().components
    const labels = Object.fromEntries(components.map((item) => [item.ref, item.label]))
    expect(labels).toMatchObject({
      view: "View",
      metric: "Metric",
      scrub: "Scrub",
      live: "Live",
      dark: "Dark theme",
      help: "Keys",
    })
    expect(components.find((item) => item.ref === "scrub")?.actions).toContain("setValue")
  })

  it("drives views, the filter, the switches and the dialogs", () => {
    const { app, dashboard, model, themes } = setup()
    const agent = createAgent(app, { allow: dashboard.allowAgentStep })
    let result = agent.act({
      steps: [
        { ref: "View", action: "open", args: ["events"] },
        { ref: "Filter", action: "setValue", args: ["frame"] },
        { ref: "Level", action: "open", args: ["warn"] },
      ],
    })
    expect(result.ok).toBe(true)
    expect(model.view).toBe("events")
    expect(model.filterText).toBe("frame")
    expect(model.levelFilter).toBe("warn")

    result = agent.act({
      steps: [
        { ref: "Live", action: "toggle", args: [] },
        { ref: "Dark theme", action: "setChecked", args: ["false"] },
        { ref: "Keys", action: "open", args: [] },
      ],
    })
    expect(result.ok).toBe(true)
    expect(model.paused).toBe(true)
    expect(model.theme).toBe("light")
    expect(themes).toEqual(["light"])
    expect(model.helpDialogOpen).toBe(true)
    expect(agent.act({ steps: [{ ref: "Keys", action: "close", args: [] }] }).ok).toBe(true)
    expect(model.helpDialogOpen).toBe(false)

    result = agent.act({
      steps: [
        { ref: "View", action: "open", args: ["systems"] },
        { ref: "Checks", action: "select", args: ["lint"] },
      ],
    })
    expect(result.ok).toBe(false)
    expect(result.error).toContain("refused")
    expect(agent.act({ steps: [{ ref: "", action: "press", args: ["enter"] }] }).ok).toBe(false)
  })

  it("refuses to quit and says so", () => {
    const { app, dashboard, model, quits } = setup()
    const agent = createAgent(app, { allow: dashboard.allowAgentStep })
    for (const args of [["q"], ["Q"], ["ctrl+c"]]) {
      const result = agent.act({ steps: [{ ref: "", action: "press", args }] })
      expect(result.ok).toBe(false)
      expect(result.error).toContain("refused")
    }
    expect(quits()).toBe(0)
    expect(model.events.at(-1)).toMatchObject({ level: "warn", message: "Step refused: quit" })
    // A q or Q typed where the app's keys would take it quits, so both are refused too.
    expect(agent.act({ steps: [{ ref: "", action: "type", args: ["q"] }] }).error).toContain("refused")
    expect(agent.act({ steps: [{ ref: "", action: "type", args: ["Q"] }] }).error).toContain("refused")
    // Typed into the filter, it is only text.
    agent.act({ steps: [{ ref: "View", action: "open", args: ["events"] }] })
    expect(agent.act({ steps: [{ ref: "Filter", action: "type", args: ["q"] }] }).ok).toBe(true)
    expect(model.filterText).toBe("q")
    expect(quits()).toBe(0)
  })

  it("keeps the footer intact on Tokens at the 40x20 minimum", () => {
    const { app } = setup(40, 20)
    app.press("4")
    const footer = app.screen().at(-1) ?? ""
    expect(footer).toContain("? keys")
    expect(footer).toContain("q quit")
    expect(footer).not.toMatch(/q quit[0-9a-f]/i)
  })

  it("distinguishes unrecorded columns from actual measurements and handles long stalls once", () => {
    const { app, model } = setup(300, 36)
    for (let i = 0; i <= 280; i++) model.recordFrame(i * 250, 2)
    app.press("home")
    expect(screen(app)).toContain("No sample")
    model.recordFrame(100000, 1)
    expect(model.metrics[0].count).toBe(1)
  })
})

it("targets 60 draws a second while live and slows down for pause and reduced motion", () => {
  vi.useFakeTimers()
  try {
    const { model } = setup()
    const draw = vi.fn()
    const stop = startClock(model, draw, false)
    vi.advanceTimersByTime(1000)
    expect(draw.mock.calls.length).toBeGreaterThanOrEqual(59)
    expect(draw.mock.calls.length).toBeLessThanOrEqual(61)
    model.setPaused(true)
    draw.mockClear()
    vi.advanceTimersByTime(1000)
    expect(draw.mock.calls.length).toBeLessThanOrEqual(5)
    stop()
    model.setPaused(false)
    draw.mockClear()
    const stopReduced = startClock(model, draw, true)
    vi.advanceTimersByTime(1000)
    expect(draw).toHaveBeenCalledTimes(4)
    stopReduced()
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    vi.useRealTimers()
  }
})

it("excludes hidden time from frame samples and waits for a full second before showing fps again", () => {
  const { app, model } = setup(108, 36, { host: "browser" }, 60)
  app.advance(1200)
  expect(screen(app)).toContain(" fps")
  model.setHidden(true)
  app.advance(5000)
  model.setHidden(false)
  app.advance(10)
  expect(screen(app)).not.toContain(" fps")
  for (let i = 0; i < 10; i++) app.advance(10)
  expect(model.metrics[0]).toMatchObject({ count: 1, value: 10, max: 10 })
  app.advance(900)
  expect(screen(app)).toContain(" fps")
})

it("measures frame intervals and drawing cost separately and limits stats to visible samples", () => {
  const { model } = setup()
  for (let i = 1; i <= 10; i++) model.recordFrame(i * 10, 2)
  expect(model.metrics[0].value).toBe(10)
  expect(model.metrics[1].value).toBe(2)
  for (let i = 1; i <= 20; i++) model.update({ type: "sample", id: "cpu", value: i })
  expect(model.metrics[2]).toMatchObject({ min: 1, p95: 19, max: 20 })
  model.setWindow(4)
  expect(model.metrics[2]).toMatchObject({ min: 17, p95: 20, max: 20 })
})
