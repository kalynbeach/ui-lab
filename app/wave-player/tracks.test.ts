import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"

import { expect, test } from "vitest"

import { PEAK_RESOLUTION } from "@/components/wave-player/peaks"

import samples from "./sample-peaks.json"
import { TRACKS } from "./tracks"

test.each(TRACKS)("$title has current, normalized sample peaks", ({ src, peaks }) => {
  const audio = readFileSync(`public${src}`)
  const checksum = createHash("sha256").update(audio).update(JSON.stringify(peaks)).digest("hex")

  expect(samples[src].checksum, "Run bun run wave-player:peaks").toBe(checksum)
  expect(peaks).toHaveLength(PEAK_RESOLUTION)
  expect(Math.min(...peaks)).toBeGreaterThanOrEqual(0)
  expect(Math.max(...peaks)).toBe(1)
})
