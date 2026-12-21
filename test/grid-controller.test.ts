/**
 * Grid controllers: the Launchpad Mini [MK3] protocol checked against the worked examples in
 * Novation's Programmer's Reference Manual (byte for byte), the coordinate mapping, input
 * parsing, LED message generation, port matching, and the controller's connection life cycle
 * (connect, LED diffing, unplug, replug, close) against a fake Web MIDI. No hardware involved:
 * what needs a real device is listed in docs/GRID-CONTROLLERS.md.
 */
import { describe, expect, it } from 'vitest';
import {
  findGridPorts,
  GRID_DEVICES,
  GridController,
  GridMidiError,
  gridRgb,
  gridRgb7,
  LAUNCHPAD_PRODUCT,
  launchpadBrightness,
  launchpadFlashSpec,
  launchpadHeader,
  launchpadLedMessages,
  launchpadMiniMk3,
  launchpadPaletteSpec,
  launchpadProgrammerMode,
  launchpadPulseSpec,
  launchpadRgbSpec,
  launchpadStopTextScroll,
  launchpadTextScroll,
  MIDI_DEVICE_INQUIRY,
  miniMk3PadFromNote,
  miniMk3PadNote,
  parseDeviceInquiryReply,
  portPairKey,
  requestGridMidiAccess,
  type GridEvent,
  type GridStatusInfo,
  type WebMidiAccess,
  type WebMidiMessageEvent,
} from '../src/grid-controller';

const hex = (s: string) => s.split(/\s+/).filter(Boolean).map((h) => parseInt(h.replace(/h$/i, ''), 16));
const MINI = launchpadMiniMk3;
const PROGRAMMER = hex('F0 00 20 29 02 0D 0E 01 F7');
const LIVE = hex('F0 00 20 29 02 0D 0E 00 F7');

// Compile-time: the browser's MIDIAccess fits the structural type the controller takes.
const _domFits = (a: MIDIAccess): WebMidiAccess => a;
void _domFits;

describe('Launchpad Mini [MK3] messages (from the programmer\'s reference manual)', () => {
  it('SysEx header and the Programmer / Live mode switch', () => {
    expect(launchpadHeader(LAUNCHPAD_PRODUCT.miniMk3)).toEqual(hex('F0 00 20 29 02 0D'));
    expect(launchpadProgrammerMode(0x0d, true)).toEqual(PROGRAMMER);
    expect(launchpadProgrammerMode(0x0d, false)).toEqual(LIVE);
    expect(MINI.openMessages()).toEqual([PROGRAMMER]);
  });

  it('the LED lighting SysEx example: static yellow, flashing green, pulsing turquoise', () => {
    const msgs = launchpadLedMessages(0x0d, [launchpadPaletteSpec(11, 13), launchpadFlashSpec(12, 21, 23), launchpadPulseSpec(13, 37)], 81);
    expect(msgs).toEqual([hex('F0 00 20 29 02 0D 03 00 0B 0D 01 0C 15 17 02 0D 25 F7')]);
  });

  it('RGB colour specs (lighting type 3) and the 81-spec limit per message', () => {
    expect(launchpadRgbSpec(11, 127, 0, 64)).toEqual([3, 11, 127, 0, 64]);
    const one = MINI.ledMessages([{ led: 11, r: 127, g: 0, b: 0 }]);
    expect(one).toEqual([hex('F0 00 20 29 02 0D 03 03 0B 7F 00 00 F7')]);
    const all = MINI.leds.map((led) => ({ led, r: 1, g: 2, b: 3 }));
    expect(all).toHaveLength(81);
    expect(MINI.ledMessages(all)).toHaveLength(1);
    const two = MINI.ledMessages([...all, { led: 11, r: 0, g: 0, b: 0 }]);
    expect(two).toHaveLength(2);
    expect((two[0].length - 8) / 5).toBe(81);
    expect(MINI.ledMessages([])).toEqual([]);
  });

  it('the text scrolling example ("Hello World", looping, 7 pads/s, turquoise) and stop', () => {
    expect(launchpadTextScroll(0x0d, 'Hello World', { loop: true, speed: 7, colour: 37 })).toEqual(
      hex('F0 00 20 29 02 0D 07 01 07 00 25 48 65 6C 6C 6F 20 57 6F 72 6C 64 F7'),
    );
    expect(launchpadStopTextScroll(0x0d)).toEqual(hex('F0 00 20 29 02 0D 07 F7'));
    // negative speeds are sent as 128 + speed; RGB colour specs start with 1; non-ASCII becomes '?'
    expect(launchpadTextScroll(0x0d, 'é', { speed: -5, colour: { r: 1, g: 2, b: 3 } })).toEqual([...hex('F0 00 20 29 02 0D 07 00'), 123, 1, 1, 2, 3, 0x3f, 0xf7]);
  });

  it('brightness and the Universal Device Inquiry', () => {
    expect(launchpadBrightness(0x0d, 200)).toEqual(hex('F0 00 20 29 02 0D 08 7F F7'));
    expect(MIDI_DEVICE_INQUIRY).toEqual(hex('F0 7E 7F 06 01 F7'));
    const reply = parseDeviceInquiryReply(hex('F0 7E 00 06 02 00 20 29 13 01 00 00 00 05 03 03 F7'));
    expect(reply).toEqual({ manufacturer: [0, 0x20, 0x29], family: [0x13, 1, 0, 0], version: '0533' });
    expect(parseDeviceInquiryReply(PROGRAMMER)).toBeNull();
  });

  it('close hands the device back: every LED off, then Live mode', () => {
    const msgs = MINI.closeMessages();
    expect(msgs.at(-1)).toEqual(LIVE);
    const specs = msgs.slice(0, -1).flatMap((m) => m.slice(7, -1));
    expect(specs).toHaveLength(81 * 5);
  });
});

