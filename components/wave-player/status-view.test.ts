import { describe, expect, test } from "vitest"

import type { StatusKind, WavePlayerStatus, WavePlayerTrackInfo } from "./model"
import { announcement, STATUS_VIEW, type StatusView } from "./status-view"

const track: WavePlayerTrackInfo = {
  id: "a",
  title: "Low tide",
  artist: null,
  record: null,
  index: 0,
  count: 3,
}

function status(kind: Exclude<StatusKind, "failed">): WavePlayerStatus {
  return { kind, track }
}

describe("announcement", () => {
  test("loading, playing, and paused share one sentence, so pause and resume stay quiet", () => {
    expect(announcement(status("loading"))).toBe("Now playing Low tide.")
    expect(announcement(status("playing"))).toBe("Now playing Low tide.")
    expect(announcement(status("paused"))).toBe("Now playing Low tide.")
  })

  test("says nothing with no tracks or before the first play", () => {
    expect(announcement({ kind: "empty" })).toBe("")
    expect(announcement(status("idle"))).toBe("")
  })

  test.each<[WavePlayerStatus, string]>([
    [status("blocked"), "Press Play to hear Low tide."],
    [status("ended"), "Finished Low tide."],
    [{ kind: "failed", reason: "load", track }, "Couldn't load Low tide."],
    [{ kind: "failed", reason: "audio", track }, "Audio stopped working. Press Play to try again."],
    [{ kind: "failed", reason: "unsupported", track }, "This browser can't play audio."],
  ])("%o says %s", (given, expected) => {
    expect(announcement(given)).toBe(expected)
  })
})

test.each<[
  StatusKind,
  StatusView["hold"],
  StatusView["glyph"],
  StatusView["overlay"],
  StatusView["session"],
]>([
  ["idle", "still", "play", null, "none"],
  ["loading", "still", "pause", "spinner", "playing"],
  ["playing", null, "pause", null, "playing"],
  ["paused", "frozen", "play", null, "paused"],
  ["blocked", "frozen", "play", null, "paused"],
  ["ended", "still", "play", null, "paused"],
  ["failed", "still", "retry", "failure", "none"],
])("%s drives the screen, Play glyph and Media Session", (kind, hold, glyph, overlay, session) => {
  expect(STATUS_VIEW[kind]).toMatchObject({
    hold,
    glyph,
    overlay,
    session,
    times: kind !== "failed",
    seekable: kind !== "failed",
  })
})

test("Play is pressed exactly while the track loads or plays", () => {
  const pressed = Object.entries(STATUS_VIEW)
    .filter(([, view]) => view.pressed)
    .map(([kind]) => kind)

  expect(pressed).toEqual(["loading", "playing"])
})

test("Play describes itself only where pressing it does more than start playback", () => {
  const described = Object.entries(STATUS_VIEW)
    .filter(([, view]) => view.description !== null)
    .map(([kind]) => kind)

  expect(described).toEqual(["ended", "failed"])
})
