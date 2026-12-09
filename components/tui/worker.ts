import type { ThemeMode } from "../../tui/dashboard/palette.ts"

// Runs a tui app in a Web Worker and stands in for the terminal it expects. tui reads the screen
// size from process.stdout, keys from process.stdin, and writes frames to process.stdout, so this
// file gives it those three as messages to and from the page.
//
// Every tui module is imported after the process shim is in place, and only with import(): a
// static import would run before the shim. Nothing here may import tui/dashboard.ts or tui/agent,
// which need Node.

export type DashboardId = "ui-lab" | "tui-sdk"

export type ToWorker =
  | {
      type: "start"
      dashboard: DashboardId
      columns: number
      rows: number
      theme: ThemeMode
      reducedMotion: boolean
    }
  | { type: "data"; data: string }
  | { type: "resize"; columns: number; rows: number }
  | { type: "theme"; theme: ThemeMode }

export type FromWorker =
  | { type: "output"; data: Uint8Array | string }
  | { type: "theme"; theme: ThemeMode }
  | { type: "exit"; code: number }
  | { type: "error"; message: string }

// The dom lib types `self` as a Window, so the worker's own scope is spelled out here.
interface WorkerScope {
  postMessage(message: FromWorker, transfer?: Transferable[]): void
  addEventListener(type: "message", listener: (event: MessageEvent<ToWorker>) => void): void
  close(): void
}

const scope = self as unknown as WorkerScope

type Listener = (...args: unknown[]) => void

function createEvents() {
  const listeners = new Map<string, Set<Listener>>()

  return {
    on(name: string, listener: Listener) {
      const set = listeners.get(name) ?? new Set<Listener>()
      set.add(listener)
      listeners.set(name, set)
    },
    off(name: string, listener: Listener) {
      listeners.get(name)?.delete(listener)
    },
    emit(name: string, ...args: unknown[]) {
      for (const listener of [...(listeners.get(name) ?? [])]) listener(...args)
    },
  }
}

const processEvents = createEvents()
const stdoutEvents = createEvents()
const stdinEvents = createEvents()
const pendingInput: Uint8Array[] = []
let hasStdinListener = false
let exited = false

const stdout = {
  isTTY: true,
  columns: 80,
  rows: 24,
  write(data: Uint8Array | string) {
    if (exited) return true
    if (typeof data === "string") {
      scope.postMessage({ type: "output", data })
    } else {
      // tui may reuse the buffer behind a frame, so the page gets its own copy of the bytes.
      const copy = data.slice()
      scope.postMessage({ type: "output", data: copy }, [copy.buffer])
    }
    return true
  },
  on: stdoutEvents.on,
  off: stdoutEvents.off,
  removeListener: stdoutEvents.off,
}

const stdin = {
  isTTY: true,
  fd: 0,
  setRawMode() {},
  resume() {},
  pause() {},
  on(name: string, listener: Listener) {
    stdinEvents.on(name, listener)
    if (name === "data") {
      hasStdinListener = true
      while (pendingInput.length > 0) {
        const chunk = pendingInput.shift()
        if (chunk) stdinEvents.emit("data", chunk)
      }
    }
  },
  off: stdinEvents.off,
  removeListener: stdinEvents.off,
}

// Node never returns from process.exit. This returns, so the app's exit listeners run first to
// put the terminal back, and closing the worker then drops every timer the app left running.
function exit(code = 0) {
  if (exited) return
  processEvents.emit("exit", code)
  exited = true
  scope.postMessage({ type: "exit", code })
  scope.close()
}

const shim = {
  stdout,
  stdin,
  stderr: {
    write(text: string) {
      console.error(text)
      return true
    },
  },
  env: { TERM: "xterm-256color", COLORTERM: "truecolor" },
  argv: [] as string[],
  pid: 1,
  platform: "browser",
  on: processEvents.on,
  off: processEvents.off,
  exit,
}

const host = globalThis as unknown as {
  process: typeof shim
  setImmediate: (callback: Listener, ...args: unknown[]) => unknown
}
host.process = shim
host.setImmediate = (callback, ...args) => setTimeout(callback, 0, ...args)

const encoder = new TextEncoder()
// The theme the page last asked for, kept so a change that arrives while the app loads still applies.
let theme: ThemeMode = "dark"
let applyTheme: ((mode: ThemeMode) => void) | null = null

async function startLab(reducedMotion: boolean) {
  const [{ runApp }, { createDashboard }, { TICK }] = await Promise.all([
    import("tui"),
    import("../../tui/dashboard/view.ts"),
    import("../../tui/dashboard/model.ts"),
  ])
  let timer: ReturnType<typeof setInterval> | null = null
  const dashboard = createDashboard({
    theme,
    reducedMotion,
    onThemeChange: (mode) => scope.postMessage({ type: "theme", theme: mode }),
    onQuit: () => {
      if (timer) clearInterval(timer)
      app.stop()
      exit(0)
    },
  })
  const app = runApp({
    view: dashboard.view,
    keys: dashboard.keys,
    mouse: true,
    fps: reducedMotion ? undefined : 30,
    colors: "truecolor",
  })

  // Without fps the app draws only on change, so one redraw a tick keeps the numbers moving.
  if (reducedMotion) timer = setInterval(() => app.redraw(), TICK)
  applyTheme = (mode) => {
    dashboard.setTheme(mode)
    app.redraw()
  }
}

async function start(message: Extract<ToWorker, { type: "start" }>) {
  stdout.columns = message.columns
  stdout.rows = message.rows
  theme = message.theme

  try {
    if (message.dashboard === "ui-lab") {
      await startLab(message.reducedMotion)
    } else {
      // tui's own example calls runApp as it loads and quits with process.exit.
      await import("../../tui/reference/dashboard.ts")
    }
  } catch (error) {
    scope.postMessage({ type: "error", message: String(error) })
  }
}

scope.addEventListener("message", (event) => {
  const message = event.data

  switch (message.type) {
    case "start":
      void start(message)
      break
    case "data": {
      const bytes = encoder.encode(message.data)
      if (hasStdinListener) {
        stdinEvents.emit("data", bytes)
      } else {
        pendingInput.push(bytes)
      }
      break
    }
    case "resize":
      stdout.columns = message.columns
      stdout.rows = message.rows
      stdoutEvents.emit("resize")
      break
    case "theme":
      theme = message.theme
      applyTheme?.(message.theme)
      break
  }
})
