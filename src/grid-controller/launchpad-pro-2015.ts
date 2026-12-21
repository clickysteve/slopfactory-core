/**
 * Novation Launchpad Pro, the original 2015 model, driven in its Programmer layout.
 *
 * From the Launchpad Pro Programmer's Reference Guide 1.01 (Novation):
 *   - Three USB port pairs: the first for Ableton Live ("Live"), the second for the Standalone
 *     layouts (Note, Drum, Fader, Programmer), the third for the MIDI jacks. We drive the second.
 *   - SysEx header F0 00 20 29 02 10. Mode selection 21 <mode> (01 = Standalone, the default);
 *     Standalone layout select 2C <layout> (00 Note, 01 Drum, 02 Fader, 03 Programmer).
 *   - Programmer layout (figure 14): grid notes 11..88 (row * 10 + column, row 1 at the bottom);
 *     round buttons as CCs: top row 91..98, left column 80 (top) .. 10, right column 89 .. 19,
 *     bottom row 1..8. The side LED is LED 99. The Setup button sends nothing.
 *   - Labels (figure 4): top Up, Down, Left, Right, Session, Note, Device, User; left Shift,
 *     Click, Undo, Delete, Quantise, Duplicate, Double, Record; bottom Record Arm, Track Select,
 *     Mute, Solo, Volume, Pan, Sends, Stop Clip. The right column has no printed labels.
 *   - Pads are velocity-sensitive with aftertouch (set on the device's setup page).
 *   - RGB LEDs: 0B <LED> <R> <G> <B>, each 0..63, up to 78 LEDs per message. Set all LEDs:
 *     0E <colour> (does not reach the side LED).
 */
import { LAUNCHPAD_PRODUCT, launchpadHeader, launchpadRgb63Messages } from './novation';
import { createLaunchpadProfile, launchpadControlRow, type LaunchpadControl } from './launchpad-programmer';
import type { GridDevice, GridLedUpdate, MidiBytes } from './types';

const PRODUCT = LAUNCHPAD_PRODUCT.pro2015;
/** LEDs per RGB message on the Launchpad Pro (2015). */
export const PRO_2015_MAX_LEDS = 78;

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
      ['device', 'Device'],
      ['user', 'User'],
    ],
    91,
    1,
  ),
  ...launchpadControlRow(
    'left',
    [
      ['shift', 'Shift'],
      ['click', 'Click'],
      ['undo', 'Undo'],
      ['delete', 'Delete'],
      ['quantise', 'Quantise'],
      ['duplicate', 'Duplicate'],
      ['double', 'Double'],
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
    [
      ['record-arm', 'Record Arm'],
      ['track-select', 'Track Select'],
      ['mute', 'Mute'],
      ['solo', 'Solo'],
      ['volume', 'Volume'],
      ['pan', 'Pan'],
      ['sends', 'Sends'],
      ['stop-clip', 'Stop Clip'],
    ],
    1,
    1,
  ),
  { id: 'side-led', label: 'Side LED', edge: 'corner', index: 1, input: false, led: true, num: 99 },
];

const sysex = (...data: number[]): MidiBytes => [...launchpadHeader(PRODUCT), ...data, 0xf7];

/**
 * The Standalone port pair. Expected names (not checked on hardware): macOS and Live show
 * "Launchpad Pro Standalone Port"; Windows lists the second pair as "MIDIIN2 (Launchpad Pro)" /
 * "MIDIOUT2 (Launchpad Pro)". Linux (ALSA) names ports "... MIDI 2". The Pro [MK3] ("LPProMK3")
 * is a different profile.
 */
function matchPort(name: string): boolean {
  const n = name.toLowerCase();
  if (!n.includes('launchpad pro') || n.includes('mk3') || n.includes('lppro')) return false;
  return n.includes('standalone') || /midi(?:in|out)2\b/.test(n) || /midi 2\b/.test(n);
}

/** The Launchpad Pro (2015) profile. */
export const launchpadPro2015: GridDevice = createLaunchpadProfile({
  id: 'novation.launchpad-pro-2015',
  name: 'Launchpad Pro (2015)',
  velocitySensitive: true,
  controls: CONTROLS,
  matchPort,
  // Standalone mode, then the Programmer layout
  openMessages: (): MidiBytes[] => [sysex(0x21, 0x01), sysex(0x2c, 0x03)],
  // every LED off (0E 00 misses the side LED), then back to the Note layout, the first one
  closeMessages: (): MidiBytes[] => [sysex(0x0e, 0x00), sysex(0x0b, 99, 0, 0, 0), sysex(0x2c, 0x00)],
  ledMessages: (updates: readonly GridLedUpdate[]) => launchpadRgb63Messages(PRODUCT, updates, PRO_2015_MAX_LEDS),
});
