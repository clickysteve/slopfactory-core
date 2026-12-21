/**
 * The layout every RGB Launchpad shares once taken over, and a factory that turns a model's
 * description (controls, port names, mode and LED messages) into a `GridDevice`.
 *
 * From Novation's programmer's references (Launchpad Mini [MK3], Launchpad X, Launchpad Pro
 * [MK3], Launchpad Pro 1.01, Launchpad MK2 1.03):
 *   - The 8x8 grid is notes 11..88: row * 10 + column, row 1 at the BOTTOM, column 1 at the left
 *     (Programmer mode / layout; on the MK2, its Session layout). The same number lights the pad.
 *   - Every other button has its own number, sent as a CC (the MK2's right column: as a note).
 *   - Presses arrive as Note On / CC with a value above 0, releases as Note On with velocity 0,
 *     Note Off or CC 0. Pressure-sensitive models (X, Pro [MK3], Pro 2015) send polyphonic
 *     aftertouch (A0h, the pad's note) or channel pressure (D0h), as set up on the device.
 */
import type { GridControlInfo, GridDevice, GridLedUpdate, MidiBytes } from './types';
/** Programmer layout note (= LED number) of grid pad (x from the left, y from the top), or -1. */
export declare function launchpadPadNote(x: number, y: number): number;
/** Grid position of a Programmer layout note 11..88, or null. */
export declare function launchpadPadFromNote(note: number): {
    x: number;
    y: number;
} | null;
/** A control as a Launchpad has it: the neutral info plus its number on the wire. */
export interface LaunchpadControl extends GridControlInfo {
    /** the number it sends and is lit by (CC number, or note number when `kind` is `'note'`) */
    num: number;
    /** how it reports presses (default `'cc'`) */
    kind?: 'cc' | 'note';
}
/**
 * A row of controls along one edge, numbered `first`, `first + step`, ... from index 0.
 * `labels` are `[id, label]` pairs; pass `input: false` for LEDs that are not buttons.
 */
export declare function launchpadControlRow(edge: GridControlInfo['edge'], labels: readonly (readonly [string, string])[], first: number, step: number, extra?: {
    depth?: number;
    kind?: 'cc' | 'note';
}): LaunchpadControl[];
export interface LaunchpadProfileSpec {
    id: string;
    name: string;
    velocitySensitive: boolean;
    controls: readonly LaunchpadControl[];
    matchPort(name: string): boolean;
    openMessages(): MidiBytes[];
    /** given every LED number, the messages that hand the device back */
    closeMessages(leds: readonly number[]): MidiBytes[];
    ledMessages(updates: readonly GridLedUpdate[]): MidiBytes[];
}
/** A `GridDevice` for a Launchpad whose grid is notes 11..88 (see the file comment). */
export declare function createLaunchpadProfile(spec: LaunchpadProfileSpec): GridDevice;
/**
 * Port name check for the MK3 models, whose ports are named `<prefix> MIDI` / `<prefix> DAW`
 * (and `<prefix> DIN` on the Pro [MK3]). On Windows the later interfaces of a device are
 * listed as `MIDIIN2 (<name>)`, `MIDIIN3 (<name>)` and so on.
 */
export declare function mk3PortMatcher(markers: readonly string[], opts: {
    windowsInterface: number;
    reject?: readonly string[];
}): (name: string) => boolean;
