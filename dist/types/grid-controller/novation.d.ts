/**
 * Messages shared by Novation's 2019-2020 Launchpads (Launchpad Mini [MK3], Launchpad X,
 * Launchpad Pro [MK3]): the SysEx header, the Programmer / Live switch, the LED lighting
 * message and its colour specs, text scrolling and the Universal Device Inquiry. Also the RGB
 * message of the 2015 Launchpads (Launchpad Pro and Launchpad MK2), which share the header.
 *
 * Every byte here is quoted from Novation's programmer's reference manuals (Launchpad Mini [MK3]
 * Programmer's Reference Manual; Launchpad X Programmer's Reference Manual; Launchpad Pro [MK3]
 * Programmer's Reference Guide, 2020-04-15; Launchpad Pro Programmer's Reference Guide 1.01;
 * Launchpad MK2 Programmer's Reference Manual 1.03). Between the MK3 models the only differences
 * in these messages are the product byte and the number of colour specs one LED message may
 * carry. See docs/GRID-CONTROLLERS.md.
 */
import type { MidiBytes } from './types';
/** Novation's SysEx manufacturer id. */
export declare const NOVATION_ID: readonly [0, 32, 41];
/** Product bytes (the 6th header byte) of the Launchpads that take SysEx. */
export declare const LAUNCHPAD_PRODUCT: {
    readonly miniMk3: 13;
    readonly x: 12;
    readonly proMk3: 14;
    /** the original Launchpad Pro (2015) */
    readonly pro2015: 16;
    readonly mk2: 24;
};
/** `F0 00 20 29 02 <product>`: the start of every SysEx message, in both directions. */
export declare function launchpadHeader(product: number): MidiBytes;
/** Programmer / Live mode switch: `<header> 0E <mode> F7`, mode 1 = Programmer, 0 = Live. */
export declare function launchpadProgrammerMode(product: number, programmer: boolean): MidiBytes;
/** Readback request for the Programmer / Live mode (`<header> 0E F7`); the reply carries the mode. */
export declare function launchpadProgrammerModeQuery(product: number): MidiBytes;
/**
 * One colour spec of the LED lighting message (command 03). LED numbers are always the
 * Programmer mode numbers, whatever layout is selected.
 */
export type LaunchpadColourSpec = number[];
/** Static colour from the 128-entry palette: lighting type 0. */
export declare function launchpadPaletteSpec(led: number, colour: number): LaunchpadColourSpec;
/**
 * Flashing: lighting type 1. Flashes between `colourA` and `colourB` (palette entries) at a 50%
 * duty cycle, one period per beat of incoming MIDI clock (120 BPM, or the last clock, without one).
 */
export declare function launchpadFlashSpec(led: number, colourB: number, colourA: number): LaunchpadColourSpec;
/** Pulsing between dark and full: lighting type 2, one period per two beats of MIDI clock. */
export declare function launchpadPulseSpec(led: number, colour: number): LaunchpadColourSpec;
/** RGB colour: lighting type 3, each channel 0..127. */
export declare function launchpadRgbSpec(led: number, r: number, g: number, b: number): LaunchpadColourSpec;
/**
 * LED lighting messages (`<header> 03 <spec> [<spec> ...] F7`), split so that no message carries
 * more than `maxSpecs` colour specs (81 on the Mini [MK3] and X, 106 on the Pro [MK3]).
 */
export declare function launchpadLedMessages(product: number, specs: readonly LaunchpadColourSpec[], maxSpecs: number): MidiBytes[];
/**
 * RGB LED messages of the Launchpad Pro (2015) and Launchpad MK2:
 * `<header> 0B <LED> <red> <green> <blue> [...] F7`, each channel 0..63 on the wire. Takes 7-bit
 * (0..127) colours and scales them. Split so that no message carries more than `maxGroups`
 * LEDs (78 on the Pro, 80 on the MK2).
 */
export declare function launchpadRgb63Messages(product: number, updates: readonly {
    led: number;
    r: number;
    g: number;
    b: number;
}[], maxGroups: number): MidiBytes[];
export interface LaunchpadTextScrollOptions {
    /** repeat until stopped (default false) */
    loop?: boolean;
    /** pads per second, -64..63; negative scrolls left to right (default 10) */
    speed?: number;
    /** a palette entry (number) or 7-bit RGB (default palette 3, white) */
    colour?: number | {
        r: number;
        g: number;
        b: number;
    };
}
/**
 * Text scrolling (command 07, MK3 models only) across the pads and the right-hand buttons; the top row and
 * the logo are not covered, and covered LEDs come back when the scroll ends. Only printable
 * ASCII is sent (other characters become `?`).
 */
export declare function launchpadTextScroll(product: number, text: string, opts?: LaunchpadTextScrollOptions): MidiBytes;
/** Stops any text scroll (`<header> 07 F7`). */
export declare function launchpadStopTextScroll(product: number): MidiBytes;
/** LED brightness, 0..127 (command 08). */
export declare function launchpadBrightness(product: number, level: number): MidiBytes;
/** The Universal Device Inquiry (`F0 7E 7F 06 01 F7`); every MK3 Launchpad answers it. */
export declare const MIDI_DEVICE_INQUIRY: MidiBytes;
export interface DeviceInquiryReply {
    /** manufacturer id bytes (`[0x00, 0x20, 0x29]` for Novation) */
    manufacturer: number[];
    /** the four family / model bytes after the manufacturer id */
    family: number[];
    /** the four version bytes, one decimal digit each, joined (for example `'0533'`) */
    version: string;
}
/**
 * Reads a Device Inquiry reply: `F0 7E <id> 06 02 <manufacturer x3> <family x4> <version x4> F7`.
 * Returns null for anything else. The Mini [MK3] manual gives its family bytes as
 * `13 01 00 00` (application) and `13 11 00 00` (bootloader).
 */
export declare function parseDeviceInquiryReply(bytes: ArrayLike<number>): DeviceInquiryReply | null;
