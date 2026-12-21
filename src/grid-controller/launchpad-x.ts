/**
 * Novation Launchpad X, driven in Programmer mode.
 *
 * From the Launchpad X Programmer's Reference Manual and User Guide (Novation):
 *   - Two USB MIDI interfaces: "LPX DAW" (first on Windows) for a DAW's Session mode, and
 *     "LPX MIDI" (second on Windows) for Note, Custom and Programmer modes. We drive LPX MIDI.
 *   - SysEx header F0 00 20 29 02 0C. Programmer / Live switch: 0E 01 / 0E 00.
 *   - Programmer mode layout: the same numbers as the Mini [MK3]: grid notes 11..88, top row
 *     CC 91..98, right column CC 89 (top) .. 19 (bottom), logo LED 99.
 *   - Top row (user guide): the four arrows, Session, Note, Custom, Capture MIDI. Right column
 *     (Scene Launch, with Mixer subtext top to bottom): Volume, Pan, Send A, Send B, Stop Clip,
 *     Mute, Solo, Record Arm.
 *   - Pads are velocity-sensitive and send aftertouch: polyphonic (A0h) or channel pressure
 *     (D0h), or none, as chosen on the device (Setup > AFT, or SysEx 0B). We do not change it.
 *   - LED lighting SysEx (command 03): up to 81 colour specs per message.
 */
import { LAUNCHPAD_PRODUCT, launchpadLedMessages, launchpadProgrammerMode, launchpadRgbSpec } from './novation';
import { createLaunchpadProfile, launchpadControlRow, mk3PortMatcher, type LaunchpadControl } from './launchpad-programmer';
import type { GridDevice, GridLedUpdate, MidiBytes } from './types';

const PRODUCT = LAUNCHPAD_PRODUCT.x;
/** Colour specs per LED lighting message on the Launchpad X. */
export const X_MAX_SPECS = 81;

const CONTROLS: LaunchpadControl[] = [
  ...launchpadControlRow(
    'top',
    [
      ['up', '\u25b2'],
      ['down', '\u25bc'],
      ['left', '\u25c0'],
      ['right', '\u25b6'],
      ['session', 'Session'],
      ['note', 'Note'],
      ['custom', 'Custom'],
      ['capture-midi', 'Capture MIDI'],
    ],
    91,
    1,
  ),
  ...launchpadControlRow(
    'right',
    [
      ['volume', 'Volume'],
      ['pan', 'Pan'],
      ['send-a', 'Send A'],
      ['send-b', 'Send B'],
      ['stop-clip', 'Stop Clip'],
      ['mute', 'Mute'],
      ['solo', 'Solo'],
      ['record-arm', 'Record Arm'],
    ],
    89,
    -10,
  ),
  { id: 'logo', label: 'Logo', edge: 'corner', index: 1, input: false, led: true, num: 99 },
];

const ledMessages = (updates: readonly GridLedUpdate[]): MidiBytes[] =>
  launchpadLedMessages(PRODUCT, updates.map((u) => launchpadRgbSpec(u.led, u.r, u.g, u.b)), X_MAX_SPECS);

/** The Launchpad X profile. */
export const launchpadX: GridDevice = createLaunchpadProfile({
  id: 'novation.launchpad-x',
  name: 'Launchpad X',
  velocitySensitive: true,
  controls: CONTROLS,
  // "LPX MIDI"; Windows: "MIDIIN2 (LPX MIDI)"; Linux "Launchpad X LPX MIDI"
  matchPort: mk3PortMatcher(['lpx', 'launchpad x'], { windowsInterface: 2 }),
  openMessages: (): MidiBytes[] => [launchpadProgrammerMode(PRODUCT, true)],
  closeMessages: (leds) => [...ledMessages(leds.map((led) => ({ led, r: 0, g: 0, b: 0 }))), launchpadProgrammerMode(PRODUCT, false)],
  ledMessages,
});
