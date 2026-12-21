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
import {
  gridRgb7,
  type GridColour,
  type GridControlEvent,
  type GridDevice,
  type GridEvent,
  type GridIdentifySession,
  type GridLedUpdate,
  type GridPadEvent,
  type MidiBytes,
} from './types';
import { findGridPorts, type GridPortMatch, type WebMidiAccess, type WebMidiInput, type WebMidiMessageEvent, type WebMidiOutput } from './webmidi';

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

type Packed = number;
const pack = (r: number, g: number, b: number): Packed => (r << 14) | (g << 7) | b;

export class GridController {
  private readonly access: WebMidiAccess;
  private readonly devices: readonly GridDevice[];
  private readonly portName: string | undefined;
  private readonly autoFlush: boolean;
  private readonly releaseOnPageHide: boolean;

  private state: GridStatus = 'idle';
  private match: GridPortMatch | null = null;
  private lastError: string | null = null;
  private hidden = false;
  private started = false;
  private flushQueued = false;

  /** desired colours (7-bit, packed) by pad "x,y" and by control id */
  private readonly pads = new Map<string, Packed>();
  private readonly controls = new Map<string, Packed>();
  /** what the device shows, by LED number (unknown LEDs are absent) */
  private readonly sent = new Map<number, Packed>();
  /** held pads ("x,y") and controls (id), with their last event, to release on disconnect */
  private readonly held = new Map<string, GridPadEvent | GridControlEvent>();
  /** a device found but still being asked which model it is (see `GridDevice.identify`) */
  private identifying: { m: GridPortMatch; session: GridIdentifySession; timer: ReturnType<typeof setTimeout> } | null = null;

  private readonly eventListeners = new Set<(e: GridEvent) => void>();
  private readonly statusListeners = new Set<(s: GridStatusInfo) => void>();
  private readonly messageListeners = new Set<(bytes: Uint8Array) => void>();

  constructor(opts: GridControllerOptions) {
    this.access = opts.access;
    this.devices = opts.devices;
    this.portName = opts.portName;
    this.autoFlush = opts.autoFlush ?? true;
    this.releaseOnPageHide = opts.releaseOnPageHide ?? true;
  }

  /** Start looking for a device (now and on every port change). Returns this. */
  start(): this {
    if (this.started || this.state === 'closed') return this;
    this.started = true;
    this.access.addEventListener('statechange', this.onStateChange);
    const g = globalThis as { addEventListener?: (t: string, f: (e: unknown) => void) => void };
    if (this.releaseOnPageHide && typeof g.addEventListener === 'function') {
      g.addEventListener('pagehide', this.onPageHide);
      g.addEventListener('pageshow', this.onPageShow);
    }
    this.setStatus('searching');
    this.reconcile();
    return this;
  }

  /** Hand the device back (Live mode), stop listening and forget all listeners. Final. */
  close(): void {
    if (this.state === 'closed') return;
    this.release();
    this.access.removeEventListener('statechange', this.onStateChange);
    const g = globalThis as { removeEventListener?: (t: string, f: (e: unknown) => void) => void };
    if (typeof g.removeEventListener === 'function') {
      g.removeEventListener('pagehide', this.onPageHide);
      g.removeEventListener('pageshow', this.onPageShow);
    }
    this.setStatus('closed');
    this.eventListeners.clear();
    this.statusListeners.clear();
    this.messageListeners.clear();
  }

  get status(): GridStatus {
    return this.state;
  }

  /** The connected device's profile, or null. */
  get device(): GridDevice | null {
    return this.match?.device ?? null;
  }

  get info(): GridStatusInfo {
    return { status: this.state, device: this.device, portName: this.match?.name ?? null, error: this.lastError };
  }

  /**
   * Pad and control presses and releases, and pressure and position from devices that sense
   * them. Returns an unsubscribe function.
   */
  onEvent(fn: (e: GridEvent) => void): () => void {
    this.eventListeners.add(fn);
    return () => this.eventListeners.delete(fn);
  }

  /** Status changes (connected, disconnected, ...). Returns an unsubscribe function. */
  onStatus(fn: (s: GridStatusInfo) => void): () => void {
    this.statusListeners.add(fn);
    return () => this.statusListeners.delete(fn);
  }

  /** Every raw message from the device, including ones that are not grid events (SysEx replies). */
  onMessage(fn: (bytes: Uint8Array) => void): () => void {
    this.messageListeners.add(fn);
    return () => this.messageListeners.delete(fn);
  }

