/**
 * Grid controllers: every device profile checked against the worked examples in its vendor's
 * documentation (byte for byte), the coordinate mapping, input parsing, LED message generation,
 * port matching, and the controller's connection life cycle (connect, LED diffing, unplug,
 * replug, close, model identification) against a fake Web MIDI. No hardware involved: what
 * needs a real device is listed in docs/GRID-CONTROLLERS.md.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createLinnStrument,
  findGridPorts,
  GRID_DEVICES,
  GridController,
  GridMidiError,
  gridRgb,
  gridRgb7,
  gridSurfaceLayout,
  LAUNCHPAD_PRODUCT,
  launchpadBrightness,
  launchpadFlashSpec,
  launchpadHeader,
  launchpadLedMessages,
  launchpadLegacy,
  launchpadMiniMk3,
  launchpadMk2,
  launchpadPaletteSpec,
  launchpadPro2015,
  launchpadProgrammerMode,
  launchpadProMk3,
  launchpadPulseSpec,
  launchpadRgbSpec,
  launchpadStopTextScroll,
  launchpadTextScroll,
  launchpadX,
  legacyLaunchpadColour,
  linnstrument,
  linnstrument128,
  linnstrument200,
  linnstrumentColour,
  linnstrumentNrpn,
  MIDI_DEVICE_INQUIRY,
  miniMk3PadFromNote,
  miniMk3PadNote,
  parseDeviceInquiryReply,
  portPairKey,
  requestGridMidiAccess,
  type GridDevice,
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

function rig(opts: { portName?: string; devices?: readonly GridDevice[] } = {}) {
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
    expect(events.map((e) => (e.type === 'pad' || e.type === 'control' ? e.down : null))).toEqual([true, true, false, false]);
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

// ---- the other Launchpads ---------------------------------------------------------------------

const LED_EXAMPLE = (product: string) => hex(`F0 00 20 29 02 ${product} 03 00 0B 0D 01 0C 15 17 02 0D 25 F7`);
const ledsOf = (d: GridDevice) => d.leds.map((led) => ({ led, r: 0, g: 0, b: 0 }));

describe('Launchpad X (from its programmer\'s reference manual and user guide)', () => {
  it('Programmer mode switch and the LED lighting SysEx example', () => {
    expect(launchpadX.openMessages()).toEqual([hex('F0 00 20 29 02 0C 0E 01 F7')]);
    expect(launchpadX.closeMessages().at(-1)).toEqual(hex('F0 00 20 29 02 0C 0E 00 F7'));
    expect(launchpadLedMessages(LAUNCHPAD_PRODUCT.x, [launchpadPaletteSpec(11, 13), launchpadFlashSpec(12, 21, 23), launchpadPulseSpec(13, 37)], 81)).toEqual([
      LED_EXAMPLE('0C'),
    ]);
    expect(launchpadX.ledMessages(ledsOf(launchpadX))).toHaveLength(1); // 81 LEDs, 81 specs
  });

  it('layout: same numbers as the Mini; right column labelled by its Mixer subtext', () => {
    expect(launchpadX.padLed(0, 7)).toBe(11);
    expect(launchpadX.controlLed('volume')).toBe(89);
    expect(launchpadX.controlLed('record-arm')).toBe(19);
    expect(launchpadX.controlLed('capture-midi')).toBe(98);
    expect(launchpadX.parse(hex('B0 62 7F'))).toEqual({ type: 'control', id: 'capture-midi', down: true, velocity: 1 });
    expect(launchpadX.parse(hex('90 0B 40'))).toEqual({ type: 'pad', x: 0, y: 7, down: true, velocity: 64 / 127 });
  });

  it('polyphonic aftertouch and channel pressure', () => {
    expect(launchpadX.parse(hex('A0 0B 40'))).toEqual({ type: 'pressure', x: 0, y: 7, pressure: 64 / 127 });
    expect(launchpadX.parse(hex('D0 7F'))).toEqual({ type: 'pressure', x: null, y: null, pressure: 1 });
  });
});

describe('Launchpad Pro [MK3] (from its programmer\'s reference guide)', () => {
  it('Programmer mode switch and the LED lighting SysEx example', () => {
    expect(launchpadProMk3.openMessages()).toEqual([hex('F0 00 20 29 02 0E 0E 01 F7')]);
    expect(launchpadLedMessages(LAUNCHPAD_PRODUCT.proMk3, [launchpadPaletteSpec(11, 13), launchpadFlashSpec(12, 21, 23), launchpadPulseSpec(13, 37)], 106)).toEqual([
      LED_EXAMPLE('0E'),
    ]);
  });

  it('106 LEDs: Shift 90, left column 80..10, two bottom rows 101..108 and 1..8, logo 99', () => {
    const d = launchpadProMk3;
    expect(d.leds).toHaveLength(106);
    expect(new Set(d.leds).size).toBe(106);
    expect(d.ledMessages(ledsOf(d))).toHaveLength(1);
    expect(d.controlLed('shift')).toBe(90);
    expect(d.controlLed('up')).toBe(80);
    expect(d.controlLed('record')).toBe(10);
    expect(d.controlLed('track-1')).toBe(101);
    expect(d.controlLed('track-8')).toBe(108);
    expect(d.controlLed('record-arm')).toBe(1);
    expect(d.controlLed('stop-clip')).toBe(8);
    expect(d.controls.find((c) => c.id === 'record-arm')).toMatchObject({ edge: 'bottom', index: 0, depth: 1 });
    expect(d.parse(hex('B0 5A 7F'))).toMatchObject({ type: 'control', id: 'shift', down: true });
    expect(d.parse(hex('B0 65 7F'))).toMatchObject({ id: 'track-1' });
    expect(d.parse(hex('B0 63 7F'))).toBeNull(); // the logo is not a button
  });
});

describe('Launchpad Pro, 2015 (from its programmer\'s reference guide 1.01)', () => {
  const d = launchpadPro2015;
  it('Standalone mode, Programmer layout; handing back clears every LED and selects Note layout', () => {
    expect(d.openMessages()).toEqual([hex('F0 00 20 29 02 10 21 01 F7'), hex('F0 00 20 29 02 10 2C 03 F7')]);
    expect(d.closeMessages()).toEqual([hex('F0 00 20 29 02 10 0E 00 F7'), hex('F0 00 20 29 02 10 0B 63 00 00 00 F7'), hex('F0 00 20 29 02 10 2C 00 F7')]);
  });

  it('the manual\'s examples: top-left grid LED is 81, cursor left is CC 93; side LED 99', () => {
    expect(d.padLed(0, 0)).toBe(81);
    expect(d.controlLed('left')).toBe(93);
    expect(d.parse(hex('B7 5D 7F'))).toMatchObject({ type: 'control', id: 'left', down: true });
    expect(d.controlLed('shift')).toBe(80);
    expect(d.controlLed('record-arm')).toBe(1);
    expect(d.controlLed('side-led')).toBe(99);
  });

  it('RGB SysEx 0B with 0..63 channels, at most 78 LEDs per message', () => {
    expect(d.ledMessages([{ led: 81, r: 127, g: 0, b: 64 }])).toEqual([hex('F0 00 20 29 02 10 0B 51 3F 00 20 F7')]);
    const all = d.ledMessages(ledsOf(d));
    expect(d.leds).toHaveLength(97);
    expect(all.map((m) => (m.length - 8) / 4)).toEqual([78, 19]);
  });
});

describe('Launchpad MK2 (from its programmer\'s reference manual 1.03)', () => {
  const d = launchpadMk2;
  it('Session layout; the manual\'s examples: top-left grid LED 81, cursor left CC 106, Mixer CC 111', () => {
    expect(d.openMessages()).toEqual([hex('F0 00 20 29 02 18 22 00 F7')]);
    expect(d.padLed(0, 0)).toBe(81);
    expect(d.controlLed('left')).toBe(106);
    expect(d.parse(hex('B0 6F 7F'))).toMatchObject({ id: 'mixer', down: true });
    expect(d.parse(hex('B0 68 00'))).toMatchObject({ id: 'up', down: false });
  });

  it('the right-hand round buttons are notes 89 (top) .. 19', () => {
    expect(d.parse(hex('90 59 7F'))).toEqual({ type: 'control', id: 'scene-1', down: true, velocity: 1 });
    expect(d.parse(hex('90 13 00'))).toEqual({ type: 'control', id: 'scene-8', down: false, velocity: 0 });
    expect(d.parse(hex('90 51 7F'))).toEqual({ type: 'pad', x: 0, y: 0, down: true, velocity: 1 });
  });

  it('RGB SysEx 0B, top row LEDs 104..111, 80 LEDs in one message', () => {
    expect(d.ledMessages([{ led: d.controlLed('mixer'), r: 0, g: 127, b: 0 }])).toEqual([hex('F0 00 20 29 02 18 0B 6F 00 3F 00 F7')]);
    expect(d.ledMessages(ledsOf(d))).toHaveLength(1);
  });
});

describe('Launchpad / Launchpad S / Mini MK1-MK2 (from the Launchpad and Launchpad S references)', () => {
  const d = launchpadLegacy;
  it('reset, then the X-Y layout; handing back resets', () => {
    expect(d.openMessages()).toEqual([hex('B0 00 00'), hex('B0 00 01')]);
    expect(d.closeMessages()).toEqual([hex('B0 00 00')]);
  });

  it('X-Y layout: note = 16 * row + column, row 0 at the top; column 8 is the round button', () => {
    expect(d.padLed(0, 0)).toBe(0);
    expect(d.padLed(0, 6)).toBe(0x60); // the S manual's example note, C6 / 60h
    expect(d.parse(hex('90 77 7F'))).toEqual({ type: 'pad', x: 7, y: 7, down: true, velocity: 1 });
    expect(d.parse(hex('90 08 7F'))).toEqual({ type: 'control', id: 'scene-1', down: true, velocity: 1 });
    expect(d.parse(hex('90 78 00'))).toEqual({ type: 'control', id: 'scene-8', down: false, velocity: 0 });
    expect(d.parse(hex('90 09 7F'))).toBeNull();
    expect(d.parse(hex('B0 68 7F'))).toMatchObject({ id: 'up', down: true }); // "cursor up ... is 68h"
  });

  it('colour = 16 * green + red + 12; LEDs by Note On, the top row by CC', () => {
    expect(legacyLaunchpadColour(0, 0, 0)).toBe(0x0c);
    expect(legacyLaunchpadColour(127, 0, 0)).toBe(0x0f);
    expect(legacyLaunchpadColour(0, 127, 0)).toBe(0x3c);
    expect(legacyLaunchpadColour(127, 127, 0)).toBe(0x3f);
    expect(d.ledMessages([{ led: d.padLed(0, 6), r: 127, g: 0, b: 0 }])).toEqual([hex('90 60 0F')]);
    // the S manual's example: light the cursor left LED green
    expect(d.ledMessages([{ led: d.controlLed('left'), r: 0, g: 127, b: 0 }])).toEqual([hex('B0 6A 3C')]);
    expect(new Set(d.leds).size).toBe(80);
  });
});

describe('port names: every profile takes only its own ports', () => {
  const cases: [string, string | null][] = [
    ['LPMiniMK3 MIDI', 'novation.launchpad-mini-mk3'],
    ['MIDIIN2 (LPMiniMK3)', 'novation.launchpad-mini-mk3'],
    ['Launchpad Mini MK3 LPMiniMK3 MIDI', 'novation.launchpad-mini-mk3'],
    ['LPMiniMK3 DAW', null],
    ['LPMiniMK3', null],
    ['LPX MIDI', 'novation.launchpad-x'],
    ['MIDIIN2 (LPX MIDI)', 'novation.launchpad-x'],
    ['Launchpad X LPX MIDI', 'novation.launchpad-x'],
    ['LPX DAW', null],
    ['LPProMK3 MIDI', 'novation.launchpad-pro-mk3'],
    ['Launchpad Pro MK3 LPProMK3 MIDI', 'novation.launchpad-pro-mk3'],
    ['LPProMK3 DIN', null],
    ['LPProMK3 DAW', null],
    ['MIDIIN2 (LPProMK3 MIDI)', null],
    ['MIDIIN3 (LPProMK3 MIDI)', null],
    ['Launchpad Pro Standalone Port', 'novation.launchpad-pro-2015'],
    ['MIDIIN2 (Launchpad Pro)', 'novation.launchpad-pro-2015'],
    ['Launchpad Pro MIDI 2', 'novation.launchpad-pro-2015'],
    ['Launchpad Pro Live Port', null],
    ['Launchpad Pro', null],
    ['MIDIIN3 (Launchpad Pro)', null],
    ['Launchpad MK2', 'novation.launchpad-mk2'],
    ['2- Launchpad MK2', 'novation.launchpad-mk2'],
    ['Launchpad', 'novation.launchpad-legacy'],
    ['Launchpad S', 'novation.launchpad-legacy'],
    ['Launchpad Mini', 'novation.launchpad-legacy'],
    ['2- Launchpad Mini', 'novation.launchpad-legacy'],
    ['LinnStrument MIDI', 'linnstrument'],
    ['IAC Driver Bus 1', null],
  ];
  it.each(cases)('%s', (name, id) => {
    const matched = GRID_DEVICES.filter((d) => d.matchPort(name)).map((d) => d.id);
    expect(matched).toEqual(id ? [id] : []);
  });
});

// ---- LinnStrument -------------------------------------------------------------------------------

describe('LinnStrument (from user_firmware_mode.md and midi.md in its firmware repository)', () => {
  it('NRPN 245 enters and leaves User Firmware Mode (the first-session bytes, plus the null RPN)', () => {
    const enter = hex('B0 63 01 B0 62 75 B0 06 00 B0 26 01 B0 65 7F B0 64 7F');
    expect(linnstrumentNrpn(0, 245, 1).flat()).toEqual(enter);
    const open = linnstrument200.openMessages();
    expect(open.slice(0, 6).flat()).toEqual(enter);
    // pressure on for every row channel; the doc's example: CC 12 = 1 on channel 4 for row 3
    expect(open).toContainEqual(hex('B3 0C 01'));
    expect(open.filter((m) => m[1] === 12)).toHaveLength(8);
    expect(linnstrument200.closeMessages().flat()).toEqual(hex('B0 63 01 B0 62 75 B0 06 00 B0 26 00 B0 65 7F B0 64 7F'));
    const all = createLinnStrument({ model: 200, x: true, y: true, slide: true }).openMessages();
    expect(all.filter((m) => m[1] >= 9 && m[1] <= 12)).toHaveLength(32);
    expect(createLinnStrument({ model: 200, pressure: false }).openMessages()).toHaveLength(6);
  });

  it('sizes: 25 x 8 (200) and 16 x 8 (128) playing cells, plus the switch column', () => {
    // every cell but Global Settings, whose yellow light is left to the firmware
    expect([linnstrument200.columns, linnstrument200.rows, linnstrument200.leds.length]).toEqual([25, 8, 26 * 8 - 1]);
    expect([linnstrument128.columns, linnstrument128.rows, linnstrument128.leds.length]).toEqual([16, 8, 17 * 8 - 1]);
    expect(linnstrument128.parse(hex('90 11 40'))).toBeNull(); // column 17 is past a 128
  });

  it('cells: rows are channels 1..8 from the bottom, columns are notes from 1; release velocity', () => {
    const d = linnstrument200;
    d.reset?.();
    expect(d.parse(hex('90 01 64'))).toEqual({ type: 'pad', x: 0, y: 7, down: true, velocity: 100 / 127 });
    expect(d.parse(hex('97 19 7F'))).toMatchObject({ type: 'pad', x: 24, y: 0, down: true });
    expect(d.parse(hex('80 01 40'))).toEqual({ type: 'pad', x: 0, y: 7, down: false, velocity: 0, releaseVelocity: 64 / 127 });
    expect(d.parse(hex('A0 05 40'))).toEqual({ type: 'pressure', x: 4, y: 7, pressure: 64 / 127 });
  });

  it('the switch column is column 0; the Global Settings cell is not a button', () => {
    const d = linnstrument200;
    expect(d.parse(hex('91 00 7F'))).toMatchObject({ type: 'control', id: 'split', down: true });
    expect(d.parse(hex('97 00 7F'))).toMatchObject({ type: 'control', id: 'per-split' });
    expect(d.parse(hex('90 00 7F'))).toBeNull();
    expect(d.controls.find((c) => c.id === 'global-settings')).toMatchObject({ input: false, led: false, edge: 'left', index: 7 });
    expect(d.controlLed('global-settings')).toBe(-1);
    expect(d.controlLed('split')).toBe(32); // column 0, row 1
  });

  it('X (LSB then MSB), Y, and the column 6 rule: CC 6 and 38 are NRPN data only after 99 and 98', () => {
    const d = createLinnStrument({ model: 200, x: true, y: true });
    d.reset?.();
    // cell x=4 (column 5): X 770 = 6 * 128 + 2, half way across (4.5 cells of 171)
    expect(d.parse(hex('B0 25 02'))).toBeNull();
    const x = d.parse(hex('B0 05 06'));
    expect(x).toMatchObject({ type: 'position', x: 4, y: 7, axis: 'x', raw: 770 });
    expect((x as { value: number }).value).toBeCloseTo(0.503, 2);
    expect(d.parse(hex('B0 45 40'))).toEqual({ type: 'position', x: 4, y: 7, axis: 'y', value: 64 / 127, raw: 64 });
    // column 6's X arrives on CC 38 then CC 6
    expect(d.parse(hex('B2 26 05'))).toBeNull();
    expect(d.parse(hex('B2 06 07'))).toMatchObject({ type: 'position', x: 5, y: 5, axis: 'x', raw: 7 * 128 + 5 });
    // an NRPN and an RPN on a row channel produce no events
    for (const m of [...linnstrumentNrpn(2, 245, 1), ...[hex('B2 65 00'), hex('B2 64 00'), hex('B2 06 18'), hex('B2 26 00')]]) {
      expect(d.parse(m)).toBeNull();
    }
    // and afterwards column 6's X reads as X again
    expect(d.parse(hex('B2 26 01'))).toBeNull();
    expect(d.parse(hex('B2 06 06'))).toMatchObject({ type: 'position', x: 5, raw: 6 * 128 + 1 });
    // the mode announcement on channel 9 is not an event
    for (const m of linnstrumentNrpn(8, 245, 0)) expect(d.parse(m)).toBeNull();
  });

  it('lights: CC 20 column, CC 21 row, CC 22 colour; the cursor is not resent when it stays', () => {
    const d = linnstrument200;
    const a = d.padLed(0, 7);
    const b = d.padLed(1, 7);
    expect(d.ledMessages([{ led: a, r: 127, g: 0, b: 0 }])).toEqual([hex('B0 14 01'), hex('B0 15 00'), hex('B0 16 01')]);
    expect(d.ledMessages([
      { led: a, r: 0, g: 0, b: 127 },
      { led: b, r: 0, g: 0, b: 0 },
    ])).toEqual([hex('B0 14 01'), hex('B0 15 00'), hex('B0 16 05'), hex('B0 14 02'), hex('B0 16 07')]);
  });

  it('with the size unknown, a cell past column 16 parks the cursor on the switch column and restores it', () => {
    // a 128 ignores CC 20 = 20 and keeps column 0, so the colour lands on the switch cell,
    // which is then put back; a 200 paints column 20 and rewrites the switch cell unchanged
    const d = createLinnStrument();
    d.reset?.();
    const sw = d.controlLed('preset'); // column 0, row 6
    d.ledMessages([{ led: sw, r: 0, g: 127, b: 0 }]);
    expect(d.ledMessages([{ led: d.padLed(19, 1), r: 127, g: 0, b: 0 }])).toEqual([
      hex('B0 14 00'), hex('B0 15 06'), hex('B0 14 14'), hex('B0 16 01'), hex('B0 14 00'), hex('B0 16 03'),
    ]);
    // known sizes need no guard
    expect(linnstrument200.ledMessages([{ led: linnstrument200.padLed(19, 1), r: 127, g: 0, b: 0 }])).toEqual([hex('B0 14 14'), hex('B0 15 06'), hex('B0 16 01')]);
  });

  it('colours quantise to the ten light colours by hue; dark is off (7)', () => {
    expect(linnstrumentColour(0, 0, 0)).toBe(7);
    expect(linnstrumentColour(10, 10, 10)).toBe(7);
    expect(linnstrumentColour(127, 127, 127)).toBe(8);
    expect(linnstrumentColour(40, 0, 0)).toBe(1);
    expect(linnstrumentColour(127, 64, 0)).toBe(9);
    expect(linnstrumentColour(64, 127, 0)).toBe(10);
    expect(linnstrumentColour(127, 0, 64)).toBe(11);
    expect(linnstrumentColour(0, 127, 127)).toBe(4);
  });
});

describe('GridController: pressure, position and model identification', () => {
  afterEach(() => vi.useRealTimers());

  it('passes pressure through without counting it as a press', () => {
    const { access, grid, events } = rig();
    const { input } = access.plug('x', 'LPX MIDI', 'LPX MIDI');
    grid.start();
    expect(grid.device).toBe(launchpadX);
    input.press(hex('90 0B 50'));
    input.press(hex('A0 0B 20'));
    input.press(hex('D0 10'));
    input.press(hex('90 0B 00'));
    expect(events.map((e) => e.type)).toEqual(['pad', 'pressure', 'pressure', 'pad']);
    expect(grid.isPadDown(0, 7)).toBe(false);
  });

  it('asks a LinnStrument for its model before taking it over, and uses the answer', () => {
    const { access, grid, statuses } = rig({ devices: [linnstrument] });
    const { input, output } = access.plug('ls', 'LinnStrument MIDI', 'LinnStrument MIDI');
    grid.start();
    // NRPN 299 = 272 on channel 16; nothing else yet
    expect(output.sent).toEqual(linnstrumentNrpn(15, 299, 272));
    expect(grid.status).toBe('searching');
    // reply: NRPN 272 = 128 on channel 16
    for (const m of linnstrumentNrpn(15, 272, 128)) input.press(m);
    expect(grid.status).toBe('connected');
    expect(grid.device?.name).toBe('LinnStrument 128');
    expect(grid.device?.columns).toBe(16);
    expect(output.sent.slice(6, 12)).toEqual(linnstrumentNrpn(0, 245, 1));
    expect(statuses.at(-1)?.device?.id).toBe('linnstrument.128');
  });

  it('without an answer (firmware before 2.4.0) it falls back to the matched profile', () => {
    vi.useFakeTimers();
    const { access, grid } = rig({ devices: [linnstrument] });
    access.plug('ls', 'LinnStrument MIDI', 'LinnStrument MIDI');
    grid.start();
    expect(grid.status).toBe('searching');
    vi.advanceTimersByTime(400);
    expect(grid.status).toBe('connected');
    expect(grid.device).toBe(linnstrument);
    expect(grid.device?.columns).toBe(25);
  });

  it('an unplug while asking cancels the question', () => {
    vi.useFakeTimers();
    const { access, grid } = rig({ devices: [linnstrument] });
    const { output } = access.plug('ls', 'LinnStrument MIDI', 'LinnStrument MIDI');
    grid.start();
    access.unplug('ls');
    vi.advanceTimersByTime(1000);
    expect(grid.status).toBe('searching');
    expect(output.sent).toEqual(linnstrumentNrpn(15, 299, 272));
  });
});

describe('gridSurfaceLayout', () => {
  const at = (d: GridDevice, id: string) => {
    const c = gridSurfaceLayout(d).cells.find((x) => x.kind === 'control' && x.control.id === id);
    return c ? [c.row, c.col] : null;
  };
  it('Mini [MK3]: 9 x 9, top row above, scene buttons right, logo top-right', () => {
    const l = gridSurfaceLayout(launchpadMiniMk3);
    expect([l.rows, l.columns]).toEqual([9, 9]);
    expect(l.cells.find((c) => c.kind === 'pad' && c.x === 0 && c.y === 0)).toMatchObject({ row: 1, col: 0 });
    expect(at(launchpadMiniMk3, 'up')).toEqual([0, 0]);
    expect(at(launchpadMiniMk3, 'scene-1')).toEqual([1, 8]);
    expect(at(launchpadMiniMk3, 'logo')).toEqual([0, 8]);
  });

  it('Pro [MK3]: 11 x 10 with Shift top-left and two bottom rows', () => {
    const l = gridSurfaceLayout(launchpadProMk3);
    expect([l.rows, l.columns]).toEqual([11, 10]);
    expect(at(launchpadProMk3, 'shift')).toEqual([0, 0]);
    expect(at(launchpadProMk3, 'left')).toEqual([0, 1]);
    expect(at(launchpadProMk3, 'logo')).toEqual([0, 9]);
    expect(at(launchpadProMk3, 'up')).toEqual([1, 0]);
    expect(at(launchpadProMk3, 'track-1')).toEqual([9, 1]);
    expect(at(launchpadProMk3, 'record-arm')).toEqual([10, 1]);
    const spots = l.cells.map((c) => `${c.row},${c.col}`);
    expect(new Set(spots).size).toBe(spots.length);
  });

  it('LinnStrument 200: the switch column on the left of 25 x 8 cells', () => {
    const l = gridSurfaceLayout(linnstrument200);
    expect([l.rows, l.columns]).toEqual([8, 26]);
    expect(at(linnstrument200, 'per-split')).toEqual([0, 0]);
    expect(at(linnstrument200, 'global-settings')).toEqual([7, 0]);
    expect(at(linnstrument200, 'split')).toEqual([6, 0]);
  });
});
