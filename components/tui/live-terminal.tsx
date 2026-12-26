"use client"

import * as React from "react"
import { GhosttyCore } from "@wterm/ghostty"
import { Terminal, useTerminal } from "@wterm/react"

import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"

import type { ThemeMode } from "../../tui/dashboard/palette.ts"
import type { DashboardId, FromWorker, ToWorker } from "./worker"
import { watchBrowser } from "./browser"
import "./terminal.css"

// One row's height in px, the same as --term-row-height in terminal.css.
const ROW_HEIGHT = 17

// Keys that scroll the page from a focused text field.
const PAGE_KEYS = new Set([
  " ",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "PageUp",
  "PageDown",
  "Home",
  "End",
])

const LABELS: Record<DashboardId, string> = {
  "ui-lab": "ui-lab dashboard",
  "tui-sdk": "tui-sdk dashboard",
}

type Status = "running" | "stopped" | "failed"

interface LiveTerminalProps {
  readonly dashboard: DashboardId
  readonly columns: number
  readonly rows: number
  /** The theme the app draws in. A change reaches the running app without a restart. */
  readonly theme: ThemeMode
  readonly reducedMotion: boolean
  /** A new value starts the app again. */
  readonly runKey: number
  /** The id of the element that lists the app's keys. */
  readonly describedBy?: string
  /** Called when a person changes the theme from inside the app. */
  readonly onThemeChange: (mode: ThemeMode) => void
  readonly onRestart: () => void
}

// A tui app running in the page: the app in a worker, and a Ghostty terminal that draws what it
// writes. A new dashboard or run key starts a new app. A new size or theme goes to the running one.
function LiveTerminal({ dashboard, runKey, onRestart, ...props }: LiveTerminalProps) {
  // Set when a person restarts from inside the frame. The button they pressed goes away with
  // the old run, so the new run takes focus, once.
  const [focusNext, setFocusNext] = React.useState(false)

  return (
    <Run
      key={`${dashboard}:${runKey}`}
      dashboard={dashboard}
      focusOnStart={focusNext}
      onFocusTaken={() => setFocusNext(false)}
      onRestart={() => {
        setFocusNext(true)
        onRestart()
      }}
      {...props}
    />
  )
}

