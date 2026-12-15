import { readFileSync } from "node:fs"
import { expect, test } from "vitest"

import { checkBun, pinnedBun } from "../bun-version"
import { typesReady, upgrade } from "../release"

const release = {
  tag_name: "bun-v1.10.0",
  published_at: "2026-01-01T00:00:00Z",
  prerelease: false,
  draft: false,
}

test("only a newer stable release prompts an upgrade", () => {
  expect(upgrade("bun@1.9.99", release)).toBe("1.10.0")
  expect(upgrade("bun@1.10.0", release)).toBeUndefined()
  expect(upgrade("bun@2.0.0", release)).toBeUndefined()
  expect(() => pinnedBun("bun@latest")).toThrow()
})

test("bad metadata fails separately from an up-to-date runtime", () => {
  for (const change of [
    { tag_name: "bun-v2.0.0-canary" },
    { tag_name: "v2.0.0" },
    { published_at: null },
    { published_at: "2999-01-01T00:00:00Z" },
    { prerelease: true },
    { draft: true },
  ]) {
    expect(() => upgrade("bun@1.9.0", { ...release, ...change })).toThrow()
  }
})

test("new runtime releases do not bypass the install cooldown for their types", () => {
  const published = "2026-01-01T00:00:00Z"
  const config = Bun.TOML.parse(readFileSync("bunfig.toml", "utf8"))
  expect(config).toMatchObject({ install: { minimumReleaseAge: 259200 } })
  const cutoff = Date.parse("2026-01-04T00:00:00Z")
  expect(typesReady(undefined, cutoff)).toBe(false)
  expect(typesReady("bad date", cutoff)).toBe(false)
  expect(typesReady(published, cutoff - 1)).toBe(false)
  expect(typesReady(published, cutoff)).toBe(true)
})

test("a different runtime reports both versions and the exact install command", () => {
  expect(() => checkBun("bun@1.10.0", "1.10.0")).not.toThrow()
  expect(() => checkBun("bun@1.10.0", "1.9.9")).toThrow(
    'Running Bun 1.9.9, expected 1.10.0. Run: curl -fsSL https://bun.sh/install | bash -s "bun-v1.10.0"'
  )
  expect(() => checkBun("bun@1.10.0", "1.10.1")).toThrow()
})
