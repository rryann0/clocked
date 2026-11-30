// The clips clocked is checked against: the drawn test clip (speeds known
// exactly) and four real ones from Wikimedia Commons (open licences, no radar,
// so the answers are worked out by hand from known distances and gravity).
// Frame numbers and pixels are for the files in public/ as shipped (720p).

export interface Answer {
  /** the speed worked out by hand, km/h */
  kmh: number;
  /** how far off the hand answer could be, km/h */
  pm: number;
  /** frames where this shot flies */
  from: number;
  to: number;
  /** how it was worked out, in a few words */
  how: string;
}

export interface Credit {
  author: string;
  licence: string;
  licenceUrl: string;
  /** the file's page on Wikimedia Commons */
  page: string;
  /** what was done to it */
  changes: string;
}

export interface BenchClip {
  id: string;
  file: string;
  thumb: string;
  title: string;
  /** who filmed it and how, short */
  meta: string;
  /** the line over the thumbnail on the first page */
  chip: string;
  sport: string;
  /** where the bench taps the ball: a frame where it's clear */
  tap: { frame: number; x: number; y: number };
  answers: Answer[];
  /** frames where the real ball is moving fast; a good read anywhere else is a wrong one */
  moving: Array<[number, number]>;
  credit: Credit | null;
  /** what still goes wrong on it, in plain words (shown on the bench) */
  still?: string;
}

const BY_SA_4 = { licence: 'cc by-sa 4.0', licenceUrl: 'https://creativecommons.org/licenses/by-sa/4.0/' };

export const DRAWN: BenchClip = {
  id: 'drawn',
  file: 'sample.mp4',
  thumb: 'real/drawn.jpg',
  title: 'drawn test clip',
  meta: 'the speeds are drawn in',
  chip: 'answers known exactly',
  sport: 'soccer',
  tap: { frame: 10, x: 481, y: 519 },
  answers: [
    { kmh: 43.2, pm: 0, from: 25, to: 75, how: 'a pass, drawn at 43.2' },
    { kmh: 113, pm: 0, from: 100, to: 135, how: 'a shot, drawn at 113' },
    { kmh: 92.2, pm: 0, from: 210, to: 240, how: 'at the camera, drawn at 92' },
  ],
  moving: [
    [25, 75],
    [100, 140],
    [210, 240],
  ],
  credit: null,
};

export const REAL: BenchClip[] = [
  {
    id: 'gradel-penalty',
    file: 'real/gradel-penalty.mp4',
    thumb: 'real/gradel-penalty.jpg',
    title: 'penalty, from beside the goal',
    meta: 'fan video · 50 fps',
    chip: 'answer ≈ 110 km/h',
    sport: 'soccer',
    tap: { frame: 20, x: 338, y: 396 },
    // left the spot at frame 90, last seen at the far post at 112 (hits the net by 112.5):
    // 11.7 m (spot to the far post, 1.7 m up) to 13.6 m (to the back of the net) in 0.45 s,
    // 94 to 109 km/h on average, and a few % more off the foot (drag)
    answers: [{ kmh: 108, pm: 15, from: 90, to: 113, how: 'spot to the far corner, 11.7 to 13.6 m in 0.45 s' }],
    moving: [[90, 113]],
    credit: {
      author: 'Gaillac',
      ...BY_SA_4,
      page: 'https://commons.wikimedia.org/wiki/File:Penalty_Max-Alain_Gradel_(2018-04-21).ogv',
      changes: 'cut to 3.2 s from 3.0 s in, 720p, no sound',
    },
    still: 'the ball smears into a 40 px streak, so its path jitters: it calls the shot rough, with a wide ±',
  },
  {
    id: 'dynamo-penalty',
    file: 'real/dynamo-penalty.mp4',
    thumb: 'real/dynamo-penalty.jpg',
    title: 'penalty, high in the stands',
    meta: 'phone · 30 fps',
    chip: 'the hard one: a 4 px ball',
    sport: 'soccer',
    tap: { frame: 60, x: 493, y: 329 },
    // kicked at frame 111 (hidden by the kicker), reaches the line by the post at about 124.5:
    // 11.4 m (11 m out, 3 m across) in 0.45 s is 91 km/h on average, a few % more off the foot
    answers: [{ kmh: 95, pm: 15, from: 111, to: 125, how: 'spot to goal line, 11.4 m in 0.45 s' }],
    moving: [[111, 126]],
    credit: {
      author: 'Visem',
      ...BY_SA_4,
      page: 'https://commons.wikimedia.org/wiki/File:FC_Dynamo_Kyiv_vs_FC_Arsenal_Kyiv_10-03-2019_(penalty_kick).webm',
      changes: '720p mp4, no sound',
    },
    still: 'after 4 frames the 4 px ball is lost against the white line of the 6-yard box',
  },
  {
    id: 'abishov-free-kick',
    file: 'real/abishov-free-kick.mp4',
    thumb: 'real/abishov-free-kick.jpg',
    title: 'free kick, phone in the crowd',
    meta: 'handheld · 19 fps',
    chip: 'the camera swings with it',
    sport: 'soccer',
    tap: { frame: 31, x: 377, y: 547 },
    // kicked at frame 32.5, met with a head in the box about 1.0 s later; from near the
    // halfway line that's somewhere around 25 to 35 m, so only a rough range
    answers: [{ kmh: 100, pm: 30, from: 32, to: 52, how: 'its flight to the box: about 30 m in 1 s' }],
    moving: [[32, 70]],
    credit: {
      author: 'Interfase',
      licence: 'public domain',
      licenceUrl: 'https://commons.wikimedia.org/wiki/File:Ruslan_Abishov%27s_free_kick.ogv',
      page: 'https://commons.wikimedia.org/wiki/File:Ruslan_Abishov%27s_free_kick.ogv',
      changes: 'cut to 6 s from 5 s in, mp4, no sound',
    },
    still: 'it sees about 6 frames of flight before the phone swings away, so the reading moves around and stays rough',
  },
  {
    id: 'jump-shot',
    file: 'real/jump-shot.mp4',
    thumb: 'real/jump-shot.jpg',
    title: 'jump shot, side-on',
    meta: 'tripod · 30 fps',
    chip: 'a dull ball on a busy wall',
    sport: 'basketball',
    tap: { frame: 32, x: 940, y: 366 },
    // the clip is 25 fps saved at 30 (every 6th frame repeats). Rising from the hands at
    // frame 63: about 33 px per real frame (1/25 s) up and 9 px across, the ball 30 px = 24 cm
    // wide, so 6.9 m/s. A 6 m jump shot needs 7 to 8 m/s, so that fits. (Gravity alone was
    // too noisy to set the scale over the 8 frames before it leaves the top.)
    answers: [{ kmh: 26, pm: 5, from: 62, to: 75, how: 'its rise timed by hand, ball 30 px = 24 cm' }],
    moving: [
      [26, 40],
      [62, 75],
    ],
    credit: {
      author: 'Erčulj F, Štrumbelj E (2015), PLOS ONE',
      licence: 'cc by 4.0',
      licenceUrl: 'https://creativecommons.org/licenses/by/4.0/',
      page: 'https://commons.wikimedia.org/wiki/File:Basketball-Shot-Types-and-Shot-Success-in-Different-Levels-of-Competitive-Basketball-pone.0128885.s001.ogv',
      changes: '720p mp4, no sound',
    },
    still: 'the dull orange ball blends into the dark figures painted on the wall, so it finds it in only some frames as it rises',
  },
];

export const BENCH: BenchClip[] = [DRAWN, ...REAL];
