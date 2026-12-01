# 03 — AI Prompts to Reproduce This UI

Copy and paste the prompts below into a new AI conversation depending on what you want it to build.

---

## Prompt 1: Master Style System Prompt (Always Include First)

```text
Design and build the UI using a "Tactile Neo-Brutalist Sketchbook Party Arcade" visual language:

1. PAPER SURFACE & BACKDROP:
- Do NOT use dark mode or flat white SaaS backgrounds.
- Base background is warm cardstock `#f3ecdd` with a 4-layer CSS background-image:
  1) subtle inline SVG `feTurbulence` paper noise grain (`baseFrequency="0.82"`, `numOctaves="4"`, sepia color matrix at `0.085` alpha)
  2) horizontal `28px` ruled notebook lines (`rgba(130, 108, 76, 0.03)`)
  3) warm radial highlight at `25% 15%`
  4) `155deg` cream-to-kraft gradient (`#f8f2e4` -> `#f2ead8` -> `#e9dec6`)

2. COLOR PALETTE:
- `--bg-concrete`: `#f3ecdd`, `--bg-paper`: `#fcf9f2`, `--bg-white`: `#ffffff`
- `--ink-black`: `#1e1d1a` (all text, borders, hard shadows, and doodle strokes)
- Accents: Volt Yellow `#ffe14d` (highlights, stickers, URL pills, modals), Clash Pink `#ff5c8d` (brand emblem, danger/leave buttons, tilted stickers), Clash Blue `#2f5dff` (room-code hero card, squiggles, focus ring), Acid Mint `#3ce582` (online indicators, primary Launch/Start/Join CTAs).

3. BORDERS, SHADOWS & PRESS PHYSICS:
- Every card, button, pill, and input uses crisp `2px` or `2.5px solid #1e1d1a` borders and zero-blur offset shadows (`2px 2px 0 #1e1d1a`, `4px 4px 0 #1e1d1a`, `5px 5px 0 #1e1d1a`, modals `10px 10px 0 #1e1d1a`).
- Border radius is tight: `2px–4px` on buttons/pills/badges/inputs, `6px` on panels/cards/modals, `50%` only on circular avatars or joysticks.
- Buttons hover with `transform: translate(-1px, -1px)` + larger shadow, and press down with `transform: translate(3px, 3px)` flattening the shadow to `0`.

4. TYPOGRAPHY (Self-hosted via @fontsource, no external Google Fonts links):
- Display (`--font-display`): `'Plus Jakarta Sans', sans-serif` (weights 500, 700, 800) — uppercase, bold, tight tracking (`-0.02em`) on titles and CTAs.
- Arcade (`--font-arcade`): `'Chakra Petch', sans-serif` (700) — emblems and large player initials.
- Mono (`--font-mono`): `'IBM Plex Mono', monospace` (500, 700) — room codes, URLs, form labels, slot IDs (`P01`), status badges, and telemetry chips.

5. HAND-DRAWN SVG DOODLES & MOTION:
- Accent key areas with lightweight inline SVG doodles (`#1E1D1A` `2.4px` round-cap strokes): starbursts, lightning bolts, curved arrows, animated squiggle underlines, sparkles, and tilted sticker badges (`transform: rotate(-3deg)`).
- Keep animations organic and subtle (`doodleBoil` ±2deg float, `doodleSketchDraw` stroke-dashoffset, `doodleCardPop` spring entrance) and respect `@media (prefers-reduced-motion: reduce)`.
```

---

## Prompt 2: Desktop Host / Lobby & Control Bar

```text
Using the Tactile Neo-Brutalist Sketchbook Party Arcade system, build a full-viewport (`100vh`, `overflow: hidden`) desktop host interface with two states:

1. TOP COMMAND BAR:
- `#fcf9f2` bar with `2.5px solid #1e1d1a` bottom border.
- Left: `44x44` rotated (`-3deg`) `#ff5c8d` square emblem with `Chakra Petch` initials, bold uppercase title, yellow mono subtitle badge, and an animated yellow lightning bolt SVG doodle.
- Center: crisp status pills (`SERVER LIVE` with square mint/pink indicator dot, `ROOM XXXXXX` green mono pill, `N / 16 ONLINE` pill).
- Right: flat chunky action buttons (`Create Room`, `Back to Lobby`, Acid Mint primary CTA `Start Game`).

2. LOBBY TWO-COLUMN STAGE (`grid-template-columns: 405px 1fr`, `max-width: 1480px`):
- Left column (`#fcf9f2` panel):
  - `#2f5dff` Room Code card with huge `30px` `#ffe14d` tracked monospace code + `Copy Link` button.
  - White QR Placard with a tilted pink `SCAN ME!` sticker overlapping the top-left border, curved hand-drawn arrow at top-right, pixelated QR code, uppercase instruction line, yellow monospace join URL pill, and corner burst doodle.
  - Network selector card + collapsible warm-cream (`#f6efda`) `<details>` troubleshooting card.
