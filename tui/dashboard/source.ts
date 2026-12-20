export const CHECKS: readonly string[] = ["lint", "typecheck", "test", "build", "kevelle:check", "contrast"]
export const ROUTES: readonly string[] = ["/", "/theme", "/ui", "/wave-player", "/tui"]
export type Host = "local" | "browser"
export type EventLevel = "info" | "warn" | "error"
export type CheckResult = "idle" | "running" | "pass" | "fail" | "cancelled"
export type Update =
  | { type: "sample"; id: "cpu" | "memory" | "page" | "output"; value: number }
  | { type: "status"; id: string; value: string }
  | { type: "event"; source: string; level: EventLevel; message: string }
  | { type: "check"; id: string; result: Exclude<CheckResult, "idle">; durationMs: number }
