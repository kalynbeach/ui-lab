import { packageManager } from "../package.json"

export function pinnedBun(pin: string) {
  const version = /^bun@((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))$/.exec(pin)?.[1]
  if (!version) throw new Error(`packageManager must pin an exact Bun release, got ${pin}`)
  return version
}

export function checkBun(pin: string, running: string) {
  const expected = pinnedBun(pin)
  if (running !== expected) {
    throw new Error(
      `Running Bun ${running}, expected ${expected}. Run: curl -fsSL https://bun.sh/install | bash -s "bun-v${expected}"`
    )
  }
}

if (import.meta.main) {
  checkBun(packageManager, Bun.version)
  console.log(`Bun ${Bun.version}`)
}