  /** Whether a pad is held down now. */
  isPadDown(x: number, y: number): boolean {
    return this.held.has(`${x},${y}`);
  }

  /** Whether a control is held down now. */
  isControlDown(id: string): boolean {
    return this.held.has(`#${id}`);
  }

  // ---- LEDs -------------------------------------------------------------------------------

  /** Light one grid pad (`x` from the left, `y` from the top). `null` = off. */
  setPad(x: number, y: number, colour: GridColour): void {
    const c = gridRgb7(colour);
    this.pads.set(`${x},${y}`, pack(c.r, c.g, c.b));
    this.changed();
  }

  /** Light a control outside the grid by id (see the device's `controls`). `null` = off. */
  setControl(id: string, colour: GridColour): void {
    const c = gridRgb7(colour);
    this.controls.set(id, pack(c.r, c.g, c.b));
    this.changed();
  }

  /** Light the grid from rows of colours: `rows[y][x]`, top row first. Missing entries are left as they are. */
  setGrid(rows: readonly (readonly GridColour[])[]): void {
    rows.forEach((row, y) => row.forEach((c, x) => this.setPad(x, y, c)));
  }

  /** Every grid pad the same colour (controls unchanged). */
  fillPads(colour: GridColour): void {
    const { columns, rows } = this.size();
    for (let y = 0; y < rows; y++) for (let x = 0; x < columns; x++) this.setPad(x, y, colour);
  }

  /** Everything off: pads and controls. */
  clear(): void {
    this.pads.clear();
    this.controls.clear();
    this.changed();
  }

  /** Send the LED changes made since the last flush (only those). Does nothing when not connected. */
  flush(): void {
    this.flushQueued = false;
    const m = this.match;
    if (!m) return;
    const updates = this.diff(m.device);
    if (updates.length === 0) return;
    for (const msg of m.device.ledMessages(updates)) this.send(msg);
  }

  /** Resend every LED (for example after something else drew on the device). */
  redraw(): void {
    this.sent.clear();
    this.flush();
  }

  /**
   * Send a raw message to the connected device (device-specific extras such as text scrolling).
   * Returns false when no device is connected or sending failed.
   */
  send(bytes: MidiBytes | Uint8Array): boolean {
    const out = this.match?.output;
    if (!out) return false;
    return this.sendTo(out, bytes);
  }

  // ---- internals --------------------------------------------------------------------------

  private sendTo(out: WebMidiOutput, bytes: MidiBytes | Uint8Array): boolean {
    try {
      out.send(bytes instanceof Uint8Array ? bytes : Array.from(bytes));
      return true;
    } catch (e) {
      const msg = (e as Error)?.message ?? String(e);
      if (msg !== this.lastError) {
        this.lastError = msg;
        this.emitStatus();
      }
      return false;
    }
  }

  private size(): { columns: number; rows: number } {
    const d = this.device;
    if (d) return { columns: d.columns, rows: d.rows };
    return {
      columns: Math.max(0, ...this.devices.map((x) => x.columns)),
      rows: Math.max(0, ...this.devices.map((x) => x.rows)),
    };
  }

  private changed(): void {
    if (!this.autoFlush || this.flushQueued || !this.match) return;
    this.flushQueued = true;
    queueMicrotask(() => {
      if (this.flushQueued) this.flush();
    });
  }

  private diff(device: GridDevice): GridLedUpdate[] {
    const want = new Map<number, Packed>();
    for (let y = 0; y < device.rows; y++) {
      for (let x = 0; x < device.columns; x++) want.set(device.padLed(x, y), this.pads.get(`${x},${y}`) ?? 0);
    }
    for (const c of device.controls) {
      if (!c.led) continue;
      want.set(device.controlLed(c.id), this.controls.get(c.id) ?? 0);
    }
    const updates: GridLedUpdate[] = [];
    for (const led of device.leds) {
      const v = want.get(led) ?? 0;
      if (this.sent.get(led) === v) continue;
      this.sent.set(led, v);
      updates.push({ led, r: (v >> 14) & 0x7f, g: (v >> 7) & 0x7f, b: v & 0x7f });
    }
    return updates;
  }

  private readonly onStateChange = (): void => this.reconcile();

  private readonly onPageHide = (): void => {
    if (this.state === 'closed') return;
    this.hidden = true;
    this.release();
    this.setStatus('idle');
  };

  private readonly onPageShow = (): void => {
    if (this.state === 'closed' || !this.hidden) return;
    this.hidden = false;
    this.setStatus('searching');
    this.reconcile();
  };

