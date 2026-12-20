import { stripVTControlCharacters } from "node:util"

async function measure(entry: string, label: string) {
  const decoder = new TextDecoder()
  const times: number[] = []
  const end = "\x1b[?2026l"
  let pixels = 0
  let first = 0
  let buffer = ""
  let ready = false
  const child = Bun.spawn(["node", entry], {
    env: { ...process.env, TERM: "xterm-256color", COLORTERM: "truecolor" },
    terminal: {
      cols: 108,
      rows: 36,
      data(_, bytes) {
        buffer += decoder.decode(bytes, { stream: true })
        let offset
        while ((offset = buffer.indexOf(end)) >= 0) {
          const frame = buffer.slice(0, offset)
          buffer = buffer.slice(offset + end.length)
          const now = performance.now()
          if (!first) {
            first = now
            ready = stripVTControlCharacters(frame).includes(label)
          }
          if (now - first < 1500 || now - first >= 6500) continue
          times.push(now)
          if (frame.includes("▀")) pixels++
        }
      },
    },
  })
  if (!child.terminal) {
    child.kill()
    throw new Error("This benchmark requires Bun pseudo-terminal support")
  }
  try {
    const timeout = performance.now() + 10000
    while (child.exitCode === null && (!first || performance.now() < first + 6500) && performance.now() < timeout) {
      await Bun.sleep(100)
    }
    if (child.exitCode === null) child.terminal.write("q")
    const kill = setTimeout(() => child.kill(), 2000)
    const code = await child.exited
    clearTimeout(kill)
    if (code !== 0 || !ready || times.length < 2 || !pixels || performance.now() - first < 6500) {
      throw new Error(`${entry} did not finish a full run (exit ${code})`)
    }
  } finally {
    child.terminal.close()
  }
  const gaps = times.slice(1).map((time, i) => time - times[i]).sort((a, b) => a - b)
  return {
    entry,
    fps: times.length / 5,
    pixelUpdatesPerSecond: pixels / 5,
    p95GapMs: Number(gaps[Math.ceil(gaps.length * 0.95) - 1].toFixed(2)),
  }
}

for (let trial = 1; trial <= 5; trial++) {
  console.log(JSON.stringify({ trial, ...await measure("tui/dashboard.ts", "ui-lab") }))
  console.log(JSON.stringify({ trial, ...await measure("tui/reference/dashboard.ts", "tui-web") }))
}
