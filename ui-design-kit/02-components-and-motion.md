# 02 — Component Anatomy & Motion

## 1. Desktop Host (`apps/host/`)

1. **Floating Studio Stage & 3-Zone Top Bar:**
   - Outer `#F6F4F0` padding frames a `26px`-rounded radial taupe stage with `96px` technical grid, subtle paper grain, and oversized ghosted watermark text (`RETRO` / `LOBBY` / `ARENA`).
   - Top bar grid (`1fr auto 1fr`): Left segmented nav pill (`Console`, `Lobby`, `Arena`), Center `[+] PULSEBIT` logo + tilted `CAMPUS ARCADE` sticker, Right status pills + pill actions + chamfered CTA.

2. **Game Selection Section (`view === 'games'`):**
   - Asymmetric PlayBit hero: `/ 2026 • WI-FI PARTY EDITION` + `NO APP NEEDED` mint sticker, 3-line stepped/indented uppercase headline, animated `#FF6400` `SketchSquiggle`, `SketchSparkles`, and giant white `PLAY` display wordmark.
   - 4-column cartridge grid (`Duel 1v1` 2P, `Quad Clash` 4P, `Octo Scramble` 8P, `Mega Arena` 16P): matte cream `#F2EAE1` housing, `1.5px` subtle ink border, mini obsidian `#141518` LCD screen showing live pixel formation, `HardwareVents`, `SpeakerMatrix`, and chamfered CTA.

3. **Waiting Lobby (`view === 'room' && phase === 'lobby'`):**
   - Left matte cream console card with tilted `SCAN ME!` sticker + `SketchCurvedArrow` pointing to the recessed obsidian QR LCD bezel (`#FF6400` rim), hardware vents, speaker dots, and frosted LAN adapter controls.
   - Right frosted roster panel dynamically adjusts its grid (`2x1`, `2x2`, `4x2`, or `4x4`) to match the selected game's `maxPlayers`.

4. **Shared Phaser 3 LCD Arena (`ArenaScene.ts`):**
   - Matte cream console housing + chin decals wrapping a `#141518` backlit LCD screen (`#FF6400` border).
   - Technical grid (`0xffffff`, `0.055` alpha), `#FF6400` center court reticle, dynamic `maxPlayers` spawn pads, corner hardware pixel accents (`#FF6400`, `#FFE14D`, `#3CE582`), and glowing player tokens with square pixel trails.

---

## 2. Mobile Pocket Handheld Controller (`apps/controller/`)

Portrait `100dvh` (`max-width: 480px`) handheld experience:
- **Header:** Matte cream hardware bar with `[+] PULSEBIT` logo and dark `#141414` LED status pill.
- **Join Screen:** Matte cream faceplate with vents, speaker matrix, tilted `NO APP NEEDED` / `<GAME> • <N>P MAX` sticker, `SketchSquiggle`, dark obsidian LCD Room Code input (`#FF6400` rim), white Nickname input, and chamfered `#FF6400` `JOIN GAME` CTA.
- **Waiting Screen:** Recessed dark LCD showcase with `SketchSparkles`, bobbing circular player initials badge, color/game pill, and Volt Yellow status banner.
- **Gamepad Screen:** Lower handheld faceplate with `#FF6400` top rail, `SELECT` / `START` angled pill decals, hardware vents, speaker matrix, recessed circular joystick well (`inset 0 8px 18px` depth), and player-colored tactile thumbstick.

---

## 3. Hybrid Precision Cursor (`apps/shared/DoodleCursor.tsx`)

- Minimal `#181716`-outlined `#FFFFFF` geometric pointer with `#FF6400` indicator dot, `#FF6400` dashed arena crosshair reticle, and expanding `#FF6400` / `#FFE14D` click rings.
