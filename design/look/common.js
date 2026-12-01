// Same sample party on every board, so only the look differs.
export const ROOM_CODE = 'PLM7K4';
export const JOIN_HOST = '192.168.1.20:3000';
export const JOIN_URL = `http://${JOIN_HOST}/join/${ROOM_CODE}`;

export const PLAYERS = [
  { n: '01', name: 'Mia', kind: 'pear', score: 9 },
  { n: '02', name: 'Leo', kind: 'banana', score: 4 },
  { n: '03', name: 'Priya', kind: 'pineapple', score: 12 },
  { n: '06', name: 'Sam', kind: 'carrot', score: 7 },
  { n: '07', name: 'Noor', kind: 'lemon', score: 2 },
  { n: '09', name: 'Theo', kind: 'grapes', score: 10 },
  { n: '10', name: 'Ana', kind: 'mushroom', score: 5 },
  { n: '14', name: 'Kofi', kind: 'melon', score: 6 },
];
export const ME = PLAYERS[0];
export const MOVES = ['Hit', 'Guard', 'Dodge', 'Steal'];

// 48x48 move icons. Each board sets stroke and fill in CSS so it inks them its own way.
const MOVE_ICON = {
  Hit: '<path d="M8 20c0-6 4-9 10-9h12c7 0 11 5 11 12v5c0 7-5 11-12 11H19c-7 0-11-4-11-10z"/><path d="M18 11v12M26 11v11M34 13v9M8 27h18" fill="none"/>',
  Guard: '<path d="M24 5 41 11v13c0 10-7 16-17 20C14 40 7 34 7 24V11z"/><path d="M24 5v39M7 22h34" fill="none"/>',
  Dodge: '<path d="M28 8 44 24 28 40V30H16V18h12z"/><path d="M9 18v12M3 20v8" fill="none"/>',
  Steal: '<path d="M16 6h16l-5 10c10 4 15 13 15 20 0 6-3 8-8 8H14c-5 0-8-2-8-8 0-7 5-16 15-20z"/><path d="M16 16h16M24 24v14M18 31h12" fill="none"/>',
};
export const moveIcon = (move, size) =>
  `<svg class="ico" width="${size}" height="${size}" viewBox="0 0 48 48" aria-hidden="true">${MOVE_ICON[move]}</svg>`;

// Flat wedges radiating from (cx, cy) across a w x h frame.
export function sunburst(w, h, cx, cy, count, fill, turn = 0) {
  const r = w + h;
  const step = (Math.PI * 2) / count;
  const point = (t) => `${(cx + r * Math.cos(t)).toFixed(1)} ${(cy + r * Math.sin(t)).toFixed(1)}`;
  let d = '';
  for (let i = 0; i < count; i++) {
    const a = i * step + turn;
    d += `M${cx} ${cy}L${point(a)}L${point(a + step / 2)}Z`;
  }
  return `<svg class="bg" width="${w}" height="${h}" aria-hidden="true"><path d="${d}" fill="${fill}"/></svg>`;
}
