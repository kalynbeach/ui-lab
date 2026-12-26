import { act, render, screen } from "@testing-library/react"
import { afterEach, expect, test, vi } from "vitest"
import { GhosttyCore } from "@wterm/ghostty"

import { LiveTerminal } from "./live-terminal"

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function loadingTerminal() {
  const core = Promise.withResolvers<GhosttyCore>()
  vi.spyOn(GhosttyCore, "load").mockReturnValue(core.promise)
  const postMessage = vi.fn()
  const terminate = vi.fn()
  const Worker = vi.fn(class {
    postMessage = postMessage
    terminate = terminate
  })
  vi.stubGlobal("Worker", Worker)

  const props = {
    columns: 80,
    rows: 24,
    runKey: 0,
    reducedMotion: false,
    onThemeChange: vi.fn(),
    onRestart: vi.fn(),
  }
  const terminal = render(<LiveTerminal {...props} dashboard="ui-lab" theme="dark" />)
  terminal.rerender(<LiveTerminal {...props} dashboard="ui-lab" theme="light" columns={108} rows={36} />)
  expect(Worker).toHaveBeenCalledTimes(1)
  expect(postMessage).not.toHaveBeenCalled()
  return { core, postMessage, terminate, unmount: terminal.unmount }
}

test("a failed Ghostty load stops the waiting worker without starting the dashboard", async () => {
  const { core, postMessage, terminate } = loadingTerminal()
  await act(async () => core.reject(new Error("WASM unavailable")))
  expect(screen.getByRole("alert").textContent).toContain("failed to start")
  expect(postMessage).not.toHaveBeenCalled()
  expect(terminate).toHaveBeenCalledTimes(1)
})

test("leaving while Ghostty loads releases the waiting worker", () => {
  const { unmount, terminate } = loadingTerminal()
  unmount()
  expect(terminate).toHaveBeenCalledTimes(1)
})
