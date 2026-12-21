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
export declare class GridMidiError extends Error {
    readonly code: GridMidiErrorCode;
    constructor(code: GridMidiErrorCode, message: string);
}
interface NavigatorWithMidi {
    requestMIDIAccess?: (options?: {
        sysex?: boolean;
        software?: boolean;
    }) => Promise<WebMidiAccess>;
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
export declare function requestGridMidiAccess(opts?: RequestMidiOptions): Promise<WebMidiAccess>;
/** A supported device found on a pair of connected ports. */
export interface GridPortMatch {
    device: GridDevice;
    input: WebMidiInput;
    output: WebMidiOutput;
    /** the input port's name */
    name: string;
}
/** Port name with direction words removed, so an input and its output compare equal. */
export declare function portPairKey(name: string): string;
/**
 * Every supported device on the connected ports, in the order of `devices`, then port order.
 * Inputs and outputs are paired by name (direction words removed), then by order among the
 * remaining ports of that device.
 */
export declare function findGridPorts(access: WebMidiAccess, devices: readonly GridDevice[]): GridPortMatch[];
export {};
