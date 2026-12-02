import type { ConnectionState } from '../../../relay/src/signaling.js';

const labels: Record<ConnectionState, string> = {
  checking: 'Checking connection',
  'direct-available': 'Direct connection',
  'relay-available': 'Relay connection',
  'network-blocked': 'Network blocked',
};

export function ConnectionStatus({ state }: { state: ConnectionState }) {
  return (
    <div className="connection-status" role="status" data-testid="connection-status">
      {labels[state]}
    </div>
  );
}
