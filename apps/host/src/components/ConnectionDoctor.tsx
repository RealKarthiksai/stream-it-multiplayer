import type { ConnectionState } from '../../../relay/src/signaling.js';

export interface ConnectionProbeResults {
  checking: boolean;
  directAvailable: boolean;
  relayAvailable: boolean;
}

export function connectionDoctorLabel(state: ConnectionState): string {
  switch (state) {
    case 'checking':
      return 'Checking this connection';
    case 'direct-available':
      return 'Direct phone connection available';
    case 'relay-available':
      return 'Relay connection available';
    case 'network-blocked':
      return 'Network blocked';
  }
}

export function ConnectionDoctor({
  state,
}: {
  state: ConnectionState;
}) {
  return (
    <div className="connection-doctor" role="status" data-testid="connection-doctor">
      <span className={`connection-doctor-dot ${state}`} aria-hidden="true" />
      <span>{connectionDoctorLabel(state)}</span>
    </div>
  );
}
