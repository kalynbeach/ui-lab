import { afterEach, expect, test, vi } from "vitest"

import { publishPlayer } from "@/components/wave-player/telemetry"
import { testPlayer } from "@/components/wave-player/testing"
import type { Update } from "@/tui/dashboard/source"
import { watchBrowser } from "./browser"

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

test("the dashboard reports a WavePlayer from its origin and clears stale values when the player leaves", async () => {
  vi.useFakeTimers()
  const messages: unknown[] = []
  const open = new Set<Channel>()
  class Channel {
    onmessage?: (event: { data: unknown }) => void
    constructor() {
      open.add(this)
    }
    postMessage(data: unknown) {
      messages.push(data)
      for (const other of open) if (other !== this) other.onmessage?.({ data })
    }
    close() { open.delete(this) }
  }
  vi.stubGlobal("BroadcastChannel", Channel)
  const { store, load } = testPlayer()
  const stopPlayer = publishPlayer(store, () => 3)
  const updates: Update[] = []
  const stop = watchBrowser((update) => updates.push(update), vi.fn())
  expect(messages[1]).toEqual({
    tab: expect.any(Number),
    state: "idle",
    seconds: null,
    sampleRate: null,
    droppedFrames: null,
    requests: 3,
  })
  expect(updates).toContainEqual({ type: "status", id: "agent", value: "3 step requests" })

  store.send({ type: "toggle" })
  vi.advanceTimersByTime(1000)
  expect(updates).toContainEqual({ type: "status", id: "player", value: "loading" })
  const started = load()
  await vi.advanceTimersByTimeAsync(1)
  await started
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true)
  document.dispatchEvent(new Event("visibilitychange"))
  store.send({ type: "seek", to: 75 })
  vi.advanceTimersByTime(2000)
  expect(updates).toContainEqual({ type: "status", id: "player", value: "playing" })
  hidden.mockReturnValue(false)
  document.dispatchEvent(new Event("visibilitychange"))
  vi.advanceTimersByTime(1000)
  expect(updates).toContainEqual({ type: "status", id: "player", value: "playing 01:15" })

  stopPlayer?.()
  updates.length = 0
  const sender = new Channel()
  sender.postMessage({ ...(messages[1] as object), state: "unexpected" })
  sender.close()
  vi.advanceTimersByTime(3000)
  expect(updates.filter((change) => change.type === "status")).toEqual(
    ["player", "audio", "agent"].map((id) => ({ type: "status", id, value: "disconnected" }))
  )
  stop()
  expect(open.size).toBe(0)
  expect(vi.getTimerCount()).toBe(0)
})

test("page timing measures intervals and excludes hidden time even without a player channel", () => {
  vi.stubGlobal("BroadcastChannel", undefined)
  let tick: FrameRequestCallback
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    tick = callback
    return 1
  })
  const report = vi.fn()
  const visibility = vi.fn()
  const stop = watchBrowser(report, visibility)
  expect(report).toHaveBeenCalledWith({ type: "status", id: "player", value: "unavailable" })
  tick!(0)
  tick!(100)
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true)
  document.dispatchEvent(new Event("visibilitychange"))
  hidden.mockReturnValue(false)
  document.dispatchEvent(new Event("visibilitychange"))
  for (let time = 2000; time <= 2250; time += 10) tick!(time)
  expect(report.mock.calls.filter(([change]) => change.type === "sample")).toEqual([
    [{ type: "sample", id: "page", value: 10 }],
  ])
  stop()
  document.dispatchEvent(new Event("visibilitychange"))
  expect(visibility.mock.calls).toEqual([[true], [false]])
})
