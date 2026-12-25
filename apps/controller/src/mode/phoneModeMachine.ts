import type { SessionRole } from '../../../../shared/session/protocol';

/** The three phone UI modes. */
export type PhoneMode = 'normal_game' | 'controller' | 'phone_host_controller';

/** Connection and lifecycle sub-state. */
export type ConnectionStatus = 'active' | 'reconnecting' | 'paused_backgrounded' | 'error';

/** Where phone input goes while a mode is active. */
export type InputFocus = 'phone_game' | 'controller_pad' | 'host_ui';

/** Session identity that must survive every mode switch. */
export interface PhoneSessionContext {
  sessionId: string;
  gameId: string;
  hostIdentity: string;
  role: SessionRole;
  inputFocus: InputFocus;
  runtimePreserved: true;
}

export interface PhoneModeState {
  mode: PhoneMode;
  status: ConnectionStatus;
  context: PhoneSessionContext;
}

export type ConnectionEvent = 'connected' | 'disconnected' | 'reconnecting' | 'failed' | 'recovered';

export type ModeRejection =
  | 'unsupported_mode'
  | 'unsupported_status'
  | 'invalid_state'
  | 'invalid_event'
  | 'missing_session_context'
  | 'invalid_transition';

export type PhoneModeTransitionResult =
  | { ok: true; state: PhoneModeState }
  | { ok: false; reason: ModeRejection; state: PhoneModeState };

export interface CreatePhoneModeInput {
  sessionId: string;
  gameId: string;
  hostIdentity: string;
  mode?: PhoneMode;
  status?: ConnectionStatus;
  role?: SessionRole;
}

const PHONE_MODES: readonly PhoneMode[] = ['normal_game', 'controller', 'phone_host_controller'];
const CONNECTION_STATUSES: readonly ConnectionStatus[] = [
  'active',
  'reconnecting',
  'paused_backgrounded',
  'error',
];
const CONNECTION_EVENTS: readonly ConnectionEvent[] = [
  'connected',
  'disconnected',
  'reconnecting',
  'failed',
  'recovered',
];

export function isPhoneMode(value: unknown): value is PhoneMode {
  return typeof value === 'string' && (PHONE_MODES as readonly string[]).includes(value);
}

export function isConnectionStatus(value: unknown): value is ConnectionStatus {
  return typeof value === 'string' && (CONNECTION_STATUSES as readonly string[]).includes(value);
}

export function isConnectionEvent(value: unknown): value is ConnectionEvent {
  return typeof value === 'string' && (CONNECTION_EVENTS as readonly string[]).includes(value);
}

/** Role each mode uses on the Session Protocol signaling channel. */
export function roleForMode(mode: PhoneMode): SessionRole {
  if (mode === 'phone_host_controller') return 'host';
  return 'controller';
}