describe('Launchpad Mini [MK3] layout', () => {
  it('grid coordinates (x from the left, y from the top) map to Programmer mode notes 11..88', () => {
    expect(miniMk3PadNote(0, 7)).toBe(11); // lower left (the manual's "lower left pad")
    expect(miniMk3PadNote(0, 0)).toBe(81); // upper left
    expect(miniMk3PadNote(7, 7)).toBe(18); // lower right
    expect(miniMk3PadNote(7, 0)).toBe(88);
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) expect(miniMk3PadFromNote(miniMk3PadNote(x, y))).toEqual({ x, y });
    expect(miniMk3PadNote(8, 0)).toBe(-1);
    expect(miniMk3PadNote(-1, 0)).toBe(-1);
    expect(miniMk3PadNote(0.5, 0)).toBe(-1);
    for (const n of [10, 19, 89, 90, 91, 99, 0, 127]) expect(miniMk3PadFromNote(n)).toBeNull();
  });

  it('controls: top row CC 91..98, right column CC 89 (top) .. 19 (bottom), logo LED 99', () => {
    expect(MINI.controls.filter((c) => c.edge === 'top').map((c) => c.id)).toEqual(['up', 'down', 'left', 'right', 'session', 'drums', 'keys', 'user']);
    expect(['up', 'down', 'left', 'right', 'session', 'drums', 'keys', 'user'].map((id) => MINI.controlLed(id))).toEqual([91, 92, 93, 94, 95, 96, 97, 98]);
    expect(Array.from({ length: 8 }, (_, i) => MINI.controlLed(`scene-${i + 1}`))).toEqual([89, 79, 69, 59, 49, 39, 29, 19]);
    expect(MINI.controls.find((c) => c.id === 'scene-8')?.label).toBe('Stop Solo Mute');
    expect(MINI.controlLed('logo')).toBe(99);
    expect(MINI.controls.find((c) => c.id === 'logo')).toMatchObject({ input: false, led: true });
    expect(MINI.controlLed('nope')).toBe(-1);
    expect(new Set(MINI.leds).size).toBe(81);
    expect(MINI.velocitySensitive).toBe(false);
    expect(GRID_DEVICES).toContain(MINI);
  });

  it('parses pads (Note On / velocity 0 / Note Off) and controls (CC)', () => {
    expect(MINI.parse(hex('90 0B 7F'))).toEqual({ type: 'pad', x: 0, y: 7, down: true, velocity: 1 });
    expect(MINI.parse(hex('90 0B 00'))).toEqual({ type: 'pad', x: 0, y: 7, down: false, velocity: 0 });
    expect(MINI.parse(hex('80 58 40'))).toEqual({ type: 'pad', x: 7, y: 0, down: false, velocity: 0 });
    expect(MINI.parse(hex('B0 5B 7F'))).toEqual({ type: 'control', id: 'up', down: true, velocity: 1 });
    expect(MINI.parse(hex('B0 62 00'))).toEqual({ type: 'control', id: 'user', down: false, velocity: 0 });
    expect(MINI.parse(hex('B0 59 7F'))).toMatchObject({ id: 'scene-1', down: true });
    expect(MINI.parse(hex('B0 13 7F'))).toMatchObject({ id: 'scene-8', down: true });
    expect(MINI.parse(new Uint8Array(hex('90 2C 40')))).toMatchObject({ x: 3, y: 4, velocity: 64 / 127 });
    expect(MINI.parse(hex('B0 63 7F'))).toBeNull(); // the logo is not a button
    expect(MINI.parse(hex('90 5B 7F'))).toBeNull(); // 91 is a CC control, not a pad
    expect(MINI.parse(hex('B0 0B 7F'))).toBeNull();
    expect(MINI.parse(hex('E0 00 40'))).toBeNull();
    expect(MINI.parse(PROGRAMMER)).toBeNull();
    expect(MINI.parse([0x90, 11])).toBeNull();
  });

  it('matches only the MIDI interface, never the DAW interface', () => {
    for (const n of ['LPMiniMK3 MIDI', 'LPMiniMK3 MIDI In', 'LPMiniMK3 MIDI Out', 'MIDIIN2 (LPMiniMK3)', 'MIDIOUT2 (LPMiniMK3)', '2- MIDIIN2 (LPMiniMK3)', 'Launchpad Mini MK3 LPMiniMK3 MIDI']) {
      expect(MINI.matchPort(n), n).toBe(true);
    }
    for (const n of ['LPMiniMK3 DAW', 'LPMiniMK3 DAW In', 'LPMiniMK3', 'Launchpad Mini MK3 LPMiniMK3 DAW', 'LPProMK3 MIDI', 'LPX MIDI', 'Launchpad Mini', 'IAC Driver Bus 1', '']) {
      expect(MINI.matchPort(n), n).toBe(false);
    }
  });
});

