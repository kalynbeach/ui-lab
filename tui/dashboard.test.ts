import { createTestApp, type Frame } from "tui"
import { createAgent } from "tui/agent"
import { describe, expect, it } from "vitest"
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
    expect(text).toContain("■ live · dark · sim · 30 fps")
    expect(text).toContain("min ")
    expect(text).toContain("lib/audio")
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
    expect(lines[1]?.trimEnd().endsWith("30 fps")).toBe(true)
    for (const name of ["FRAME", "FEED", "AGENT", "EVENTS"]) {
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
    expect(lines[3]).toContain("FRAME  FEED  AGENT  EVENTS")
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
    expect(screen(app)).toContain("■ live · light · sim")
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
    expect(model.metric).toBe("feed")
    expect(screen(app)).toContain("FEED kHz ─")
    app.press("M")
    app.press("M")
    expect(model.metric).toBe("events")
  })

  it("pauses and resumes with p and Space", () => {
    const { app, model } = setup(80, 24, {}, 30)
    app.press("p")
    expect(model.paused).toBe(true)
    expect(screen(app)).toContain("□ paused")
    const ticks = model.ticks
    app.advance(TICK * 8)
    expect(model.ticks).toBe(ticks)
    app.press("space")
    expect(model.paused).toBe(false)
    app.advance(TICK * 8)
    expect(model.ticks).toBeGreaterThan(ticks)
    expect(model.events.map((event) => event.message)).toEqual(
      expect.arrayContaining(["Telemetry paused", "Telemetry resumed"]),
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
    const { app, model } = setup()
    expect(app.focused()).toBe("scrub/content")
    app.press("left")
    expect(model.scrubOffset).not.toBeNull()
    const head = at(app, "FRAME ms ─")
    expect(app.screen()[head.y]).toMatch(/-0\.3s {2}\d+\.\d ms$/)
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
    expect(app.screen()[head.y]).toMatch(/-\d+\.\ds {2}\d+\.\d ms$/)
    app.click(head.x + 10, top + 1)
    expect(model.scrubOffset).toBe(10)
  })

  it("ignores the plot under an open dialog", () => {
    const { app, model } = setup()
    const head = at(app, "FRAME ms ─")
    app.press("?")
    expect(model.helpDialogOpen).toBe(true)
    expect(screen(app)).toContain("Numbers are simulated.")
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
  it("opens a system's actions on Enter and restarts it", () => {
    const { app, model } = setup(80, 24, {}, 30)
    app.press("2")
    expect(app.focused()).toBe("systems/content")
    app.press("down")
    app.press("enter")
    expect(model.systemDialogOpen).toBe(true)
    expect(screen(app)).toContain("Restart")
    app.press("enter")
    expect(model.systemDialogOpen).toBe(false)
    expect(model.system("scope")?.state).toBe("starting")
    expect(model.events.at(-1)?.message).toBe("Restart asked for scope")
    app.advance(TICK * 10)
    expect(model.system("scope")?.state).not.toBe("starting")
  })

  it("pauses a system from its dialog", () => {
    const { app, model } = setup()
    app.press("2")
    app.press("enter")
    app.press("down")
    app.press("enter")
    expect(model.system("audio")?.state).toBe("paused")
    expect(model.events.at(-1)?.message).toBe("Paused audio")
    app.press("enter")
    expect(screen(app)).toContain("Resume")
  })

  it("runs a check on Enter until it passes", () => {
    const { app, model } = setup(80, 24, {}, 30)
    app.press("2")
    app.press("tab")
    expect(app.focused()).toBe("checks/content")
    app.press("enter")
    expect(model.check("lint")?.result).toBe("running")
    expect(screen(app)).toContain("□ running")
    app.advance(TICK * 6)
    expect(model.check("lint")?.result).toBe("pass")
    expect(model.events.map((event) => event.message)).toContain("Check lint passed")
  })
})

describe("events view", () => {
  it("filters events as the filter is typed", () => {
    const { app, model } = setup()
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
      system: "System",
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
        { ref: "Systems", action: "select", args: ["player"] },
        { ref: "Actions", action: "select", args: ["restart"] },
      ],
    })
    expect(result.ok).toBe(true)
    expect(model.system("player")?.state).toBe("starting")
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

  it("clamps scrub readings to recorded history on terminals wider than 256 columns", () => {
    const { app, model } = setup(300, 36)
    app.press("home")
    const header = app.screen().find((line) => line.includes("FRAME ms ─")) ?? ""
    expect(header).not.toContain("0.0 ms")
    expect(header).toContain("-63.8s")
    const oldest = model.metrics.frame.history[0]
    expect(header).toContain(`${oldest?.toFixed(1)} ms`)
  })
})