export function inputFocusForMode(mode: PhoneMode): InputFocus {
  if (mode === 'phone_host_controller') return 'host_ui';
  if (mode === 'controller') return 'controller_pad';
  return 'phone_game';
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/** Basic structural guard so callers can reject malformed state safely. */
export function isPhoneModeState(value: unknown): value is PhoneModeState {
  if (value === null || typeof value !== 'object') return false;
  const state = value as Partial<PhoneModeState>;
  if (!isPhoneMode(state.mode) || !isConnectionStatus(state.status)) return false;
  const ctx = state.context;
  if (ctx === null || typeof ctx !== 'object') return false;
  return (
    isNonEmptyString(ctx.sessionId) &&
    isNonEmptyString(ctx.gameId) &&
    isNonEmptyString(ctx.hostIdentity) &&
    typeof ctx.role === 'string' &&
    typeof ctx.inputFocus === 'string' &&
    ctx.runtimePreserved === true
  );
}

/** True when the session identity and runtime flag are intact. */
export function hasPreservedRuntime(state: PhoneModeState): boolean {
  return (
    isPhoneModeState(state) &&
    state.context.runtimePreserved === true &&
    isNonEmptyString(state.context.sessionId) &&
    isNonEmptyString(state.context.gameId) &&
    isNonEmptyString(state.context.hostIdentity)
  );
}

/**
 * Mode switches are allowed while active or reconnecting. In
 * `paused_backgrounded` or `error` the user must resume or recover first.
 */
export function canSwitchMode(state: PhoneModeState, nextMode: PhoneMode): boolean {
  if (!isPhoneModeState(state) || !isPhoneMode(nextMode)) return false;
  if (state.mode === nextMode) return true;
  return state.status === 'active' || state.status === 'reconnecting';
}

export function createPhoneModeState(input: CreatePhoneModeInput): PhoneModeState {
  if (
    !isNonEmptyString(input.sessionId) ||
    !isNonEmptyString(input.gameId) ||
    !isNonEmptyString(input.hostIdentity)
  ) {
    throw new TypeError('phone mode requires sessionId, gameId and hostIdentity');
  }
  const mode: PhoneMode = isPhoneMode(input.mode) ? input.mode : 'normal_game';
  const status: ConnectionStatus = isConnectionStatus(input.status) ? input.status : 'active';
  return {
    mode,
    status,
    context: {
      sessionId: input.sessionId.trim(),
      gameId: input.gameId.trim(),
      hostIdentity: input.hostIdentity.trim(),
      role: input.role ?? roleForMode(mode),
      inputFocus: inputFocusForMode(mode),
      runtimePreserved: true,
    },
  };
}

/**
 * Switch phone mode. Session identity, game state and host identity are kept.
 * Only the mode, role and input focus change.
 */
export function transitionPhoneMode(
  state: PhoneModeState,
  nextMode: PhoneMode,
): PhoneModeTransitionResult {
  if (!isPhoneModeState(state)) {
    return { ok: false, reason: 'invalid_state', state };
  }
  if (!isPhoneMode(nextMode)) {
    return { ok: false, reason: 'unsupported_mode', state };
  }
  if (!hasPreservedRuntime(state)) {
    return { ok: false, reason: 'missing_session_context', state };
  }
  if (state.mode === nextMode) {
    return { ok: true, state };
  }
  if (!canSwitchMode(state, nextMode)) {
    return { ok: false, reason: 'invalid_transition', state };
  }
  return {
    ok: true,
    state: {
      mode: nextMode,
      status: state.status,
      context: {
        ...state.context,
        role: roleForMode(nextMode),
        inputFocus: inputFocusForMode(nextMode),
        runtimePreserved: true,
      },
    },
  };
}

/**
 * Handle app visibility. `hidden = true` pauses the runtime sub-state when the
 * phone is foregrounded or reconnecting. `hidden = false` resumes a paused
 * runtime to `active`. Error state is kept unchanged.
 */
export function handleVisibilityChange(state: PhoneModeState, hidden: boolean): PhoneModeState {
  if (!isPhoneModeState(state)) return state;
  if (hidden) {
    if (state.status === 'active' || state.status === 'reconnecting') {
      return { ...state, status: 'paused_backgrounded' };
    }
    return state;
  }
  if (state.status === 'paused_backgrounded') {
    return { ...state, status: 'active' };
  }
  return state;
}

/**
 * Handle a transport/connection event. While paused in the background the
 * lifecycle state stays paused, except a hard failure moves to `error`.
 */
export function handleConnectionEvent(
  state: PhoneModeState,
  event: ConnectionEvent,
): PhoneModeState {
  if (!isPhoneModeState(state)) return state;
  if (!isConnectionEvent(event)) return state;

  if (state.status === 'paused_backgrounded') {
    return event === 'failed' ? { ...state, status: 'error' } : state;
  }

  switch (event) {
    case 'connected':
    case 'recovered':
      return state.status === 'active' ? state : { ...state, status: 'active' };
    case 'disconnected':
    case 'reconnecting':
      if (state.status === 'reconnecting') return state;
      if (state.status === 'error') return state;
      return { ...state, status: 'reconnecting' };
    case 'failed':
      return state.status === 'error' ? state : { ...state, status: 'error' };
  }
}
