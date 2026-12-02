# 01 — POCKET ERA Design Language and Tokens

POCKET ERA uses a light handheld shell around dark gameplay screens. The Nintendo DS Lite era informs the warmth, paired-screen framing, rounded plastic, playful status lights, and compact pixel details. All brand marks and decorative assets remain original.

## Canonical tokens

The source file is [`shared/design/pocket-era.css`](../../shared/design/pocket-era.css). Import it into every app stylesheet; do not copy token values into app-specific CSS.

| Token | Value | Role |
|---|---|---|
| `--pocket-shell` | `#f6f2e8` | Main warm plastic shell |
| `--pocket-shell-shade` | `#ded8ca` | Bevels and pressed-control shadows |
| `--pocket-paper` | `#fffdf5` | Screen and raised panel surface |
| `--pocket-screen` | `#222b31` | Gameplay display and high-focus screen areas |
| `--pocket-ink` | `#263139` | Main text and controls |
| `--pocket-muted` | `#66737b` | Secondary labels and metadata |
| `--pocket-line` | `#c9c4b8` | Soft outlines and separators |
| `--pocket-mint` | `#6dba9e` | Primary action and ready accent |
| `--pocket-blue` | `#73acd1` | Secondary action and selection accent |
| `--pocket-red` | `#e87b78` | Destructive or high-energy action |
| `--pocket-yellow` | `#f1cb68` | Attention, star, and cartridge accent |
| `--pocket-lavender` | `#b2a1cc` | Optional decorative accent |

## Typography

- **Nunito Sans:** headings, body text, buttons, and player names.
- **Silkscreen:** tiny decorative labels only; never use it for instructions or paragraphs.
- **JetBrains Mono:** room codes, short technical values, and telemetry.

Fonts are self-hosted. App styles may define semantic aliases, but they must reference the canonical `--pocket-*` variables.

## Surface and motion

- Use rounded screen bezels, layered shell surfaces, small inset highlights, and firm pressed states.
- Keep the shell light and gameplay screens dark for clear separation.
- Player colors identify people; connected, waiting, offline, and error states also need visible text or symbols.
- Use short, functional motion. Respect `prefers-reduced-motion` and avoid idle decoration on active controller screens.
- Do not use copied console logos, exact system screens, game rips, or proprietary sounds.
