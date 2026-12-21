/**
 * Roger Linn Design LinnStrument 128 and 200, driven in User Firmware Mode.
 *
 * From `user_firmware_mode.md` and `midi.md` in the LinnStrument firmware repository
 * (rogerlinndesign/linnstrument-firmware, Apache-2.0):
 *   - One port pair, "LinnStrument MIDI". An NRPN is six CCs on one channel: 99 (number MSB),
 *     98 (number LSB), 6 (value MSB), 38 (value LSB), then 101 127 and 100 127 (null RPN, so a
 *     later CC 6 or 38 is not taken as more data).
 *   - NRPN 245 = 1 (any channel) enters User Firmware Mode, 245 = 0 leaves it. Entering turns
 *     every light off and resets every per-row setting; leaving clears the light layer. The mode
 *     is lost on power-down, and the player can leave it from Global Settings (OS Update, held).
 *     Every mode change is announced as NRPN 245 on channel 9.
 *   - Rows are MIDI channels 1..8, bottom to top; columns are note numbers. Column 0 is the
 *     control switch column; playing columns are 1..25 (LinnStrument 200) or 1..16 (128).
 *   - A press is Note On (row's channel, column, strike velocity); a release is Note Off with a
 *     release velocity. The Global Settings cell (column 0, bottom row) opens its panel instead
 *     of reporting, and while that panel is open nothing is reported and lights are hidden.
 *   - Per row, on the row's channel: CC 9 slide, CC 10 X, CC 11 Y, CC 12 Z (1 on, 0 off).
 *     Z is polyphonic pressure. X is 14-bit, LSB on CC 32 + column then MSB on CC 0 + column
 *     (0 at the left edge of the playing surface, about 171 per cell). Y is CC 64 + column,
 *     0..127 bottom to top. Column 6's X uses CC 6 and 38: they are NRPN data only right after
 *     CC 99 and 98 on that channel.
 *   - Lights: CC 20 column, CC 21 row (0 = bottom), CC 22 colour: 1 red, 2 yellow, 3 green,
 *     4 cyan, 5 blue, 6 magenta, 8 white, 9 orange, 10 lime, 11 pink; 0, 7 and 12+ are off.
 *   - Firmware 2.4.0 adds read-only NRPNs, answered on the query's channel: NRPN 299 with value
 *     272 replies with NRPN 272 = the model (128 or 200). Older firmware does not answer.
 *   - Switch column rows (firmware names): 0 Global Settings, 1 Split, 2 Switch 2, 3 Switch 1,
 *     4 Octave, 5 Volume, 6 Preset, 7 Per-Split Settings.
 */
import type { GridControlInfo, GridDevice, GridEvent, GridIdentifySession, GridLedUpdate, MidiBytes } from './types';

/** One NRPN as six CC messages on `channel` (0..15). */
export function linnstrumentNrpn(channel: number, param: number, value: number): MidiBytes[] {
  const st = 0xb0 | (channel & 0x0f);
  return [
    [st, 99, (param >> 7) & 0x7f],
    [st, 98, param & 0x7f],
    [st, 6, (value >> 7) & 0x7f],
    [st, 38, value & 0x7f],
    [st, 101, 127],
    [st, 100, 127],
  ];
}

/** The light colours, by CC 22 value. */
export const LINNSTRUMENT_COLOURS: readonly { value: number; name: string; r: number; g: number; b: number }[] = [
  { value: 1, name: 'red', r: 255, g: 0, b: 0 },
  { value: 2, name: 'yellow', r: 255, g: 255, b: 0 },
  { value: 3, name: 'green', r: 0, g: 255, b: 0 },
  { value: 4, name: 'cyan', r: 0, g: 255, b: 255 },
  { value: 5, name: 'blue', r: 0, g: 0, b: 255 },
  { value: 6, name: 'magenta', r: 255, g: 0, b: 255 },
  { value: 8, name: 'white', r: 255, g: 255, b: 255 },
  { value: 9, name: 'orange', r: 255, g: 128, b: 0 },
  { value: 10, name: 'lime', r: 128, g: 255, b: 0 },
  { value: 11, name: 'pink', r: 255, g: 0, b: 128 },
];

