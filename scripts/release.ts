import manifest from "../package.json"
import { pinnedBun } from "./bun-version"

export function upgrade(pin: string, release: unknown) {
  if (
    typeof release !== "object" ||
    release === null ||
    !("draft" in release) ||
    release.draft !== false ||
    !("prerelease" in release) ||
    release.prerelease !== false ||
    !("published_at" in release) ||
    typeof release.published_at !== "string" ||
    !(Date.parse(release.published_at) <= Date.now()) ||
    !("tag_name" in release) ||
    typeof release.tag_name !== "string" ||
    !release.tag_name.startsWith("bun-v")
  ) {
    throw new Error("Expected a published stable Bun release")
  }

  const latest = pinnedBun("bun@" + release.tag_name.slice(5))
  return Bun.semver.order(latest, pinnedBun(pin)) > 0 ? latest : undefined
}

const minimumReleaseAgeMs = 3 * 24 * 60 * 60 * 1000

export function typesReady(published: unknown, now = Date.now()) {
  return typeof published === "string" && Date.parse(published) <= now - minimumReleaseAgeMs
}

async function available(name: string, version: string) {
  const response = await fetch("https://registry.npmjs.org/" + name, {
    signal: AbortSignal.timeout(15_000),
  })
  if (!response.ok) throw new Error(`Bun types lookup failed (HTTP ${response.status})`)
  const record: unknown = await response.json()
  if (
    typeof record !== "object" ||
    !record ||
    !("time" in record) ||
    typeof record.time !== "object" ||
    !record.time
  )
    throw new Error("Expected package publication timestamps")
  return typesReady(Object.getOwnPropertyDescriptor(record.time, version)?.value)
}

if (import.meta.main) {
  const mode = process.argv[2]
  if (mode !== "--check" && mode !== "--refresh") throw new Error("Expected --check or --refresh")
  const token = process.env.GH_TOKEN
  const response = await fetch("https://api.github.com/repos/oven-sh/bun/releases/latest", {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    signal: AbortSignal.timeout(15_000),
  })
  if (!response.ok) throw new Error(`Bun release lookup failed (HTTP ${response.status})`)
  const latest = upgrade(manifest.packageManager, await response.json())

  if (mode === "--check") {
    console.log("update=" + (latest ? `${pinnedBun(manifest.packageManager)} to ${latest}` : ""))
  } else {
    const expected = latest ?? pinnedBun(manifest.packageManager)
    const current = manifest.devDependencies["@types/bun"]
    if (Bun.semver.order(expected, current.replace(/^\^/, "")) > 0) {
      // @types/bun pins bun-types exactly, so the install must accept both releases.
      if ((await available("@types%2fbun", expected)) && (await available("bun-types", expected))) {
        manifest.devDependencies["@types/bun"] = expected
      } else {
        console.log("Keeping existing types. Run bun run refresh:bun again after the three-day cooldown.")
      }
    }
    if (latest || current !== manifest.devDependencies["@types/bun"]) {
      manifest.packageManager = "bun@" + expected
      await Bun.write(
        new URL("../package.json", import.meta.url),
        JSON.stringify(manifest, null, 2) + "\n",
      )
    }
    console.log(`Bun ${expected}. Run bun install with this version.`)
    if (Bun.version !== expected)
      console.log(`curl -fsSL https://bun.sh/install | bash -s "bun-v${expected}"`)
  }
}