describe('colours', () => {
  it('reads hex strings and RGB objects; null and junk are off', () => {
    expect(gridRgb('#ff8000')).toEqual({ r: 255, g: 128, b: 0 });
    expect(gridRgb('0f0')).toEqual({ r: 0, g: 255, b: 0 });
    expect(gridRgb({ r: 300, g: -4, b: 12.6 })).toEqual({ r: 255, g: 0, b: 13 });
    expect(gridRgb(null)).toEqual({ r: 0, g: 0, b: 0 });
    expect(gridRgb('red')).toEqual({ r: 0, g: 0, b: 0 });
    expect(gridRgb7('#ffffff')).toEqual({ r: 127, g: 127, b: 127 });
    expect(gridRgb7('#800000')).toEqual({ r: 64, g: 0, b: 0 });
  });
});

// ---- fake Web MIDI -------------------------------------------------------------------------

type Listener = (e: WebMidiMessageEvent) => void;

class FakeInput {
  state = 'connected';
  readonly listeners = new Set<Listener>();
  constructor(readonly id: string, readonly name: string) {}
  async open() {}
  addEventListener(_t: 'midimessage', l: Listener) {
    this.listeners.add(l);
  }
  removeEventListener(_t: 'midimessage', l: Listener) {
    this.listeners.delete(l);
  }
  press(bytes: number[]) {
    for (const l of this.listeners) l({ data: new Uint8Array(bytes) });
  }
}

class FakeOutput {
  state = 'connected';
  sent: number[][] = [];
  fail = false;
  constructor(readonly id: string, readonly name: string) {}
  async open() {}
  send(data: number[] | Uint8Array) {
    if (this.fail) throw new Error('send failed');
    this.sent.push(Array.from(data));
  }
}

