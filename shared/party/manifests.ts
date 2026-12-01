import type { GameManifest, PartyGameId } from './contract.js';

const CATALOGUE: readonly GameManifest[] = [
  {
    id: 'headcount',
    title: 'Headcount',
    hook: 'How many of us have secretly done this?',
    kind: 'social',
    minPlayers: 4,
    maxPlayers: 16,
    minHumans: 4,
    bots: false,
    estMin: 5,
    tickHz: 0,
    maxMsgBytes: 256,
  },
  {
    id: 'half-and-half',
    title: 'Half & Half',
    hook: 'Two artists, two secrets, one creature',
    kind: 'drawing',
    minPlayers: 2,
    maxPlayers: 16,
    minHumans: 2,
    bots: false,
    estMin: 8,
    tickHz: 0,
    maxMsgBytes: 49_152,
  },
  {
    id: 'market-crowd',
    title: 'Market Crowd',
    hook: 'You are one of 90 identical shoppers. Which one?',
    kind: 'action',
    minPlayers: 2,
    maxPlayers: 16,
    minHumans: 1,
    bots: true,
    estMin: 9,
    tickHz: 30,
    maxMsgBytes: 256,
  },
  {
    id: 'tipping-point',
    title: 'Tipping Point',
    hook: 'Brawl on a crate lid that tips under your weight',
    kind: 'action',
    minPlayers: 2,
    maxPlayers: 16,
    minHumans: 1,
    bots: true,
    estMin: 6,
    tickHz: 60,
    maxMsgBytes: 256,
  },
  {
    id: 'windfall',
    title: 'Windfall',
    hook: 'Everyone putts at once',
    kind: 'action',
    minPlayers: 1,
    maxPlayers: 16,
    minHumans: 1,
    bots: true,
    estMin: 7,
    tickHz: 60,
    maxMsgBytes: 256,
  },
];

export const PARTY_MANIFESTS: ReadonlyMap<PartyGameId, GameManifest> = new Map(
  CATALOGUE.map((manifest) => [manifest.id, manifest])
);

export function requireManifest(id: PartyGameId): GameManifest {
  const manifest = PARTY_MANIFESTS.get(id);
  if (!manifest) throw new Error(`No party manifest for "${id}"`);
  return manifest;
}

/** Why a game cannot be picked with these people in the room, or null when it can. */
export function whyUnavailable(
  manifest: GameManifest,
  room: { humans: number; bots: number }
): string | null {
  if (room.humans < manifest.minHumans) {
    return `${manifest.title} needs at least ${manifest.minHumans} people.`;
  }
  const seats = room.humans + (manifest.bots ? room.bots : 0);
  if (seats < manifest.minPlayers) {
    return `${manifest.title} needs at least ${manifest.minPlayers} players.`;
  }
  if (room.humans > manifest.maxPlayers) {
    return `${manifest.title} seats at most ${manifest.maxPlayers} people.`;
  }
  return null;
}
