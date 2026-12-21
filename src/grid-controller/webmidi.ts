/**
 * The small part of Web MIDI that grid controllers use: asking for access (with SysEx), and
 * finding the input/output pair of a supported device. The port types are structural, so the
 * browser's `MIDIAccess` fits them and tests can pass plain objects. Nothing here runs at import.
 */
import type { GridDevice } from './types';

export interface WebMidiPort {
  readonly id: string;
  readonly name: string | null;
  readonly manufacturer?: string | null;
  /** 'connected' | 'disconnected' */
  readonly state: string;
  open?(): Promise<unknown>;
  close?(): Promise<unknown>;
}

export interface WebMidiMessageEvent {
  readonly data: Uint8Array | null;
}

export interface WebMidiInput extends WebMidiPort {
  addEventListener(type: 'midimessage', listener: (event: WebMidiMessageEvent) => void): void;
  removeEventListener(type: 'midimessage', listener: (event: WebMidiMessageEvent) => void): void;
}

export interface WebMidiOutput extends WebMidiPort {
  send(data: number[] | Uint8Array, timestamp?: number): void;
}

export interface WebMidiPortMap<T> {
  forEach(callback: (port: T, key: string) => void): void;
}

/** What `navigator.requestMIDIAccess()` resolves to, reduced to what is used here. */
export interface WebMidiAccess {
  readonly inputs: WebMidiPortMap<WebMidiInput>;
  readonly outputs: WebMidiPortMap<WebMidiOutput>;
  readonly sysexEnabled?: boolean;
  addEventListener(type: 'statechange', listener: (event: unknown) => void): void;
  removeEventListener(type: 'statechange', listener: (event: unknown) => void): void;
}

export type GridMidiErrorCode = 'unsupported' | 'insecure' | 'denied' | 'failed';

/** Why MIDI access could not be had, in terms an application can show. */
export class GridMidiError extends Error {
  readonly code: GridMidiErrorCode;
  constructor(code: GridMidiErrorCode, message: string) {
    super(message);
    this.name = 'GridMidiError';
    this.code = code;
  }
}

interface NavigatorWithMidi {
  requestMIDIAccess?: (options?: { sysex?: boolean; software?: boolean }) => Promise<WebMidiAccess>;
}

export interface RequestMidiOptions {
  /** ask for SysEx (default true; Launchpad Programmer mode and RGB lighting need it) */
  sysex?: boolean;
  /** the object with `requestMIDIAccess` (default `globalThis.navigator`); for tests */
  navigator?: NavigatorWithMidi;
}

/**
 * Asks the browser for MIDI access with SysEx. Must be called from a secure context (https or
 * localhost); browsers show a permission prompt, best triggered by a user gesture (a Connect
 * button). Rejects with a `GridMidiError`:
 *   - `unsupported`: no Web MIDI in this browser (Safari, iOS) or SysEx not supported;
 *   - `insecure`: not a secure context;
 *   - `denied`: the user or a policy refused the permission;
 *   - `failed`: anything else.
 */
export async function requestGridMidiAccess(opts: RequestMidiOptions = {}): Promise<WebMidiAccess> {
  const g = globalThis as { isSecureContext?: boolean; navigator?: NavigatorWithMidi };
  const nav = opts.navigator ?? g.navigator;
  if (!opts.navigator && g.isSecureContext === false) {
    throw new GridMidiError('insecure', 'Web MIDI needs a secure context (https or localhost).');
  }
  if (!nav || typeof nav.requestMIDIAccess !== 'function') {
    throw new GridMidiError('unsupported', 'This browser has no Web MIDI.');
  }
  try {
    return await nav.requestMIDIAccess({ sysex: opts.sysex ?? true });
  } catch (e) {
    const name = (e as { name?: string })?.name;
    if (name === 'SecurityError' || name === 'NotAllowedError') {
      throw new GridMidiError('denied', 'MIDI access (with SysEx) was not allowed.');
    }
    if (name === 'NotSupportedError') throw new GridMidiError('unsupported', 'MIDI access is not supported here.');
    throw new GridMidiError('failed', `MIDI access failed: ${(e as Error)?.message ?? String(e)}`);
  }
}

/** A supported device found on a pair of connected ports. */
export interface GridPortMatch {
  device: GridDevice;
  input: WebMidiInput;
  output: WebMidiOutput;
  /** the input port's name */
  name: string;
}

/** Port name with direction words removed, so an input and its output compare equal. */
export function portPairKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/midi(in|out)(\d*)/g, 'midi$2')
    .replace(/\b(in|out|input|output)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function connected<T extends WebMidiPort>(map: WebMidiPortMap<T>): T[] {
  const out: T[] = [];
  map.forEach((p) => {
    if (p.state !== 'disconnected') out.push(p);
  });
  return out;
}

/**
 * Every supported device on the connected ports, in the order of `devices`, then port order.
 * Inputs and outputs are paired by name (direction words removed), then by order among the
 * remaining ports of that device.
 */
export function findGridPorts(access: WebMidiAccess, devices: readonly GridDevice[]): GridPortMatch[] {
  const inputs = connected(access.inputs);
  const outputs = connected(access.outputs);
  const found: GridPortMatch[] = [];
  for (const device of devices) {
    const ins = inputs.filter((p) => device.matchPort(p.name ?? ''));
    const outs = outputs.filter((p) => device.matchPort(p.name ?? ''));
    const unpaired: WebMidiInput[] = [];
    for (const input of ins) {
      const key = portPairKey(input.name ?? '');
      const i = outs.findIndex((o) => portPairKey(o.name ?? '') === key);
      if (i < 0) {
        unpaired.push(input);
        continue;
      }
      found.push({ device, input, output: outs[i], name: input.name ?? '' });
      outs.splice(i, 1);
    }
    for (const input of unpaired) {
      const output = outs.shift();
      if (output) found.push({ device, input, output, name: input.name ?? '' });
    }
  }
  return found;
}
