/**
 * Novation's first Launchpads: Launchpad (2009), Launchpad S and Launchpad Mini (MK1 and MK2).
 * Red/green LEDs, no SysEx, driven in the X-Y layout.
 *
 * From the Launchpad Programmer's Reference and the Launchpad S Programmer's Reference Manual
 * 1.02 (Novation). Novation publishes no separate reference for the Mini MK1/MK2; it is taken to
 * speak the same protocol (it is sold as a smaller Launchpad S, and libraries that support it
 * use the Launchpad reference). That part is unverified.
 *   - One USB port pair. Everything on MIDI channel 1.
 *   - Reset: B0 00 00 (all LEDs off, settings back to power-on values). X-Y layout: B0 00 01.
 *   - X-Y layout: each grid button is note 16 * row + column, row 0 at the TOP, column 0 at the
 *     left; column 8 is the round button at the right end of that row. The top row of round
 *     buttons is CC 104..111, left to right (104 = cursor up).
 *   - Presses: Note On / CC with 127, releases with 0. No velocity or pressure.
 *   - LED colour: the Note On velocity (CC value for the top row) = 16 * green + red + 12, with
 *     red and green 0..3; the 12 sets both buffer "copy" bits so the change shows at once.
 */
import type { GridControlInfo, GridDevice, GridEvent, GridLedUpdate, MidiBytes } from './types';

/** X-Y layout note of grid pad (x from the left, y from the top), or -1. */
export function legacyLaunchpadPadNote(x: number, y: number): number {
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x > 7 || y < 0 || y > 7) return -1;
  return 16 * y + x;
}

/**
 * The colour byte for 7-bit RGB: each of red and green to 4 levels (0..3). There is no blue
 * LED, so blue is added half to red and half to green (blue shows as dim amber rather than off).
 */
export function legacyLaunchpadColour(r: number, g: number, b: number): number {
  const level = (v: number) => (v < 12 ? 0 : v < 50 ? 1 : v < 95 ? 2 : 3);
  const red = level(Math.min(127, r + b / 2));
  const green = level(Math.min(127, g + b / 2));
  return 16 * green + red + 12;
}

interface LegacyControl extends GridControlInfo {
  /** wire number: CC for the top row, note for the right column */
  num: number;
  cc: boolean;
}

const TOP: [string, string][] = [
  ['up', '\u25b2'],
  ['down', '\u25bc'],
  ['left', '\u25c0'],
  ['right', '\u25b6'],
  ['session', 'Session'],
  ['user-1', 'User 1'],
  ['user-2', 'User 2'],
  ['mixer', 'Mixer'],
];

const CONTROLS: LegacyControl[] = [
  ...TOP.map(([id, label], i): LegacyControl => ({ id, label, edge: 'top', index: i, input: true, led: true, num: 104 + i, cc: true })),
  ...Array.from({ length: 8 }, (_, i): LegacyControl => ({
    id: `scene-${i + 1}`,
    label: '\u25b6',
    edge: 'right',
    index: i,
    input: true,
    led: true,
    num: 16 * i + 8,
    cc: false,
  })),
];

/** LED numbers: the note for the grid and right column, 128 + index for the top row (CCs). */
const TOP_LED = 128;
const BY_ID = new Map(CONTROLS.map((c) => [c.id, c]));
const LEDS: number[] = [];
for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) LEDS.push(legacyLaunchpadPadNote(x, y));
for (const c of CONTROLS) LEDS.push(c.cc ? TOP_LED + c.index : c.num);

function parse(bytes: ArrayLike<number>): GridEvent | null {
  if (bytes.length < 3) return null;
  const status = bytes[0] & 0xf0;
  const num = bytes[1];
  const value = bytes[2];
  if (status === 0x90 || status === 0x80) {
    const down = status === 0x90 && value > 0;
    const velocity = down ? 1 : 0;
    const row = num >> 4;
    const col = num & 0x0f;
    if (row > 7 || col > 8) return null;
    if (col === 8) return { type: 'control', id: `scene-${row + 1}`, down, velocity };
    return { type: 'pad', x: col, y: row, down, velocity };
  }
  if (status === 0xb0 && num >= 104 && num <= 111) {
    const down = value > 0;
    return { type: 'control', id: TOP[num - 104][0], down, velocity: down ? 1 : 0 };
  }
  return null;
}

/**
 * "Launchpad", "Launchpad S", "Launchpad Mini" (MK1/MK2), with or without a number prefix on
 * Windows. Every newer Launchpad has a marker in its port name and its own profile.
 */
function matchPort(name: string): boolean {
  const n = name.toLowerCase();
  if (!n.includes('launchpad')) return false;
  return !['pro', 'mk2', 'mk3', 'lpx', 'launchpad x', 'lpmini', 'lppro'].some((m) => n.includes(m));
}

/** The Launchpad / Launchpad S / Launchpad Mini (MK1, MK2) profile. */
export const launchpadLegacy: GridDevice = {
  id: 'novation.launchpad-legacy',
  name: 'Launchpad / Launchpad S / Launchpad Mini',
  columns: 8,
  rows: 8,
  controls: CONTROLS.map(({ num: _num, cc: _cc, ...info }) => info),
  velocitySensitive: false,
  matchPort,
  // reset (all off), then the X-Y layout
  openMessages: (): MidiBytes[] => [
    [0xb0, 0x00, 0x00],
    [0xb0, 0x00, 0x01],
  ],
  closeMessages: (): MidiBytes[] => [[0xb0, 0x00, 0x00]],
  parse,
  padLed: legacyLaunchpadPadNote,
  controlLed: (id: string) => {
    const c = BY_ID.get(id);
    if (!c) return -1;
    return c.cc ? TOP_LED + c.index : c.num;
  },
  leds: LEDS,
  ledMessages: (updates: readonly GridLedUpdate[]): MidiBytes[] =>
    updates.map((u) => {
      const colour = legacyLaunchpadColour(u.r, u.g, u.b);
      return u.led >= TOP_LED ? [0xb0, 104 + (u.led - TOP_LED), colour] : [0x90, u.led & 0x7f, colour];
    }),
};