class FakeAccess {
  readonly inputs = new Map<string, FakeInput>();
  readonly outputs = new Map<string, FakeOutput>();
  sysexEnabled = true;
  readonly listeners = new Set<(e: unknown) => void>();
  addEventListener(_t: 'statechange', l: (e: unknown) => void) {
    this.listeners.add(l);
  }
  removeEventListener(_t: 'statechange', l: (e: unknown) => void) {
    this.listeners.delete(l);
  }
  plug(base: string, inName: string, outName: string) {
    const i = this.inputs.get(`${base}-in`) ?? new FakeInput(`${base}-in`, inName);
    const o = this.outputs.get(`${base}-out`) ?? new FakeOutput(`${base}-out`, outName);
    i.state = 'connected';
    o.state = 'connected';
    this.inputs.set(i.id, i);
    this.outputs.set(o.id, o);
    this.changed();
    return { input: i, output: o };
  }
  unplug(base: string) {
    // browsers keep a disconnected port in the maps with state 'disconnected'
    this.inputs.get(`${base}-in`)!.state = 'disconnected';
    this.outputs.get(`${base}-out`)!.state = 'disconnected';
    this.changed();
  }
  changed() {
    for (const l of this.listeners) l({});
  }
}

const tick = () => new Promise<void>((r) => queueMicrotask(r));
/** the RGB specs of LED messages, as [led, r, g, b] */
const specsOf = (msgs: number[][]) =>
  msgs
    .filter((m) => m[6] === 0x03)
    .flatMap((m) => {
      const out: number[][] = [];
      for (let i = 7; i + 4 < m.length; i += 5) out.push(m.slice(i + 1, i + 5));
      return out;
    });

function rig(opts: { portName?: string } = {}) {
  const access = new FakeAccess();
  const grid = new GridController({ access, devices: GRID_DEVICES, releaseOnPageHide: false, ...opts });
  const events: GridEvent[] = [];
  const statuses: GridStatusInfo[] = [];
  grid.onEvent((e) => events.push(e));
  grid.onStatus((s) => statuses.push(s));
  return { access, grid, events, statuses };
}

