import { useEffect, useState } from 'preact/hooks';

/**
 * Birdie, the openQueue mascot: an 8-bit shuttlecock. Concept page: mascot/index.html.
 * The sprite is a 17 × 21 grid of palette letters ("." = transparent), drawn on a 27 × 27
 * canvas that leaves room for hops and little effects (z's, dots, "!", sparkles).
 */

const BASE = [
  '.KKK.KKK.KKK.KKK.', //  0 feather tips
  'KWWWKWWWKWWWKWWWK',
  'KWWWGWWWGWWWGWWWK', //  2 skirt + quill spines
  '.KWWGWWWGWWWGWWK.',
  '.KWWWGWWGWWGWWWK.',
  '..KGWGWGWGWGWGK..', //  5 stitched thread ring
  '..KWWGWWGWWGWWK..',
  '...KWGWWGWWGWK...',
  '...KWWGWGWGWWK...',
  '....KLLLLLLLK....', //  9 tape
  '...KDLLLLLLLDK...',
  '..KCCCCCCCCCCCK..', // 11 cork
  '.KCCCCCCCCCCCCCK.',
  '.KCCEHCCCCCEHCCK.', // 13 eyes
  '.KCCEECCCCCEECCK.',
  '.KCPPCKCCCKCPPCK.', // 15 mouth
  '.KCCCCCKKKCCCCCK.',
  '..KccCCCCCCCccK..',
  '...KKcccccccKK...',
  '.....KKKKKKK.....',
  '.....KLK.KLK.....', // 20 feet
];
const EYES = {
  open: ['.KCCEHCCCCCEHCCK.', '.KCCEECCCCCEECCK.'],
  blink: ['.KCCCCCCCCCCCCCK.', '.KCCEECCCCCEECCK.'],
  left: ['.KCEHCCCCCEHCCCK.', '.KCEECCCCCEECCCK.'],
  right: ['.KCCCEHCCCCCEHCK.', '.KCCCEECCCCCEECK.'],
  happy: ['.KCCEECCCCCEECCK.', '.KCECCECCCECCECK.'],
};
const MOUTH = {
  smile: ['.KCPPCKCCCKCPPCK.', '.KCCCCCKKKCCCCCK.', '..KccCCCCCCCccK..'],
  open: ['.KCPPCKKKKKCPPCK.', '.KCCCCKPPPKCCCCK.', '..KccCCKKKCCccK..'],
  o: ['.KCPPCCKKKCCPPCK.', '.KCCCCCKKKCCCCCK.', '..KccCCCCCCCccK..'],
  flat: ['.KCPPCCKKKCCPPCK.', '.KCCCCCCCCCCCCCK.', '..KccCCCCCCCccK..'],
};
const FEET = { stand: '.....KLK.KLK.....', jump: '......KLKLK......' };

const FX = {
  z: { c: '#e5e5e5', g: ['XXX', '.X.', 'XXX'] },
  dot: { c: '#a3e635', g: ['XX', 'XX'] },
  bang: { c: '#a3e635', g: ['XX', 'XX', 'XX', '..', 'XX'] },
  spark: { c: '#fde047', g: ['.X.', 'XXX', '.X.'] },
  drop: { c: '#7dd3fc', g: ['.X', 'XX', 'XX'] },
};

const PAL: Record<string, string> = {
  K: '#14141f', E: '#14141f', H: '#ffffff', P: '#ff9eb5', W: '#fafafa', G: '#cbd5e1',
  L: '#a3e635', D: '#4d7c0f', C: '#f6c98c', c: '#d49a52',
};

const SIZE = 27, OX = 5, OY = 4;

interface Frame {
  t: number;
  dy?: number;
  eyes?: keyof typeof EYES;
  mouth?: keyof typeof MOUTH;
  feet?: keyof typeof FEET;
  fx?: Array<[keyof typeof FX, number, number]>;
}

