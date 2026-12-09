import { type Frame, type Rect, setCell, text } from "tui"
import { hex, type KevellePalette } from "./palette.ts"

// Pixels drawn two to a cell with the upper half block, after tui/reference/dashboard.ts. Kevelle's
// gradients are a crisp 1-bit ordered dither: a pixel is either the ink or the ground, picked by a
// 4x4 Bayer matrix in screen coordinates, so the pattern stays put while a trace scrolls under it.

export const UPPER = 0x2580
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]
const SQUARE = 0x25a0
const HAIRLINE = 0x2502

/** Whether a pixel at screen pixel `x`, `y` is lit at a density from 0 to 1. */
export function lit(x: number, y: number, density: number): boolean {
  return density > ((BAYER[(y & 3) * 4 + (x & 3)] ?? 0) + 0.5) / 16
}

// One scratch picture, reused: a color for each pixel of the rect being drawn.
let scratch = new Uint32Array(0)
let across = 0
let down = 0
let originX = 0
let originY = 0

function begin(rect: Rect, ground: number): void {
  across = Math.max(0, rect.columns)
  down = Math.max(0, rect.rows) * 2
  originX = rect.x
  originY = rect.y * 2
  if (scratch.length < across * down) {
    scratch = new Uint32Array(across * down)
  }
  scratch.fill(ground, 0, across * down)
}

/** Sets a pixel by its screen pixel coordinates. */
function dot(x: number, y: number, color: number): void {
  const px = x - originX
  const py = y - originY
  if (px < 0 || py < 0 || px >= across || py >= down) {
    return
  }
  scratch[py * across + px] = color
}

function pixelAt(x: number, y: number): number {
  const px = x - originX
  const py = y - originY
  if (px < 0 || py < 0 || px >= across || py >= down) {
    return 0
  }
  return scratch[py * across + px] ?? 0
}

/** Writes the scratch picture to the cells it covers. */
function flush(frame: Frame): void {
  const rows = down / 2
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < across; column++) {
      const upper = scratch[row * 2 * across + column] ?? 0
      const lower = scratch[(row * 2 + 1) * across + column] ?? 0
      setCell(frame.cells, originX + column, originY / 2 + row, UPPER, frame.styles.rgb(upper, lower))
    }
  }
}

/** A glyph on a cell, on the ground of the pixel at its top half. */
function mark(frame: Frame, x: number, row: number, glyph: number, color: number): void {
  setCell(frame.cells, x, row, glyph, frame.styles.rgb(color, pixelAt(x, row * 2)))
}

function clamp01(value: number): number {
  return value <= 0 ? 0 : value >= 1 ? 1 : value
}

/**
 * The 2px Kevelle beam under the header: 1-bit Bayer dither fading from solid `signal` on the left
 * to sparse dots on the right (matching `.beam` in globals.css), and `faint` while paused.
 */
export function drawBeam(frame: Frame, rect: Rect, palette: KevellePalette, paused: boolean): void {
  if (rect.columns <= 0 || rect.rows <= 0) {
    return
  }
  const row = { x: rect.x, y: rect.y, columns: rect.columns, rows: 1 }
  begin(row, palette.canvas)
  const width = Math.max(1, row.columns)
  const color = paused ? palette.faint : palette.signal
  for (let x = 0; x < row.columns; x++) {
    const density = Math.max(0, 1 - x / width)
    for (let py = 0; py < 2; py++) {
      const sx = row.x + x
      const sy = row.y * 2 + py
      if (lit(sx, sy, density)) {
        dot(sx, sy, color)
      }
    }
  }
  flush(frame)
}

export interface PlotOptions {
  palette: KevellePalette
  /** The value at the bottom of the plot. */
  min: number
  /** The value at the top of the plot. */
  max: number
  /** A plot column for the crosshair, or null for none. */
  cursor: number | null
  /** Leaves out the head's halo. */
  reducedMotion?: boolean
}

/**
 * One series as a scope trace: the well, a fixed graticule, a fine edge an eighth of a cell tall in
 * `signalBright`, a solid pixel of `signal` under it, and a dithered `signalDim` fill that fades
 * toward the floor. `values` has one value per column, newest at the right; the head is a square.
 */
