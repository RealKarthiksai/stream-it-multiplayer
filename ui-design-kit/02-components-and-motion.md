# 02 — Component Anatomy, Doodles & Motion

## 1. Desktop Host UI (`apps/host/`)

Full-viewport flex column (`100%` × `100%`, `overflow: hidden`) with two primary phases (`lobby` and `playing`/`ended`):

### A. Top Command Bar (`.top-bar`)
- Background: `--bg-paper` (`#fcf9f2`), bottom border `--border-heavy` (`2.5px solid #1e1d1a`), padding `12px 24px`.
- **Left (`.brand-group`)**:
  - `.brand-emblem`: `44x44` rotated (`-3deg`) `--clash-pink` badge with `PA` in `--font-arcade` white text.
  - Title stack: `PULSE ARENA` (`24px`, `800`, uppercase) + yellow stamped subtitle pill `Local Wi-Fi Party Arcade` (`10px` mono).
  - Adjacent `DoodleBolt` (`#FFE14D`, `22px`) with fast boil animation.
- **Center (`.hud-pills`)**:
  - Server pill with `11x11` square status dot (`--acid-mint` online / `--clash-pink` offline).
  - `ROOM <CODE>` green mono pill (`--acid-mint`).
  - `<N> / 16 ONLINE` white pill.
- **Right (`.top-actions`)**:
  - Lobby phase: `Create Room`, disabled `Back to Lobby`, mint `Start Game`.
  - Playing/Ended phase: `Create Room`, `Join QR` (opens modal), `Restart`, red `End Game` (playing only), blue `Back to Lobby`.

### B. Lobby Stage (`.lobby-stage`)
- 2-column CSS grid: `grid-template-columns: 405px 1fr`, `gap: 22px`, `max-width: 1480px`, centered, `padding: 20px 24px` (collapses to `340px 1fr` below `1080px`).
- **Left Panel (`.qr-panel`, `--bg-paper`)**:
  1. `.room-code-box`: `--clash-blue` card with `ROOM CODE` label (`#dbe6ff`), huge `30px` `--volt-yellow` monospace code (`0.18em` letter-spacing + `1.5px 1.5px 0 #1e1d1a` text-shadow), and `Copy Link` button.
  2. `.qr-placard`: white framed card with:
     - Tilted (`-3deg`) floating pink sticker `SCAN ME!` at `top: -15px; left: 12px`
     - `DoodleCurvedArrow` at `top: -18px; right: -12px`
     - `214x214` `image-rendering: pixelated` QR image with `2px solid #1e1d1a` border
     - Uppercase helper text `SCAN WITH PHONE CAMERA — NO APP NEEDED`
     - Yellow `.join-url-pill`
     - `DoodleBurst` at `bottom: -14px; right: -14px`
  3. `.network-box`: LAN adapter `<select>` + `Refresh` button + manual IP `<input>` + `Use IP` button.
  4. `<details class="troubleshoot-card">`: warm `#f6efda` collapsible troubleshooting checklist.
- **Right Panel (`.roster-panel`, `--bg-white`)**:
  1. `.roster-header`: `PLAYER ROSTER (N / 16)` + animated blue `DoodleSquiggle` (`width: 180px`) on left; `DoodleSparkleCluster` + connected/open pill on right.
  2. `.slot-grid`: `4x4` grid (`repeat(4, minmax(0, 1fr))` rows & columns, `gap: 12px`; `2` columns below `1080px`).
     - **Empty slot**: `1.5px dashed #b9b1a1`, `#faf7f0`, `P01`–`P16` black mono tag, `OPEN`, `Scan QR to join`.
     - **Filled slot**: `2px solid` colored by `player.colorHex`, `--bg-white`, `24x24` rounded-square `.color-orb`, bold uppercase name, color name + `ONLINE`/`OFFLINE` badge. Pops in with `doodleCardPop` (`260ms`).
  3. `.lobby-footer`: hint copy + `Launch Arena (N)` mint CTA button.

