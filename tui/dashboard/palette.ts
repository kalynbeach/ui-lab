import { defaultTheme, type Glyphs, type Theme } from "tui"

// Kevelle's terminal palette for the ui-lab dashboard. Colors are `0xrrggbb` numbers so the pixel
// renderer can pack them, and `hex` turns one into a style color for text.
//
// The three grounds (canvas, well, raised) sit exactly on one of the 32 levels a channel has in
// `frame.styles.rgb`, so a half-block pixel cell and a text cell over the same ground show the same
// color, with no faint rectangle where they meet. Inks don't need that: they are never a ground.

export type ThemeMode = "dark" | "light"

export interface DataInks {
  phosphor: number
  astral: number
  flame: number
  magenta: number
  chrome: number
}

export interface KevellePalette {
  mode: ThemeMode
  canvas: number
  well: number
  raised: number
  ink: number
  muted: number
  faint: number
  hairline: number
  signal: number
  signalBright: number
  signalDim: number
  signalSubtle: number
  success: number
  warning: number
  destructive: number
  data: DataInks
  /** The 10-step neutral ramp, from the canvas end to the ink end. */
  ramp: readonly number[]
}

export const DARK_PALETTE: KevellePalette = {
  mode: "dark",
  canvas: 0x000000,
  well: 0x080808,
  raised: 0x101010,
  ink: 0xfafafa,
  muted: 0x9fa2a4,
  faint: 0x6e7275,
  hairline: 0x242627,
  signal: 0x93f29a,
  signalBright: 0xbbffc8,
  signalDim: 0x469544,
  signalSubtle: 0x1a291b,
  success: 0x2aa240,
  warning: 0xffbd53,
  destructive: 0xf5594a,
  data: { phosphor: 0x93f29a, astral: 0x4785ff, flame: 0xf68104, magenta: 0xda62e3, chrome: 0xf8dc1a },
  ramp: [
    0x030303, 0x090a0a, 0x121415, 0x242627, 0x3f4244, 0x6e7275, 0x9fa2a4, 0xc5c8ca, 0xe5e6e7,
    0xfafafa,
  ],
}

export const LIGHT_PALETTE: KevellePalette = {
  mode: "light",
  canvas: 0xffffff,
  well: 0xf7f7f7,
  raised: 0xefefef,
  ink: 0x030303,
  muted: 0x535557,
  faint: 0x7e8284,
  hairline: 0xdddfe1,
  signal: 0x0004fd,
  signalBright: 0x0022b4,
  signalDim: 0x0b6cff,
  signalSubtle: 0xf0f0ff,
  success: 0x087c23,
  warning: 0x9f5a01,
  destructive: 0xd0020f,
  data: { astral: 0x0045f7, phosphor: 0x29a03f, flame: 0xe65801, magenta: 0xbd23ca, chrome: 0xbf8804 },
  ramp: [
    0xffffff, 0xf8f9fa, 0xeff0f1, 0xdddfe1, 0xb8bbbd, 0x7e8284, 0x535557, 0x313335, 0x131415,
    0x030303,
  ],
}

export function paletteFor(mode: ThemeMode): KevellePalette {
  return mode === "light" ? LIGHT_PALETTE : DARK_PALETTE
}

/** A `0xrrggbb` color as the `#rrggbb` a style takes. */
export function hex(color: number): `#${string}` {
  return `#${(color & 0xffffff).toString(16).padStart(6, "0")}` as `#${string}`
}

/**
 * The tui theme for a mode: every role an explicit Kevelle color, so nothing falls back to the
 * terminal's palette (whose index 6 and 3 show as cyan and yellow).
 */
export function createKevelleTheme(mode: ThemeMode): Theme {
  const p = paletteFor(mode)
  return {
    ...defaultTheme,
    primary: { fg: hex(p.signal), bold: true },
    success: { fg: hex(p.success) },
    destructive: { fg: hex(p.destructive) },
    warning: { fg: hex(p.warning) },
    info: { fg: hex(p.muted) },
    muted: { fg: hex(p.muted) },
    // The row the keys are on: a signal-tinted ground with readable signal text, never an inverse.
    highlight: { fg: hex(p.signalBright), bg: hex(p.signalSubtle) },
    selected: { fg: hex(p.signal), bold: true },
    active: { fg: hex(p.ink), bold: true },
    hover: { bg: hex(p.raised) },
    selection: { bg: hex(p.signalSubtle) },
    heading: { fg: hex(p.ink), bold: true },
    border: { fg: hex(p.faint) },
    focusBorder: { fg: hex(p.signal) },
    match: { fg: hex(p.signal), bold: true },
    disabled: { fg: hex(p.faint) },
    code: { fg: hex(p.signal) },
    link: { fg: hex(p.signal), underline: true },
    surface: { bg: hex(p.well) },
  }
}

/** Square marks and a single border: Kevelle draws no round dots. */
export const KEVELLE_GLYPHS: Partial<Glyphs> = {
  checked: "■",
  unchecked: "□",
  radioOn: "■",
  radioOff: "□",
  switchOn: "■",
  switchOff: "□",
  selected: "■",
  sliderKnob: "■",
  border: "single",
}