- Right column (`#ffffff` panel):
  - Header with uppercase title + animated `#2f5dff` SVG squiggle underline + sparkle doodle + capacity pill.
  - `4x4` grid of 16 player slots: empty slots use `1.5px dashed #b9b1a1` on `#faf7f0` with `P01`–`P16` black mono tags; joined slots switch to `2px solid` colored by the player's assigned hex, `#ffffff` fill, `24x24` color swatch square, bold uppercase name, color name, and `ONLINE`/`OFFLINE` mono badge.
  - Footer bar with readiness hint and `Launch Arena` mint CTA.
```

---

## Prompt 3: Mobile Portrait Web Controller

```text
Using the Tactile Neo-Brutalist Sketchbook Party Arcade system, build a mobile-first portrait web controller (`max-width: 480px`, `height: 100dvh`, `overflow: hidden`, `overscroll-behavior: none`, `user-select: none`, safe-area insets) with 3 screens:

1. HEADER:
- Volt Yellow (`#ffe14d`) header card with `2.5px solid #1e1d1a` border and `4px 4px 0` shadow, bold uppercase brand/room title on left, white mono connection pill with square status dot on right.

2. JOIN SCREEN:
- Centered white card with corner SVG doodles (yellow burst top-left, mint bolt bottom-right).
- Hero stack: tilted `#ff5c8d` `NO APP NEEDED` sticker, `32px` uppercase heading, `#2f5dff` animated SVG squiggle, concise helper text.
- Room Code input styled in `#2f5dff` with `#ffe14d` `24px` centered uppercase mono text (`letter-spacing: 0.2em`); Nickname input in `#fcf9f2` with bold display text; full-width Acid Mint primary submit button.

3. WAITING SCREEN:
- Centered identity showcase: SVG crown doodle above a `98x98` circular avatar filled with the player's color and `Chakra Petch` initials (gently bobbing), bold uppercase player name, color swatch pill, yellow bordered waiting banner, and pink `Leave Room` button.

4. GAMEPAD SCREEN:
- Compact yellow player HUD bar at top + full-height white `.joystick-zone` (`touch-action: none`) with corner doodles.
- `288x288` stage with 4 sketched directional arrowheads (`#5A564D`), a `226x226` `#fcf9f2` circular base (`6px 6px 0 #1e1d1a` shadow), `150x150` dashed inner ring, crosshair, and a `90x90` knob colored with the player's accent hex + `24x24` white inner square core.
- While dragging: show a `254x254` dashed `#ff4d88` expanding pulse ring, disable knob transition (`transition: none`), and enforce single-pointer capture + `0.08` deadzone + instant zero-reset on release/blur/tab-switch.
```

---

## Prompt 4: Custom Hand-Drawn SVG Cursor & Click Bursts

```text
Build a `DoodleCursor` overlay component (`apps/shared/DoodleCursor.tsx`) for `pointer: fine` desktop devices:
- Hide all native cursors (`cursor: none !important`) globally while active; automatically hide on `touch` pointer events.
- Track cursor coordinates with `requestAnimationFrame` and `translate3d(x, y, 0)` at `z-index: 99999` (`pointer-events: none`).
- Render 5 custom hand-drawn `#181715`-stroked white SVG cursor variants based on hovered element:
  1) `default`: comic arrow pointer (adds 3 ink speed ticks when pressed)
  2) `pointer`: cartoon gloved hand with pulsing action ticks over buttons, links, selects, summaries, and interactive cards
  3) `text`: curved hand-drawn I-beam with white outer halo over inputs/textareas
  4) `disabled`: circle with `#E63946` diagonal slash and gentle shake animation
  5) `arena`: dashed crosshair reticle with `#FF5C8D` center dot over the game canvas
- On every `pointerdown`, spawn an expanding 8-ray comic starburst SVG at the click point with a center dot cycling through `['#FFE14D', '#FF4D88', '#34E87A', '#2F5DFF']` and remove it after `420ms`.
```

---

## Prompt 5: 2D Paper Drafting-Grid Arena (Phaser 3 / Canvas)

```text
Build a fixed-camera `1200x720` 2D arena scene matching the sketchbook neo-brutalist UI:
- Outer margin `#efe6d2`; inner playable sheet (`36px` inset) filled with `#fcf9f1`, `2.5px` `#1e1d1a` crisp border, and a `6px 6px 0` `#1e1d1a` (`0.16` alpha) sheet shadow.
- Draw a `48px` drafting grid (`#1e1d1a` at `0.08` alpha), a translucent `#ffe14d` (`0.26` alpha) `176x176` center square + `220px` circle + center crosshair, and subtle spawn pad outlines.
- Stamp a monospace badge (`SECTOR 01 // 1200x720`, `#1E1D1A` on `#FFE14D`) in the top-left corner and 3 slowly oscillating 5-point jewel stars (`#ff4d88`, `#34e87a`, `#2f5dff`) in the remaining corners.
- Render players as `22px`-radius circles with `2.5px` `#1e1d1a` strokes, offset drop shadow (`+3, +3`), dark directional triangle visor, dark pill nameplate (`#24231f`) with a `3px` player-color underline bar, and fading 4-point star trail stamps while moving.
```
