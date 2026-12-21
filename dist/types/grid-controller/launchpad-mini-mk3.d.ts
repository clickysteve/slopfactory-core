import type { GridDevice } from './types';
/** Colour specs per LED lighting message on the Mini [MK3]. */
export declare const MINI_MK3_MAX_SPECS = 81;
/** Programmer mode note (= LED number) of grid pad (x from the left, y from the top). */
export declare function miniMk3PadNote(x: number, y: number): number;
/** Grid position of a Programmer mode note 11..88, or null. */
export declare function miniMk3PadFromNote(note: number): {
    x: number;
    y: number;
} | null;
/** The Launchpad Mini [MK3] profile. Pass it to `GridController` in `devices`. */
export declare const launchpadMiniMk3: GridDevice;
