import { execFile, spawn } from "node:child_process"
import { access, readFile } from "node:fs/promises"
import { join } from "node:path"
import { promisify, stripVTControlCharacters } from "node:util"
import { CHECKS, type Update } from "./dashboard/source.ts"

const execute = promisify(execFile)

async function repository(cwd: string) {
  const args = ["--no-optional-locks", "status", "--porcelain=v2", "--branch", "--untracked-files=all"]
  const { stdout } = await execute("git", args, {
    cwd,
    timeout: 3000,
  })
  const head = stdout.match(/^# branch\.head (.+)$/m)?.[1]
  const sha = stdout.match(/^# branch\.oid ([a-f0-9]+)/m)?.[1]?.slice(0, 7)
  const changed = stdout.match(/^[12u] /gm)?.length ?? 0
  const added = stdout.match(/^\? /gm)?.length ?? 0
  return {
    git: [head, sha].filter(Boolean).join(" · ") || "Unavailable",
    tree: changed || added ? `${changed} changed · ${added} untracked` : "Clean",
  }
}

async function dependencies(cwd: string) {
  const pkg = JSON.parse(await readFile(join(cwd, "package.json"), "utf8"))
  const names = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })
  const files = await Promise.allSettled(names.map((name) => access(join(cwd, "node_modules", name, "package.json"))))
  const missing = files.filter((file) => file.status === "rejected").length
  return missing ? `${missing} of ${names.length} missing` : `${names.length} installed`
}

async function server(signal: AbortSignal) {
  const port = Number(process.env.PORT ?? 3000)
  if (!Number.isInteger(port) || port < 1 || port > 65535) return "Invalid PORT"
  const start = performance.now()
  try {
    const response = await fetch(`http://localhost:${port}/tui`, {
      method: "HEAD",
      redirect: "manual",
      signal: AbortSignal.any([signal, AbortSignal.timeout(3000)]),
    })
    return `:${port}/tui · HTTP ${response.status} · ${Math.round(performance.now() - start)} ms`
  } catch {
    return `:${port}/tui · Unreachable`
  }
}

function clean(text: string) {
  return stripVTControlCharacters(text).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ").trim().slice(0, 240)
}

export function createLocal(report: (change: Update) => void, cwd = join(import.meta.dirname, "..")) {
  const controller = new AbortController()
  const { signal } = controller
  const emit = (change: Update) => {
    if (!signal.aborted) report(change)
  }
  const status = (id: string, value: string) => emit({ type: "status", id, value: clean(value) })
  let refreshTimer: ReturnType<typeof setTimeout>
  async function refresh() {
    await Promise.all([
      repository(cwd)
        .catch(() => ({ git: "Unavailable", tree: "Unavailable" }))
        .then(({ git, tree }) => {
          status("git", git)
          status("tree", tree)
        }),
      dependencies(cwd).catch(() => "Unavailable").then((value) => status("deps", value)),
      server(signal).then((value) => status("server", value)),
    ])
    if (!signal.aborted) refreshTimer = setTimeout(refresh, 5000)
  }
  const initialRefresh = refresh()
  let cpu = process.cpuUsage()
  let time = performance.now()
  const sampler = setInterval(() => {
    const now = performance.now()
    const next = process.cpuUsage()
    const cpuMs = (next.user + next.system - cpu.user - cpu.system) / 1000
    emit({ type: "sample", id: "cpu", value: (cpuMs / (now - time)) * 100 })
    emit({ type: "sample", id: "memory", value: process.memoryUsage.rss() / 1024 ** 2 })
    cpu = next
    time = now
  }, 250)

  let active: { id: string; cancel: () => void } | undefined
  function run(id: string) {
    if (signal.aborted || !CHECKS.some((name) => name === id)) return
    const log = (message: string, level: "info" | "warn" | "error" = "info") => {
      const line = clean(message)
      if (line) emit({ type: "event", source: id, level, message: line })
    }
    if (active) {
      if (active.id === id) active.cancel()
      else log(`${active.id} already running`, "warn")
      return
    }

    const start = performance.now()
    const posix = process.platform !== "win32"
    const child = spawn("bun", ["run", id], { cwd, detached: posix, stdio: ["ignore", "pipe", "pipe"] })
    let cancelled = false
    active = {
      id,
      cancel() {
        if (cancelled || !child.pid) return
        try {
          if (posix) process.kill(-child.pid, "SIGKILL")
          else {
            execFile("taskkill", ["/pid", String(child.pid), "/T", "/F"], (error) => {
              if (error && child.exitCode === null) {
                log(error.message, "error")
                child.kill()
              }
            })
          }
          cancelled = true
        } catch (error) {
          log(String(error), "error")
        }
      },
    }
    emit({ type: "check", id, result: "running", durationMs: 0 })
    function pipe(output: typeof child.stdout) {
      let tail = ""
      output.setEncoding("utf8")
      output.on("data", (chunk: string) => {
        const lines = (tail + chunk).split(/[\r\n]+/)
        tail = (lines.pop() ?? "").slice(0, 1024)
        for (const line of lines.slice(-40)) log(line)
      })
      output.on("end", () => log(tail))
    }
    pipe(child.stdout)
    pipe(child.stderr)
    child.on("error", (error) => log(error.message, "error"))
    child.on("close", (code) => {
      active = undefined
      const result = cancelled ? "cancelled" : code === 0 ? "pass" : "fail"
      emit({ type: "check", id, result, durationMs: Math.round(performance.now() - start) })
    })
  }

  function close() {
    controller.abort()
    clearTimeout(refreshTimer)
    clearInterval(sampler)
    active?.cancel()
  }

  return { initialRefresh, run, close }
}
