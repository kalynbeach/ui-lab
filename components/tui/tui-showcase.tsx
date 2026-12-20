"use client"

import * as React from "react"
import { ArrowClockwiseIcon, CheckIcon, CopyIcon } from "@phosphor-icons/react"
import { usePreference } from "@ui-sdk/react/preferences"
import { useSearchParams } from "next/navigation"
import { browser } from "react-dom"

import { colorScheme } from "@/app/theme/color-scheme"
import { Button } from "@/components/ui/button"
import { Kbd } from "@/components/ui/kbd"
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control"

import type { ThemeMode } from "../../tui/dashboard/palette.ts"
import { LiveTerminal } from "./live-terminal"
import type { DashboardId } from "./worker"

export const DASHBOARD_PARAM = "dashboard"
export const SIZE_PARAM = "size"

type SizeId = "compact" | "wide"
type ThemeChoice = "page" | ThemeMode

const DASHBOARDS: readonly DashboardId[] = ["ui-lab", "tui-sdk"]

const SIZES: Record<SizeId, { columns: number; rows: number }> = {
  compact: { columns: 80, rows: 24 },
  wide: { columns: 108, rows: 36 },
}
const SIZE_IDS: readonly SizeId[] = ["compact", "wide"]

// Below 80 columns the grid takes the columns that fit and this many rows.
const FITTED_ROWS = 30
// The frame's padding on both sides and its border, in px.
const FRAME_CHROME = 18
// The probe is this many cells wide, so one cell's width is its width over this.
const PROBE_CELLS = 100

const THEMES: readonly { value: ThemeChoice; label: string }[] = [
  { value: "page", label: "Page" },
  { value: "dark", label: "Dark" },
  { value: "light", label: "Light" },
]

interface KeyHint {
  keys: string
  label: string
  /** What a screen reader says in place of glyphs it reads badly. */
  spoken?: string
}

const LEAVE_NOTE = "Press Esc, then Tab to leave the terminal."

const KEYS: Record<DashboardId, { hints: readonly KeyHint[]; notes: readonly string[] }> = {
  "ui-lab": {
    hints: [
      { keys: "1–4", label: "View", spoken: "1 to 4" },
      { keys: "Tab", label: "Focus" },
      { keys: "m", label: "Metric" },
      { keys: "← →", label: "Scrub", spoken: "Left and Right arrows" },
      { keys: "p", label: "Pause plots" },
      { keys: "t", label: "Theme" },
      { keys: "/", label: "Filter" },
      { keys: "Enter", label: "Action" },
      { keys: "Esc", label: "Back" },
      { keys: "?", label: "Keys" },
      { keys: "q", label: "Quit" },
    ],
    notes: ["Click or hover the plot.", LEAVE_NOTE],
  },
  "tui-sdk": {
    hints: [{ keys: "q", label: "Quit" }],
    notes: ["Move the pointer over a chart.", LEAVE_NOTE],
  },
}

const COMMANDS: Record<DashboardId, readonly { term: string; command: string }[]> = {
  "ui-lab": [
    { term: "Run", command: "bun run tui" },
    { term: "Build", command: "bun run tui:build" },
    { term: "MCP", command: "node tui/dashboard.ts mcp" },
  ],
  "tui-sdk": [{ term: "Run", command: "bun run tui:example" }],
}

function findDashboard(value: string | null): DashboardId {
  return DASHBOARDS.find((id) => id === value) ?? "ui-lab"
}

function findSize(value: string | null): SizeId | null {
  return SIZE_IDS.find((id) => id === value) ?? null
}

// State that starts from a prop and takes the prop's value again whenever the prop changes.
function useFollowed<T>(asked: T) {
  const [value, setValue] = React.useState(asked)
  const [followed, setFollowed] = React.useState(asked)

  if (followed !== asked) {
    setFollowed(asked)
    setValue(asked)
  }

  return [value, setValue] as const
}

function subscribeReducedMotion(onChange: () => void) {
  const query = window.matchMedia("(prefers-reduced-motion: reduce)")

  query.addEventListener("change", onChange)
  return () => query.removeEventListener("change", onChange)
}

function useReducedMotion() {
  return React.useSyncExternalStore(
    subscribeReducedMotion,
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    () => false
  )
}

