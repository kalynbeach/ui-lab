import { runApp } from "tui"
import { agentServer } from "tui/agent"
import { startClock } from "./dashboard/clock.ts"
import { createLocal } from "./local.ts"
import type { ThemeMode } from "./dashboard/palette.ts"
import { createDashboard } from "./dashboard/view.ts"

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
    host: "local",
    onCheck: (id) => local?.run(id),
    theme: options.theme,
    reducedMotion: options.reducedMotion,
    onQuit: () => stop(0),
  })
  const model = dashboard.getModel()
  const local = process.argv[2] === "mcp" ? undefined : createLocal((change) => model.update(change))
  const app = runApp({
    view: dashboard.view,
    keys: dashboard.keys,
    mouse: true,
    onSignal: () => local?.close(),
    colors: "truecolor",
    agent: agentServer({ name: "ui-lab-tui", allow: dashboard.allowAgentStep }),
  })
  stop = (code) => {
    local?.close()
    app.exit(code)
  }
  if (!local) return
  const stopClock = startClock(model, app.redraw, options.reducedMotion)
  if (options.reducedMotion) {
    void local.initialRefresh.then(() => {
      if (model.view !== "tokens" && !model.helpDialogOpen) app.redraw()
    })
  }
  const code = await app.done()
  stopClock()
  local?.close()
  process.exit(code)
}

if (import.meta.main) void main()
