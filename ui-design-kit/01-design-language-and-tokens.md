# 01 — Design Language & Tokens (PlayBit × Campus Arcade)

## 1. Visual Philosophy

Designed for a **college-student party gaming app** that feels both like a boutique hardware product landing page and an inviting campus game night:
- **Floating Studio Stage:** Soft warm alabaster outer frame (`#F6F4F0`) holding a `26px`-rounded radial taupe-stone stage (`#D4CBC5` → `#AE9F97`) with subtle `1px` technical grid lines and SVG paper grain.
- **Tactile Hardware Surfaces:** Matte ABS-cream console shells (`#F2EAE1` → `#E6DBD0`) with soft top-edge specular highlights (`inset 0 1.5px 0 rgba(255,255,255,0.85)`) and ambient studio drop shadows (`0 14px 32px rgba(32,24,19,0.10)`).
- **Backlit Obsidian LCD Screens:** Deep `#141518` / `#1B1C20` recessed displays framed by a crisp `1.5px`–`2px` `#FF6400` glowing orange rim.
- **Campus Zine Pop:** Sparing, high-impact tilted stickers (`#FFE14D`, `#3CE582`, `#FF6400`) with `1.5px solid #181716` ink borders and `2px 2px 0 #181716` mini-shadows, plus animated SVG squiggles, curved arrows, and sparkles.

---

## 2. Color Tokens

| Token | Hex / Value | Role |
| :--- | :--- | :--- |
| `--studio-outer` | `#f6f4f0` | Outer alabaster studio frame |
| `--stage-light` | `#d4cbc5` | Radial vignette highlight |
| `--stage-mid` | `#c4b8b0` | Stage mid-tone taupe |
| `--stage-edge` | `#ae9f97` | Stage outer edge taupe |
| `--console-cream` | `#f2eae1` | Matte ABS handheld faceplate |
| `--console-cream-dark` | `#e6dbd0` | Faceplate lower shading |
| `--panel-frosted` | `rgba(246, 243, 239, 0.84)` | Frosted roster & studio cards |
| `--pill-track` | `rgba(176, 165, 158, 0.42)` | Segmented nav track |
| `--pill-active` | `#ede7e3` | Active segmented nav pill |
| `--obsidian` | `#141414` | Recessed LCD bezels, dark status pills, decal badges |
| `--ink-dark` | `#181716` | Primary text, sticker ink borders, cursor outline |
| `--ink-muted` | `#5b5450` | Secondary copy, micro-labels |
| `--accent-orange` | `#ff6400` | Primary hardware accent: `+` logo, LCD rims, vents, CTAs, `/ 2026` tags |
| `--accent-orange-hi` | `#ff8633` | Gradient highlight on orange CTAs and logo |
| `--accent-orange-lo` | `#d94e00` | Gradient shade on vents and offline badges |
| `--volt-yellow` | `#ffe14d` | Tilted campus stickers, waiting banner, sparkle accents |
| `--acid-mint` | `#3ce582` | `NO APP NEEDED` sticker, arena corner accent |
| `--led-green` | `#22c55e` | Online LED dot |

---

## 3. Typography

Self-hosted via `@fontsource`:
- `--font-extended` (`'Chakra Petch', sans-serif`, `700`): Wide-tracked brand wordmark (`PULSEBIT`, `0.22em`), ghosted background watermark (`RETRO` / `LOBBY` / `ARENA`), card titles, chamfered CTAs (`0.12em`), room codes, and mobile player names.
- `--font-display` (`'Plus Jakarta Sans', sans-serif`, `500/700/800`): Asymmetric staggered hero headlines, navigation pills, and clean body copy.
- `--font-mono` (`'IBM Plex Mono', monospace`, `500/700`): `/ 2026` micro-tags, mode badges, `P01..P16` slot pills, `SELECT / START` decals, URLs, and `TICK • 35HZ` telemetry.

---

## 4. Signature Button & Sticker Styles

- **Chamfered Capsule CTA (`.btn-chamfer`):**
  `clip-path: polygon(10px 0%, calc(100% - 10px) 0%, 100% 50%, calc(100% - 10px) 100%, 10px 100%, 0% 50%)`
  - `.btn-chamfer-orange`: `linear-gradient(135deg, #ff8633, #ff6400)` with `#ffffff` text and `0 12px 26px rgba(255, 100, 0, 0.30)` glow.
  - `.btn-chamfer-white`: `#ffffff` fill with `#ff6400` text and ambient studio shadow.
- **Cream Studio Pill (`.btn-pill-cream`):** `#f2eeec` pill (`9999px` radius) for secondary header actions (`NEW ROOM`, `JOIN QR`, `RESTART`).
- **Campus Sticker (`.campus-sticker`):** Tilted `-2.5deg` badge in `#ffe14d` or `#3ce582` with `1.5px solid #181716` and `2px 2px 0 #181716`.
