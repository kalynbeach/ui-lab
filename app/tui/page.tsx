import type { Metadata } from "next"
import { Suspense } from "react"

import { Skeleton } from "@/components/ui/skeleton"
import { TuiShowcaseFromUrl } from "@/components/tui/tui-showcase"

export const metadata: Metadata = {
  title: "TUI",
  description: "A Kevelle terminal dashboard on tui, running in the page.",
}

// The search params are known only in the browser, so the showcase renders
// there and the rest of the page stays static.
export default function TuiPage() {
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-4 py-11 sm:px-6">
      <header>
        <h1 className="type-display">TUI</h1>
        <div className="mt-2 beam text-signal" aria-hidden="true" />
      </header>
      <Suspense
        fallback={
          <>
            <Skeleton className="h-7 w-full max-w-xl" />
            <Skeleton className="h-102 w-full" />
          </>
        }
      >
        <TuiShowcaseFromUrl />
      </Suspense>
    </main>
  )
}
