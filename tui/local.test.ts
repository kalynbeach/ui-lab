import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it, onTestFinished, vi } from "vitest"
import type { Update } from "./dashboard/source.ts"
import { createLocal } from "./local.ts"

async function project(scripts: Record<string, string>) {
  const cwd = await mkdtemp(join(tmpdir(), "ui-lab-checks-"))
  onTestFinished(() => rm(cwd, { recursive: true, force: true }))
  vi.stubEnv("PORT", "0")
  onTestFinished(() => {
    vi.unstubAllEnvs()
  })
  await writeFile(join(cwd, "package.json"), JSON.stringify({ scripts }))
  const updates: Update[] = []
  const local = createLocal((change) => updates.push(change), cwd)
  onTestFinished(local.close)
  return { ...local, updates }
}

it("finishes the initial refresh after reporting every status, including failures", async () => {
  const app = await project({})
  await app.initialRefresh
  const statuses = app.updates.filter((update) => update.type === "status")
  expect(Object.fromEntries(statuses.map(({ id, value }) => [id, value]))).toEqual({
    git: "Unavailable",
    tree: "Unavailable",
    deps: "0 installed",
    server: "Invalid PORT",
  })
})

it("runs approved scripts and reports their output and exit status", async () => {
  const app = await project({
    contrast: `bun -e 'console.log("\\x1b[32mChecked\\x1b[0m")'`,
    test: `bun -e 'console.error("Broken"); process.exit(1)'`,
    dev: "echo forbidden",
  })
  app.run("dev")
  app.run("contrast")
  await vi.waitFor(() => expect(app.updates).toContainEqual(expect.objectContaining({ result: "pass" })))
  app.run("test")
  await vi.waitFor(() => expect(app.updates).toContainEqual(expect.objectContaining({ result: "fail" })))
  expect(app.updates.filter((update) => update.type === "check").map(({ id, result }) => [id, result])).toEqual([
    ["contrast", "running"],
    ["contrast", "pass"],
    ["test", "running"],
    ["test", "fail"],
  ])
  expect(app.updates).toContainEqual(expect.objectContaining({ source: "contrast", message: "Checked" }))
  expect(app.updates).toContainEqual(expect.objectContaining({ source: "test", message: "Broken" }))
})

it.each(["cancel", "close"])("stops the process tree on %s and blocks overlapping runs", async (action) => {
  const app = await project({ lint: `bun -e 'console.log(process.pid); setTimeout(() => {}, 4000)'` })
  app.run("lint")
  app.run("build")
  const pid = await vi.waitFor(() => {
    for (const change of app.updates) {
      if (change.type === "event" && /^\d+$/.test(change.message)) return Number(change.message)
    }
    throw new Error("No child PID")
  })
  expect(app.updates.filter((update) => update.type === "check").map((update) => update.id)).toEqual(["lint"])
  if (action === "cancel") {
    app.run("lint")
    await vi.waitFor(() => expect(app.updates).toContainEqual(expect.objectContaining({ result: "cancelled" })))
  } else {
    app.close()
  }
  await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow())
})
