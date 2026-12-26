import { formatClock } from "@/components/wave-player/format"
import { isPlayerReport, openPlayerChannel, type PlayerReport } from "@/components/wave-player/telemetry"
import type { Update } from "@/tui/dashboard/source"

type Report = (change: Update) => void

function watchPlayer(report: Report) {
  const channel = openPlayerChannel()
  let current: PlayerReport | undefined
  let lastSeen = 0

  function show(player?: PlayerReport) {
    const unavailable = channel ? "disconnected" : "unavailable"
    const position = player && player.seconds !== null ? " " + formatClock(player.seconds) : ""
    const audio = player?.sampleRate ? `${player.sampleRate / 1000} kHz · ${player.droppedFrames} drops` : "no feed"
    report({ type: "status", id: "player", value: player ? player.state + position : unavailable })
    report({ type: "status", id: "audio", value: player ? audio : unavailable })
    const requests = player?.requests === 1 ? "1 step request" : `${player?.requests} step requests`
    report({ type: "status", id: "agent", value: player ? requests : unavailable })
    current = player
  }

  show()
  if (!channel) return
  channel.onmessage = ({ data }: MessageEvent<unknown>) => {
    if (!isPlayerReport(data)) return
    if (current && data.tab !== current.tab && (current.state === "playing" || data.state !== "playing")) return
    lastSeen = performance.now()
    if (current?.state !== data.state) {
      report({ type: "event", source: "player", level: data.state === "failed" ? "error" : "info", message: data.state })
    }
    if (current?.tab === data.tab) {
      if (data.requests > current.requests) {
        report({ type: "event", source: "agent", level: "info", message: `Steps requested: ${data.requests - current.requests}` })
      }
      const lost = (data.droppedFrames ?? 0) - (current.droppedFrames ?? 0)
      if (lost > 0) report({ type: "event", source: "audio", level: "warn", message: `Dropped frames: ${lost}` })
    }
    show(data)
  }

  function poll() {
    if (current && performance.now() - lastSeen >= 3000) {
      show()
      report({ type: "event", source: "player", level: "warn", message: "Disconnected" })
    }
    channel?.postMessage("snapshot")
  }

  poll()
  const timer = setInterval(poll, 1000)
  return {
    poll,
    stop() {
      clearInterval(timer)
      channel.close()
    },
  }
}

export function watchBrowser(report: Report, onVisibility: (hidden: boolean) => void) {
  const player = watchPlayer(report)
  let start: number | undefined
  let frames = 0

  function visibilityChanged() {
    start = undefined
    frames = 0
    if (!document.hidden) player?.poll()
    onVisibility(document.hidden)
  }

  function sample(time: number) {
    if (start === undefined) start = time
    else frames++
    if (time - start >= 250) {
      report({ type: "sample", id: "page", value: (time - start) / frames })
      start = time
      frames = 0
    }
    frame = requestAnimationFrame(sample)
  }

  document.addEventListener("visibilitychange", visibilityChanged)
  let frame = requestAnimationFrame(sample)
  return () => {
    cancelAnimationFrame(frame)
    document.removeEventListener("visibilitychange", visibilityChanged)
    player?.stop()
  }
}
