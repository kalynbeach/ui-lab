import { createTestApp } from "tui"
import { expect, it } from "vitest"
import { DARK_PALETTE } from "./palette.ts"
import { drawOscilloscopePlot } from "./pixels.ts"

function plot(samples: number[], mode: "live" | "paused" | "reduced" = "live") {
  const values = new Float32Array(samples)
  return createTestApp({
    columns: 8,
    rows: 8,
    fps: 60,
    view(frame) {
      drawOscilloscopePlot(frame, frame.rect, values, {
        palette: DARK_PALETTE,
        min: 0,
        max: 1,
        cursor: null,
        phase: mode === "paused" ? undefined : frame.time / 250,
        reducedMotion: mode === "reduced",
      })
    },
  })
}

it("scrolls the trace and moves the head between measured samples", () => {
  const app = plot([0, 1, 0, 1])
  expect(app.find("■")).toEqual({ x: 7, y: 7 })
  expect(app.screen()[0]?.[6]).toBe("█")
  app.advance(125)
  expect(app.find("■")).toEqual({ x: 7, y: 3 })
  expect(app.screen()[3]?.[6]).toBe("▃")
  app.advance(125)
  expect(app.find("■")).toEqual({ x: 7, y: 0 })
  expect(app.screen()[0]?.[5]).toBe("█")
})

it("keeps the same visible trace as a new sample enters a full plot", () => {
  const samples = [0.5, 1, 0, 1, 0, 1, 0, 1, 0]
  const before = plot(samples)
  before.advance(250)
  const after = plot([...samples.slice(1), 1])
  expect(after.screen()).toEqual(before.screen())
})

it("leaves unmeasured history blank until a sample arrives", () => {
  const empty = plot([])
  expect(empty.find("■")).toBeNull()
  const first = plot([1])
  expect(first.find("■")).toEqual({ x: 7, y: 0 })
  for (let row = 0; row < 8; row++) {
    expect(first.cell(6, row)).toEqual(empty.cell(6, row))
  }
})

it.each(["paused", "reduced"] as const)("holds the latest value without motion when %s", (mode) => {
  const app = plot([0, 1], mode)
  expect(app.find("■")).toEqual({ x: 7, y: 0 })
  const before = app.frame.cells.styles.slice()
  app.advance(125)
  expect(app.find("■")).toEqual({ x: 7, y: 0 })
  expect(app.frame.cells.styles).toEqual(before)
})
