import { TICK, type DashboardModel } from "./model.ts"

export function startClock(model: DashboardModel, redraw: () => void, reduced: boolean) {
  const frame = 1000 / 60
  let due = performance.now()
  let timer: ReturnType<typeof setTimeout>
  function schedule() {
    const moving = model.view === "overview" && !model.paused && !reduced && !model.helpDialogOpen
    const now = performance.now()
    due = Math.max(now, due + (moving ? frame : TICK))
    timer = setTimeout(tick, due - now)
  }
  function tick() {
    if (model.view !== "tokens" && !model.helpDialogOpen) redraw()
    schedule()
  }
  schedule()
  return () => clearTimeout(timer)
}
