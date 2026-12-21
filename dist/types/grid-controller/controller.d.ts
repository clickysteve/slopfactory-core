/**
 * `GridController`: one grid controller on Web MIDI. Finds a supported device, takes it over
 * (for a Launchpad: Programmer mode), turns its MIDI into grid events, keeps the LED state the
 * application asked for and sends only what changed. Survives unplugging: held pads are
 * released, and on reconnection the device is taken over again and every LED redrawn.
 *
 * The application's LED state is kept by grid position and control id, not by device LED
 * number, so it can be set before a device is connected and is redrawn as it was on any
 * supported device.
 */
import { type GridColour, type GridDevice, type GridEvent, type MidiBytes } from './types';
import { type WebMidiAccess } from './webmidi';
/**
 * `idle`: not started, or released while the page is hidden. `searching`: started, no
 * supported device connected. `connected`: a device is taken over. `closed`: `close()` was
 * called; the controller cannot be restarted.
 */
export type GridStatus = 'idle' | 'searching' | 'connected' | 'closed';
export interface GridStatusInfo {
    status: GridStatus;
    /** the connected device's profile, or null */
    device: GridDevice | null;
    /** the connected input port's name, or null */
    portName: string | null;
    /** the last error sending to the device (cleared on connection), or null */
    error: string | null;
}
export interface GridControllerOptions {
    /** from `requestGridMidiAccess()` (or `navigator.requestMIDIAccess({ sysex: true })`) */
    access: WebMidiAccess;
    /** supported device profiles, in order of preference (for example `[launchpadMiniMk3]`) */
    devices: readonly GridDevice[];
    /** take only the device on the input port with this exact name (for several devices) */
    portName?: string;
    /** send LED changes on the next microtask after they are made (default true); else call `flush()` */
    autoFlush?: boolean;
    /**
     * hand the device back when the page is hidden or unloaded (`pagehide`), and take it again on
     * `pageshow` (default true)
     */
    releaseOnPageHide?: boolean;
}
export declare class GridController {
    private readonly access;
    private readonly devices;
    private readonly portName;
    private readonly autoFlush;
    private readonly releaseOnPageHide;
    private state;
    private match;
    private lastError;
    private hidden;
    private started;
    private flushQueued;
    /** desired colours (7-bit, packed) by pad "x,y" and by control id */
    private readonly pads;
    private readonly controls;
    /** what the device shows, by LED number (unknown LEDs are absent) */
    private readonly sent;
    /** held pads ("x,y") and controls (id), with their last event, to release on disconnect */
    private readonly held;
    /** a device found but still being asked which model it is (see `GridDevice.identify`) */
    private identifying;
    private readonly eventListeners;
    private readonly statusListeners;
    private readonly messageListeners;
    constructor(opts: GridControllerOptions);
    /** Start looking for a device (now and on every port change). Returns this. */
    start(): this;
    /** Hand the device back (Live mode), stop listening and forget all listeners. Final. */
    close(): void;
    get status(): GridStatus;
    /** The connected device's profile, or null. */
    get device(): GridDevice | null;
    get info(): GridStatusInfo;
    /**
     * Pad and control presses and releases, and pressure and position from devices that sense
     * them. Returns an unsubscribe function.
     */
    onEvent(fn: (e: GridEvent) => void): () => void;
    /** Status changes (connected, disconnected, ...). Returns an unsubscribe function. */
    onStatus(fn: (s: GridStatusInfo) => void): () => void;
    /** Every raw message from the device, including ones that are not grid events (SysEx replies). */
    onMessage(fn: (bytes: Uint8Array) => void): () => void;
    /** Whether a pad is held down now. */
    isPadDown(x: number, y: number): boolean;
    /** Whether a control is held down now. */
    isControlDown(id: string): boolean;
    /** Light one grid pad (`x` from the left, `y` from the top). `null` = off. */
    setPad(x: number, y: number, colour: GridColour): void;
    /** Light a control outside the grid by id (see the device's `controls`). `null` = off. */
    setControl(id: string, colour: GridColour): void;
    /** Light the grid from rows of colours: `rows[y][x]`, top row first. Missing entries are left as they are. */
    setGrid(rows: readonly (readonly GridColour[])[]): void;
    /** Every grid pad the same colour (controls unchanged). */
    fillPads(colour: GridColour): void;
    /** Everything off: pads and controls. */
    clear(): void;
    /** Send the LED changes made since the last flush (only those). Does nothing when not connected. */
    flush(): void;
    /** Resend every LED (for example after something else drew on the device). */
    redraw(): void;
    /**
     * Send a raw message to the connected device (device-specific extras such as text scrolling).
     * Returns false when no device is connected or sending failed.
     */
    send(bytes: MidiBytes | Uint8Array): boolean;
    private sendTo;
    private size;
    private changed;
    private diff;
    private readonly onStateChange;
    private readonly onPageHide;
    private readonly onPageShow;
    private readonly onMidi;
    private readonly onIdentifyMidi;
    private alive;
    /** Bring the connection in line with the ports: drop a lost device, take a found one. */
    private reconcile;
    private attach;
    private identified;
    private cancelIdentify;
    /** Take the device over: listen, send its open messages, draw every LED. */
    private take;
    /** Stop listening to the device; release anything held. Sends nothing (the device may be gone). */
    private detach;
    /** Hand the device back (if connected) and detach. */
    private release;
    private setStatus;
    private emitStatus;
}
