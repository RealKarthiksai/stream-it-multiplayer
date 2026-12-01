// Board A critters: one body per kind, rubber limbs posed separately. Feet rest at y=0, heads near y=-165.
export const C = {
  ink: '#160F2B', valencia: '#FF6B1A', lemon: '#FFD400', leaf: '#0E7C3A',
  delft: '#1F56C9', tomato: '#E4261B', plum: '#5A1F63', white: '#FFFFFF',
};

const STEM = `fill="none" stroke="${C.ink}" stroke-width="9" stroke-linecap="round"`;
const CAP = 'M-72 -92C-74 -164 74 -164 72 -92C70 -76 -70 -76 -72 -92Z';
const GRAPES = [[-42, -122], [0, -128], [42, -122], [-24, -88], [24, -88], [0, -54]];
const circlePath = ([x, y]) => `M${x - 26} ${y}a26 26 0 1 0 52 0a26 26 0 1 0 -52 0Z`;
const leaf = (x, y, s, rot) =>
  `<path d="M0 0C10 -22 34 -24 46 -12C36 6 14 12 0 0Z" transform="translate(${x} ${y}) rotate(${rot}) scale(${s})" fill="${C.leaf}" class="k"/>`;

// back: drawn behind the body; inner: clipped to it; top: over it.
// tall: top of the silhouette; sh/hp: shoulder and hip points as [left, right]; face: x, y, scale, backing patch colour.
export const BODY = {
  pear: {
    tall: 170, fill: C.leaf, edge: C.lemon, shoe: C.tomato,
    d: 'M0 -146C20 -146 25 -130 25 -114C27 -96 54 -84 54 -56C54 -30 28 -20 0 -20C-28 -20 -54 -30 -54 -56C-54 -84 -27 -96 -25 -114C-25 -130 -20 -146 0 -146Z',
    back: `<path d="M0 -142C-2 -154 2 -162 8 -168" ${STEM}/>${leaf(4, -152, 0.85, -8)}`,
    sh: [[-40, -80], [40, -80]], hp: [[-20, -24], [20, -24]], face: [0, -68, 1.05],
  },
  banana: {
    tall: 174, fill: C.lemon, edge: C.tomato, shoe: C.delft,
    d: 'M6 -172L26 -170L24 -152C16 -134 14 -116 20 -98C26 -78 40 -62 60 -52L56 -34C38 -18 4 -14 -22 -36C-58 -66 -54 -126 4 -154Z',
    top: `<path d="M6 -172L26 -170L25 -160L5 -161Z" fill="${C.ink}"/><path d="M60 -52L56 -34L47 -40L49 -57Z" fill="${C.ink}"/>`,
    sh: [[-40, -86], [22, -84]], hp: [[-12, -28], [20, -24]], face: [-8, -92, 0.84],
  },
  pineapple: {
    tall: 180, fill: C.valencia, edge: C.plum, shoe: C.leaf,
    d: 'M0 -112C30 -112 46 -96 46 -66C46 -34 28 -18 0 -18C-28 -18 -46 -34 -46 -66C-46 -96 -30 -112 0 -112Z',
    back: `<path d="M-12 -100L-50 -134L-26 -132L-34 -162L-10 -142L0 -178L10 -142L34 -162L26 -132L50 -134L12 -100Z" fill="${C.leaf}" class="k"/>`,
    inner: `<path d="M-60 -100L40 0M-40 -120L60 -20M-20 -140L80 -40M-80 -80L20 20M60 -100L-40 0M40 -120L-60 -20M20 -140L-80 -40M80 -80L-20 20" stroke="${C.plum}" stroke-width="3" fill="none"/>`,
    sh: [[-42, -72], [42, -72]], hp: [[-18, -24], [18, -24]], face: [0, -66, 0.92, C.lemon],
  },
  carrot: {
    tall: 184, fill: C.valencia, edge: C.lemon, shoe: C.plum,
    d: 'M-36 -122C-34 -136 34 -136 36 -122C35 -84 20 -34 0 -4C-20 -34 -35 -84 -36 -122Z',
    back: `<path d="M-6 -126C-16 -146 -36 -150 -40 -166C-20 -170 -8 -160 -4 -148C-8 -166 -4 -176 2 -182C10 -174 10 -160 6 -148C14 -162 28 -168 42 -160C36 -146 18 -144 8 -126Z" fill="${C.leaf}" class="k"/>`,
    inner: `<path d="M-30 -62h20M34 -70h-16M-18 -38h14" stroke="${C.ink}" stroke-width="3" fill="none"/>`,
    sh: [[-30, -86], [30, -86]], hp: [[-13, -38], [13, -38]], face: [0, -100, 0.84],
  },
  lemon: {
    tall: 122, fill: C.lemon, edge: C.leaf, shoe: C.valencia,
    d: 'M-80 -74C-70 -74 -62 -82 -56 -90C-36 -114 36 -114 56 -90C62 -82 70 -74 80 -74C80 -62 70 -56 58 -48C36 -22 -36 -22 -58 -48C-70 -56 -80 -62 -80 -74Z',
    back: leaf(58, -86, 0.8, -62),
    sh: [[-54, -54], [54, -54]], hp: [[-20, -32], [20, -32]], face: [0, -70, 1.05],
  },
  grapes: {
    tall: 180, fill: C.plum, edge: C.valencia, shoe: C.lemon,
    d: GRAPES.map(circlePath).join(''),
    back: `<path d="M0 -140C0 -156 10 -160 12 -176" ${STEM}/><path d="M2 -146C-24 -142 -50 -152 -56 -172C-40 -176 -34 -170 -28 -176C-14 -178 -2 -164 2 -146Z" fill="${C.leaf}" class="k"/>`,
    sh: [[-46, -100], [46, -100]], hp: [[-10, -38], [10, -38]], face: [0, -96, 0.98],
  },
  mushroom: {
    tall: 148, fill: C.white, edge: C.delft, shoe: C.delft,
    d: 'M-30 -100C-26 -70 -42 -36 -34 -24C-22 -14 22 -14 34 -24C42 -36 26 -70 30 -100Z',
    top: `<path d="${CAP}" fill="${C.lemon}" transform="translate(5 5)"/><path d="${CAP}" fill="${C.tomato}" class="k"/><circle cx="-38" cy="-108" r="13" fill="#fff" class="k"/><circle cx="6" cy="-124" r="15" fill="#fff" class="k"/><circle cx="46" cy="-104" r="11" fill="#fff" class="k"/>`,
    sh: [[-32, -62], [32, -62]], hp: [[-16, -22], [16, -22]], face: [0, -54, 0.78],
  },
  melon: {
    tall: 126, fill: C.leaf, edge: C.lemon, shoe: C.plum,
    d: 'M-78 -122L-6 -122C-4 -108 10 -104 18 -112C26 -100 42 -104 44 -122L78 -122C78 -62 44 -20 0 -20C-44 -20 -78 -62 -78 -122Z',
    inner: `<path d="M-68 -126H68C66 -72 38 -32 0 -32C-38 -32 -66 -72 -68 -126Z" fill="#fff"/><path d="M-60 -126H60C58 -78 34 -40 0 -40C-34 -40 -58 -78 -60 -126Z" fill="${C.tomato}"/><path d="M-44 -106v9M-38 -82v9M46 -94v9M32 -62v8M-22 -56v8M-24 -110v9" stroke="${C.ink}" stroke-width="5" stroke-linecap="round"/>`,
    sh: [[-64, -76], [64, -76]], hp: [[-18, -28], [18, -28]], face: [2, -80, 0.94],
  },
};

