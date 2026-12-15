import { packageManager } from "../package.json"
import { pinnedBun } from "./bun-version"

const stage = process.argv[2]
if (stage !== "install" && stage !== "build") throw new Error("Expected install or build")

const version = pinnedBun(packageManager)
const args = stage === "install" ? ["install", "--frozen-lockfile"] : ["run", "build"]

// Vercel can start each stage with a different Bun from the one the build requires.
for (const command of [["scripts/bun-version.ts"], args]) {
  const child = Bun.spawnSync(["bunx", `bun@${version}`, ...command], { stdio: ["inherit", "inherit", "inherit"] })
  if (!child.success) process.exit(child.exitCode ?? 1)
}
