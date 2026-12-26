"use client"

import * as React from "react"
import { flushSync } from "react-dom"
import { createVirtualizer } from "@ui-sdk/core"
import { PlayIcon } from "@phosphor-icons/react"
import { cn } from "cn"

import { buttonVariants } from "@/components/ui/button"
import { Marquee } from "@/components/ui/marquee"

import { usePlayer, usePlayerStore } from "./context"
import { formatClock, formatCount } from "./format"
import type { PlaylistItem } from "./playlist-grid"
import { PlaylistGrid } from "./playlist-parts"
import type { PlayerState, TrackInfo } from "./model"
import { timesKnown } from "./status-view"

const NAME = "WavePlayerPlaylist"
const WINDOW_THRESHOLD = 100

const selectTracks = (state: PlayerState) => state.tracks
const selectSelected = (state: PlayerState) => state.selected
const selectCurrent = (state: PlayerState) => state.current?.track.id ?? null
const selectPlaying = (state: PlayerState) => state.status.kind === "playing"

// The host passes the heading, so it picks the heading level.
export function WavePlayerPlaylist({
  heading,
  className,
}: {
  readonly heading: React.ReactNode
  readonly className?: string
}) {
  const store = usePlayerStore(NAME)
  const tracks = usePlayer(selectTracks, NAME)
  const selected = usePlayer(selectSelected, NAME)
  const current = usePlayer(selectCurrent, NAME)
  const playing = usePlayer(selectPlaying, NAME)
  const known = usePlayer(timesKnown, NAME)
  const headingId = React.useId()

  React.useEffect(() => store.retain("durations"), [store])

  const layout = usePlaylistLayout(tracks, selected)
  const items = React.useMemo<readonly PlaylistItem[]>(
    () =>
      layout.tracks.map((track) => ({
        value: track.id,
        label: track.title,
        hidden: track.source === "file",
        chosen: track.source === "file" && track.id === selected,
      })),
    [layout, selected]
  )
  const { virtual } = layout
  const visible = React.useSyncExternalStore(virtual.subscribe, virtual.items, virtual.items)
  const windowed = tracks.length > WINDOW_THRESHOLD
  const grid = React.useRef<HTMLDivElement>(null)

  React.useLayoutEffect(() => {
    if (windowed && grid.current) return virtual.connect(grid.current, { findable: true })
  }, [virtual, windowed])

  React.useLayoutEffect(() => layout.select(selected), [layout, selected])

  const row = (index: number, start?: number) => {
    const track = tracks[index]
    return (
      <PlaylistRow
        key={track.id}
        index={index}
        track={track}
        layout={layout}
        start={start}
        playing={track.id === current && playing}
        known={track.id !== current || known}
      />
    )
  }

  // Agents read the Playlist's selected value, so a person's file never appears there.
  const visibleSelected = items.some((item) => item.chosen) ? null : selected

  return (
    <div className={cn("flex w-full flex-col", className)}>
      <div className="flex min-h-13 items-center gap-2 pt-0.5 pr-3 pl-4">
        <div id={headingId} className="type-heading-3 text-foreground">
          {heading}
        </div>
        <span
          aria-hidden="true"
          className="type-pixel text-muted-foreground tabular-nums"
        >
          {formatCount(tracks.length)}
        </span>
      </div>
      {tracks.length === 0 ? (
        <p className="px-4 pt-2 pb-4 type-body text-muted-foreground">
          No tracks yet.
        </p>
      ) : (
        <PlaylistGrid.Root
          ref={grid}
          aria-labelledby={headingId}
          aria-rowcount={windowed ? tracks.length : undefined}
          onReveal={layout.reveal}
          items={items}
          selected={visibleSelected}
          current={current}
          playing={playing}
          onSelectedChange={(id) => store.send({ type: "select-track", id })}
          onPlay={(id) => store.send({ type: "play-track", id })}
          className={cn(
            "flex flex-col border-t border-border",
            windowed && "relative max-h-[70dvh] overflow-y-auto"
          )}
        >
          {windowed
            ? visible.map(({ index, start }) => row(index, start))
            : tracks.map((_, index) => row(index))}
          {windowed && (
            <div aria-hidden="true" className="shrink-0" style={{ height: virtual.size() }} />
          )}
        </PlaylistGrid.Root>
      )}
    </div>
  )
}

type FocusedRow = { id: string; index: number }