### C. Shared Arena Stage (`.arena-stage`)
- `.arena-strip`: wrap-friendly row of `.mini-chip` player badges + `TICK <N> • 35HZ AUTHORITATIVE` mint mono pill.
- `.arena-canvas-frame`: flex-1 rounded `6px` border-heavy container holding `ArenaCanvas` (`Phaser.Scale.FIT`, `CENTER_BOTH`, `#EFE9DC` background).
- **Phaser 3 `ArenaScene` (`1200x720`, `ARENA_PADDING = 36`)**:
  - Outer cardstock margin `0xefe6d2` + `6px` offset shadow `0x1e1d1a` (`0.16` alpha).
  - Inner ivory drawing-paper floor `0xfcf9f1` with `2.5px` `#1e1d1a` border.
  - `48px` drafting grid (`0x1e1d1a`, `0.08` alpha).
  - Center court: `176x176` translucent yellow square (`0xffe14d`, `0.26` alpha), `220px` radius circle, center crosshair (`±24px`).
  - `16` subtle spawn pad squares around the court.
  - Top-left stamped mono badge: `SECTOR 01 // 1200x720` (`#1E1D1A` on `#FFE14D`).
  - 3 corner 5-point jewel stars (`#ff4d88`, `#34e87a`, `#2f5dff`) gently oscillating in `update()`.
  - Player avatar (`PLAYER_RADIUS = 22`): offset drop shadow (`+3, +3`), colored circle with `2.5px` ink outline, dark directional triangle visor, dark pill nameplate (`#24231f`) with `3px` bottom accent bar in the player's color, `OFFLINE` yellow badge when disconnected, and fading 4-point star trail stamps every `65ms` when speed `> 20`.
- **Session Ended Overlay**: `rgba(13, 13, 13, 0.45)` backdrop with `--volt-yellow` `.ended-card` (`10px 10px 0 #1e1d1a` shadow) offering `Play Again` and `Back to Lobby`.

---

## 2. Mobile Controller UI (`apps/controller/`)

Portrait-first shell (`max-width: 480px`, `height: 100dvh`, `overflow: hidden`, `overscroll-behavior: none`, `user-select: none`, safe-area padding).

### Screen 1: Join Screen (`data-screen="join"`)
- `.ctrl-header`: `--volt-yellow` bar with `PULSE ARENA` + `READY` / `CONNECTING` status pill.
- `.ctrl-card`: white card with corner doodles (`DoodleBurst` `#FFE14D` top-left, `DoodleBolt` `#34E87A` bottom-right).
- `.join-hero`: tilted pink sticker `NO APP NEEDED`, `32px` `JOIN ARENA`, `DoodleSquiggle` (`#2F5DFF`, `130px`), short helper line.
- Inputs:
  - `Room Code`: blue background (`--clash-blue`), yellow `24px` mono uppercase centered text, `0.2em` tracking.
  - `Your Nickname`: warm paper input (`--bg-paper`), `17px` bold display text, blue focus shadow.
- Submit CTA: full-width mint `.ctrl-btn-primary` (`Join Game`).

### Screen 2: Waiting / Ended Screen (`data-screen="waiting"`)
- Header shows `ROOM <CODE>` + `CONNECTED` / `RECONNECTING` pill.
- Centered `.identity-showcase`: `DoodleCrown`, `98x98` circular `.player-avatar-badge` filled with assigned `player.colorHex` and 2-letter uppercase initials (gently bobbing with `pulseStamp`), uppercase name, color-name pill, yellow bordered waiting message, and `Leave Room` pink button.