const MOODS = {
  idle: [{ t: 10 }, { t: 2, dy: -1 }, { t: 8 }, { t: 1, eyes: 'blink' }, { t: 6 }, { t: 2, dy: -1 }, { t: 3 }],
  rest: [
    { t: 5, eyes: 'blink', mouth: 'flat', fx: [['z', 22, 6]] },
    { t: 5, eyes: 'blink', mouth: 'flat', dy: 1, fx: [['z', 23, 4]] },
    { t: 5, eyes: 'blink', mouth: 'flat', dy: 1, fx: [['z', 24, 1], ['z', 22, 6]] },
    { t: 5, eyes: 'blink', mouth: 'flat', fx: [['z', 23, 3]] },
  ],
  search: [
    { t: 4, eyes: 'left', mouth: 'o', fx: [['dot', 8, 0]] },
    { t: 4, eyes: 'left', mouth: 'o', fx: [['dot', 8, 0], ['dot', 12, 0]] },
    { t: 4, eyes: 'right', mouth: 'o', fx: [['dot', 8, 0], ['dot', 12, 0], ['dot', 16, 0]] },
    { t: 4, eyes: 'right', mouth: 'o', fx: [['drop', 22, 15]] },
    { t: 1, eyes: 'blink', mouth: 'o' },
  ],
  up: [
    { t: 2, eyes: 'happy', mouth: 'open', dy: -3, feet: 'jump', fx: [['bang', 23, 3]] },
    { t: 1, eyes: 'happy', mouth: 'open', dy: -1, feet: 'jump', fx: [['bang', 23, 3]] },
    { t: 2, eyes: 'open', mouth: 'open', fx: [['bang', 23, 4]] },
    { t: 3, eyes: 'open', mouth: 'open' },
  ],
  win: [
    { t: 3, eyes: 'happy', mouth: 'open', dy: -2, feet: 'jump', fx: [['spark', 1, 8], ['spark', 23, 12]] },
    { t: 3, eyes: 'happy', mouth: 'open', fx: [['spark', 1, 17], ['spark', 23, 3]] },
  ],
} satisfies Record<string, Frame[]>;

export type BirdieMood = keyof typeof MOODS;

/** One SVG path per color for a frame: far fewer DOM nodes than a rect per pixel. */
function draw(f: Frame): Array<[string, string]> {
  const rows = BASE.slice();
  const e = EYES[f.eyes ?? 'open'], m = MOUTH[f.mouth ?? 'smile'];
  [rows[13], rows[14]] = e;
  [rows[15], rows[16], rows[17]] = m;
  rows[20] = FEET[f.feet ?? 'stand'];
  const paths = new Map<string, string>();
  const add = (x: number, y: number, color: string) => paths.set(color, (paths.get(color) ?? '') + `M${x} ${y}h1v1h-1z`);
  const oy = OY + (f.dy ?? 0);
  rows.forEach((row, y) => [...row].forEach((ch, x) => ch !== '.' && add(x + OX, y + oy, PAL[ch])));
  for (const [name, x, y] of f.fx ?? []) {
    const o = FX[name];
    o.g.forEach((row, yy) => [...row].forEach((ch, xx) => ch !== '.' && add(x + xx, y + yy, o.c)));
  }
  return [...paths];
}

const cache = new Map<BirdieMood, Array<{ t: number; paths: Array<[string, string]> }>>();
function frames(mood: BirdieMood) {
  let f = cache.get(mood);
  if (!f) cache.set(mood, (f = (MOODS[mood] as Frame[]).map((fr) => ({ t: fr.t, paths: draw(fr) }))));
  return f;
}

const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The animated mascot. `size` is the rendered width/height in px. */
export function Birdie({ mood = 'idle', size = 96, class: cls }: { mood?: BirdieMood; size?: number; class?: string }) {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (reducedMotion()) return;
    const t = setInterval(() => setTick((n) => n + 1), 120);
    return () => clearInterval(t);
  }, []);

  const fr = frames(mood);
  const total = fr.reduce((a, f) => a + f.t, 0);
  let k = tick % total;
  let current = fr[0];
  for (const f of fr) {
    if (k < f.t) {
      current = f;
      break;
    }
    k -= f.t;
  }

  return (
    <svg
      viewBox={`0 0 ${SIZE} ${SIZE}`}
      width={size}
      height={size}
      shape-rendering="crispEdges"
      class={cls}
      role="img"
      aria-label="Birdie the shuttlecock"
    >
      {current.paths.map(([color, d]) => (
        <path key={color} d={d} fill={color} />
      ))}
    </svg>
  );
}