function createLayout(
  tracks: readonly TrackInfo[],
  selected: string | null,
  previous?: FocusedRow
) {
  const indexOf = (id: string | null) => tracks.findIndex((track) => track.id === id)
  let chosen = indexOf(selected)
  const retained = previous ? indexOf(previous.id) : -1
  let focused = retained >= 0 ? retained : Math.min(previous?.index ?? 0, tracks.length - 1)
  let target = -1
  const virtual = createVirtualizer({
    count: () => tracks.length,
    key: (index) => tracks[index].id,
    estimate: (index) => (tracks[index].artist === null ? 41 : 53),
    findable: (index) => {
      const { title, artist } = tracks[index]
      return artist === null ? title : [title, artist]
    },
    keep: () => [0, chosen, focused, target].filter((index) => index >= 0),
  })

  return {
    tracks,
    virtual,
    focusedRow: () => focused < 0 ? undefined : { id: tracks[focused].id, index: focused },
    remember(index: number) {
      focused = index
      target = -1
    },
    select(id: string | null) {
      const next = indexOf(id)
      if (next === chosen) return
      chosen = next
      virtual.refresh()
    },
    reveal(index: number) {
      target = index
      flushSync(() => virtual.refresh())
    },
  }
}

function usePlaylistLayout(tracks: readonly TrackInfo[], selected: string | null) {
  const [layout, setLayout] = React.useState(() => createLayout(tracks, selected))
  const unchanged = React.useMemo(
    () =>
      tracks.length === layout.tracks.length &&
      tracks.every((track, index) => {
        const old = layout.tracks[index]
        return (
          track === old ||
          (track.id === old.id && track.title === old.title &&
            track.artist === old.artist && track.source === old.source)
        )
      }),
    [layout, tracks]
  )
  if (unchanged) return layout

  const next = createLayout(tracks, selected, layout.focusedRow())
  setLayout(next)
  return next
}

const PlaylistRow = React.memo(function PlaylistRow({
  track,
  index,
  start,
  layout,
  playing,
  known,
}: {
  track: TrackInfo
  index: number
  start?: number
  layout: ReturnType<typeof createLayout>
  playing: boolean
  known: boolean
}) {
  const virtual = start === undefined ? null : layout.virtual
  const row = React.useRef<HTMLDivElement>(null)
  const previousStart = React.useRef(start)

  React.useLayoutEffect(() => virtual?.measure(index, row.current), [virtual, index])

  React.useLayoutEffect(() => {
    const before = previousStart.current
    previousStart.current = start
    const element = row.current
    const grid = element?.parentElement
    if (before === undefined || before === start || !element || !grid) return
    if (!element.contains(document.activeElement)) return

    const top = grid.scrollTop
    if (before < top + grid.clientHeight && before + element.offsetHeight > top) {
      element.scrollIntoView({ block: "nearest" })
    }
  }, [start])

  return (
    <PlaylistGrid.Row
      ref={row}
      onFocus={(event) => {
        layout.remember(index)
        if (virtual) event.currentTarget.scrollIntoView({ block: "nearest" })
      }}
      aria-rowindex={start === undefined ? undefined : index + 1}
      style={start === undefined ? undefined : { position: "absolute", insetInline: 0, top: start }}
      value={track.id}
      index={index}
      className={cn(
        "group/row relative grid grid-cols-[minmax(0,1fr)_auto] items-center border-b border-border",
        "transition-[background-color] hover:bg-muted/60",
        "data-selected:alloy-key data-selected:hover:bg-secondary"
      )}
    >
      <PlaylistGrid.Track
        className={cn(
          "flex min-h-10 cursor-pointer items-center gap-3 py-2 pr-2 pl-4 pointer-coarse:min-h-11",
          "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden focus-visible:ring-inset focus-visible:aura-focus"
        )}
      >
        <span className="min-w-5 shrink-0 type-pixel text-muted-foreground tabular-nums group-data-current/row:text-signal">
          {formatCount(index + 1)}
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <Marquee
            play={playing ? "always" : "hover"}
            className="type-body text-foreground"
          >
            {track.title}
          </Marquee>
          {track.artist === null ? null : (
            <span className="type-caption wrap-break-word text-muted-foreground">
              {track.artist}
            </span>
          )}
        </span>
        <span
          aria-hidden="true"
          className="led hidden shrink-0 group-data-playing/row:block"
        />
        <span
          className={cn(
            "shrink-0 type-pixel text-muted-foreground tabular-nums",
            known && "group-data-current/row:text-signal"
          )}
        >
          {formatClock(known ? track.duration : null)}
        </span>
      </PlaylistGrid.Track>
      <PlaylistGrid.PlayCell
        className={cn(
          "flex items-center pr-2 opacity-0 transition-opacity",
          "group-hover/row:opacity-100 group-focus-within/row:opacity-100 [@media(hover:none)]:opacity-100"
        )}
      >
        <PlaylistGrid.Play
          label={track.title}
          className={buttonVariants({
            variant: "secondary",
            size: "icon-sm",
          })}
        >
          <PlayIcon weight="fill" aria-hidden="true" />
        </PlaylistGrid.Play>
      </PlaylistGrid.PlayCell>
    </PlaylistGrid.Row>
  )
})
