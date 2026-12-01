# 01 — Design Language & Tokens

## 1. Visual Philosophy

Every screen looks like a **tactile risograph / sketchbook arcade poster**:
- **Warm paper surfaces** instead of dark mode or sterile pure-white SaaS backgrounds.
- **Unblurred hard shadows** (`Xpx Ypx 0 #1e1d1a`) — never `rgba(...)` blur shadows on UI chrome.
- **Chunky ink outlines** (`2px` or `2.5px solid #1e1d1a`) with small crisp radii (`2px`–`6px`, except circular badges/joysticks at `50%`).
- **Physical press feedback** — hovering lifts controls `(-1px, -1px)` with a larger shadow; pressing pushes controls `(+3px, +3px)` into their shadow until the shadow flattens.
- **Uppercase punchy labels** for actions, headings, status pills, and slot tags; monospace for codes, URLs, network IPs, ticks, and stickers.
- **Self-hosted local assets** — all fonts (`@fontsource/*`) and SVG textures/icons are bundled locally with zero external CDN requests.

---

## 2. Color Tokens

### Core Surface & Ink Tokens
| Token | Hex | Role |
| :--- | :--- | :--- |
| `--bg-concrete` | `#f3ecdd` | Base warm cardstock canvas |
| `--bg-paper` | `#fcf9f2` | Secondary paper surface (QR panel, inputs, joystick base) |
| `--bg-white` | `#ffffff` | Primary card, button, and pill fill |
| `--ink-black` | `#1e1d1a` | Primary text, borders, hard shadows, doodle strokes |

### Brand & Semantic Accent Tokens
| Token | Hex | Role |
| :--- | :--- | :--- |
| `--volt-yellow` | `#ffe14d` | Primary highlight: stickers, mobile header, join URL pill, modals, offline badges, Room Code value |
| `--clash-pink` | `#ff5c8d` | Brand emblem, danger/leave/end buttons, offline dot, `SCAN ME!` / `NO APP NEEDED` stickers |
| `--clash-blue` | `#2f5dff` | Room code container background, squiggle accents, focus ring |
| `--acid-mint` | `#3ce582` | Online status dot, `ONLINE` badge, `Start Game` / `Launch Arena` / `Join Game` primary CTA |
| `--raw-orange` | `#ff8c42` | Warm secondary accent (defined in host root tokens) |

### Supporting Tints Used in Components
| Hex | Usage |
| :--- | :--- |
| `#7db6ff` | `.btn-primary` (`Back to Lobby` button fill) |
| `#dbe6ff` | `.room-code-label` muted ice-blue text on `--clash-blue` |
| `#f6efda` | `.troubleshoot-card` collapsible LAN help background |
| `#faf7f0` | Empty dashed `.player-slot` background |
| `#b9b1a1` | Empty `.player-slot` `1.5px dashed` border |
| `#eae4d8` / `#e5dfd3` | Disconnected player card / chip tint |
| `#e0dad0` / `#ded8cd` | Disabled button fill |
| `#efe9dc` / `#efe6d2` | Phaser arena outer frame & cardstock margin |
| `#fcf9f1` | Phaser arena inner drawing-paper floor |
| `#181715` | SVG cursor & click-burst ink stroke |
| `#FF4D88`, `#34E87A` | Doodle burst / sparkle / pulse bright accents |
| `#4D4A42`, `#5A564D`, `#9BB2CB`, `#EBB8AE`, `#EFE4C4` | Sketchbook arrow/squiggle/doodle default muted ink & chalk fills |

---

## 3. Typography

Self-hosted via `@fontsource`:
- `@fontsource/chakra-petch/700.css`
- `@fontsource/plus-jakarta-sans/500.css`, `700.css`, `800.css`
- `@fontsource/ibm-plex-mono/500.css`, `700.css`

### Font Roles
| CSS Variable | Family | Weights | Used For |
| :--- | :--- | :--- | :--- |
| `--font-display` | `'Plus Jakarta Sans', sans-serif` | `500`, `700`, `800` | Headings (`800`, `uppercase`, `-0.02em` tracking), buttons (`800`, `0.04em` tracking), player names, body copy (`600`/`700`) |
| `--font-arcade` | `'Chakra Petch', sans-serif` | `700` | Brand emblem (`PA`), circular player avatar initials (`34px`) |
| `--font-mono` | `'IBM Plex Mono', monospace` | `500`, `700` | Room codes (`30px`, `0.18em` tracking), URL pills, form labels (`11px`, `0.08–0.1em` tracking), `P01` slot tags, `ONLINE`/`OFFLINE` badges, `TICK ... • 35HZ`, stickers |