function Run({
  dashboard,
  columns,
  rows,
  theme,
  reducedMotion,
  describedBy,
  focusOnStart,
  onFocusTaken,
  onThemeChange,
  onRestart,
}: Omit<LiveTerminalProps, "runKey"> & {
  readonly focusOnStart: boolean
  readonly onFocusTaken: () => void
}) {
  const [core, setCore] = React.useState<GhosttyCore | null>(null)
  const [ready, setReady] = React.useState(false)
  const [status, setStatus] = React.useState<Status>("running")
  // Whether the terminal held focus when the app stopped, so focus can move to Restart.
  const [heldFocus, setHeldFocus] = React.useState(false)
  const frame = React.useRef<HTMLDivElement>(null)
  const bootstrap = React.useRef<Worker | null>(null)
  const worker = React.useRef<Worker | null>(null)
  const { ref, write, focus } = useTerminal()
  const messageId = React.useId()

  React.useEffect(() => {
    let live = true
    let loaded: GhosttyCore | null = null

    GhosttyCore.load().then(
      (next) => {
        if (!live) return next.dispose()
        loaded = next
        setCore(next)
      },
      () => {
        if (live) setStatus("failed")
      }
    )

    return () => {
      live = false
      loaded?.dispose()
    }
  }, [])

  const end = React.useEffectEvent((next: Status) => {
    setHeldFocus(frame.current?.contains(document.activeElement) === true)
    setStatus(next)
  })

  const receive = React.useEffectEvent((message: FromWorker) => {
    switch (message.type) {
      case "output":
        write(message.data)
        break
      case "theme":
        onThemeChange(message.theme)
        break
      case "exit":
        end("stopped")
        break
      case "error":
        end("failed")
        break
    }
  })

  const takeFocus = React.useEffectEvent(() => {
    if (!focusOnStart) return

    focus()
    onFocusTaken()
  })

  const startMessage = React.useEffectEvent(
    (): ToWorker => ({ type: "start", dashboard, columns, rows, theme, reducedMotion })
  )

  React.useEffect(() => {
    if (status !== "running") return

    const next = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" })
    next.onmessage = (event: MessageEvent<FromWorker>) => receive(event.data)
    next.onerror = () => end("failed")
    bootstrap.current = next

    return () => {
      next.onmessage = null
      next.onerror = null
      next.terminate()
      bootstrap.current = null
    }
  }, [dashboard, reducedMotion, status])

  // The app starts once the terminal can draw. Until then its first frame would be lost.
  React.useEffect(() => {
    const next = bootstrap.current
    if (!ready || !next) return

    next.postMessage(startMessage())
    worker.current = next
    const stop = dashboard === "ui-lab"
      ? watchBrowser((change) => next.postMessage({ type: "update", change } satisfies ToWorker))
      : undefined

    takeFocus()

    return () => {
      stop?.()
      worker.current = null
    }
  }, [dashboard, ready, reducedMotion, status])

  React.useEffect(() => {
    worker.current?.postMessage({ type: "theme", theme } satisfies ToWorker)
  }, [theme])

  const running = ready && status === "running"

  return (
    <div
      ref={frame}
      data-tui-theme={theme}
      className="tui-terminal w-fit max-w-full overflow-hidden border alloy-recessed p-2 has-[textarea:focus]:border-ring has-[textarea:focus]:ring-2 has-[textarea:focus]:ring-ring has-[textarea:focus]:aura-focus"
      onFocus={(event) => {
        if (event.target instanceof HTMLTextAreaElement) {
          frame.current?.scrollIntoView({ block: "nearest", inline: "nearest" })
        }
      }}
      onKeyDownCapture={(event) => {
        if (PAGE_KEYS.has(event.key) && event.target instanceof HTMLTextAreaElement) {
          event.preventDefault()
        }
      }}
      onPointerUp={() => {
        // A drag that selected text keeps its selection, as a click inside the terminal does.
        if (running && window.getSelection()?.isCollapsed !== false) focus()
      }}
    >
      <div className="tui-terminal-grid relative" style={{ width: `${columns}ch`, height: rows * ROW_HEIGHT }}>
        {core ? (
          // The terminal focuses itself as it starts. Inert until it runs, it can't take focus
          // from the control a person is on, and a stopped app takes no keys.
          <div inert={!running}>
            <Terminal
              ref={ref}
              core={core}
              cols={columns}
              rows={rows}
              aria-label={LABELS[dashboard]}
              aria-describedby={describedBy}
              style={{ height: rows * ROW_HEIGHT }}
              onData={(data) => worker.current?.postMessage({ type: "data", data } satisfies ToWorker)}
              onResize={(nextColumns, nextRows) =>
                worker.current?.postMessage({
                  type: "resize",
                  columns: nextColumns,
                  rows: nextRows,
                } satisfies ToWorker)
              }
              onReady={() => setReady(true)}
              onError={() => setStatus("failed")}
            />
          </div>
        ) : null}
        {!ready && status === "running" ? <Skeleton className="absolute inset-0" /> : null}
        {status === "running" ? null : (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-background p-4 text-center text-foreground">
            <p id={messageId} role={status === "failed" ? "alert" : undefined} className="type-label">
              {status === "failed" ? "The terminal failed to start." : "Stopped"}
            </p>
            <Button size="sm" autoFocus={heldFocus} aria-describedby={messageId} onClick={onRestart}>
              Restart
            </Button>
          </div>
        )}
      </div>
    </div>
  )
}

export { LiveTerminal, type LiveTerminalProps }
