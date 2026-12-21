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
import { createLaunchpadProfile, launchpadControlRow, launchpadPadFromNote, launchpadPadNote, mk3PortMatcher, type LaunchpadControl } from './launchpad-programmer';
import type { GridDevice, GridLedUpdate, MidiBytes } from './types';

const PRODUCT = LAUNCHPAD_PRODUCT.miniMk3;
/** Colour specs per LED lighting message on the Mini [MK3]. */
export const MINI_MK3_MAX_SPECS = 81;

/** Programmer mode note (= LED number) of grid pad (x from the left, y from the top). */
export const miniMk3PadNote = launchpadPadNote;

/** Grid position of a Programmer mode note 11..88, or null. */
export const miniMk3PadFromNote = launchpadPadFromNote;

const CONTROLS: LaunchpadControl[] = [
  ...launchpadControlRow(
    'top',
    [
      ['up', '\u25b2'],
      ['down', '\u25bc'],
      ['left', '\u25c0'],
      ['right', '\u25b6'],
      ['session', 'Session'],
      ['drums', 'Drums'],
      ['keys', 'Keys'],
      ['user', 'User'],
    ],
    91,
    1,
  ),
  ...launchpadControlRow(
    'right',
    Array.from({ length: 8 }, (_, i) => [`scene-${i + 1}`, i === 7 ? 'Stop Solo Mute' : '\u25b6'] as const),
    89,
    -10,
  ),
  { id: 'logo', label: 'Logo', edge: 'corner', index: 1, input: false, led: true, num: 99 },
];

/**
 * Port names: macOS "LPMiniMK3 MIDI" (In/Out), Windows "MIDIIN2 (LPMiniMK3)" /
 * "MIDIOUT2 (LPMiniMK3)" for the second interface, Linux "Launchpad Mini MK3 LPMiniMK3 MIDI".
 * The DAW interface ("LPMiniMK3 DAW", or plain "LPMiniMK3" on Windows) is never taken: it
 * belongs to a DAW's own script and does not speak Programmer mode.
 */
const matchPort = mk3PortMatcher(['lpminimk3', 'launchpad mini mk3'], { windowsInterface: 2 });

const ledMessages = (updates: readonly GridLedUpdate[]): MidiBytes[] =>
  launchpadLedMessages(PRODUCT, updates.map((u) => launchpadRgbSpec(u.led, u.r, u.g, u.b)), MINI_MK3_MAX_SPECS);

/** The Launchpad Mini [MK3] profile. Pass it to `GridController` in `devices`. */
export const launchpadMiniMk3: GridDevice = createLaunchpadProfile({
  id: 'novation.launchpad-mini-mk3',
  name: 'Launchpad Mini MK3',
  velocitySensitive: false,
  controls: CONTROLS,
  matchPort,
  openMessages: (): MidiBytes[] => [launchpadProgrammerMode(PRODUCT, true)],
  // all LEDs off first, so the next Programmer mode session starts dark; then Live mode, in
  // which the device draws its own modes again
  closeMessages: (leds) => [...ledMessages(leds.map((led) => ({ led, r: 0, g: 0, b: 0 }))), launchpadProgrammerMode(PRODUCT, false)],
  ledMessages,
});
