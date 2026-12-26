import { afterEach, expect, test, vi } from "vitest"

import { toSeconds } from "@/lib/audio/index"
import { publishPlayer, type PlayerReport } from "./telemetry"
import { testPlayer } from "./testing"

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function playing() {
  const player = testPlayer()
  const channel = {
    onmessage: vi.fn<(event: { data: string }) => void>(),
    postMessage: vi.fn<(report: PlayerReport) => void>(),
    close: vi.fn(),
  }
  vi.stubGlobal("BroadcastChannel", function () { return channel })
  const stop = publishPlayer(player.store, () => 0)
  player.store.send({ type: "toggle" })
  const handle = await player.load()

  function snapshot() {
    channel.postMessage.mockClear()
    channel.onmessage({ data: "snapshot" })
    return channel.postMessage.mock.lastCall?.[0]
  }

  return { ...player, handle, snapshot, stop }
}

test("snapshots read the live position without driving or advancing the visual playhead", async () => {
  const { store, env, handle, snapshot, stop } = await playing()
  const frame = vi.spyOn(env, "frame")
  handle.seek(toSeconds(12))
  expect(snapshot()).toMatchObject({ state: "playing", seconds: 12 })
  expect(frame).not.toHaveBeenCalled()

  const heard = vi.fn()
  const unsubscribe = store.playhead.subscribe(heard)
  handle.seek(toSeconds(13))
  expect(snapshot()).toMatchObject({ seconds: 13 })
  expect(store.playhead.position()).toBe(0)
  expect(heard).not.toHaveBeenCalled()
  stop?.()
  frame.mock.calls[0][0]()
  expect(store.playhead.position()).toBe(13)
  expect(heard).toHaveBeenCalledOnce()
  unsubscribe()
  store.release()
})

test("snapshots follow track changes and omit previews and hidden playback", async () => {
  const { store, strips, load, handle, snapshot, stop } = await playing()
  handle.seek(toSeconds(12))
  store.playhead.preview(45)
  expect(snapshot()).toMatchObject({ seconds: null })
  store.playhead.cancel()

  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true)
  expect(snapshot()).toMatchObject({ state: "playing", seconds: null })
  strips[0].emit({ kind: "file", name: handle.name, duration: toSeconds(120), playback: "paused" })
  expect(snapshot()).toMatchObject({ state: "paused", seconds: 12 })

  hidden.mockReturnValue(false)
  store.send({ type: "next" })
  expect(snapshot()).toMatchObject({ state: "loading", seconds: null })
  const next = await load("b.mp3", 90)
  next.seek(toSeconds(3))
  expect(snapshot()).toMatchObject({ state: "playing", seconds: 3 })
  store.release()
  expect(snapshot()).toMatchObject({ seconds: null })
  stop?.()
})
