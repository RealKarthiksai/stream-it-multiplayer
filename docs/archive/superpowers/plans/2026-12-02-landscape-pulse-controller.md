# Landscape Pulse Controller Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a feature-flagged landscape thumb-first controller that preserves existing host gameplay and transport.

**Architecture:** Add pure geometry/input utilities and ref-driven React controls, then integrate a profile loader and `newControls` fallback in `App.tsx`. Extend the existing frame and event types without changing host authority or gameplay.

**Tech Stack:** React 19, TypeScript, Vite, Socket.IO, WebRTC, Vitest, Playwright-compatible browser tests.

**Spec:** `docs/archive/superpowers/specs/2026-12-02-landscape-pulse-controller-design.md`

## Global Constraints

- 1 dp equals 1 CSS px; reference 800x360; scale by `clamp(min(viewportWidth, viewportHeight)/360, 0.85, 1.3)` and the user size setting.
- Preserve the old layouts behind `newControls` until migrated.
- The top HUD is non-interactive except pause; portrait is a full-screen rotation overlay.
- Button sizes, gaps, safe areas, mirroring, edge guard, 5-pointer support, and neutral release behavior follow the supplied spec.
- Input-to-send target is under 8 ms; React state updates stay at 15 Hz or less.
- No heavy dependencies or host gameplay changes.

## Review Focus

- Small/large viewport edge cases are owned by geometry tests: 640x360, 732x412, 844x390, 932x430, 1024x768, safe insets, mirroring.
- Pointer overlap and 14 dp hysteresis are owned by hit-test tests so slide gestures do not churn.
- Flick direction and charge timing are owned by gesture tests so accidental 250 ms holds do not become taps.
- Stick deadzone/output convention is owned by stick-math tests for top/right coordinate sign and neutral release.
- Legacy frame bytes and reserved bits are owned by input-frame tests so optional gestures remain backward compatible.

---

### Task 1: Add shared input types and gesture encoding

**Files:**
- Modify: `shared/library/inputFrame.ts`
- Modify: `tests/unit/inputFrame.test.ts`

**Interfaces:**
- `InputFrame` gains `gesture?: number`.
- `encodeFrame(frame): Uint8Array` remains 12/18 bytes when no gesture, and 13/19 bytes when gesture is present.
- `decodeFrame(data): InputFrame | null` rejects malformed gesture lengths and clamps gesture to 0-10.

- [ ] **Step 1:** Add failing tests for 13-byte base gesture encoding, 19-byte gyro gesture encoding, gesture clamp, and malformed lengths.
- [ ] **Step 2:** Run `npm test -- --run tests/unit/inputFrame.test.ts`.
- [ ] **Step 3:** Implement a backward-compatible trailing gesture byte in `encodeFrame`/`decodeFrame`.
- [ ] **Step 4:** Run `npm test -- --run tests/unit/inputFrame.test.ts`; expected pass.
- [ ] **Step 5:** Commit.

### Task 2: Add geometry utilities and tests

**Files:**
- Create: `apps/controller/src/controls/geometry.ts`
- Create: `apps/controller/src/controls/__tests__/geometry.test.ts`

**Interfaces:**
- `computeControlScale(width, height, sizeSetting): number`
- `computeActionArc(layout): ActionButtonPosition[]`
- `mirrorActionPositions(positions, width): ActionButtonPosition[]`
- `validateActionLayout(layout): GeometryValidation`
- `computeFloatingStickBase(touch, layout): Point`

- [ ] **Step 1:** Write tests for all named viewports, 12 dp gaps, mirror symmetry, safe-area minimum edges, and 48 dp/56-64 dp target sizes.
- [ ] **Step 2:** Run `npm test -- --run apps/controller/src/controls/__tests__/geometry.test.ts`.
- [ ] **Step 3:** Implement scale, action arc, mirror, safe clamp, reach, and gap validation.
- [ ] **Step 4:** Run geometry tests; expected pass.
- [ ] **Step 5:** Commit.

### Task 3: Add hit testing, gesture state machine, and stick math

**Files:**
- Create: `apps/controller/src/controls/hitTest.ts`
- Create: `apps/controller/src/controls/gestures.ts`
- Create: `apps/controller/src/controls/stickMath.ts`
- Create: matching test files under `apps/controller/src/controls/__tests__/`

**Interfaces:**
- `hitTestButton(point, buttons, padding): string | null`
- `createGestureTracker(slot, now, point)` and `updateGestureTracker(...)`
- `applyStickResponse(x, y, deadzone, curve, snap): { lx, ly }`

- [ ] **Step 1:** Write failing tests for nearest hit, edge guard/palm exclusion, 14 dp hysteresis, main 20 dp hold hysteresis, tap/hold/flick classification, direction 1-8, deadzone, top/up sign, clamp, and 8-way snap.
- [ ] **Step 2:** Run the three test files.
- [ ] **Step 3:** Implement pure utilities with no DOM allocations in pointer move paths.
- [ ] **Step 4:** Run tests; expected pass.
- [ ] **Step 5:** Commit.

