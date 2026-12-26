import { $ } from "bun"
import { createHash } from "node:crypto"
import { readdir } from "node:fs/promises"

import { PEAK_RESOLUTION } from "../../components/wave-player/peaks"

const directory = "public/samples/wave-player"
const files = (await readdir(directory)).filter((name) => name.endsWith(".mp3")).sort()
if (files.length === 0) throw new Error(`No MP3s in ${directory}`)

const build = await Bun.build({
  entrypoints: ["components/wave-player/loaders.ts"],
  target: "browser",
  minify: true,
})
if (!build.success) throw new AggregateError(build.logs)

const decoder = Buffer.from(await build.outputs[0].arrayBuffer()).toString("base64")
const session = `sample-peaks-${process.pid}`
const entries: string[] = []

try {
  await $`agent-browser --session ${session} --args --mute-audio open about:blank`.quiet()

  for (const name of files) {
    const bytes = Buffer.from(await Bun.file(`${directory}/${name}`).arrayBuffer())
    const script = Buffer.from(`(async () => {
      const { decodePeaks } = await import("data:text/javascript;base64,${decoder}")
      const file = new File([Uint8Array.fromBase64("${bytes.toString("base64")}")], "sample.mp3")
      return decodePeaks(file, new AbortController().signal)
    })()`)
    const levels: unknown = await $`agent-browser --session ${session} eval --stdin < ${script}`.json()
    if (
      !Array.isArray(levels) ||
      levels.length !== PEAK_RESOLUTION ||
      !levels.every((level): level is number => Number.isFinite(level))
    ) throw new Error(`Could not decode ${name}`)

    const peaks = levels.map((level) => Number(level.toFixed(5)))
    const checksum = createHash("sha256").update(bytes).update(JSON.stringify(peaks)).digest("hex")
    const src = JSON.stringify(`/samples/wave-player/${name}`)
    entries.push(`  ${src}: ${JSON.stringify({ checksum, peaks })}`)
  }
} finally {
  await $`agent-browser --session ${session} close`.quiet()
}

await Bun.write("app/wave-player/sample-peaks.json", `{\n${entries.join(",\n")}\n}\n`)
