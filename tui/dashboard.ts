import { runApp } from "tui"
import { agentServer } from "tui/agent"
import { TICK } from "./dashboard/model.ts"
import type { ThemeMode } from "./dashboard/palette.ts"
import { createDashboard } from "./dashboard/view.ts"

// The ui-lab dashboard in a terminal:
//
//   bun run tui                    node tui/dashboard.ts
//   bun run tui -- --theme light   start in the light theme
//   bun run tui -- --reduced-motion
//   node tui/dashboard.ts mcp      serve the running app to agents over MCP
//
// Only this file imports `tui/agent`, so the dashboard modules stay free to bundle for a browser.

interface CliOptions {
  theme: ThemeMode
  reducedMotion: boolean
}

function parseArgs(argv: readonly string[]): CliOptions {
  const options: CliOptions = { theme: "dark", reducedMotion: false }
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index] ?? ""
    if (arg === "--reduced-motion") {
      options.reducedMotion = true
    } else if (arg === "--theme" || arg.startsWith("--theme=")) {
      const value = arg === "--theme" ? (argv[++index] ?? "") : arg.slice("--theme=".length)
      if (value !== "dark" && value !== "light") {
        process.stderr.write(`--theme takes dark or light, not "${value}".\n`)
        process.exit(2)
      }
      options.theme = value
    }
  }
  return options
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2))
  let stop: (code: number) => void = (code) => process.exit(code)
  const dashboard = createDashboard({
    theme: options.theme,
    reducedMotion: options.reducedMotion,
    onQuit: () => stop(0),
  })
  const app = runApp({
    view: dashboard.view,
    keys: dashboard.keys,
    mouse: true,
    fps: options.reducedMotion ? undefined : 30,
    colors: "truecolor",
    agent: agentServer({ name: "ui-lab-tui", allow: dashboard.allowAgentStep }),
  })
  stop = (code) => app.exit(code)
  if (process.argv[2] === "mcp") {
    return
  }
  // Without fps the app draws only on change: redraw once a tick so the numbers still move.
  const timer = options.reducedMotion ? setInterval(() => app.redraw(), TICK) : null
  const code = await app.done()
  if (timer) {
    clearInterval(timer)
  }
  process.exit(code)
}

if (import.meta.main) {
  void main()
}
