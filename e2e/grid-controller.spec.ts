/**
 * Grid controllers in Chromium, through the built package: the controller against a virtual
 * Launchpad Mini [MK3] built in the page (connection, LED bytes, input, unplug and replug), and
 * against Chromium's real Web MIDI (permission with SysEx, no device attached). Real hardware is
 * not available here; see docs/GRID-CONTROLLERS.md, section 9, for the hardware checklist.
 */
import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#status')).toHaveText('ready');
});

test('drives a virtual Launchpad Mini MK3: take over, LEDs, input, unplug, replug, hand back', async ({ page }) => {
  const r = await page.evaluate(async () => {
    const gc = (window as any).modules.gridController;
    const listeners = new Set<(e: unknown) => void>();
    const sent: number[][] = [];
    const midiListeners = new Set<(e: { data: Uint8Array }) => void>();
    const input = {
      id: 'in', name: 'LPMiniMK3 MIDI', state: 'connected',
      addEventListener: (_t: string, l: any) => midiListeners.add(l),
      removeEventListener: (_t: string, l: any) => midiListeners.delete(l),
    };
    const output = { id: 'out', name: 'LPMiniMK3 MIDI', state: 'connected', send: (d: number[]) => sent.push(Array.from(d)) };
    const access = {
      inputs: new Map([['in', input]]),
      outputs: new Map([['out', output]]),
      addEventListener: (_t: string, l: any) => listeners.add(l),
      removeEventListener: (_t: string, l: any) => listeners.delete(l),
    };
    const press = (b: number[]) => midiListeners.forEach((l) => l({ data: new Uint8Array(b) }));
    const setState = (s: string) => {
      input.state = s;
      output.state = s;
      listeners.forEach((l) => l({}));
    };

    const grid = new gc.GridController({ access, devices: gc.GRID_DEVICES }).start();
    const events: unknown[] = [];
    grid.onEvent((e: unknown) => events.push(e));
    const out: Record<string, unknown> = { status: grid.status, first: sent[0], initialMessages: sent.length };
    sent.length = 0;
    grid.setPad(0, 0, '#ff0000');
    await new Promise((res) => setTimeout(res, 0));
    out.led = sent[0];
    press([0x90, 81, 127]);
    press([0x90, 81, 0]);
    press([0xb0, 91, 127]);
    setState('disconnected');
    out.afterUnplug = grid.status;
    sent.length = 0;
    setState('connected');
    out.afterReplug = grid.status;
    out.replugFirst = sent[0];
    sent.length = 0;
    grid.close();
    out.lastOnClose = sent[sent.length - 1];
    out.events = events;
    return out;
  });
  expect(r.status).toBe('connected');
  expect(r.first).toEqual([0xf0, 0x00, 0x20, 0x29, 0x02, 0x0d, 0x0e, 0x01, 0xf7]);
  expect(r.led).toEqual([0xf0, 0x00, 0x20, 0x29, 0x02, 0x0d, 0x03, 0x03, 81, 127, 0, 0, 0xf7]);
  expect(r.events).toEqual([
    { type: 'pad', x: 0, y: 0, down: true, velocity: 1 },
    { type: 'pad', x: 0, y: 0, down: false, velocity: 0 },
    { type: 'control', id: 'up', down: true, velocity: 1 },
    { type: 'control', id: 'up', down: false, velocity: 0 }, // released by the unplug
  ]);
  expect(r.afterUnplug).toBe('searching');
  expect(r.afterReplug).toBe('connected');
  expect(r.replugFirst).toEqual([0xf0, 0x00, 0x20, 0x29, 0x02, 0x0d, 0x0e, 0x01, 0xf7]);
  expect(r.lastOnClose).toEqual([0xf0, 0x00, 0x20, 0x29, 0x02, 0x0d, 0x0e, 0x00, 0xf7]);
});

// Machines without a MIDI system (Linux containers and CI runners with no ALSA sequencer) make
// Chromium reject requestMIDIAccess with InvalidStateError "Platform dependent initialization
// failed"; that must arrive as a GridMidiError. Where MIDI works, the controller must start
// searching on the real MIDIAccess and close cleanly.
test("works with Chromium's real Web MIDI (SysEx permission granted, no device attached)", async ({ page, context }) => {
  await context.grantPermissions(['midi', 'midi-sysex']);
  const r = await page.evaluate(async () => {
    const gc = (window as any).modules.gridController;
    try {
      const access = await gc.requestGridMidiAccess();
      const grid = new gc.GridController({ access, devices: gc.GRID_DEVICES }).start();
      const status = grid.status;
      grid.close();
      return { ok: true, sysex: access.sysexEnabled, status, closed: grid.status };
    } catch (e: any) {
      return { ok: false, name: e.name, code: e.code, message: String(e.message) };
    }
  });
  if (r.ok) expect(r).toMatchObject({ ok: true, sysex: true, status: 'searching', closed: 'closed' });
  else expect(r).toMatchObject({ ok: false, name: 'GridMidiError', code: 'failed', message: expect.stringContaining('Platform dependent initialization failed') });
});
