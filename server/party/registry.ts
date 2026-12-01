import type { PartyGameId } from '../../shared/party/contract.js';
import { headcount } from './games/headcount/index.js';
import type { AnyGameModule } from './types.js';

const MODULES: readonly AnyGameModule[] = [headcount];

export type PartyRegistry = ReadonlyMap<PartyGameId, AnyGameModule>;

export function createPartyRegistry(extra: readonly AnyGameModule[] = []): PartyRegistry {
  return new Map([...MODULES, ...extra].map((module) => [module.manifest.id, module]));
}
