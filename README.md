# ui-lab

ui-lab is where Kalyn builds interfaces on [UI SDK](https://ui-sdk.dev) with the Kevelle theme. It is a Next.js 16 app with React 19, Tailwind 4, and `@ui-sdk/react`, run with bun.

## Run it

```sh
bun install
bun run dev
```

Open http://localhost:3000.

## Pages

| Route | What it shows |
| --- | --- |
| `/` | The list of pages. |
| `/theme` | Kevelle's colors, type, alloy keys, and dither. |
| `/ui` | Every Kevelle part on UI SDK, in each of its states. |
| `/wave-player` | The WavePlayer gallery. The **Variant** control picks which variant plays. |
| `/wave-player/card` | The card. |
| `/wave-player/mini` | The mini. |
| `/wave-player/bar` | The bar. |
| `/wave-player/with-playlist` | The card with the Playlist beside it. |
| `/wave-player/playlist` | The Playlist alone. |
| `/tui` | The lab's dashboard as a terminal app. The **Dashboard** control swaps in tui's own example. |

## WavePlayer

WavePlayer is a music player built from UI SDK parts. It plays a list of tracks and shows each one's waveform on a square screen. All its code lives in `components/wave-player/`.

### Mount it

`WavePlayerProvider` holds the player's state, the one canvas that every screen draws on, and the live region that announces the track. Put it in a layout so that playback continues when the route changes. Then render a variant anywhere under it:

```tsx
// app/wave-player/layout.tsx
<WavePlayerProvider tracks={TRACKS} keys="page">
	<WavePlayerAgent />
	{children}
</WavePlayerProvider>

// a page under it
<WavePlayerCard />
```

`keys` sets where the letter keys work. With `"focus"`, the default, they work while focus is inside a player. With `"page"` they also work from anywhere on the page outside a player. Use `"page"` on a page whose subject is the player, as this lab does.

The variants are `WavePlayerCard`, `WavePlayerMini`, `WavePlayerBar`, and `WavePlayerWithPlaylist`. Each variant arranges parts and passes them only layout classes. Each part reads the player itself.

### Parts

| File | Parts |
| --- | --- |
| `parts.tsx` | `WavePlayerScreen`, `WavePlayerTitle`, `WavePlayerByline`, `WavePlayerIndex`, `WavePlayerTransport`, `WavePlayerShuffle`, `WavePlayerRepeat`, `WavePlayerVolume`, `WavePlayerLevel`, `WavePlayerMute`, `WavePlayerSettings` |
| `seek.tsx` | `WavePlayerSeek` (a waveform or a line), `WavePlayerElapsed`, `WavePlayerRemaining`, `WavePlayerClock`, `WavePlayerProgress` |
| `playlist-view.tsx` | `WavePlayerPlaylist`, on the `playlistGrid` primitive in `playlist-grid.ts` |
| `frame.tsx` | `WavePlayerFrame`, the region that every variant renders inside. It owns the keyboard shortcuts. |
| `agent.tsx` | `WavePlayerAgent`, the agent bridge |

The card keeps Previous, Play, and Next centered, with Shuffle and Volume on their left and Repeat on their right. Under the waveform it prints the elapsed time on the left and the remaining time on the right. The mini and the bar print the elapsed time over the duration. Every time readout prints `--:--` until the player knows the time. After a failure that trying again can't fix, such as a browser with no Web Audio, Play turns off and Previous and Next stay on.

Every title stays on one line, so no title changes a view's or a row's height. A long title rests on an ellipsis. It scrolls slowly on repeat while its track plays, or while its player or its Playlist row is hovered or holds keyboard focus. Under reduced motion it stays on the ellipsis. No view shows a status badge. Play's glyph, the spinner over the screen, the failure message, and the live region say the status.

The core has no React in it. `model.ts` decides what each command does, `store.ts` runs it against the browser, and `settings.ts` stores the settings in `localStorage` under the key `wave-player`. The store writes a change 250 ms after the last one, and at once when the page is hidden or goes away.

### Keyboard

| Key | What it does |
| --- | --- |
| Space | Plays or pauses when focus is on the Seek thumb, on a Playlist row, or on the player outside its controls. A focused button, toggle, or field keeps its own Space. |
| N | Next track |
| P | Previous track. After the first 3 seconds of a track, it restarts the track. |
| M | Mute |
| S | Shuffle |
| R | Cycles Repeat through Off, All, and One. |
| Left and Right arrows on Seek | Seek 1 second. |
| Page Up and Page Down on Seek | Seek 10 seconds. |
| Escape while you drag Seek | Drops the drag without seeking. |
| Up and Down arrows, Home, End in the Playlist | Move between rows. Type a letter to jump to a title. |
| Enter in the Playlist | Selects the row. Selecting never plays. The row's Play button plays it. |

The letter keys do nothing while focus is in the Playlist, because there a letter finds a title. They also do nothing in a text field, and, unless the provider has `keys="page"`, while focus is outside the player.

### Agents

`WavePlayerAgent` creates one `createAgent` bridge and registers its tools with WebMCP when the browser has `document.modelContext`. An agent finds each control by its name, for example **Play**, **Seek**, **Volume**, **Level**, **Mute**, **Shuffle**, **Repeat**, and **Playlist**. Before an agent can press a control marked `data-agent-confirm`, such as **Add files**, the page asks the person in a dialog that the agent cannot see or answer. `agent.test.tsx` covers each of these steps.

The bridge leaves a person's own files out of its snapshot, its item lists, and its query results, and it refuses to select or play one by name. An agent that reads the page itself, through the DOM, the accessibility tree, or a screenshot, sees what the person sees. That includes a file's title in the Playlist, the title line, the live region's announcement, the system's now-playing card, and the name of a file that **Add files** rejects.

### Sound

WavePlayer plays through Kalyn's Kevelle libs. `lib/audio` plays each track through the page's Web Audio graph and keeps a feed of its samples. `lib/scope` draws that feed as a figure on a `lib/screen` screen, which renders with WebGPU, or WebGL2 where WebGPU is missing. `components/waveform` puts that screen on the page. When several players share a page, the one that played last answers the system's media keys. `tools/kevelle/vendor.ts` installs these libs from Kalyn's registry and pins them, along with `components/ui/marquee.tsx`, the Kevelle part that sets each title. Don't edit them here. [tools/kevelle/README.md](tools/kevelle/README.md) explains how to update them.

## TUI

Run `bun run tui` from the checkout with Node.js 24 or later. The terminal shows the current branch and commit, working tree, installed dependency count, and the response from `HEAD http://localhost:$PORT/tui`. The port defaults to 3000. These readings refresh every five seconds.

Press **2** for **Systems**. Choose a check with the arrow keys. Enter runs the corresponding Bun script. Press Enter on the running check to cancel it. The terminal runs one check at a time. A check starts idle and passes only on exit code zero. Press **3** to see recent output or **/** to filter it. Quitting stops the active check.

Open **/tui** to inspect the browser. **Systems** sends a HEAD request to a selected route on the same origin. A pass means the route returned a successful HTTP status. Repository commands run only in the terminal. Open **WavePlayer** in a second tab on the same origin for playback state, audio sample rate, dropped frames, and agent step requests. The tabs exchange readings locally over BroadcastChannel. The dashboard receives no filenames or track titles. It clears readings after three seconds without a reply.

### Read the plots

**Frame** measures the time between dashboard draws. **Draw** measures the time spent building the view. Both average readings over about 100 ms. The CLI also reports its process CPU usage and resident memory. In the browser, **Page** measures animation frame intervals and **Out** measures terminal output in KiB per second. These readings use about 250 ms per sample. The plot shows the minimum, nearest-rank p95 and maximum of the visible samples.

Press **m** to switch metrics. Press **p** to freeze the plots while checks continue. Hover or scrub with the arrow keys to read a recorded sample. The live plot interpolates between readings at a target of 60 fps. Reduced motion skips interpolation and refreshes four times per second. The fps counter measures terminal writes, which can include extra input redraws.

| Command | What it does |
| --- | --- |
| `bun run tui` | Runs the dashboard with Node. Add `-- --theme light` or `-- --reduced-motion`. |
| `bun run tui:example` | Runs tui's original simulated example. |
| `bun run tui:build` | Compiles the dashboard with scriptc to the executable `.scriptc/ui-lab-tui`. |
| `bun run tui:check` | Fails if the dashboard uses something scriptc can't compile. |
| `node tui/dashboard.ts mcp` | Connects agents to a running terminal. Agents cannot run checks or quit. |
| `bun run tui:bench` | Alternates five runs of each CLI in a 108 × 36 pseudo-terminal on macOS or Linux. |

The benchmark allows 1.5 seconds for startup. It counts synchronized frames and frames containing upper half blocks for five seconds. Half blocks include plots and digits. It also reports the 95th percentile of frame delivery intervals. It cannot measure display refresh.

The page runs the dashboard in a Web Worker and displays it with wterm and Ghostty. Press Esc, then Tab to leave the terminal. Select **tui-sdk** to compare the upstream example. Only the import in `tui/reference/dashboard.ts` differs from upstream.

## Checks

| Command | What it checks |
| --- | --- |
| `bun run lint` | ESLint |
| `bun run typecheck` | Next.js route types, then `tsc` |
| `bun run test` | Vitest in jsdom, including the agent test |
| `bun run build` | The production build |
| `bun run kevelle:check` | The pinned Kevelle files match `tools/kevelle/manifest.json`. |
| `bun run contrast` | Kevelle's color pairs meet their WCAG contrast minimums in both themes. |
| `bun run wave-player:check [base-url]` | WavePlayer in a real browser |
| `bun run tui:check` | scriptc can compile the terminal dashboard. |

`bun run typecheck` runs TypeScript 7 through `@typescript/native`. ESLint needs the TypeScript 6 compiler API, so the `typescript` alias stays on 6. Next.js also uses that alias for its build check.

### Run the browser check

`wave-player:check` drives a headless Chromium through the `agent-browser` CLI against a running app, `http://localhost:3000` by default. It needs `agent-browser` on your `PATH` and the browser that `agent-browser` installs. The check last ran with `agent-browser` 0.43.0. To install both:

```sh
brew install agent-browser
agent-browser install
```

`agent-browser --help` also lists `npm install -g agent-browser` and `cargo install agent-browser`. Run the check against a production build:

```sh
bun run build
PORT=3100 bun run start
bun run wave-player:check http://localhost:3100
```

### What the browser check covers

For layout and keyboard edits, run `bun run wave-player:check http://localhost:3100 --layout`.
It checks each route at both widths for the expected parts, accessible names, horizontal overflow, Tab stops, and stray tooltips.
Omit `--layout` for final verification, including playback, screenshots, settings, and Playlist interactions.

While reproducing a failure, add `--fail-fast` to either command. It checks route responses before opening Chromium
and stops at the first bad response or failed browser check. Omit it to collect all failures.

The check visits `/wave-player` and each variant route at 1280 and 390 pixels wide. `ROUTES` at the top of `tools/wave-player/check.ts` lists what each route must have and must not have. For example, the bar has Progress and no Seek slider, and `/wave-player/playlist` has Playlist rows and no transport. A route fails when it answers with any status but 200, when it lacks a part that `ROUTES` requires, or when it shows a part that `ROUTES` rules out. The check reports SKIP only where `ROUTES` says the route lacks what that check needs.

On every route, the check confirms that each control has a name, that Tab reaches every control, and that the page has no horizontal scroll. After each check, and before it reloads the page in the settings check, it fails if a closed tooltip is still drawn. Before anything plays, it stores muted settings, reloads the page, and reads the stored settings back. On a route with transport, it also confirms that Mute is pressed, and then it:

- plays, requires the visible time readouts to move with the track, pauses, and confirms that the time and the screen hold while paused,
- where the route has a Seek slider, seeks with the pointer to a point far from where the track stands, and requires the time to land near that point,
- where the route has a Seek slider, seeks with Page Up or Page Down, requires the time to move 10 seconds while paused, and presses Space on Seek,
- where the route prints the remaining time, requires the elapsed and remaining times to add up to the duration,
- presses Next track and requires the next sample track, then presses Previous track within the first 3 seconds, and requires each track to start from 0 and play past its first second,
- changes the volume and the settings, and reloads the page to confirm that the settings persisted.

Where the Playlist's rows show, it plays a row with its Play button, pauses it with Space on the row, and selects another row to confirm that selecting does not play. The Playlist route has no time readout, so there the check proves playback by the row's `aria-current`, its playing state and LED, the live region, and the Media Session, not by the time.

The check reads only what a person or a screen reader can perceive, such as names, `aria-pressed`, `aria-valuetext`, the live region, and the Media Session. It compares screenshots of the screen to confirm that the picture moves while the track plays and holds while it is paused. It prints a table with PASS, FAIL, or SKIP, the measured values, and the counts. It saves the screenshots to the directory it names and exits with code 1 on any FAIL. If the browser fails to launch or the app stops answering, it closes the browser, prints the first error, and exits with code 1. Chromium runs with `--mute-audio`.

## Not done yet

- There is no equalizer.
- Preloading the next track is best effort.
- The checks verify playback by state and screenshots. Nobody has listened to the sound.
- Only Chromium has run the player. Safari and Firefox are unverified.
- Only headless Chromium has run `/tui`.
- On `/tui`, tui's own example redraws 60 times a second under reduced motion too. The lab's dashboard redraws 4 times a second there.