---

## 4. Paper & Ruled-Notebook Background Recipe

Both host and controller share this exact 4-layer CSS `background-image` over `#f3ecdd`:

```css
background-color: #f3ecdd;
background-image:
  url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='220' height='220' viewBox='0 0 220 220'%3E%3Cfilter id='p'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.82' numOctaves='4' stitchTiles='stitch'/%3E%3CfeColorMatrix type='matrix' values='0 0 0 0 0.28  0 0 0 0 0.22  0 0 0 0 0.14  0 0 0 0.085 0'/%3E%3C/filter%3E%3Crect width='220' height='220' filter='url(%23p)'/%3E%3C/svg%3E"),
  repeating-linear-gradient(
    0deg,
    rgba(130, 108, 76, 0.03) 0px,
    rgba(130, 108, 76, 0.03) 1px,
    transparent 1px,
    transparent 28px
  ),
  radial-gradient(ellipse at 25% 15%, rgba(255, 253, 247, 0.72) 0%, transparent 62%),
  linear-gradient(155deg, #f8f2e4 0%, #f2ead8 54%, #e9dec6 100%);
background-size: 220px 220px, 100% 28px, 100% 100%, 100% 100%;
```

Layer order (top to bottom):
1. `220x220` warm sepia `feTurbulence` paper grain (`8.5%` opacity).
2. `28px` vertical-rhythm horizontal notebook rules (`rgba(130, 108, 76, 0.03)`).
3. Soft warm-white paper sheen at `25% 15%`.
4. Subtle `155deg` cream-to-kraft gradient (`#f8f2e4` → `#f2ead8` → `#e9dec6`).

---

## 5. Borders, Radii & Hard Shadows

| Token | Value | Usage |
| :--- | :--- | :--- |
| `--border-thick` | `2px solid #1e1d1a` | Buttons, pills, filled player slots, inputs, badges |
| `--border-heavy` | `2.5px solid #1e1d1a` | Top bar, major panels, QR placard, modals, joystick base/knob |
| `--shadow-sm` | `2px 2px 0 #1e1d1a` | Pills, buttons, inputs, filled slots, warning boxes |
| `--shadow-md` | `4px 4px 0 #1e1d1a` | Room code box, QR placard, mobile header/cards, joystick knob |
| `--shadow-lg` | `5px 5px 0 #1e1d1a` | Major desktop `.panel` containers and `.arena-canvas-frame` |
| Modal shadow | `10px 10px 0 #1e1d1a` | `.ended-card`, `.qr-modal-card` |
| Joystick base shadow | `6px 6px 0 #1e1d1a` | `.joystick-base` |

Border radius scale:
- `2px`–`3px`: tiny status dots, `.slot-num`, `.conn-badge`, `.doodle-qr-sticker`
- `4px`: buttons, pills, inputs, player slots, `.join-url-pill`
- `6px`: major cards, panels, top-level containers, arena frame, modals
- `50%`: mobile avatar badge, joystick base/ring/knob

---

## 6. 16-Player Color Palette (`PLAYER_PALETTE`)

Defined in `shared/types/index.ts` and used for player slot borders, color orbs, Phaser avatars/trails, and mobile joystick knobs:

| Slot | Name | Hex |
| :--- | :--- | :--- |
| P01 | Crimson Flare | `#FF3B6B` |
| P02 | Electric Cyan | `#00C8F8` |
| P03 | Solar Gold | `#FFC800` |
| P04 | Neon Lime | `#2CE06E` |
| P05 | Blaze Orange | `#FF6E1A` |
| P06 | Hyper Violet | `#9D5CFF` |
| P07 | Neon Magenta | `#FF5AA8` |
| P08 | Mint Surge | `#00DF9A` |
| P09 | Cobalt Pulse | `#3B7CFF` |
| P10 | Lemon Spark | `#FFE14D` |
| P11 | Ruby Laser | `#FF4949` |
| P12 | Emerald Glow | `#1ED68E` |
| P13 | Amber Rush | `#FF9A1F` |
| P14 | Orchid Wave | `#B86BFF` |
| P15 | Aqua Mist | `#28D9C8` |
| P16 | Coral Pop | `#FF689D` |
