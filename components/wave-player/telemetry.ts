import type { StatusKind } from "./model"
import { STATUS_VIEW } from "./status-view"
import type { PlayerStore } from "./store"

export function openPlayerChannel() {
  try {
    return new BroadcastChannel("ui-lab.wave-player.v1")
  } catch {
    return null
  }
}

export type PlayerReport = {
  tab: number
  state: StatusKind
  seconds: number | null
  sampleRate: number | null
  droppedFrames: number | null
  requests: number
}

function count(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
}

export function isPlayerReport(data: unknown): data is PlayerReport {
  if (!data || typeof data !== "object") return false
  const row = data as Partial<PlayerReport>
  return (
    Number.isFinite(row.tab) &&
    typeof row.state === "string" &&
    Object.hasOwn(STATUS_VIEW, row.state) &&
    (row.seconds === null || (typeof row.seconds === "number" && Number.isFinite(row.seconds) && row.seconds >= 0)) &&
    ((row.sampleRate === null && row.droppedFrames === null) ||
      (typeof row.sampleRate === "number" && Number.isFinite(row.sampleRate) && row.sampleRate > 0 && count(row.droppedFrames))) &&
    count(row.requests)
  )
}

export function publishPlayer(store: PlayerStore, requests: () => number) {
  const channel = openPlayerChannel()
  if (!channel) return

  let release: (() => void) | undefined
  let expiry: ReturnType<typeof setTimeout> | undefined
  function stopSampling() {
    release?.()
    release = undefined
  }

  channel.onmessage = ({ data }) => {
    if (data !== "snapshot") return
    const { feed, status } = store.getSnapshot()
    const playing = status.kind === "playing" && !document.hidden
    const timed = status.kind === "paused" || (playing && release !== undefined)
    if (playing) {
      release ??= store.playhead.subscribe(() => {})
      clearTimeout(expiry)
      expiry = setTimeout(stopSampling, 2500)
    } else stopSampling()
    channel.postMessage({
      tab: performance.timeOrigin,
      state: status.kind,
      seconds: timed && !store.playhead.scrubbing() ? store.playhead.position() : null,
      sampleRate: feed?.sampleRate ?? null,
      droppedFrames: feed?.stats().droppedFrames ?? null,
      requests: requests(),
    } satisfies PlayerReport)
  }

  return () => {
    clearTimeout(expiry)
    stopSampling()
    channel.close()
  }
}