### Task 4: Add profile types, JSON, loader, and feature flag

**Files:**
- Create: `apps/controller/src/controls/profiles/*.json`
- Create: `apps/controller/src/controls/profileLoader.ts`
- Create: `shared/game/controllerProfiles.ts`
- Modify: `apps/controller/src/App.tsx`

**Interfaces:**
- `loadControllerProfile(profile: ControllerProfile): ControllerProfileData`
- `isNewControlsEnabled(location, storage, env): boolean`
- Profile JSON validates active slots and stick/gesture settings.

- [ ] **Step 1:** Add tests for loader success, invalid JSON, and flag precedence (`query 0/1`, local storage, env).
- [ ] **Step 2:** Run focused tests; expected fail.
- [ ] **Step 3:** Implement Zod or local validation and JSON profiles for existing profile values.
- [ ] **Step 4:** Add only the flag branch in `App.tsx`; fallback remains existing rendering.
- [ ] **Step 5:** Run typecheck and focused tests; expected pass.
- [ ] **Step 6:** Commit.

### Task 5: Build ref-driven controls components

**Files:**
- Create: `apps/controller/src/controls/ControlsSurface.tsx`
- Create: `FloatingStick.tsx`
- Create: `ActionCluster.tsx`
- Create: `ActionButton.tsx`
- Create: `AbilityRing.tsx`
- Create: `PauseButton.tsx`
- Create: `PhoneHud.tsx`
- Create: `OnboardingOverlay.tsx`
- Create: `RotateOverlay.tsx`
- Modify: `apps/controller/src/styles.css`

**Interfaces:**
- `ControlsSurface` accepts profile, ability state, HUD, send callback, haptic callback, and mirror/size.
- Pointer down/move/up/cancel feed hit-test and gesture utilities and call send synchronously.
- Components expose refs and data attributes for E2E.

- [ ] **Step 1:** Add component-level or Playwright smoke tests for portrait, landscape, button press, and release-all.
- [ ] **Step 2:** Run focused test command; expected fail before components exist.
- [ ] **Step 3:** Implement components and CSS with `touch-action:none`, safe-area geometry, ref-driven stick/button transforms, and flat near-black canvas.
- [ ] **Step 4:** Run typecheck and focused tests; expected pass.
- [ ] **Step 5:** Commit.

### Task 6: Integrate host ability/HUD and haptic events

**Files:**
- Modify: `shared/events/index.ts`
- Modify: `apps/controller/src/App.tsx`
- Modify: relevant host state sender files

**Interfaces:**
- Add `AbilityStatePayload` and `ControllerAbilityStatePayload` event types.
- Listen to `controller:ability-state` and default absent slots to ready.
- Preserve existing `controller:hud` and `controller:haptic` handling.

- [ ] **Step 1:** Add event/type tests or compile-time fixtures for ability-state parsing.
- [ ] **Step 2:** Run typecheck; expected fail until types/listener added.
- [ ] **Step 3:** Add socket listener at 15 Hz or less and host sender hook for known ability state.
- [ ] **Step 4:** Run typecheck and unit tests; expected pass.
- [ ] **Step 5:** Commit.

### Task 7: Migrate existing profiles one at a time

**Files:**
- Modify: `apps/controller/src/App.tsx`
- Modify/add profile JSON under `apps/controller/src/controls/profiles/`
- Modify: per-game tests under `tests/unit/` or `tests/e2e/`

**Interfaces:**
- Existing `ControllerProfile` values map to JSON slot mappings and preserve old action callbacks.
- Unused slots stay absent.

- [ ] **Step 1:** Start with `arena-shooter`, add a profile JSON test and a touch smoke test.
- [ ] **Step 2:** Add the `newControls` branch while retaining fallback.
- [ ] **Step 3:** Repeat for `kombat-fighter`, `smash-brawler`, `boss-raid`, and party/gamepad profiles that have a safe mapping.
- [ ] **Step 4:** Run typecheck and unit/e2e test subset; expected pass or document blockers.
- [ ] **Step 5:** Commit.

### Task 8: Add documentation and final verification

**Files:**
- Create: `docs/CONTROLLER.md`
- Modify: `apps/controller/src/controls/profiles/*.json` if onboarding/settings metadata needs it

**Interfaces:**
- Document geometry units, semantic tokens, profile schema, mirroring/size settings, flag precedence, host state, and iOS haptic limitations.

- [ ] **Step 1:** Add documentation with examples for adding a game profile.
- [ ] **Step 2:** Run `npm run typecheck`.
- [ ] **Step 3:** Run `npm test -- --run tests/unit`.
- [ ] **Step 4:** Run `npm run build`.
- [ ] **Step 5:** Commit and report assumptions/unfinished manual device matrix items.
