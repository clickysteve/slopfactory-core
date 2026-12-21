/**
 * Roger Linn Design LinnStrument 128 and 200, driven in User Firmware Mode.
 *
 * From `user_firmware_mode.md` and `midi.md` in the LinnStrument firmware repository
 * (rogerlinndesign/linnstrument-firmware, Apache-2.0):
 *   - One port pair, "LinnStrument MIDI". An NRPN is six CCs on one channel: 99 (number MSB),
 *     98 (number LSB), 6 (value MSB), 38 (value LSB), then 101 127 and 100 127 (null RPN, so a
 *     later CC 6 or 38 is not taken as more data).
 *   - NRPN 245 = 1 (any channel) enters User Firmware Mode, 245 = 0 leaves it. Entering turns
 *     every light off and resets every per-row setting; leaving clears the light layer. The mode
 *     is lost on power-down, and the player can leave it from Global Settings (OS Update, held).
 *     Every mode change is announced as NRPN 245 on channel 9.
 *   - Rows are MIDI channels 1..8, bottom to top; columns are note numbers. Column 0 is the
 *     control switch column; playing columns are 1..25 (LinnStrument 200) or 1..16 (128).
 *   - A press is Note On (row's channel, column, strike velocity); a release is Note Off with a
 *     release velocity. The Global Settings cell (column 0, bottom row) opens its panel instead
 *     of reporting, and while that panel is open nothing is reported and lights are hidden.
 *   - Per row, on the row's channel: CC 9 slide, CC 10 X, CC 11 Y, CC 12 Z (1 on, 0 off).
 *     Z is polyphonic pressure. X is 14-bit, LSB on CC 32 + column then MSB on CC 0 + column
 *     (0 at the left edge of the playing surface, about 171 per cell). Y is CC 64 + column,
 *     0..127 bottom to top. Column 6's X uses CC 6 and 38: they are NRPN data only right after
 *     CC 99 and 98 on that channel.
 *   - Lights: CC 20 column, CC 21 row (0 = bottom), CC 22 colour: 1 red, 2 yellow, 3 green,
 *     4 cyan, 5 blue, 6 magenta, 8 white, 9 orange, 10 lime, 11 pink; 0, 7 and 12+ are off.
 *   - Firmware 2.4.0 adds read-only NRPNs, answered on the query's channel: NRPN 299 with value
 *     272 replies with NRPN 272 = the model (128 or 200). Older firmware does not answer.
 *   - Switch column rows (firmware names): 0 Global Settings, 1 Split, 2 Switch 2, 3 Switch 1,
 *     4 Octave, 5 Volume, 6 Preset, 7 Per-Split Settings.
 */
import type { GridDevice, MidiBytes } from './types';
/** One NRPN as six CC messages on `channel` (0..15). */
export declare function linnstrumentNrpn(channel: number, param: number, value: number): MidiBytes[];
/** The light colours, by CC 22 value. */
export declare const LINNSTRUMENT_COLOURS: readonly {
    value: number;
    name: string;
    r: number;
    g: number;
    b: number;
}[];
/**
 * The nearest light colour (CC 22 value) for a 7-bit RGB colour, or 7 (off) when it is dark.
 * Brightness cannot be set per cell, so only the hue counts above the darkness threshold.
 */
export declare function linnstrumentColour(r: number, g: number, b: number): number;
export interface LinnStrumentOptions {
    /** 128 (16 playing columns), 200 (25), or 'auto': ask the instrument (firmware 2.4.0+) and fall back to 200. Default 'auto'. */
    model?: 128 | 200 | 'auto';
    /** report pressure (Z) as `pressure` events (default true) */
    pressure?: boolean;
    /** report the left-right position (X) as `position` events (default false) */
    x?: boolean;
    /** report the position within the cell's height (Y) as `position` events (default false) */
    y?: boolean;
    /**
     * slide mode: a finger sliding along a row hands over from cell to cell (a press on the new
     * cell, then a release of the old one) instead of the instrument's own touch tracking (default false)
     */
    slide?: boolean;
    /** how long to wait for the model answer with `model: 'auto'` (default 400 ms) */
    identifyTimeoutMs?: number;
}
/** A LinnStrument profile. `linnstrument`, `linnstrument128` and `linnstrument200` are ready-made ones. */
export declare function createLinnStrument(opts?: LinnStrumentOptions): GridDevice;
/** LinnStrument of either size: asks the model (firmware 2.4.0+), else lays out a 200. */
export declare const linnstrument: GridDevice;
/** LinnStrument 128: 16 x 8 playing cells. */
export declare const linnstrument128: GridDevice;
/** LinnStrument 200: 25 x 8 playing cells. */
export declare const linnstrument200: GridDevice;