// arm: hand offset from the shoulder, then the bend offset; foot: position on the ground. Order is left, right.
const POSE = {
  idle: { arm: [[-30, 34, -14, 6], [30, 34, 14, 6]], foot: [[-22, 0], [22, 0]] },
  wave: { arm: [[-28, 32, -14, 6], [34, -44, 26, 4]], foot: [[-22, 0], [24, 0]] },
  cheer: { arm: [[-34, -44, -28, 2], [34, -44, 28, 2]], foot: [[-28, 0], [28, 0]] },
  hips: { arm: [[-8, 34, -40, 14], [8, 34, 40, 14]], foot: [[-24, 0], [24, 0]] },
  run: { arm: [[-36, 8, -18, 26], [36, -20, 26, 14]], foot: [[-40, -14], [30, 0]], rot: 8 },
  bash: { arm: [[-34, 16, -22, 22], [62, -16, 30, -20]], foot: [[-38, 0], [26, -4]], rot: 12, fist: 19 },
  brace: { arm: [[-38, -10, -22, 16], [38, -10, 22, 16]], foot: [[-40, 0], [36, 0]], rot: -8 },
  tumble: { arm: [[-46, -34, -20, -26], [46, -38, 20, -26]], foot: [[-44, -16], [44, -26]], rot: 62 },
};

const MOOD = {
  happy: { mouth: 'M-15 16C-8 27 8 27 15 16Z', fill: C.tomato },
  grin: { mouth: 'M-18 15C-14 32 14 32 18 15Z', fill: C.tomato },
  mad: { mouth: 'M-12 25C-6 17 6 17 12 25', fill: 'none', brows: true },
  shock: { mouth: 'M-8 26a8 9 0 1 0 16 0a8 9 0 1 0 -16 0Z', fill: C.ink },
};