/**
 * The nearest light colour (CC 22 value) for a 7-bit RGB colour, or 7 (off) when it is dark.
 * Brightness cannot be set per cell, so only the hue counts above the darkness threshold.
 */
export function linnstrumentColour(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b);
  if (max < 16) return 7;
  // compare shapes: scale both to full brightness
  const n = [r / max, g / max, b / max];
  let best = 7;
  let bestD = Infinity;
  for (const c of LINNSTRUMENT_COLOURS) {
    const m = Math.max(c.r, c.g, c.b);
    const d = (n[0] - c.r / m) ** 2 + (n[1] - c.g / m) ** 2 + (n[2] - c.b / m) ** 2;
    if (d < bestD) {
      bestD = d;
      best = c.value;
    }
  }
  return best;
}

const SWITCHES: [string, string][] = [
  ['global-settings', 'Global Settings'],
  ['split', 'Split'],
  ['switch-2', 'Switch 2'],
  ['switch-1', 'Switch 1'],
  ['octave', 'Octave'],
  ['volume', 'Volume'],
  ['preset', 'Preset'],
  ['per-split', 'Per-Split Settings'],
];

/** X units per cell (the firmware doc: about 171). */
const X_PER_CELL = 171;
/** Rows of the surface. */
const ROWS = 8;
/** LED number of a cell: row * 32 + column (row 0 = bottom, column 0 = switch column). */
const cellLed = (column: number, row: number) => row * 32 + column;

export interface LinnStrumentOptions {
  /** 128 (16 playing columns), 200 (25), or 'auto': ask the instrument (firmware 2.4.0+) and fall back to 200. Default 'auto'. */
  model?: 128 | 200 | 'auto';
  /** report pressure (Z) as `pressure` events (default true) */
  pressure?: boolean;
  /** report the left-right position (X) as `position` events (default false) */
  x?: boolean;
  /** report the position within the cell's height (Y) as `position` events (default false) */
  y?: boolean;
  /**
   * slide mode: a finger sliding along a row hands over from cell to cell (a press on the new
   * cell, then a release of the old one) instead of the instrument's own touch tracking (default false)
   */
  slide?: boolean;
  /** how long to wait for the model answer with `model: 'auto'` (default 400 ms) */
  identifyTimeoutMs?: number;
}

/**
 * Reads NRPNs (CC 99, 98, 6, 38) and RPNs (CC 101, 100, 6, 38) per channel, so that CC 6 and 38
 * count as data entry only inside one of those, and NRPN replies can be read.
 */
class NrpnReader {
  /** 0 idle, 1 number MSB seen, 2 number complete, 3 value MSB seen */
  private readonly stage = new Array<number>(16).fill(0);
  private readonly rpn = new Array<boolean>(16).fill(false);
  private readonly param = new Array<number>(16).fill(0);
  private readonly valueMsb = new Array<number>(16).fill(0);

  reset(): void {
    this.stage.fill(0);
  }

  /** Feeds one CC: `'data'` if it was (N)RPN traffic, a completed NRPN, or null (an ordinary CC). */
  feed(ch: number, cc: number, v: number): 'data' | { param: number; value: number } | null {
    const st = this.stage[ch];
    if (cc === 99 || cc === 101) {
      const isRpn = cc === 101;
      // 101 127 / 100 127 is the null RPN: it ends any selection
      this.stage[ch] = isRpn && v === 127 ? 0 : 1;
      this.rpn[ch] = isRpn;
      this.param[ch] = v << 7;
      return 'data';
    }
    if (cc === 98 || cc === 100) {
      if (st !== 1 || this.rpn[ch] !== (cc === 100)) {
        this.stage[ch] = 0;
        return 'data';
      }
      this.param[ch] |= v;
      this.stage[ch] = this.rpn[ch] && v === 127 ? 0 : 2;
      return 'data';
    }
    if (cc === 6 && st === 2) {
      this.valueMsb[ch] = v;
      this.stage[ch] = 3;
      return 'data';
    }
    if (cc === 38 && st === 3) {
      // only right after a number counts as data entry (the firmware doc's rule for column 6)
      this.stage[ch] = 0;
      if (this.rpn[ch]) return 'data';
      return { param: this.param[ch], value: (this.valueMsb[ch] << 7) | v };
    }
    return null;
  }
}