describe('GridController', () => {
  it('searches until a device appears, then takes it over and draws every LED', () => {
    const { access, grid, statuses } = rig();
    access.plug('daw', 'LPMiniMK3 DAW', 'LPMiniMK3 DAW');
    grid.start();
    expect(grid.status).toBe('searching');
    const { output } = access.plug('lp', 'LPMiniMK3 MIDI', 'LPMiniMK3 MIDI');
    expect(grid.status).toBe('connected');
    expect(grid.device).toBe(MINI);
    expect(grid.info.portName).toBe('LPMiniMK3 MIDI');
    expect(statuses.map((s) => s.status)).toEqual(['searching', 'connected']);
    expect(output.sent[0]).toEqual(PROGRAMMER);
    expect(specsOf(output.sent.slice(1))).toHaveLength(81);
    expect(access.outputs.get('daw-out')!.sent).toEqual([]);
  });

  it('sends only LED changes, batched per microtask', async () => {
    const { access, grid } = rig();
    const { output } = access.plug('lp', 'LPMiniMK3 MIDI', 'LPMiniMK3 MIDI');
    grid.start();
    output.sent = [];
    grid.setPad(0, 0, '#ff0000');
    grid.setPad(7, 7, { r: 0, g: 255, b: 0 });
    grid.setControl('logo', '#0000ff');
    expect(output.sent).toEqual([]);
    await tick();
    expect(output.sent).toHaveLength(1);
    expect(specsOf(output.sent).sort((a, b) => a[0] - b[0])).toEqual([
      [18, 0, 127, 0],
      [81, 127, 0, 0],
      [99, 0, 0, 127],
    ]);
    output.sent = [];
    grid.setPad(0, 0, '#ff0000'); // unchanged
    await tick();
    expect(output.sent).toEqual([]);
    grid.setGrid([[null, '#fff']]);
    grid.flush();
    expect(specsOf(output.sent)).toEqual([
      [81, 0, 0, 0],
      [82, 127, 127, 127],
    ]);
    output.sent = [];
    grid.clear();
    grid.flush();
    expect(specsOf(output.sent)).toHaveLength(3); // (7,7), (1,0) and the logo were lit
    grid.fillPads('#020202'); // the dimmest colour that is not off in 7 bits
    grid.flush();
    expect(specsOf(output.sent).length).toBe(3 + 64);
    output.sent = [];
    grid.redraw();
    expect(specsOf(output.sent)).toHaveLength(81);
  });

  it('turns MIDI into grid events and tracks what is held', () => {
    const { access, grid, events } = rig();
    const { input } = access.plug('lp', 'LPMiniMK3 MIDI', 'LPMiniMK3 MIDI');
    grid.start();
    input.press(hex('90 51 7F'));
    expect(events).toEqual([{ type: 'pad', x: 0, y: 0, down: true, velocity: 1 }]);
    expect(grid.isPadDown(0, 0)).toBe(true);
    input.press(hex('B0 5F 7F'));
    expect(grid.isControlDown('session')).toBe(true);
    input.press(hex('90 51 00'));
    input.press(hex('B0 5F 00'));
    expect(events.map((e) => e.down)).toEqual([true, true, false, false]);
    expect(grid.isPadDown(0, 0)).toBe(false);
    // a release with no press is dropped; messages that are not events reach onMessage only
    const raw: number[][] = [];
    grid.onMessage((b) => raw.push(Array.from(b)));
    input.press(hex('90 0B 00'));
    input.press(LIVE);
    expect(events).toHaveLength(4);
    expect(raw).toEqual([hex('90 0B 00'), LIVE]);
  });

  it('on unplug: releases held pads, sends nothing; on replug: takes over again and redraws', async () => {
    const { access, grid, events, statuses } = rig();
    const { input, output } = access.plug('lp', 'LPMiniMK3 MIDI', 'LPMiniMK3 MIDI');
    grid.start();
    grid.setPad(2, 3, '#ffffff');
    await tick();
    input.press(hex('90 2C 7F'));
    output.sent = [];
    access.unplug('lp');
    expect(grid.status).toBe('searching');
    expect(statuses.at(-1)).toMatchObject({ status: 'searching', device: null, portName: null });
    expect(events.at(-1)).toEqual({ type: 'pad', x: 3, y: 4, down: false, velocity: 0 });
    expect(input.listeners.size).toBe(0);
    expect(output.sent).toEqual([]);
    // changes while unplugged are kept, and pads are not reported
    grid.setPad(4, 4, '#ff0000');
    await tick();
    input.press(hex('90 2C 7F'));
    expect(output.sent).toEqual([]);
    access.plug('lp', 'LPMiniMK3 MIDI', 'LPMiniMK3 MIDI');
    expect(grid.status).toBe('connected');
    expect(output.sent[0]).toEqual(PROGRAMMER);
    const specs = specsOf(output.sent.slice(1));
    expect(specs).toHaveLength(81);
    expect(specs).toContainEqual([miniMk3PadNote(2, 3), 127, 127, 127]);
    expect(specs).toContainEqual([miniMk3PadNote(4, 4), 127, 0, 0]);
    expect(input.listeners.size).toBe(1);
  });

  it('LEDs set before any device connects are drawn on connection', () => {
    const { access, grid } = rig();
    grid.start();
    grid.setPad(0, 7, '#00ff00');
    grid.setControl('scene-8', '#ff0000');
    const { output } = access.plug('lp', 'MIDIIN2 (LPMiniMK3)', 'MIDIOUT2 (LPMiniMK3)');
    const specs = specsOf(output.sent);
    expect(specs).toContainEqual([11, 0, 127, 0]);
    expect(specs).toContainEqual([19, 127, 0, 0]);
  });

  it('close hands the device back and stops listening; it cannot restart', () => {
    const { access, grid, statuses } = rig();
    const { input, output } = access.plug('lp', 'LPMiniMK3 MIDI', 'LPMiniMK3 MIDI');
    grid.start();
    output.sent = [];
    grid.close();
    expect(output.sent.at(-1)).toEqual(LIVE);
    expect(specsOf(output.sent)).toHaveLength(81);
    expect(statuses.at(-1)?.status).toBe('closed');
    expect(grid.status).toBe('closed');
    expect(input.listeners.size).toBe(0);
    expect(access.listeners.size).toBe(0);
    grid.start();
    access.changed();
    expect(grid.status).toBe('closed');
    expect(grid.send([0xb0, 0, 0])).toBe(false);
  });

  it('portName picks one device among several; findGridPorts pairs ports by name', () => {
    const access = new FakeAccess();
    access.plug('a', '2- MIDIIN2 (LPMiniMK3)', '2- MIDIOUT2 (LPMiniMK3)');
    access.plug('b', 'MIDIIN2 (LPMiniMK3)', 'MIDIOUT2 (LPMiniMK3)');
    access.plug('c', 'LPMiniMK3', 'LPMiniMK3'); // the DAW interface on Windows
    const found = findGridPorts(access, GRID_DEVICES);
    expect(found.map((m) => [m.input.id, m.output.id])).toEqual([
      ['a-in', 'a-out'],
      ['b-in', 'b-out'],
    ]);
    expect(portPairKey('MIDIOUT2 (LPMiniMK3)')).toBe(portPairKey('MIDIIN2 (LPMiniMK3)'));
    expect(portPairKey('LPMiniMK3 MIDI Out')).toBe(portPairKey('LPMiniMK3 MIDI In'));
    const grid = new GridController({ access, devices: GRID_DEVICES, portName: 'MIDIIN2 (LPMiniMK3)', releaseOnPageHide: false }).start();
    expect(grid.info.portName).toBe('MIDIIN2 (LPMiniMK3)');
    expect(access.outputs.get('a-out')!.sent).toEqual([]);
  });

  it('reports send errors in its status', () => {
    const { access, grid } = rig();
    const { output } = access.plug('lp', 'LPMiniMK3 MIDI', 'LPMiniMK3 MIDI');
    grid.start();
    output.fail = true;
    expect(grid.send(PROGRAMMER)).toBe(false);
    expect(grid.info.error).toBe('send failed');
  });

  it('releases the device when the page is hidden and takes it back when shown', () => {
    const target = new EventTarget();
    const g = globalThis as unknown as Record<string, unknown>;
    g.addEventListener = target.addEventListener.bind(target);
    g.removeEventListener = target.removeEventListener.bind(target);
    try {
      const access = new FakeAccess();
      const { output } = access.plug('lp', 'LPMiniMK3 MIDI', 'LPMiniMK3 MIDI');
      const grid = new GridController({ access, devices: GRID_DEVICES }).start();
      output.sent = [];
      target.dispatchEvent(new Event('pagehide'));
      expect(grid.status).toBe('idle');
      expect(output.sent.at(-1)).toEqual(LIVE);
      access.changed();
      expect(grid.status).toBe('idle');
      target.dispatchEvent(new Event('pageshow'));
      expect(grid.status).toBe('connected');
      expect(output.sent.at(-1)?.[6]).toBe(0x03);
      grid.close();
    } finally {
      delete g.addEventListener;
      delete g.removeEventListener;
    }
  });
});