function faceSvg([x, y, s, patch], moodName, look) {
  const mood = MOOD[moodName];
  // Pie-cut pupils: the notch is the 1930s litho cartoon eye.
  const eye = (ex) =>
    `<ellipse cx="${ex}" cy="0" rx="10.5" ry="14" fill="#fff" stroke="${C.ink}" stroke-width="3.5"/>` +
    `<ellipse cx="${ex + look}" cy="3" rx="6" ry="9" fill="${C.ink}"/><path d="M${ex + look} 3l8 -8l-5 -3z" fill="#fff"/>`;
  const brows = `<path d="M-27 -20L-6 -13M27 -20L6 -13" stroke="${C.ink}" stroke-width="5" stroke-linecap="round"/>`;
  const back = `<ellipse cx="0" cy="9" rx="34" ry="32" fill="${patch}" stroke="${C.ink}" stroke-width="3"/>`;
  return (
    `<g transform="translate(${x} ${y}) scale(${s})">${patch ? back : ''}${eye(-13)}${eye(13)}${mood.brows ? brows : ''}` +
    `<path d="${mood.mouth}" fill="${mood.fill}" stroke="${C.ink}" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round"/></g>`
  );
}

let uid = 0;

// SVG <g> for one critter. `ink` fills everything solid for the 48 px silhouette test.
export function critter(kind, { pose = 'idle', mood = 'happy', look = 1, flip = false, ink = false } = {}) {
  const b = BODY[kind];
  const p = POSE[pose];
  const id = `cr${uid++}`;
  const limb = (x0, y0, cx, cy, x1, y1) =>
    `<path d="M${x0} ${y0}Q${cx} ${cy} ${x1} ${y1}" fill="none" stroke="${C.ink}" stroke-width="9" stroke-linecap="round"/>`;
  const arm = (i) => {
    const [sx, sy] = b.sh[i];
    const [dx, dy, bx, by] = p.arm[i];
    const [hx, hy] = [sx + dx, sy + dy];
    const r = (i === 1 && p.fist) || 12;
    return (
      limb(sx, sy, sx + bx, sy + by, hx, hy) +
      `<circle cx="${hx}" cy="${hy}" r="${r}" fill="#fff" class="k"/>` +
      `<path d="M${hx - 4} ${hy - r + 4}v${r * 0.8}M${hx + 4} ${hy - r + 4}v${r * 0.8}" stroke="${C.ink}" stroke-width="2.5" fill="none"/>`
    );
  };
  const leg = (i) => {
    const [hx, hy] = b.hp[i];
    const [fx, fy] = p.foot[i];
    const toe = i === 0 ? -1 : 1;
    return (
      limb(hx, hy, hx + toe * 8, (hy + fy) / 2, fx, fy - 10) +
      `<path d="M${fx - toe * 10} ${fy}h${toe * 30}c${toe * 2} -12 ${-toe * 8} -18 ${-toe * 18} -16h${-toe * 12}z" fill="${b.shoe}" class="k"/>`
    );
  };
  const defs =
    `<defs><clipPath id="${id}c"><path d="${b.d}"/></clipPath>` +
    `<mask id="${id}m"><path d="${b.d}" fill="#fff"/><path d="${b.d}" transform="translate(-15 -9)" fill="#000"/></mask>` +
    `<pattern id="${id}p" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(30)"><circle cx="3.5" cy="3.5" r="1.9" fill="${C.ink}"/></pattern></defs>`;
  const stipple = `<rect x="-90" y="-180" width="180" height="180" fill="url(#${id}p)" mask="url(#${id}m)"/>`;
  return (
    `<g class="${ink ? 'inked' : ''}" transform="${flip ? 'scale(-1 1) ' : ''}rotate(${p.rot ?? 0} 0 -70)">${defs}` +
    leg(0) + leg(1) + arm(0) + (b.back ?? '') +
    `<path d="${b.d}" fill="${b.edge}" stroke="${b.edge}" stroke-width="4" stroke-linejoin="round" transform="translate(5 5)"/>` +
    `<path d="${b.d}" fill="${b.fill}"/>` +
    (ink ? '' : `<g clip-path="url(#${id}c)">${b.inner ?? ''}${stipple}</g>`) +
    `<path d="${b.d}" class="k" fill="none"/>${b.top ?? ''}${arm(1)}${faceSvg(b.face, mood, look)}</g>`
  );
}

// Standalone <svg>, `size` px tall, cropped to `vb`.
export function critterSvg(kind, size, opts, vb = [-100, -190, 200, 200]) {
  return `<svg width="${(size * vb[2]) / vb[3]}" height="${size}" viewBox="${vb.join(' ')}" aria-hidden="true">${critter(kind, opts)}</svg>`;
}

// Head-and-shoulders crop for stickers.
export const bustSvg = (kind, size, opts) => critterSvg(kind, size, opts, [-92, -190, 184, 184]);

export const CRITTER_CSS =
  `.k{stroke:${C.ink};stroke-width:4;stroke-linejoin:round;stroke-linecap:round}` +
  `.inked *{stroke:${C.ink}}.inked :not([fill=none]){fill:${C.ink}}`;