export function drawOscilloscopePlot(
  frame: Frame,
  rect: Rect,
  values: Float32Array,
  options: PlotOptions,
): void {
  const { palette } = options
  const width = rect.columns
  const height = rect.rows * 2
  if (width <= 0 || rect.rows <= 0) {
    return
  }
  begin(rect, palette.well)
  const left = rect.x
  const top = rect.y * 2
  const bottom = top + height

  // Graticule: dotted hairlines at the quarters across, and every 16 screen columns down.
  for (let quarter = 1; quarter < 4; quarter++) {
    const y = top + Math.round((height * quarter) / 4)
    for (let x = left; x < left + width; x++) {
      if ((x & 1) === 0) {
        dot(x, y, palette.hairline)
      }
    }
  }
  for (let x = left; x < left + width; x++) {
    if (x % 16 === 0) {
      for (let y = top; y < bottom; y += 2) {
        dot(x, y, palette.hairline)
      }
    }
  }

  const span = Math.max(1e-6, options.max - options.min)
  const count = values.length
  const edges = new Float32Array(width)
  for (let column = 0; column < width; column++) {
    const value = values[count - width + column] ?? values[0] ?? options.min
    const share = clamp01((value - options.min) / span)
    // An edge between the top pixel and a quarter pixel above the floor.
    const line = top + (1 - share) * (height - 1.25)
    edges[column] = line
    const x = left + column
    const first = Math.floor(line) + 1
    if (first < bottom) {
      dot(x, first, palette.signal)
    }
    for (let y = first + 1; y < bottom; y++) {
      const depth = (y + 0.5 - line) / Math.max(1, bottom - line)
      if (lit(x, y, 0.85 * (1 - depth) ** 1.7)) {
        dot(x, y, palette.signalDim)
      }
    }
  }

  const headX = left + width - 1
  const headY = edges[width - 1] ?? bottom - 1
  if (palette.mode === "dark" && !options.reducedMotion) {
    // A 3px halo around the head, dithered: brighter at the middle.
    for (let y = Math.floor(headY) - 3; y <= Math.floor(headY) + 3; y++) {
      for (let x = headX - 3; x <= headX; x++) {
        const distance = Math.hypot(x - headX, y + 0.5 - headY)
        if (y >= top && y < bottom && distance <= 3 && lit(x, y, 0.6 * (1 - distance / 3.5))) {
          dot(x, y, palette.signal)
        }
      }
    }
  }
  flush(frame)

  // Fine edges, on the ground above each one.
  for (let column = 0; column < width; column++) {
    const x = left + column
    const y = (edges[column] ?? 0) / 2
    const cell = Math.floor(y)
    const filled = Math.round((1 - (y - cell)) * 8)
    const row = filled > 0 ? cell : cell + 1
    if (row >= rect.y + rect.rows) {
      continue
    }
    const above = pixelAt(x, row * 2)
    setCell(frame.cells, x, row, UPPER + (filled > 0 ? filled : 8), frame.styles.rgb(palette.signalBright, above))
  }

  const cursor = options.cursor
  if (cursor !== null && cursor >= 0 && cursor < width) {
    const x = left + cursor
    for (let row = rect.y; row < rect.y + rect.rows; row++) {
      mark(frame, x, row, HAIRLINE, palette.faint)
    }
    mark(frame, x, Math.floor((edges[cursor] ?? 0) / 2), SQUARE, palette.ink)
  }
  mark(frame, headX, Math.min(rect.y + rect.rows - 1, Math.floor(headY / 2)), SQUARE, palette.signalBright)
}

// Digits three pixels across and five down, a row of each in three bits.
const GLYPHS = [
  [7, 5, 5, 5, 7],
  [2, 6, 2, 2, 7],
  [7, 1, 7, 4, 7],
  [7, 1, 7, 1, 7],
  [5, 5, 7, 1, 1],
  [7, 4, 7, 1, 7],
  [7, 4, 7, 5, 7],
  [7, 1, 1, 2, 2],
  [7, 5, 7, 5, 7],
  [7, 5, 7, 1, 7],
]

