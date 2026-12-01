# Pulse Arena — Frontend UI Design Kit & AI Prompt Pack

This folder documents the complete frontend visual language, design tokens, component patterns, motion rules, and copy-paste AI prompts used in **Pulse Arena**, so a new AI assistant can understand the system and generate matching interfaces.

## Aesthetic Identity

**Tactile Neo-Brutalist Sketchbook Party Arcade** — warm cream drafting paper (`#f3ecdd` / `#fcf9f2`) layered with subtle SVG noise grain and faint horizontal notebook lines, paired with heavy charcoal ink borders (`#1e1d1a`), hard zero-blur offset drop shadows, saturated party-arcade accents (Volt Yellow `#ffe14d`, Clash Pink `#ff5c8d`, Clash Blue `#2f5dff`, Acid Mint `#3ce582`), animated hand-drawn SVG doodles, and crisp monospace metadata stamps.

## Files in This Folder

1. **[01-design-language-and-tokens.md](./01-design-language-and-tokens.md)** — Color tokens, typography (`Plus Jakarta Sans`, `Chakra Petch`, `IBM Plex Mono`), 4-layer paper background recipe, borders, shadows, button press physics, and the 16-player color palette.
2. **[02-components-and-motion.md](./02-components-and-motion.md)** — Exact component anatomy for the Desktop Host (`apps/host`), Mobile Controller (`apps/controller`), `DoodleCursor`, inline SVG `Doodles`, and Phaser 3 `ArenaScene`.
3. **[03-ai-prompts.md](./03-ai-prompts.md)** — Ready-to-use prompts (Master Design System Prompt, Desktop Host/Lobby Prompt, Mobile Controller Prompt, Custom SVG Doodle & Cursor Prompt, and 2D Paper Arena Prompt) for briefing a new AI.
4. **[tokens.css](./tokens.css)** — Drop-in CSS starter sheet with the exact `:root` variables, paper backdrop, buttons, pills, panels, and doodle animations.

## Source Implementation Reference

| Surface | Key Files |
| :--- | :--- |
| Host Shell & Lobby / Arena UI | `apps/host/src/App.tsx`, `apps/host/src/styles.css` |
| Host SVG Doodles | `apps/host/src/components/Doodles.tsx` |
| Phaser 3 Shared Arena | `apps/host/src/components/ArenaCanvas.tsx`, `apps/host/src/game/ArenaScene.ts` |
| Mobile Controller UI | `apps/controller/src/App.tsx`, `apps/controller/src/styles.css` |
| Virtual Touch Joystick | `apps/controller/src/components/VirtualJoystick.tsx`, `apps/controller/src/components/Doodles.tsx` |
| Custom Sketch Cursor & Bursts | `apps/shared/DoodleCursor.tsx`, `apps/shared/doodle-cursor.css` |
| Shared Constants & Player Palette | `shared/types/index.ts` |

## How to Use with a New AI

1. Paste the **Master Style System Prompt** from `03-ai-prompts.md` first (or attach `01-design-language-and-tokens.md` + `tokens.css`).
2. Add the surface-specific prompt (Desktop Dashboard, Mobile Touch Controller, Doodle/Cursor layer, or 2D Paper Canvas).
3. Point the AI to `02-components-and-motion.md` if you want exact layout proportions, animation timings, or interaction constraints preserved.
