/**
 * Messages shared by Novation's 2019-2020 Launchpads (Launchpad Mini [MK3], Launchpad X,
 * Launchpad Pro [MK3]): the SysEx header, the Programmer / Live switch, the LED lighting
 * message and its colour specs, text scrolling and the Universal Device Inquiry.
 *
 * Every byte here is quoted from Novation's programmer's reference manuals (Launchpad Mini [MK3]
 * Programmer's Reference Manual; Launchpad Pro [MK3] Programmer's Reference Guide, 2020-04-15).
 * The only difference between the models in these messages is the product byte in the header
 * and the number of colour specs one LED message may carry. See docs/GRID-CONTROLLERS.md.
 */
import type { MidiBytes } from './types';

/** Novation's SysEx manufacturer id. */
export const NOVATION_ID = [0x00, 0x20, 0x29] as const;

/** Product bytes (the 6th header byte) of the MK3-family Launchpads. */
export const LAUNCHPAD_PRODUCT = {
  miniMk3: 0x0d,
  x: 0x0c,
  proMk3: 0x0e,
} as const;

/** `F0 00 20 29 02 <product>`: the start of every SysEx message, in both directions. */
export function launchpadHeader(product: number): MidiBytes {
  return [0xf0, ...NOVATION_ID, 0x02, product & 0x7f];
}

/** Programmer / Live mode switch: `<header> 0E <mode> F7`, mode 1 = Programmer, 0 = Live. */
export function launchpadProgrammerMode(product: number, programmer: boolean): MidiBytes {
  return [...launchpadHeader(product), 0x0e, programmer ? 1 : 0, 0xf7];
}

/** Readback request for the Programmer / Live mode (`<header> 0E F7`); the reply carries the mode. */
export function launchpadProgrammerModeQuery(product: number): MidiBytes {
  return [...launchpadHeader(product), 0x0e, 0xf7];
}

/**
 * One colour spec of the LED lighting message (command 03). LED numbers are always the
 * Programmer mode numbers, whatever layout is selected.
 */
export type LaunchpadColourSpec = number[];

/** Static colour from the 128-entry palette: lighting type 0. */
export function launchpadPaletteSpec(led: number, colour: number): LaunchpadColourSpec {
  return [0, led & 0x7f, colour & 0x7f];
}

/**
 * Flashing: lighting type 1. Flashes between `colourA` and `colourB` (palette entries) at a 50%
 * duty cycle, one period per beat of incoming MIDI clock (120 BPM, or the last clock, without one).
 */
export function launchpadFlashSpec(led: number, colourB: number, colourA: number): LaunchpadColourSpec {
  return [1, led & 0x7f, colourB & 0x7f, colourA & 0x7f];
}

/** Pulsing between dark and full: lighting type 2, one period per two beats of MIDI clock. */
export function launchpadPulseSpec(led: number, colour: number): LaunchpadColourSpec {
  return [2, led & 0x7f, colour & 0x7f];
}

/** RGB colour: lighting type 3, each channel 0..127. */
export function launchpadRgbSpec(led: number, r: number, g: number, b: number): LaunchpadColourSpec {
  return [3, led & 0x7f, r & 0x7f, g & 0x7f, b & 0x7f];
}

/**
 * LED lighting messages (`<header> 03 <spec> [<spec> ...] F7`), split so that no message carries
 * more than `maxSpecs` colour specs (81 on the Mini [MK3] and X, 106 on the Pro [MK3]).
 */
export function launchpadLedMessages(product: number, specs: readonly LaunchpadColourSpec[], maxSpecs: number): MidiBytes[] {
  const out: MidiBytes[] = [];
  const per = Math.max(1, Math.floor(maxSpecs));
  for (let i = 0; i < specs.length; i += per) {
    const msg = [...launchpadHeader(product), 0x03];
    for (const s of specs.slice(i, i + per)) msg.push(...s);
    msg.push(0xf7);
    out.push(msg);
  }
  return out;
}

export interface LaunchpadTextScrollOptions {
  /** repeat until stopped (default false) */
  loop?: boolean;
  /** pads per second, -64..63; negative scrolls left to right (default 10) */
  speed?: number;
  /** a palette entry (number) or 7-bit RGB (default palette 3, white) */
  colour?: number | { r: number; g: number; b: number };
}

/**
 * Text scrolling (command 07) across the pads and the right-hand buttons; the top row and
 * the logo are not covered, and covered LEDs come back when the scroll ends. Only printable
 * ASCII is sent (other characters become `?`).
 */
export function launchpadTextScroll(product: number, text: string, opts: LaunchpadTextScrollOptions = {}): MidiBytes {
  const speed = Math.max(-64, Math.min(63, Math.round(opts.speed ?? 10)));
  const colour = opts.colour ?? 3;
  const spec = typeof colour === 'number' ? [0, colour & 0x7f] : [1, colour.r & 0x7f, colour.g & 0x7f, colour.b & 0x7f];
  const chars = [...text].map((c) => {
    const code = c.charCodeAt(0);
    return code >= 0x20 && code <= 0x7e ? code : 0x3f;
  });
  return [...launchpadHeader(product), 0x07, opts.loop ? 1 : 0, speed < 0 ? speed + 0x80 : speed, ...spec, ...chars, 0xf7];
}

/** Stops any text scroll (`<header> 07 F7`). */
export function launchpadStopTextScroll(product: number): MidiBytes {
  return [...launchpadHeader(product), 0x07, 0xf7];
}

/** LED brightness, 0..127 (command 08). */
export function launchpadBrightness(product: number, level: number): MidiBytes {
  return [...launchpadHeader(product), 0x08, Math.max(0, Math.min(127, Math.round(level))), 0xf7];
}

/** The Universal Device Inquiry (`F0 7E 7F 06 01 F7`); every MK3 Launchpad answers it. */
export const MIDI_DEVICE_INQUIRY: MidiBytes = [0xf0, 0x7e, 0x7f, 0x06, 0x01, 0xf7];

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
export function parseDeviceInquiryReply(bytes: ArrayLike<number>): DeviceInquiryReply | null {
  const b = Array.from(bytes);
  if (b.length !== 17 || b[0] !== 0xf0 || b[1] !== 0x7e || b[3] !== 0x06 || b[4] !== 0x02 || b[16] !== 0xf7) return null;
  return { manufacturer: b.slice(5, 8), family: b.slice(8, 12), version: b.slice(12, 16).join('') };
}
