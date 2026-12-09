# Third-party notices

## Fonts

Every font file in `public/fonts/` is licensed under the SIL Open Font License 1.1. Each folder holds the font files and their `OFL.txt`. The files were downloaded from the public Kevelle registry, which serves them at the same paths that `kevelle.css` uses.

| Font | File | Upstream project | Downloaded from | License | SHA-256 |
| --- | --- | --- | --- | --- | --- |
| Departure Mono | `public/fonts/departure-mono/DepartureMono-Regular.woff2` | https://github.com/rektdeckard/departure-mono | https://registry.kkb.systems/fonts/departure-mono/DepartureMono-Regular.woff2 | OFL 1.1, Copyright 2022–2024 Helena Zhang | `5b4fed1daa90708aa9c6ee1190abca9dc22164a1c1def0020386e46b61038cfb` |
| Departure Mono | `public/fonts/departure-mono/OFL.txt` | | https://registry.kkb.systems/fonts/departure-mono/OFL.txt | | `b65e42750f3cb65437a97f4dfd781c58f199259949db2341012be60e32500e83` |
| Ioskeley Mono | `public/fonts/ioskeley-mono/IoskeleyMono-Regular.woff2` | https://github.com/ahatem/IoskeleyMono | https://registry.kkb.systems/fonts/ioskeley-mono/IoskeleyMono-Regular.woff2 | OFL 1.1, Copyright 2015–2026 Renzhi Li, Copyright 2025 Ahmed Hatem | `d4b8c42ab99439052415485ff037f81b6e7eca860e4f8973f0799f0d24fada1c` |
| Ioskeley Mono | `public/fonts/ioskeley-mono/IoskeleyMono-Medium.woff2` | | https://registry.kkb.systems/fonts/ioskeley-mono/IoskeleyMono-Medium.woff2 | | `35a2c91a746fdd9d169b93956f9f3d9b8b56ff3e06a7075bb8341e8f9434236f` |
| Ioskeley Mono | `public/fonts/ioskeley-mono/IoskeleyMono-SemiBold.woff2` | | https://registry.kkb.systems/fonts/ioskeley-mono/IoskeleyMono-SemiBold.woff2 | | `03a1a51d4e2262e552808b4611ec6ab08fc842f1f3fc1e02772e84ba1c20ecba` |
| Ioskeley Mono | `public/fonts/ioskeley-mono/OFL.txt` | | https://registry.kkb.systems/fonts/ioskeley-mono/OFL.txt | | `d90cef622171c6c52029191a15326108bee603e4be686b146a1dbc3a12de5cf6` |
| Geist Serif | `public/fonts/geist-serif/GeistSerif-Regular.woff2` | https://github.com/vercel/geist-font | https://registry.kkb.systems/fonts/geist-serif/GeistSerif-Regular.woff2 | OFL 1.1, Copyright 2024 The Geist Project Authors | `d11c9077e61bda553e2eea121409c584504319e08f972d11e0a38ed4b14de398` |
| Geist Serif | `public/fonts/geist-serif/OFL.txt` | | https://registry.kkb.systems/fonts/geist-serif/OFL.txt | | `c683bfbcc7e087f5d37a54ef628f10387c451a83ddc459b151403a164ac46c90` |

Geist loads at build time through `next/font/google` and is not stored in this repository.

## Examples

| File | Upstream project | Upstream file | Version | License |
| --- | --- | --- | --- | --- |
| `tui/reference/dashboard.ts` | https://github.com/vercel-labs/tui | `examples/dashboard.ts` | `tui@0.4.1` | Apache-2.0 (`tui/reference/LICENSE`), Copyright 2026 Vercel, Inc. |

The file is a copy of the example as published in the `tui@0.4.1` package. The only change is its import, from `"../packages/tui/src/index.ts"` to `"tui"`, so it runs against the installed package with `bun run tui:example`.