// How many terminal columns fit in the element the ref is on. Infinity until it is measured.
function useColumnsThatFit() {
  const [fit, setFit] = React.useState(Infinity)
  const container = React.useRef<HTMLDivElement>(null)
  const probe = React.useRef<HTMLDivElement>(null)

  React.useLayoutEffect(() => {
    const box = container.current
    const cells = probe.current
    if (!box || !cells) return

    // The observer reports both elements once as it starts, and the probe again when the face loads.
    const observer = new ResizeObserver(() => {
      const cell = cells.getBoundingClientRect().width / PROBE_CELLS
      if (cell > 0) setFit(Math.floor((box.clientWidth - FRAME_CHROME) / cell))
    })

    observer.observe(box)
    observer.observe(cells)
    return () => observer.disconnect()
  }, [])

  return { fit, container, probe }
}

function Control({ caption, children }: { caption: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-7 items-center gap-3">
      <span aria-hidden="true" className="w-24 type-caption text-muted-foreground sm:w-auto">
        {caption}
      </span>
      {children}
    </div>
  )
}

function Commands({ dashboard }: { dashboard: DashboardId }) {
  const [copied, setCopied] = React.useState<string | null>(null)
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null)

  React.useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    []
  )

  async function copy(command: string) {
    try {
      await navigator.clipboard.writeText(command)
    } catch {
      // The browser refused the clipboard, so the button keeps offering the copy.
      return
    }

    setCopied(command)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopied(null), 2000)
  }

  return (
    <>
      <dl className="border-t">
        {COMMANDS[dashboard].map(({ term, command }) => (
          <div key={command} className="flex items-center gap-3 border-b py-2">
            <dt className="w-24 shrink-0 type-label sm:w-32">{term}</dt>
            <dd className="flex min-w-0 flex-1 items-center justify-between gap-3">
              <code className="min-w-0 type-code break-words">{command}</code>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={copied === command ? `Copied ${command}` : `Copy ${command}`}
                onClick={() => copy(command)}
              >
                {copied === command ? <CheckIcon aria-hidden="true" /> : <CopyIcon aria-hidden="true" />}
              </Button>
            </dd>
          </div>
        ))}
      </dl>
      <p role="status" className="sr-only">
        {copied ? `Copied ${copied}` : ""}
      </p>
    </>
  )
}

