/**
 * The device-neutral side of grid controllers: coordinates, colours, input events and the
 * contract a device profile fulfils. Nothing here knows a MIDI note number; each device
 * profile (for example `launchpadMiniMk3`) translates between these and its own wire format.
 *
 * Coordinates: the main grid is `columns` x `rows` pads, addressed by `{ x, y }` with
 * `x` = column from the LEFT (0..columns-1) and `y` = row from the TOP (0..rows-1), the same
 * way an application draws a grid on screen. Buttons outside the grid are addressed by a
 * control id (`'up'`, `'scene-1'`, `'logo'`, ...) listed in the profile's `controls`.
 */

/** An RGB colour, 0..255 per channel. */
export interface GridRgb {
  r: number;
  g: number;
  b: number;
}

/**
 * A colour for one LED: `'#rrggbb'` or `'#rgb'`, an RGB object (0..255 per channel), or
 * `null` (off). Devices with fewer colour levels quantise.
 */
export type GridColour = string | GridRgb | null;

/** Where a control sits around the grid, so applications can lay out functions generically. */
export type GridEdge = 'top' | 'bottom' | 'left' | 'right' | 'corner';

/** One button or LED outside the main grid. */
export interface GridControlInfo {
  /** stable id used by events and `setControl` (for example `'up'`, `'scene-1'`, `'logo'`) */
  id: string;
  /** the label printed on the hardware */
  label: string;
  edge: GridEdge;
  /** position along its edge: 0 = leftmost (top/bottom edges) or topmost (left/right edges) */
  index: number;
  /** sends press/release events */
  input: boolean;
  /** has an LED that `setControl` can light */
  led: boolean;
}

/** A pad press or release on the main grid. */
export interface GridPadEvent {
  type: 'pad';
  x: number;
  y: number;
  /** true = pressed, false = released */
  down: boolean;
  /** 0..1; 0 on release. Devices without velocity-sensitive pads send 1 on every press. */
  velocity: number;
}

/** A press or release of a control outside the grid. */
export interface GridControlEvent {
  type: 'control';
  id: string;
  down: boolean;
  /** 0..1; 0 on release */
  velocity: number;
}

export type GridEvent = GridPadEvent | GridControlEvent;

/** One raw MIDI message: a short message or a whole SysEx message (F0 .. F7). */
export type MidiBytes = number[];

/** One LED to change, addressed by the device's own LED number, with a 7-bit colour. */
export interface GridLedUpdate {
  led: number;
  r: number;
  g: number;
  b: number;
}

/**
 * A device profile: everything specific to one controller model, as pure functions (bytes in,
 * bytes out; no Web MIDI). The controller (`GridController`) handles ports, connection,
 * LED state and diffing, and asks the profile only for translations and messages.
 */
export interface GridDevice {
  /** stable id, for example `'novation.launchpad-mini-mk3'` */
  readonly id: string;
  /** the product name, for display */
  readonly name: string;
  readonly columns: number;
  readonly rows: number;
  /** buttons and LEDs outside the grid */
  readonly controls: readonly GridControlInfo[];
  /** whether pad presses carry real velocity */
  readonly velocitySensitive: boolean;
  /** true for the Web MIDI port name of this device's port to drive (input or output) */
  matchPort(name: string): boolean;
  /** messages that take the device over (mode switches). SysEx entries need SysEx access. */
  openMessages(): MidiBytes[];
  /** messages that hand the device back (sent on `close()`, never on disconnect) */
  closeMessages(): MidiBytes[];
  /** an incoming message as a grid event, or null if it is not one */
  parse(bytes: ArrayLike<number>): GridEvent | null;
  /** the LED number of a pad, or -1 outside the grid */
  padLed(x: number, y: number): number;
  /** the LED number of a control, or -1 if it has no LED */
  controlLed(id: string): number;
  /** every LED number the device has (for full redraws) */
  readonly leds: readonly number[];
  /** messages that set the given LEDs (any number of updates; split as the device needs) */
  ledMessages(updates: readonly GridLedUpdate[]): MidiBytes[];
}

const HEX = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i;

/** A colour as 0..255 RGB (`null` and unreadable strings are black). */
export function gridRgb(colour: GridColour): GridRgb {
  if (colour === null || colour === undefined) return { r: 0, g: 0, b: 0 };
  if (typeof colour === 'string') {
    const m = HEX.exec(colour.trim());
    if (!m) return { r: 0, g: 0, b: 0 };
    const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1];
    return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16) };
  }
  const ch = (v: number) => (Number.isFinite(v) ? Math.max(0, Math.min(255, Math.round(v))) : 0);
  return { r: ch(colour.r), g: ch(colour.g), b: ch(colour.b) };
}

/** A colour as the 7-bit RGB (0..127 per channel) MIDI devices take. */
export function gridRgb7(colour: GridColour): GridRgb {
  const c = gridRgb(colour);
  const to7 = (v: number) => Math.round((v * 127) / 255);
  return { r: to7(c.r), g: to7(c.g), b: to7(c.b) };
}
