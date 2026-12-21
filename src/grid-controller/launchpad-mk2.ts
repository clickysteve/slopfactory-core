/**
 * Novation Launchpad MK2 (2015, RGB), driven in its Session layout.
 *
 * From the Launchpad MK2 Programmer's Reference Manual 1.03 (Novation):
 *   - SysEx header F0 00 20 29 02 18. Layout select 22 <layout> (00 = Session).
 *   - Session layout, channel 1: the grid is notes 11..88 (row * 10 + column, row 1 at the
 *     bottom) and the round buttons on the right are NOTES 19..89 (top = 89). The top row is
 *     CC 104..111 in every layout (104 = cursor up, 106 = cursor left).
 *   - Presses: Note On / CC with 127, releases with 0. No velocity or pressure.
 *   - RGB LEDs: 0B <LED> <R> <G> <B>, each 0..63, up to 80 LEDs per message; LED numbers are the
 *     Session layout numbers with the top row as 104..111. Set all LEDs: 0E <colour>.
 *   - Labels: top row cursor up, down, left, right (the manual's examples), then Session,
 *     User 1, User 2, Mixer (named as buttons in the bootloader section; CC 111 is Mixer). The right column is the scene launch
 *     buttons; their printed labels are not given in the manual.
 */
import { LAUNCHPAD_PRODUCT, launchpadHeader, launchpadRgb63Messages } from './novation';
import { createLaunchpadProfile, launchpadControlRow, type LaunchpadControl } from './launchpad-programmer';
import type { GridDevice, GridLedUpdate, MidiBytes } from './types';

const PRODUCT = LAUNCHPAD_PRODUCT.mk2;
/** LEDs per RGB message on the Launchpad MK2. */
export const MK2_MAX_LEDS = 80;

const CONTROLS: LaunchpadControl[] = [
  ...launchpadControlRow(
    'top',
    [
      ['up', '\u25b2'],
      ['down', '\u25bc'],
      ['left', '\u25c0'],
      ['right', '\u25b6'],
      ['session', 'Session'],
      ['user-1', 'User 1'],
      ['user-2', 'User 2'],
      ['mixer', 'Mixer'],
    ],
    104,
    1,
  ),
  ...launchpadControlRow(
    'right',
    Array.from({ length: 8 }, (_, i) => [`scene-${i + 1}`, '\u25b6'] as const),
    89,
    -10,
    { kind: 'note' },
  ),
];

const sysex = (...data: number[]): MidiBytes => [...launchpadHeader(PRODUCT), ...data, 0xf7];

/** "Launchpad MK2" (one port pair; Windows may number several units "2- Launchpad MK2"). */
function matchPort(name: string): boolean {
  const n = name.toLowerCase();
  return n.includes('launchpad mk2') && !n.includes('mini');
}

/** The Launchpad MK2 profile. */
export const launchpadMk2: GridDevice = createLaunchpadProfile({
  id: 'novation.launchpad-mk2',
  name: 'Launchpad MK2',
  velocitySensitive: false,
  controls: CONTROLS,
  matchPort,
  openMessages: (): MidiBytes[] => [sysex(0x22, 0x00)],
  closeMessages: (): MidiBytes[] => [sysex(0x0e, 0x00)],
  ledMessages: (updates: readonly GridLedUpdate[]) => launchpadRgb63Messages(PRODUCT, updates, MK2_MAX_LEDS),
});
