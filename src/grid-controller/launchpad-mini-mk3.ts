/**
 * Novation Launchpad Mini [MK3], driven in Programmer mode.
 *
 * From the Launchpad Mini [MK3] Programmer's Reference Manual and User Guide (Novation):
 *   - Two USB MIDI interfaces: "LPMiniMK3 DAW" (first on Windows) for a DAW's Session mode, and
 *     "LPMiniMK3 MIDI" (second on Windows, shown as "MIDIIN2 (LPMiniMK3)" / "MIDIOUT2 (...)")
 *     for Custom modes and Programmer mode. We drive the MIDI interface only.
 *   - SysEx header F0 00 20 29 02 0D. Programmer / Live switch: 0E 01 / 0E 00.
 *   - Programmer mode layout: the 8x8 grid sends notes 11..88 (row*10 + column, row 1 at the
 *     BOTTOM); the top row sends CC 91..98 (Up, Down, Left, Right, Session, Drums, Keys, User);
 *     the right column sends CC 89 (top) .. 19 (bottom), the bottom one labelled Stop Solo Mute;
 *     the logo is LED 99 (no button). Every LED accepts a note or a CC with the same number.
 *   - Presses: Note On (90h) / CC (B0h) on channel 1; releases: Note On with velocity 0 / CC 0.
 *     Note Off (80h) is also accepted as a release.
 *   - The pads are not velocity- or pressure-sensitive (the Mini's feature list names neither,
 *     unlike the Launchpad X and Pro [MK3]); a press is expected to carry velocity 127.
 *   - LED lighting SysEx (command 03): up to 81 colour specs per message (the whole surface).
 * See docs/GRID-CONTROLLERS.md for the full implementation notes and what still needs hardware.
 */
import { LAUNCHPAD_PRODUCT, launchpadLedMessages, launchpadProgrammerMode, launchpadRgbSpec } from './novation';
import type { GridControlInfo, GridDevice, GridEvent, GridLedUpdate, MidiBytes } from './types';

const PRODUCT = LAUNCHPAD_PRODUCT.miniMk3;
/** Colour specs per LED lighting message on the Mini [MK3]. */
export const MINI_MK3_MAX_SPECS = 81;

/** Programmer mode note (= LED number) of grid pad (x from the left, y from the top). */
export function miniMk3PadNote(x: number, y: number): number {
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x > 7 || y < 0 || y > 7) return -1;
  return (8 - y) * 10 + (x + 1);
}

/** Grid position of a Programmer mode note 11..88, or null. */
export function miniMk3PadFromNote(note: number): { x: number; y: number } | null {
  const row = Math.floor(note / 10);
  const col = note % 10;
  if (row < 1 || row > 8 || col < 1 || col > 8) return null;
  return { x: col - 1, y: 8 - row };
}

interface MiniControl extends GridControlInfo {
  /** the CC (and LED) number in Programmer mode */
  cc: number;
}

const TOP_LABELS: [string, string][] = [
  ['up', '▲'],
  ['down', '▼'],
  ['left', '◀'],
  ['right', '▶'],
  ['session', 'Session'],
  ['drums', 'Drums'],
  ['keys', 'Keys'],
  ['user', 'User'],
];

const CONTROLS: MiniControl[] = [
  ...TOP_LABELS.map(([id, label], i): MiniControl => ({ id, label, edge: 'top', index: i, input: true, led: true, cc: 91 + i })),
  ...Array.from({ length: 8 }, (_, i): MiniControl => ({
    id: `scene-${i + 1}`,
    label: i === 7 ? 'Stop Solo Mute' : '▶',
    edge: 'right',
    index: i,
    input: true,
    led: true,
    cc: 89 - i * 10,
  })),
  { id: 'logo', label: 'Logo', edge: 'corner', index: 0, input: false, led: true, cc: 99 },
];

const BY_ID = new Map(CONTROLS.map((c) => [c.id, c]));
const INPUT_BY_CC = new Map(CONTROLS.filter((c) => c.input).map((c) => [c.cc, c.id]));
const LEDS: number[] = [];
for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) LEDS.push(miniMk3PadNote(x, y));
for (const c of CONTROLS) LEDS.push(c.cc);

/**
 * Port names: macOS "LPMiniMK3 MIDI" (In/Out), Windows "MIDIIN2 (LPMiniMK3)" /
 * "MIDIOUT2 (LPMiniMK3)" for the second interface, Linux "Launchpad Mini MK3 LPMiniMK3 MIDI".
 * The DAW interface ("LPMiniMK3 DAW", or plain "LPMiniMK3" on Windows) is never taken: it
 * belongs to a DAW's own script and does not speak Programmer mode.
 */
function matchPort(name: string): boolean {
  const n = name.toLowerCase();
  if (!n.includes('lpminimk3') && !n.includes('launchpad mini mk3')) return false;
  if (n.includes('daw')) return false;
  return n.includes('midi');
}

function parse(bytes: ArrayLike<number>): GridEvent | null {
  if (bytes.length < 3) return null;
  const status = bytes[0] & 0xf0;
  const num = bytes[1];
  const value = bytes[2];
  if (status === 0x90 || status === 0x80) {
    const pos = miniMk3PadFromNote(num);
    if (!pos) return null;
    const down = status === 0x90 && value > 0;
    return { type: 'pad', x: pos.x, y: pos.y, down, velocity: down ? value / 127 : 0 };
  }
  if (status === 0xb0) {
    const id = INPUT_BY_CC.get(num);
    if (!id) return null;
    const down = value > 0;
    return { type: 'control', id, down, velocity: down ? value / 127 : 0 };
  }
  return null;
}

/** The Launchpad Mini [MK3] profile. Pass it to `GridController` in `devices`. */
export const launchpadMiniMk3: GridDevice = {
  id: 'novation.launchpad-mini-mk3',
  name: 'Launchpad Mini MK3',
  columns: 8,
  rows: 8,
  controls: CONTROLS.map(({ cc: _cc, ...info }) => info),
  velocitySensitive: false,
  matchPort,
  openMessages: (): MidiBytes[] => [launchpadProgrammerMode(PRODUCT, true)],
  // all LEDs off first, so the next Programmer mode session starts dark; then Live mode, in
  // which the device draws its own modes again
  closeMessages: (): MidiBytes[] => [
    ...launchpadLedMessages(PRODUCT, LEDS.map((led) => launchpadRgbSpec(led, 0, 0, 0)), MINI_MK3_MAX_SPECS),
    launchpadProgrammerMode(PRODUCT, false),
  ],
  parse,
  padLed: miniMk3PadNote,
  controlLed: (id: string) => {
    const c = BY_ID.get(id);
    return c && c.led ? c.cc : -1;
  },
  leds: LEDS,
  ledMessages: (updates: readonly GridLedUpdate[]): MidiBytes[] =>
    launchpadLedMessages(PRODUCT, updates.map((u) => launchpadRgbSpec(u.led, u.r, u.g, u.b)), MINI_MK3_MAX_SPECS),
};
