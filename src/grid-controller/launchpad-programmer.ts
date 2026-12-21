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
import type { GridControlInfo, GridDevice, GridEvent, GridLedUpdate, MidiBytes } from './types';

/** Programmer layout note (= LED number) of grid pad (x from the left, y from the top), or -1. */
export function launchpadPadNote(x: number, y: number): number {
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x > 7 || y < 0 || y > 7) return -1;
  return (8 - y) * 10 + (x + 1);
}

/** Grid position of a Programmer layout note 11..88, or null. */
export function launchpadPadFromNote(note: number): { x: number; y: number } | null {
  const row = Math.floor(note / 10);
  const col = note % 10;
  if (row < 1 || row > 8 || col < 1 || col > 8) return null;
  return { x: col - 1, y: 8 - row };
}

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
export function launchpadControlRow(
  edge: GridControlInfo['edge'],
  labels: readonly (readonly [string, string])[],
  first: number,
  step: number,
  extra: { depth?: number; kind?: 'cc' | 'note' } = {},
): LaunchpadControl[] {
  return labels.map(([id, label], i) => ({
    id,
    label,
    edge,
    index: i,
    ...(extra.depth ? { depth: extra.depth } : {}),
    input: true,
    led: true,
    num: first + i * step,
    ...(extra.kind ? { kind: extra.kind } : {}),
  }));
}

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
export function createLaunchpadProfile(spec: LaunchpadProfileSpec): GridDevice {
  const byId = new Map(spec.controls.map((c) => [c.id, c]));
  const inputCc = new Map<number, string>();
  const inputNote = new Map<number, string>();
  for (const c of spec.controls) {
    if (!c.input) continue;
    (c.kind === 'note' ? inputNote : inputCc).set(c.num, c.id);
  }
  const leds: number[] = [];
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) leds.push(launchpadPadNote(x, y));
  for (const c of spec.controls) if (c.led) leds.push(c.num);

  function parse(bytes: ArrayLike<number>): GridEvent | null {
    if (bytes.length < 2) return null;
    const status = bytes[0] & 0xf0;
    const num = bytes[1];
    if (status === 0xd0) return { type: 'pressure', x: null, y: null, pressure: num / 127 };
    if (bytes.length < 3) return null;
    const value = bytes[2];
    if (status === 0x90 || status === 0x80) {
      const down = status === 0x90 && value > 0;
      const velocity = down ? value / 127 : 0;
      const id = inputNote.get(num);
      if (id) return { type: 'control', id, down, velocity };
      const pos = launchpadPadFromNote(num);
      return pos ? { type: 'pad', x: pos.x, y: pos.y, down, velocity } : null;
    }
    if (status === 0xa0) {
      const pos = launchpadPadFromNote(num);
      return pos ? { type: 'pressure', x: pos.x, y: pos.y, pressure: value / 127 } : null;
    }
    if (status === 0xb0) {
      const id = inputCc.get(num);
      if (!id) return null;
      const down = value > 0;
      return { type: 'control', id, down, velocity: down ? value / 127 : 0 };
    }
    return null;
  }

  return {
    id: spec.id,
    name: spec.name,
    columns: 8,
    rows: 8,
    controls: spec.controls.map(({ num: _num, kind: _kind, ...info }) => info),
    velocitySensitive: spec.velocitySensitive,
    matchPort: spec.matchPort,
    openMessages: spec.openMessages,
    closeMessages: () => spec.closeMessages(leds),
    parse,
    padLed: launchpadPadNote,
    controlLed: (id: string) => {
      const c = byId.get(id);
      return c && c.led ? c.num : -1;
    },
    leds,
    ledMessages: spec.ledMessages,
  };
}

/**
 * Port name check for the MK3 models, whose ports are named `<prefix> MIDI` / `<prefix> DAW`
 * (and `<prefix> DIN` on the Pro [MK3]). On Windows the later interfaces of a device are
 * listed as `MIDIIN2 (<name>)`, `MIDIIN3 (<name>)` and so on.
 */
export function mk3PortMatcher(markers: readonly string[], opts: { windowsInterface: number; reject?: readonly string[] }): (name: string) => boolean {
  return (name: string) => {
    const n = name.toLowerCase();
    if (!markers.some((m) => n.includes(m))) return false;
    if (n.includes('daw') || (opts.reject ?? []).some((r) => n.includes(r))) return false;
    const win = /midi(?:in|out)(\d+)/.exec(n);
    if (win) return Number(win[1]) === opts.windowsInterface;
    return n.includes('midi') || opts.windowsInterface === 1;
  };
}
