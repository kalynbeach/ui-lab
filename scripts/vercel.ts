import { packageManager } from "../package.json"
import { pinnedBun } from "./bun-version"

const stage = process.argv[2]
if (stage !== "install" && stage !== "build") throw new Error("Expected install or build")

const version = pinnedBun(packageManager)
const args = stage === "install" ? ["install", "--frozen-lockfile"] : ["run", "build"]

// Vercel can start with a different Bun. The pinned bun package needs its
// postinstall to link the platform binary.
for (const command of [["scripts/bun-version.ts"], args]) {
  const child = Bun.spawnSync(["bunx", "--trust", `bun@${version}`, ...command], { stdio: ["inherit", "inherit", "inherit"] })
  if (!child.success) process.exit(child.exitCode ?? 1)
}