// The live terminal with its controls, its keys, and the commands that run the same app in a
// real terminal.
export function TuiShowcase({
  dashboard: askedDashboard,
  size: askedSize,
  onDashboardChange,
  onSizeChange,
}: {
  /** The dashboard the URL asks for. A new value swaps the running app. */
  readonly dashboard: DashboardId
  /** The size the URL asks for, or null for the largest that fits. */
  readonly size: SizeId | null
  readonly onDashboardChange?: (id: DashboardId) => void
  readonly onSizeChange?: (id: SizeId) => void
}) {
  const [dashboard, setDashboard] = useFollowed(askedDashboard)
  const [chosenSize, setChosenSize] = useFollowed(askedSize)
  const [themeChoice, setThemeChoice] = React.useState<ThemeChoice>("page")
  const [runKey, setRunKey] = React.useState(0)
  const { resolved } = usePreference(colorScheme)
  const reducedMotion = useReducedMotion()
  const { fit, container, probe } = useColumnsThatFit()
  const keysId = React.useId()

  const wideFits = fit >= SIZES.wide.columns
  const size: SizeId | null =
    fit < SIZES.compact.columns ? null : wideFits ? (chosenSize ?? "wide") : "compact"
  const grid = size ? SIZES[size] : { columns: Math.max(1, fit), rows: FITTED_ROWS }

  // tui's own example draws in dark only.
  const themed = dashboard === "ui-lab"
  const pageTheme: ThemeMode = resolved === "light" ? "light" : "dark"
  const theme: ThemeMode = !themed ? "dark" : themeChoice === "page" ? pageTheme : themeChoice
  const { hints, notes } = KEYS[dashboard]

  return (
    <div ref={container} className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <Control caption="Dashboard">
          <SegmentedControl<DashboardId>
            aria-label="Dashboard"
            size="sm"
            value={dashboard}
            onValueChange={(next) => {
              if (!next) return

              setDashboard(next)
              onDashboardChange?.(next)
            }}
          >
            {DASHBOARDS.map((id) => (
              <SegmentedControlItem key={id} value={id}>
                {id}
              </SegmentedControlItem>
            ))}
          </SegmentedControl>
        </Control>
        <Control caption="Size">
          {size ? (
            <SegmentedControl<SizeId>
              aria-label="Size"
              size="sm"
              value={size}
              onValueChange={(next) => {
                if (!next) return

                setChosenSize(next)
                onSizeChange?.(next)
              }}
            >
              {SIZE_IDS.map((id) => (
                <SegmentedControlItem key={id} value={id} disabled={id === "wide" && !wideFits}>
                  {SIZES[id].columns} × {SIZES[id].rows}
                </SegmentedControlItem>
              ))}
            </SegmentedControl>
          ) : (
            <span className="type-pixel">
              <span className="sr-only">Size </span>
              {grid.columns} × {grid.rows}
            </span>
          )}
        </Control>
        <Control caption="Theme">
          {/* The header's control is named Theme, so this one says what it themes. */}
          <SegmentedControl<ThemeChoice>
            aria-label="Terminal theme"
            size="sm"
            disabled={!themed}
            value={themed ? themeChoice : "dark"}
            onValueChange={(next) => {
              if (next) setThemeChoice(next)
            }}
          >
            {THEMES.map(({ value, label }) => (
              <SegmentedControlItem key={value} value={value}>
                {label}
              </SegmentedControlItem>
            ))}
          </SegmentedControl>
        </Control>
        <Button
          variant="secondary"
          size="sm"
          className="ml-auto"
          onClick={() => setRunKey((key) => key + 1)}
        >
          <ArrowClockwiseIcon aria-hidden="true" />
          <span className="sr-only sm:not-sr-only">Restart</span>
        </Button>
      </div>

      <LiveTerminal
        dashboard={dashboard}
        columns={grid.columns}
        rows={grid.rows}
        theme={theme}
        reducedMotion={reducedMotion}
        runKey={runKey}
        describedBy={keysId}
        onThemeChange={setThemeChoice}
        onRestart={() => setRunKey((key) => key + 1)}
      />
      {/* Clipped to nothing, so the probe's width never widens the page. */}
      <div aria-hidden="true" className="absolute size-0 overflow-hidden">
        <div ref={probe} className="tui-terminal-grid" style={{ width: `${PROBE_CELLS}ch` }} />
      </div>

      <div id={keysId} className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {hints.map(({ keys, label, spoken }) => (
          <span key={label} className="flex items-center gap-1.5">
            <Kbd>
              {spoken ? (
                <>
                  <span aria-hidden="true">{keys}</span>
                  <span className="sr-only">{spoken}</span>
                </>
              ) : (
                keys
              )}
            </Kbd>
            <span className="type-caption text-muted-foreground">{label}</span>
          </span>
        ))}
        {notes.map((note) => (
          <span key={note} className="type-caption text-muted-foreground">
            {note}
          </span>
        ))}
      </div>

      {dashboard === "ui-lab" ? (
        <p className="type-caption text-muted-foreground">
          <a href="/wave-player" target="_blank" rel="noopener" className="text-foreground underline underline-offset-4">Open WavePlayer</a>{" "}
          in another tab to monitor playback here. Press 2 to check routes. Run repository checks in the CLI.
        </p>
      ) : null}

      <Commands dashboard={dashboard} />
    </div>
  )
}

// The dashboard and the size live in the URL, so a reload or a shared link keeps them.
// Suspending on browser() first keeps the prerender from reaching useSearchParams,
// which Next reports as an error even inside Suspense.
export function TuiShowcaseFromUrl() {
  React.use(browser("The dashboard and the size come from the URL."))
  const params = useSearchParams()

  function setParam(name: string, value: string) {
    const url = new URL(window.location.href)

    url.searchParams.set(name, value)
    window.history.replaceState(null, "", url)
  }

  return (
    <TuiShowcase
      dashboard={findDashboard(params.get(DASHBOARD_PARAM))}
      size={findSize(params.get(SIZE_PARAM))}
      onDashboardChange={(id) => setParam(DASHBOARD_PARAM, id)}
      onSizeChange={(id) => setParam(SIZE_PARAM, id)}
    />
  )
}
