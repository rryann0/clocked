// Ball sizes and handy known distances, per sport.

export interface Sport {
  id: string;
  name: string;
  /** what the user calls the ball in a sentence */
  ball: string;
  /** diameter, centimetres (0 for "other": the user types it) */
  cm: number;
  /** what sends the ball off, for the path tag */
  launch: string;
  distances: Array<{ label: string; metres: number }>;
}

export const SPORTS: Sport[] = [
  {
    id: 'soccer',
    name: 'soccer',
    ball: 'soccer ball',
    cm: 22,
    launch: 'left the foot',
    distances: [
      { label: 'box depth', metres: 16.5 },
      { label: '6-yard box', metres: 5.5 },
      { label: 'goal', metres: 7.32 },
      { label: 'spot to goal', metres: 11 },
    ],
  },
  {
    id: 'basketball',
    name: 'basketball',
    ball: 'basketball',
    cm: 24,
    launch: 'left the hand',
    distances: [
      { label: 'rim height', metres: 3.05 },
      { label: 'key width', metres: 4.9 },
      { label: 'court width', metres: 15 },
    ],
  },
  {
    id: 'volleyball',
    name: 'volleyball',
    ball: 'volleyball',
    cm: 21,
    launch: 'left the hand',
    distances: [
      { label: 'net to 3 m line', metres: 3 },
      { label: 'court width', metres: 9 },
      { label: 'net height', metres: 2.43 },
    ],
  },
  {
    id: 'tennis',
    name: 'tennis',
    ball: 'tennis ball',
    cm: 6.7,
    launch: 'left the racket',
    distances: [
      { label: 'net to service line', metres: 6.4 },
      { label: 'singles width', metres: 8.23 },
      { label: 'baseline to net', metres: 11.89 },
    ],
  },
  {
    id: 'baseball',
    name: 'baseball',
    ball: 'baseball',
    cm: 7.4,
    launch: 'left the hand',
    distances: [
      { label: 'mound to plate', metres: 18.44 },
      { label: 'base to base', metres: 27.43 },
    ],
  },
  {
    id: 'cricket',
    name: 'cricket',
    ball: 'cricket ball',
    cm: 7.2,
    launch: 'left the hand',
    distances: [
      { label: 'stumps to stumps', metres: 20.12 },
      { label: 'crease to stumps', metres: 1.22 },
    ],
  },
  {
    id: 'golf',
    name: 'golf',
    ball: 'golf ball',
    cm: 4.27,
    launch: 'left the club',
    distances: [{ label: 'flagstick', metres: 2.13 }],
  },
  {
    id: 'hockey',
    name: 'hockey puck',
    ball: 'puck',
    cm: 7.62,
    launch: 'left the stick',
    distances: [
      { label: 'goal width', metres: 1.83 },
      { label: 'goal line to blue line', metres: 19.5 },
    ],
  },
  {
    id: 'other',
    name: 'other',
    ball: 'ball',
    cm: 0,
    launch: 'set off',
    distances: [],
  },
];

export function sportById(id: string): Sport {
  return SPORTS.find((s) => s.id === id) ?? SPORTS[0];
}

export type Unit = 'kmh' | 'mph' | 'ms';

export const UNITS: Array<{ id: Unit; label: string; factor: number }> = [
  { id: 'kmh', label: 'km/h', factor: 3.6 },
  { id: 'mph', label: 'mph', factor: 2.236936 },
  { id: 'ms', label: 'm/s', factor: 1 },
];

export function unitOf(id: Unit) {
  return UNITS.find((u) => u.id === id) ?? UNITS[0];
}

/** Speed in a unit, rounded the way people say it. */
export function fmtSpeed(mps: number, unit: Unit): string {
  const v = mps * unitOf(unit).factor;
  return unit === 'ms' ? v.toFixed(1) : String(Math.round(v));
}

export function fmtPlusMinus(mps: number, unit: Unit): string {
  const v = mps * unitOf(unit).factor;
  return unit === 'ms' ? v.toFixed(1) : String(Math.max(1, Math.round(v)));
}

export function fmtTime(t: number, tenths = false): string {
  const s = Math.max(0, t);
  const m = Math.floor(s / 60);
  const sec = s - m * 60;
  if (tenths) return `${m}:${sec < 10 ? '0' : ''}${sec.toFixed(1)}`;
  return `${m}:${String(Math.floor(sec)).padStart(2, '0')}`;
}