### Screen 3: Active Virtual Joystick (`data-screen="controller"`)
- Compact `.player-hud-bar` (`--volt-yellow`): player color square, uppercase name, `ROOM <CODE> • LIVE`, and `Leave` button.
- `.joystick-zone` (`touch-action: none`):
  - Corner `DoodleBurst` (top-left) and `DoodleBolt` (bottom-right).
  - `288x288` `.joystick-stage`:
    - `DoodleJoystickArrows`: 4 sketched directional arrowheads (`#5A564D`) that pulse faster when active (`1.1s` vs `2.8s`).
    - Active ring: `.doodle-stick-pulse` (`254x254`, `2.5px dashed #ff4d88`, expanding/rotating pulse while dragging).
    - `226x226` `.joystick-base` (`--bg-paper`, `6px 6px 0 #1e1d1a` shadow) with `150x150` dashed `#0d0d0d` ring and subtle crosshair.
    - `90x90` `.joystick-knob` filled with player's `accentColor`, `4px 4px 0 #1e1d1a` shadow, and `24x24` white rounded-square core.
  - Physics: `MAX_TRAVEL_PX = 76`, `DEADZONE = 0.08`, single-pointer capture (ignores multitouch second finger), optional `navigator.vibrate(8)` on touch down, immediate zero-vector reset on release/cancel/blur/`visibilitychange`.
  - Yellow mono caption pill: `MOVING — RELEASE TO STOP` / `DRAG STICK TO MOVE`.

---

## 3. Hand-Drawn SVG Doodles & Custom Cursor

### Inline SVG Doodle Rules
- `fill` uses flat bright/pastel paper tones; `stroke` is `#1E1D1A` (or `#4D4A42` / `#5A564D` for sketch strokes), `strokeWidth` `1.9`–`3.2`, `strokeLinecap="round"`, `strokeLinejoin="round"`.
- `aria-hidden="true"`, `pointer-events: none`, `overflow: visible`.
- Components: `DoodleBurst` (12-point comic star), `DoodleCurvedArrow`, `DoodleSquiggle` (quadratic wave), `DoodleBolt`, `DoodleSparkleCluster` (2 four-point sparkles), `DoodleCrown`, `DoodleJoystickArrows`.

### `DoodleCursor` (`apps/shared/DoodleCursor.tsx`)
- Active on `pointer: fine` devices; automatically hides if `pointerType === 'touch'`.
- Disables native cursor everywhere via `cursor: none !important`.
- Tracks pointer via `requestAnimationFrame` + `translate3d(x, y, 0)` (`will-change: transform`, `z-index: 99999`).
- 5 hand-drawn SVG variants detected via `target.closest(...)`:
  1. `default`: white comic arrow pointer (`#181715` stroke), adds 3 speed ticks when pressed.
  2. `pointer`: cartoon gloved hand with pulsing radiating action ticks (`buttons`, `links`, `select`, `summary`, filled slots, joystick zone).
  3. `text`: hand-drawn curved I-beam with white halo (`input`, `textarea`).
  4. `disabled`: white circle with red `#E63946` diagonal slash and gentle `doodleCursorShake`.
  5. `arena`: dashed-ring crosshair reticle with `#FF5C8D` center dot (`.arena-canvas-frame`).
- Every `pointerdown` spawns a `ClickBurst` radiating comic starburst at `(clientX, clientY)` cycling through `['#FFE14D', '#FF4D88', '#34E87A', '#2F5DFF']` and self-removing after `420ms`.

---

## 4. Animation Keyframes & Reduced Motion

- `doodleBoil` (`3.2s` / `2.1s` fast): gentle `rotate(-2deg) → rotate(2.2deg) translateY(-3px) scale(1.04)`
- `doodleStickerFloat` (`2.8s`): tilted `-3.5deg → -1.5deg` float
- `doodleSketchDraw` (`2.6s`): `stroke-dashoffset` sweep for squiggles & arrows
- `doodleCardPop` (`260ms cubic-bezier(0.22, 1.4, 0.36, 1)`): springy scale-in when a player joins a slot
- `doodleBurstPop` (`360ms`): click burst expansion + fade
- `doodleInputWiggle` (`280ms`): subtle tilt wiggle on input focus
- `doodleModalPop` (`220ms`): modal entrance scale/tilt
- `doodleStickPulse` (`950ms`): expanding dashed pink halo around active joystick
- `@media (prefers-reduced-motion: reduce)` disables all decorative animations.