describe('requestGridMidiAccess', () => {
  it('asks for SysEx and maps failures to error codes', async () => {
    let asked: unknown;
    const access = new FakeAccess();
    await expect(requestGridMidiAccess({ navigator: { requestMIDIAccess: async (o) => ((asked = o), access) } })).resolves.toBe(access);
    expect(asked).toEqual({ sysex: true });
    const fail = (name: string) => ({
      requestMIDIAccess: async () => {
        throw Object.assign(new Error(name), { name });
      },
    });
    await expect(requestGridMidiAccess({ navigator: fail('NotAllowedError') })).rejects.toMatchObject({ code: 'denied' });
    await expect(requestGridMidiAccess({ navigator: fail('SecurityError') })).rejects.toMatchObject({ code: 'denied' });
    await expect(requestGridMidiAccess({ navigator: fail('NotSupportedError') })).rejects.toMatchObject({ code: 'unsupported' });
    await expect(requestGridMidiAccess({ navigator: fail('AbortError') })).rejects.toMatchObject({ code: 'failed' });
    await expect(requestGridMidiAccess({ navigator: {} })).rejects.toBeInstanceOf(GridMidiError);
    await expect(requestGridMidiAccess({ navigator: {} })).rejects.toMatchObject({ code: 'unsupported' });
  });
});
