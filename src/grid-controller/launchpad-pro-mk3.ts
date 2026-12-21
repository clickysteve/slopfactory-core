/**
 * Novation Launchpad Pro [MK3], driven in Programmer mode.
 *
 * From the Launchpad Pro [MK3] Programmer's Reference Guide (2020-04-15) and User Guide:
 *   - Three USB MIDI interfaces: "LPProMK3 MIDI" (first on Windows) for Note, Chord, Custom and
 *     Programmer modes; "LPProMK3 DIN" (second) for the MIDI jacks; "LPProMK3 DAW" (third) for a
 *     DAW's Session mode. We drive LPProMK3 MIDI.
 *   - SysEx header F0 00 20 29 02 0E. Programmer / Live switch: 0E 01 / 0E 00. The device always
 *     boots into Live mode.
 *   - Programmer mode layout: grid notes 11..88; top row CC 91..98 with Shift (CC 90) above the
 *     left column; left column CC 80 (top) .. 10 (bottom); right column CC 89 .. 19; two rows
 *     below the grid: CC 101..108 (Track Select, next to the grid) and CC 1..8 below them;
 *     logo LED 99. 106 LEDs in all.
 *   - Labels: top Shift, Left, Right, Session, Note, Chord, Custom, Sequencer, Projects; left
 *     Up, Down, Clear, Duplicate, Quantise, Fixed Length, Play, Record; bottom (lower row)
 *     Record Arm, Mute, Solo, Volume, Pan, Sends, Device, Stop Clip. The right column is the
 *     Scene Launch buttons.
 *   - Pads are velocity-sensitive and send polyphonic or channel aftertouch, as set on the device.
 *   - LED lighting SysEx (command 03): up to 106 colour specs per message (the whole surface).
 */
import { LAUNCHPAD_PRODUCT, launchpadLedMessages, launchpadProgrammerMode, launchpadRgbSpec } from './novation';
import { createLaunchpadProfile, launchpadControlRow, mk3PortMatcher, type LaunchpadControl } from './launchpad-programmer';
import type { GridDevice, GridLedUpdate, MidiBytes } from './types';

const PRODUCT = LAUNCHPAD_PRODUCT.proMk3;
/** Colour specs per LED lighting message on the Launchpad Pro [MK3]. */
export const PRO_MK3_MAX_SPECS = 106;

const CONTROLS: LaunchpadControl[] = [
  { id: 'shift', label: 'Shift', edge: 'corner', index: 0, input: true, led: true, num: 90 },
  ...launchpadControlRow(
    'top',
    [
      ['left', '\u25c0'],
      ['right', '\u25b6'],
      ['session', 'Session'],
      ['note', 'Note'],
      ['chord', 'Chord'],
      ['custom', 'Custom'],
      ['sequencer', 'Sequencer'],
      ['projects', 'Projects'],
    ],
    91,
    1,
  ),
  ...launchpadControlRow(
    'left',
    [
      ['up', '\u25b2'],
      ['down', '\u25bc'],
      ['clear', 'Clear'],
      ['duplicate', 'Duplicate'],
      ['quantise', 'Quantise'],
      ['fixed-length', 'Fixed Length'],
      ['play', 'Play'],
      ['record', 'Record'],
    ],
    80,
    -10,
  ),
  ...launchpadControlRow(
    'right',
    Array.from({ length: 8 }, (_, i) => [`scene-${i + 1}`, '\u25b6'] as const),
    89,
    -10,
  ),
  ...launchpadControlRow(
    'bottom',
    Array.from({ length: 8 }, (_, i) => [`track-${i + 1}`, `Track ${i + 1}`] as const),
    101,
    1,
  ),
  ...launchpadControlRow(
    'bottom',
    [
      ['record-arm', 'Record Arm'],
      ['mute', 'Mute'],
      ['solo', 'Solo'],
      ['volume', 'Volume'],
      ['pan', 'Pan'],
      ['sends', 'Sends'],
      ['device', 'Device'],
      ['stop-clip', 'Stop Clip'],
    ],
    1,
    1,
    { depth: 1 },
  ),
  { id: 'logo', label: 'Logo', edge: 'corner', index: 1, input: false, led: true, num: 99 },
];

const ledMessages = (updates: readonly GridLedUpdate[]): MidiBytes[] =>
  launchpadLedMessages(PRODUCT, updates.map((u) => launchpadRgbSpec(u.led, u.r, u.g, u.b)), PRO_MK3_MAX_SPECS);

/** The Launchpad Pro [MK3] profile. */
export const launchpadProMk3: GridDevice = createLaunchpadProfile({
  id: 'novation.launchpad-pro-mk3',
  name: 'Launchpad Pro MK3',
  velocitySensitive: true,
  controls: CONTROLS,
  // "LPProMK3 MIDI"; on Windows the first interface (the second and third are DIN and DAW)
  matchPort: mk3PortMatcher(['lppromk3', 'launchpad pro mk3'], { windowsInterface: 1, reject: ['din'] }),
  openMessages: (): MidiBytes[] => [launchpadProgrammerMode(PRODUCT, true)],
  closeMessages: (leds) => [...ledMessages(leds.map((led) => ({ led, r: 0, g: 0, b: 0 }))), launchpadProgrammerMode(PRODUCT, false)],
  ledMessages,
});
