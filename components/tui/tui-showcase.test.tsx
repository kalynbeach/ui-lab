import { act, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, expect, test, vi } from "vitest"

import type { LiveTerminalProps } from "./live-terminal"

// The page's color scheme and the reduced-motion check both read matchMedia, which jsdom lacks.
vi.hoisted(() => {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  })) as unknown as typeof window.matchMedia
})

// The real terminal needs a worker and WebAssembly. This one shows what the showcase passes it
// and lets a test stand in for the app.
vi.mock("./live-terminal", () => ({
  LiveTerminal: (props: LiveTerminalProps) => (
    <div
      data-testid="terminal"
      data-dashboard={props.dashboard}
      data-grid={`${props.columns}x${props.rows}`}
      data-theme={props.theme}
      data-run-key={props.runKey}
      aria-describedby={props.describedBy}
    >
      <button type="button" onClick={() => props.onThemeChange("light")}>
        App sets light
      </button>
      <button type="button" onClick={() => props.onThemeChange("dark")}>
        App sets dark
      </button>
      <button type="button" onClick={props.onRestart}>
        App restarts
      </button>
    </div>
  ),
}))

import { colorScheme } from "@/app/theme/color-scheme"

import { TuiShowcase } from "./tui-showcase"

afterEach(() => {
  act(() => {
    colorScheme.set("system")
  })
  localStorage.clear()
  vi.restoreAllMocks()
})

function setup(props: Partial<React.ComponentProps<typeof TuiShowcase>> = {}) {
  const user = userEvent.setup()
  render(<TuiShowcase dashboard="ui-lab" size={null} {...props} />)

  return { user, terminal: screen.getByTestId("terminal") }
}

// The element that describes the terminal: the keys bar.
function describedBy(terminal: HTMLElement) {
  const keys = document.getElementById(terminal.getAttribute("aria-describedby") ?? "")
  if (!keys) throw new Error("Nothing describes the terminal.")

  return keys
}

function checked(group: string) {
  return within(screen.getByRole("radiogroup", { name: group })).getByRole("radio", { checked: true })
}

test("renders the controls, the keys, and the commands for the lab's dashboard", () => {
  const { terminal } = setup()

  expect(checked("Dashboard").textContent).toContain("ui-lab")
  expect(checked("Size").textContent).toContain("108 × 36")
  expect(checked("Terminal theme").textContent).toContain("Page")
  screen.getByRole("button", { name: "Restart" })

  expect(terminal.getAttribute("data-dashboard")).toBe("ui-lab")
  expect(terminal.getAttribute("data-grid")).toBe("108x36")

  // The terminal is described by the keys, so a screen reader reads them on focus.
  const keys = describedBy(terminal)
  expect(keys.textContent).toContain("Theme")
  expect(keys.textContent).toContain("Quit")
  expect(keys.textContent).toContain("Click or hover the plot.")
  expect(keys.textContent).toContain("Press Esc, then Tab to leave the terminal.")

  screen.getByText("bun run tui")
  screen.getByText("bun run tui:build")
  screen.getByText("node tui/dashboard.ts mcp")
})

test("the URL's size sets the grid, and choosing a size reports it", async () => {
  const onSizeChange = vi.fn()
  const { user, terminal } = setup({ size: "compact", onSizeChange })

  expect(terminal.getAttribute("data-grid")).toBe("80x24")

  await user.click(screen.getByRole("radio", { name: "108 × 36" }))

  expect(terminal.getAttribute("data-grid")).toBe("108x36")
  expect(onSizeChange).toHaveBeenCalledWith("wide")
  // A new size goes to the running app.
  expect(terminal.getAttribute("data-run-key")).toBe("0")
})

test("tui's own example turns the theme off and swaps the keys and the commands", async () => {
  const onDashboardChange = vi.fn()
  const { user, terminal } = setup({ onDashboardChange })

  await user.click(screen.getByRole("radio", { name: "tui-sdk" }))

  expect(onDashboardChange).toHaveBeenCalledWith("tui-sdk")
  expect(terminal.getAttribute("data-dashboard")).toBe("tui-sdk")
  expect(terminal.getAttribute("data-theme")).toBe("dark")

  const theme = screen.getByRole("radiogroup", { name: "Terminal theme" })
  expect(theme.getAttribute("aria-disabled")).toBe("true")
  expect(checked("Terminal theme").textContent).toContain("Dark")

  const keys = describedBy(terminal)
  expect(keys.textContent).toContain("Quit")
  expect(keys.textContent).toContain("Move the pointer over a chart.")
  expect(keys.textContent).not.toContain("Metric")

  screen.getByText("bun run tui:example")
  expect(screen.queryByText("bun run tui:build")).toBeNull()
})

test("a theme set inside the app moves Theme off Page", async () => {
  const { user, terminal } = setup()

  // jsdom's system scheme is light, so Page starts the app in light.
  expect(terminal.getAttribute("data-theme")).toBe("light")

  await user.click(screen.getByRole("button", { name: "App sets dark" }))

  expect(checked("Terminal theme").textContent).toContain("Dark")
  expect(terminal.getAttribute("data-theme")).toBe("dark")

  await user.click(screen.getByRole("button", { name: "App sets light" }))

  expect(checked("Terminal theme").textContent).toContain("Light")
  expect(terminal.getAttribute("data-theme")).toBe("light")
  expect(terminal.getAttribute("data-run-key")).toBe("0")
})

test("Page follows the page's color scheme", () => {
  const { terminal } = setup()

  act(() => {
    colorScheme.set("dark")
  })

  expect(checked("Terminal theme").textContent).toContain("Page")
  expect(terminal.getAttribute("data-theme")).toBe("dark")
})

test("Restart starts a new run, from the controls and from inside the frame", async () => {
  const { user, terminal } = setup()

  await user.click(screen.getByRole("button", { name: "Restart" }))
  expect(terminal.getAttribute("data-run-key")).toBe("1")

  await user.click(screen.getByRole("button", { name: "App restarts" }))
  expect(terminal.getAttribute("data-run-key")).toBe("2")
})

test("a copy button writes its command to the clipboard and says so", async () => {
  const { user } = setup()
  const writeText = vi.spyOn(navigator.clipboard, "writeText")

  await user.click(screen.getByRole("button", { name: "Copy bun run tui:build" }))

  expect(writeText).toHaveBeenCalledWith("bun run tui:build")
  await screen.findByRole("button", { name: "Copied bun run tui:build" })
  expect(screen.getByRole("status").textContent).toContain("Copied bun run tui:build")
  screen.getByRole("button", { name: "Copy bun run tui" })
})