/** Columns `drawPixelDigits` takes for a value. */
export function pixelDigitsWidth(value: string): number {
  let width = 0
  for (const char of value) {
    width += char === "." || char === "," ? 2 : 4
  }
  return Math.max(0, width - 1)
}

/**
 * A number in 3x5 pixel digits, three cells tall, at cell `x`, `y`. Takes digits, `.`, `,` and
 * `-`. Returns the columns it took.
 */
export function drawPixelDigits(frame: Frame, x: number, y: number, value: string, fg: number, bg: number): number {
  const width = pixelDigitsWidth(value)
  const rect = { x, y, columns: width, rows: 3 }
  const clipped = Math.max(0, Math.min(width, frame.rect.columns - x))
  if (clipped <= 0) {
    return 0
  }
  begin({ ...rect, columns: clipped }, bg)
  let at = x
  const top = y * 2
  for (const char of value) {
    if (char === "." || char === ",") {
      dot(at, top + 4, fg)
      if (char === ",") {
        dot(at, top + 5, fg)
      }
      at += 2
      continue
    }
    if (char === "-") {
      for (let column = 0; column < 3; column++) {
        dot(at + column, top + 2, fg)
      }
      at += 4
      continue
    }
    const glyph = GLYPHS[char.charCodeAt(0) - 0x30]
    if (glyph) {
      for (let row = 0; row < 5; row++) {
        const bits = glyph[row] ?? 0
        for (let column = 0; column < 3; column++) {
          if (bits & (4 >> column)) {
            dot(at + column, top + row, fg)
          }
        }
      }
    }
    at += 4
  }
  flush(frame)
  return width
}

/**
 * A meter a pixel tall on the lower half of a one-row rect: a track of alternating hairline
 * pixels, filled with solid ink, or `warning` above 80%.
 */
export function drawThinMeter(
  frame: Frame,
  rect: Rect,
  share: number,
  palette: KevellePalette,
  ground: number = palette.canvas,
): void {
  if (rect.columns <= 0 || rect.rows <= 0) {
    return
  }
  const row = { x: rect.x, y: rect.y, columns: rect.columns, rows: 1 }
  begin(row, ground)
  const value = clamp01(share)
  const filled = Math.round(value * row.columns)
  const color = value > 0.8 ? palette.warning : palette.ink
  const y = row.y * 2 + 1
  for (let column = 0; column < row.columns; column++) {
    const x = row.x + column
    if (column < filled) {
      dot(x, y, color)
    } else if ((x & 1) === 0) {
      dot(x, y, palette.hairline)
    }
  }
  flush(frame)
}

export const DITHER_STEPS: readonly { label: string; density: number }[] = [
  { label: "12%", density: 0.125 },
  { label: "25%", density: 0.25 },
  { label: "50%", density: 0.5 },
  { label: "75%", density: 0.75 },
  { label: "ramp", density: -1 },
]

/**
 * The dither scale for the Tokens view: four flat densities and a left-to-right ramp, each a block
 * of `signal` on `well`, with its label on the row under it.
 */
export function drawDitherSwatches(frame: Frame, rect: Rect, palette: KevellePalette): void {
  if (rect.columns < 5 || rect.rows < 2) {
    return
  }
  const gap = 1
  const each = Math.floor((rect.columns - gap * (DITHER_STEPS.length - 1)) / DITHER_STEPS.length)
  const blockRows = rect.rows - 1
  const labelStyle = frame.styles.style({ fg: hex(palette.muted), bg: hex(palette.canvas) })
  DITHER_STEPS.forEach((step, index) => {
    const x = rect.x + index * (each + gap)
    const block = { x, y: rect.y, columns: each, rows: blockRows }
    begin(block, palette.well)
    for (let py = 0; py < blockRows * 2; py++) {
      for (let px = 0; px < each; px++) {
        const density = step.density < 0 ? (px + 0.5) / each : step.density
        const sx = x + px
        const sy = rect.y * 2 + py
        if (lit(sx, sy, density)) {
          dot(sx, sy, palette.signal)
        }
      }
    }
    flush(frame)
    text(frame, x, rect.y + blockRows, step.label, labelStyle, { x, y: rect.y + blockRows, columns: each, rows: 1 })
  })
}