/** A LinnStrument profile. `linnstrument`, `linnstrument128` and `linnstrument200` are ready-made ones. */
export function createLinnStrument(opts: LinnStrumentOptions = {}): GridDevice {
  const model = opts.model ?? 'auto';
  const columns = model === 128 ? 16 : 25;
  const pressure = opts.pressure ?? true;
  const wantX = opts.x ?? false;
  const wantY = opts.y ?? false;
  const slide = opts.slide ?? false;

  const controls: (GridControlInfo & { row: number })[] = SWITCHES.map(([id, label], row) => ({
    id,
    label,
    edge: 'left',
    index: ROWS - 1 - row,
    // the Global Settings cell opens the settings panel, and its yellow light shows the player
    // where that is, so it is neither a button nor painted by the module
    input: row !== 0,
    led: row !== 0,
    row,
  }));
  const byId = new Map(controls.map((c) => [c.id, c]));
  const leds: number[] = [];
  for (let row = 0; row < ROWS; row++) for (let col = row === 0 ? 1 : 0; col <= columns; col++) leds.push(cellLed(col, row));
  /** the colour value last sent to each cell, for the 'auto' profile's out-of-range guard */
  const shown = new Map<number, number>();
  const resetShown = () => {
    shown.clear();
    shown.set(cellLed(0, 0), 2); // Global Settings: yellow, the firmware's own light
  };
  resetShown();

  const nrpn = new NrpnReader();
  const xLsb = new Array<number>(16 * 32).fill(0);

  const padLed = (x: number, y: number) =>
    Number.isInteger(x) && Number.isInteger(y) && x >= 0 && x < columns && y >= 0 && y < ROWS ? cellLed(x + 1, ROWS - 1 - y) : -1;

  function parse(bytes: ArrayLike<number>): GridEvent | null {
    if (bytes.length < 3) return null;
    const status = bytes[0] & 0xf0;
    const ch = bytes[0] & 0x0f;
    const num = bytes[1];
    const value = bytes[2];
    if (status === 0xb0) {
      const r = nrpn.feed(ch, num, value);
      if (r !== null) return null;
    }
    if (ch >= ROWS) return null; // channel 9: mode announcements
    const row = ch;
    const y = ROWS - 1 - row;
    if (status === 0x90 || status === 0x80) {
      if (num > columns) return null;
      const down = status === 0x90 && value > 0;
      if (num === 0) {
        const c = controls[row];
        if (!c.input) return null;
        return { type: 'control', id: c.id, down, velocity: down ? value / 127 : 0 };
      }
      if (down) return { type: 'pad', x: num - 1, y, down, velocity: value / 127 };
      return status === 0x80
        ? { type: 'pad', x: num - 1, y, down: false, velocity: 0, releaseVelocity: value / 127 }
        : { type: 'pad', x: num - 1, y, down: false, velocity: 0 };
    }
    if (status === 0xa0) {
      if (num < 1 || num > columns) return null;
      return { type: 'pressure', x: num - 1, y, pressure: value / 127 };
    }
    if (status === 0xb0) {
      if (num >= 33 && num <= 32 + columns) {
        xLsb[ch * 32 + (num - 32)] = value;
        return null;
      }
      if (num >= 1 && num <= columns) {
        const raw = (value << 7) | xLsb[ch * 32 + num];
        return { type: 'position', x: num - 1, y, axis: 'x', value: raw / X_PER_CELL - (num - 1), raw };
      }
      if (num >= 65 && num <= 64 + columns) {
        return { type: 'position', x: num - 65, y, axis: 'y', value: value / 127, raw: value };
      }
    }
    return null;
  }

  function openMessages(): MidiBytes[] {
    const out = linnstrumentNrpn(0, 245, 1);
    for (let ch = 0; ch < ROWS; ch++) {
      if (slide) out.push([0xb0 | ch, 9, 1]);
      if (wantX) out.push([0xb0 | ch, 10, 1]);
      if (wantY) out.push([0xb0 | ch, 11, 1]);
      if (pressure) out.push([0xb0 | ch, 12, 1]);
    }
    return out;
  }

  function ledMessages(updates: readonly GridLedUpdate[]): MidiBytes[] {
    const out: MidiBytes[] = [];
    let curCol = -1;
    let curRow = -1;
    const cursor = (col: number, row: number) => {
      if (col !== curCol) out.push([0xb0, 20, col]);
      if (row !== curRow) out.push([0xb0, 21, row]);
      curCol = col;
      curRow = row;
    };
    for (const u of updates) {
      const col = u.led % 32;
      const row = Math.floor(u.led / 32);
      const colour = linnstrumentColour(u.r, u.g, u.b);
      shown.set(u.led, colour);
      if (model === 'auto' && col > 16) {
        // The size is unknown, and a 128 ignores a CC 20 past its 17 columns, keeping the old
        // column. Park the cursor on the switch column first, so on a 128 the colour lands
        // there, then put back that switch cell's own colour.
        cursor(0, row);
        out.push([0xb0, 20, col]);
        curCol = col;
        out.push([0xb0, 22, colour]);
        cursor(0, row);
        out.push([0xb0, 22, shown.get(cellLed(0, row)) ?? 7]);
        continue;
      }
      cursor(col, row);
      out.push([0xb0, 22, colour]);
    }
    return out;
  }

  const device: GridDevice = {
    id: model === 128 ? 'linnstrument.128' : model === 200 ? 'linnstrument.200' : 'linnstrument',
    name: model === 128 ? 'LinnStrument 128' : model === 200 ? 'LinnStrument 200' : 'LinnStrument',
    columns,
    rows: ROWS,
    controls: controls.map(({ row: _row, ...info }) => info),
    velocitySensitive: true,
    matchPort: (name: string) => name.toLowerCase().includes('linnstrument'),
    openMessages,
    // leaving the mode clears the light layer
    closeMessages: () => linnstrumentNrpn(0, 245, 0),
    parse,
    reset: () => {
      nrpn.reset();
      xLsb.fill(0);
      resetShown();
    },
    padLed,
    controlLed: (id: string) => {
      const c = byId.get(id);
      return c && c.led ? cellLed(0, c.row) : -1;
    },
    leds,
    ledMessages,
  };

  if (model === 'auto') {
    device.identify = (): GridIdentifySession => {
      const reader = new NrpnReader();
      return {
        // asked on channel 16, which no row uses; the answer comes back on it
        messages: linnstrumentNrpn(15, 299, 272),
        timeoutMs: opts.identifyTimeoutMs ?? 400,
        reply: (bytes) => {
          if (bytes.length < 3 || (bytes[0] & 0xf0) !== 0xb0) return null;
          const r = reader.feed(bytes[0] & 0x0f, bytes[1], bytes[2]);
          if (r === null || r === 'data' || r.param !== 272) return null;
          if (r.value !== 128 && r.value !== 200) return null;
          return createLinnStrument({ ...opts, model: r.value });
        },
      };
    };
  }
  return device;
}

/** LinnStrument of either size: asks the model (firmware 2.4.0+), else lays out a 200. */
export const linnstrument: GridDevice = createLinnStrument();
/** LinnStrument 128: 16 x 8 playing cells. */
export const linnstrument128: GridDevice = createLinnStrument({ model: 128 });
/** LinnStrument 200: 25 x 8 playing cells. */
export const linnstrument200: GridDevice = createLinnStrument({ model: 200 });
