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
import type { GridDevice } from './types';
/** X-Y layout note of grid pad (x from the left, y from the top), or -1. */
export declare function legacyLaunchpadPadNote(x: number, y: number): number;
/**
 * The colour byte for 7-bit RGB: each of red and green to 4 levels (0..3). There is no blue
 * LED, so blue is added half to red and half to green (blue shows as dim amber rather than off).
 */
export declare function legacyLaunchpadColour(r: number, g: number, b: number): number;
/** The Launchpad / Launchpad S / Launchpad Mini (MK1, MK2) profile. */
export declare const launchpadLegacy: GridDevice;
