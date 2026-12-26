import { afterEach, describe, expect, test, vi } from "vitest"

import { decodePeaks, preload, probeDuration } from "./loaders"

// jsdom has no object URLs.
function objectUrls(create: (file: Blob) => string, revoke: (url: string) => void) {
  return class extends URL {
    static createObjectURL = create
    static revokeObjectURL = revoke
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("probeDuration", () => {
  test("reads a File through an object URL and revokes it when the probe ends", async () => {
    const create = vi.fn(() => "blob:probe")
    const revoke = vi.fn()

    vi.stubGlobal("URL", objectUrls(create, revoke))
    vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {})

    const file = new File(["x"], "one.mp3", { type: "audio/mpeg" })
    const controller = new AbortController()
    const probe = probeDuration(file, controller.signal)

    expect(create).toHaveBeenCalledWith(file)
    expect(revoke).not.toHaveBeenCalled()

    controller.abort()

    await expect(probe).resolves.toBeNull()
    expect(revoke).toHaveBeenCalledExactlyOnceWith("blob:probe")
  })

  test("makes no object URL for a site track", async () => {
    const create = vi.fn(() => "blob:probe")

    vi.stubGlobal("URL", objectUrls(create, vi.fn()))
    vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {})

    const controller = new AbortController()
    const probe = probeDuration(new URL("https://site.test/a.mp3"), controller.signal)

    controller.abort()

    await expect(probe).resolves.toBeNull()
    expect(create).not.toHaveBeenCalled()
  })
})

describe("preload", () => {
  test("loads a muted element that never plays, and releases it when aborted", async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, "play")
    const load = vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {})
    const muted = vi.spyOn(HTMLMediaElement.prototype, "muted", "set")
    const controller = new AbortController()
    const warming = preload(new URL("https://site.test/b.mp3"), controller.signal)

    expect(muted).toHaveBeenCalledWith(true)
    expect(load).not.toHaveBeenCalled()

    controller.abort()
    await warming

    expect(load).toHaveBeenCalledOnce()
    expect(play).not.toHaveBeenCalled()
  })
})

describe("decodePeaks", () => {
  test("hands the original bytes to the first supported context", async () => {
    const file = new File(["x"], "one.mp3")
    const bytes = await file.arrayBuffer()
    const inputs: ArrayBuffer[] = []

    vi.spyOn(file, "arrayBuffer").mockResolvedValue(bytes)
    vi.stubGlobal(
      "OfflineAudioContext",
      class {
        constructor({ sampleRate }: OfflineAudioContextOptions) {
          if (sampleRate === 8000) throw new Error("Unsupported rate")
        }

        async decodeAudioData(input: ArrayBuffer) {
          inputs.push(input)

          return { numberOfChannels: 1, getChannelData: () => Float32Array.of(-0.5, 0.25) }
        }
      }
    )

    await expect(decodePeaks(file, new AbortController().signal)).resolves.toEqual([1, 0.5])
    expect(inputs).toHaveLength(1)
    expect(inputs[0]).toBe(bytes)
  })
})