  private readonly onMidi = (event: WebMidiMessageEvent): void => {
    const data = event.data;
    if (!data || !this.match) return;
    for (const fn of this.messageListeners) fn(data);
    const e = this.match.device.parse(data);
    if (!e) return;
    if (e.type === 'pressure' || e.type === 'position') {
      for (const fn of this.eventListeners) fn(e);
      return;
    }
    const key = e.type === 'pad' ? `${e.x},${e.y}` : `#${e.id}`;
    if (e.down) this.held.set(key, e);
    else if (!this.held.delete(key)) return; // a release with no press (for example after a reconnect)
    for (const fn of this.eventListeners) fn(e);
  };

  private readonly onIdentifyMidi = (event: WebMidiMessageEvent): void => {
    const id = this.identifying;
    if (!id || !event.data) return;
    for (const fn of this.messageListeners) fn(event.data);
    const device = id.session.reply(event.data);
    if (device) this.identified(device);
  };

  private alive(m: GridPortMatch | null = this.match): boolean {
    if (!m) return false;
    let input: WebMidiInput | undefined;
    let output: WebMidiOutput | undefined;
    this.access.inputs.forEach((p) => {
      if (p.id === m.input.id) input = p;
    });
    this.access.outputs.forEach((p) => {
      if (p.id === m.output.id) output = p;
    });
    return !!input && !!output && input.state !== 'disconnected' && output.state !== 'disconnected';
  }

  /** Bring the connection in line with the ports: drop a lost device, take a found one. */
  private reconcile(): void {
    if (this.state === 'closed' || this.hidden || !this.started) return;
    if (this.identifying) {
      if (this.alive(this.identifying.m)) return;
      this.cancelIdentify();
    }
    if (this.match) {
      if (this.alive()) return;
      this.detach();
      this.setStatus('searching');
    }
    const found = findGridPorts(this.access, this.devices).filter((m) => this.portName === undefined || m.name === this.portName);
    if (found.length > 0) this.attach(found[0]);
  }

  private attach(m: GridPortMatch): void {
    this.lastError = null;
    // opening is implicit on first use too; ask explicitly so a refusal shows up early
    m.input.open?.().catch(() => undefined);
    m.output.open?.().catch(() => undefined);
    const session = m.device.identify?.();
    if (!session) {
      this.take(m);
      return;
    }
    // ask which model this is first; keep the matched profile if no answer comes in time
    this.identifying = { m, session, timer: setTimeout(() => this.identified(m.device), session.timeoutMs) };
    m.input.addEventListener('midimessage', this.onIdentifyMidi);
    for (const msg of session.messages) this.sendTo(m.output, msg);
  }

  private identified(device: GridDevice): void {
    const id = this.identifying;
    if (!id) return;
    this.cancelIdentify();
    this.take({ ...id.m, device });
  }

  private cancelIdentify(): void {
    const id = this.identifying;
    if (!id) return;
    clearTimeout(id.timer);
    id.m.input.removeEventListener('midimessage', this.onIdentifyMidi);
    this.identifying = null;
  }

  /** Take the device over: listen, send its open messages, draw every LED. */
  private take(m: GridPortMatch): void {
    this.match = m;
    m.input.addEventListener('midimessage', this.onMidi);
    m.device.reset?.();
    for (const msg of m.device.openMessages()) this.send(msg);
    this.sent.clear();
    this.flush();
    this.setStatus('connected');
  }

  /** Stop listening to the device; release anything held. Sends nothing (the device may be gone). */
  private detach(): void {
    this.cancelIdentify();
    const m = this.match;
    if (!m) return;
    m.input.removeEventListener('midimessage', this.onMidi);
    this.match = null;
    this.flushQueued = false;
    this.sent.clear();
    const held = [...this.held.values()];
    this.held.clear();
    for (const e of held) {
      const up: GridEvent = { ...e, down: false, velocity: 0 };
      if (up.type === 'pad') delete up.releaseVelocity;
      for (const fn of this.eventListeners) fn(up);
    }
  }

  /** Hand the device back (if connected) and detach. */
  private release(): void {
    this.cancelIdentify();
    const m = this.match;
    if (!m) return;
    if (this.alive()) for (const msg of m.device.closeMessages()) this.send(msg);
    this.detach();
  }

  private setStatus(s: GridStatus): void {
    this.state = s;
    this.emitStatus();
  }

  private emitStatus(): void {
    const info = this.info;
    for (const fn of this.statusListeners) fn(info);
  }
}
