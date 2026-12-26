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

  channel.onmessage = ({ data }) => {
    if (data !== "snapshot") return
    const { feed, status } = store.getSnapshot()
    const timed = status.kind === "paused" || (status.kind === "playing" && !document.hidden)
    channel.postMessage({
      tab: performance.timeOrigin,
      state: status.kind,
      seconds: timed && !store.playhead.scrubbing() ? store.getPlaybackPosition() : null,
      sampleRate: feed?.sampleRate ?? null,
      droppedFrames: feed?.stats().droppedFrames ?? null,
      requests: requests(),
    } satisfies PlayerReport)
  }

  return () => channel.close()
}
