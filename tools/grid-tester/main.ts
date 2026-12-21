/**
 * Grid controller tester: a hardware check for @slopfactory/core/grid-controller that belongs to
 * no instrument. Run `npm run grid-tester` and open the printed localhost URL in Chrome or Edge.
 * Imports the module from src/, so it needs no build.
 */
import {
  findGridPorts,
  GRID_DEVICES,
  GridController,
  GridMidiError,
  LAUNCHPAD_PRODUCT,
  launchpadTextScroll,
  MIDI_DEVICE_INQUIRY,
  parseDeviceInquiryReply,
  requestGridMidiAccess,
  type GridColour,
  type GridDevice,
  type GridEvent,
  type WebMidiAccess,
} from '../../src/grid-controller';

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
const statusEl = $('#status');
const logEl = $('#log');
const portsEl = $('#ports');
const surfaceEl = $('#surface');

let access: WebMidiAccess | null = null;
let grid: GridController | null = null;
let mode: 'echo' | 'paint' | 'none' = 'echo';
let chase: number | null = null;

const PAINT: GridColour[] = ['#ff0000', '#ff8000', '#ffff00', '#00ff00', '#00ffff', '#0000ff', '#ff00ff', '#ffffff', null];
/** what the tester has asked for, mirrored on screen */
const pads = new Map<string, GridColour>();
const ctls = new Map<string, GridColour>();

function log(line: string) {
  const t = (performance.now() / 1000).toFixed(3).padStart(9);
  logEl.textContent = `${t}  ${line}\n${logEl.textContent ?? ''}`.split('\n').slice(0, 300).join('\n');
}

const hex = (bytes: ArrayLike<number>) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0').toUpperCase()).join(' ');
const css = (c: GridColour | undefined) => (c == null ? '#000' : typeof c === 'string' ? c : `rgb(${c.r},${c.g},${c.b})`);
const device = (): GridDevice => grid?.device ?? GRID_DEVICES[0];

// ---- on-screen mirror -------------------------------------------------------------------

function cell(row: number, col: number): HTMLElement {
  return surfaceEl.children[row * 9 + col] as HTMLElement;
}

function buildSurface() {
  const d = device();
  surfaceEl.innerHTML = '';
  for (let i = 0; i < 81; i++) {
    const el = document.createElement('div');
    el.className = 'blank';
    surfaceEl.appendChild(el);
  }
  for (let y = 0; y < d.rows; y++) {
    for (let x = 0; x < d.columns; x++) {
      const el = cell(y + 1, x);
      el.className = 'pad';
      el.title = `pad x=${x} y=${y}`;
      el.onclick = () => paintPad(x, y);
    }
  }
  for (const c of d.controls) {
    const [row, col] = c.edge === 'top' ? [0, c.index] : c.edge === 'right' ? [c.index + 1, 8] : c.edge === 'corner' ? [0, 8] : [-1, -1];
    if (row < 0) continue;
    const el = cell(row, col);
    el.className = 'ctl';
    el.textContent = c.label;
    el.title = `${c.id}${c.input ? '' : ' (LED only)'}`;
    el.onclick = () => setCtl(c.id, PAINT[(PAINT.indexOf(ctls.get(c.id) ?? null) + 1) % PAINT.length]);
  }
  render();
}

function render() {
  const d = device();
  for (let y = 0; y < d.rows; y++) {
    for (let x = 0; x < d.columns; x++) {
      const el = cell(y + 1, x);
      el.style.background = css(pads.get(`${x},${y}`));
      el.classList.toggle('down', !!grid?.isPadDown(x, y));
    }
  }
  for (const c of d.controls) {
    const [row, col] = c.edge === 'top' ? [0, c.index] : c.edge === 'right' ? [c.index + 1, 8] : [0, 8];
    const el = cell(row, col);
    el.style.background = css(ctls.get(c.id));
    el.classList.toggle('down', !!grid?.isControlDown(c.id));
  }
}

// ---- LED helpers (keep the mirror in step) ------------------------------------------------

function setPad(x: number, y: number, c: GridColour) {
  pads.set(`${x},${y}`, c);
  grid?.setPad(x, y, c);
}
function setCtl(id: string, c: GridColour) {
  ctls.set(id, c);
  grid?.setControl(id, c);
  render();
}
function clearAll() {
  stopChase();
  pads.clear();
  ctls.clear();
  grid?.clear();
  render();
}
function paintPad(x: number, y: number) {
  const next = PAINT[(PAINT.indexOf(pads.get(`${x},${y}`) ?? null) + 1) % PAINT.length];
  setPad(x, y, next);
  render();
}
function forEachPad(fn: (x: number, y: number) => GridColour) {
  const d = device();
  for (let y = 0; y < d.rows; y++) for (let x = 0; x < d.columns; x++) setPad(x, y, fn(x, y));
  render();
}
function stopChase() {
  if (chase !== null) cancelAnimationFrame(chase);
  chase = null;
}

// ---- connection ---------------------------------------------------------------------------

function showPorts() {
  if (!access) return;
  const lines: string[] = ['MIDI ports (* = matched by a device profile):'];
  const mark = (name: string | null) => (GRID_DEVICES.some((d) => d.matchPort(name ?? '')) ? '*' : ' ');
  access.inputs.forEach((p) => lines.push(` ${mark(p.name)} in   ${p.name}  [${p.state}]`));
  access.outputs.forEach((p) => lines.push(` ${mark(p.name)} out  ${p.name}  [${p.state}]`));
  const found = findGridPorts(access, GRID_DEVICES);
  lines.push(`devices found: ${found.map((m) => `${m.device.name} on "${m.name}"`).join(', ') || 'none'}`);
  portsEl.textContent = lines.join('\n');
}

async function connect() {
  try {
    access ??= await requestGridMidiAccess();
  } catch (e) {
    const msg = e instanceof GridMidiError ? `${e.code}: ${e.message}` : String(e);
    statusEl.textContent = msg;
    statusEl.className = 'error';
    log(`MIDI access failed: ${msg}`);
    return;
  }
  log(`MIDI access granted (sysexEnabled=${access.sysexEnabled})`);
  access.addEventListener('statechange', showPorts);
  showPorts();
  grid?.close();
  grid = new GridController({ access, devices: GRID_DEVICES });
  grid.onStatus((s) => {
    statusEl.textContent = `${s.status}${s.device ? `: ${s.device.name} on "${s.portName}"` : ''}${s.error ? ` (error: ${s.error})` : ''}`;
    statusEl.className = s.error ? 'error' : s.status;
    log(`status ${s.status}${s.device ? ` ${s.device.name}` : ''}`);
    buildSurface();
  });
  grid.onEvent(onGridEvent);
  grid.onMessage((b) => {
    if (b[0] === 0xf0) {
      const reply = parseDeviceInquiryReply(b);
      log(reply ? `device inquiry: family ${hex(reply.family)} firmware ${reply.version}` : `sysex in: ${hex(b)}`);
    }
  });
  // replay what the tester shows, so a reconnect keeps the picture
  for (const [k, c] of pads) {
    const [x, y] = k.split(',').map(Number);
    grid.setPad(x, y, c);
  }
  for (const [id, c] of ctls) grid.setControl(id, c);
  grid.start();
}

function onGridEvent(e: GridEvent) {
  const where = e.type === 'pad' ? `pad x=${e.x} y=${e.y}` : `control ${e.id}`;
  log(`${e.down ? 'down' : 'up  '} ${where} velocity=${e.velocity.toFixed(3)}`);
  if (e.type === 'pad') {
    if (mode === 'echo') {
      if (e.down) grid?.setPad(e.x, e.y, '#ffffff');
      else grid?.setPad(e.x, e.y, pads.get(`${e.x},${e.y}`) ?? null);
    } else if (mode === 'paint' && e.down) paintPad(e.x, e.y);
  } else if (mode !== 'none') {
    grid?.setControl(e.id, e.down ? '#ffffff' : (ctls.get(e.id) ?? null));
  }
  render();
}

// ---- buttons ------------------------------------------------------------------------------

$('#connect').onclick = connect;
$('#close').onclick = () => {
  stopChase();
  grid?.close();
  grid = null;
  statusEl.textContent = 'closed (device handed back to Live mode)';
  statusEl.className = '';
};
for (const b of document.querySelectorAll<HTMLButtonElement>('[data-mode]')) {
  b.onclick = () => {
    mode = b.dataset.mode as typeof mode;
    for (const o of document.querySelectorAll('[data-mode]')) o.classList.toggle('on', o === b);
  };
}
$('#corners').onclick = () => {
  stopChase();
  // top-left red, top-right green, bottom-left blue, bottom-right white
  forEachPad((x, y) => (x === 0 && y === 0 ? '#ff0000' : x === 7 && y === 0 ? '#00ff00' : x === 0 && y === 7 ? '#0000ff' : x === 7 && y === 7 ? '#ffffff' : null));
};
$('#rows').onclick = () => {
  stopChase();
  // each row y lights y+1 pads from the left: row 0 (top) one pad, row 7 (bottom) the whole row
  forEachPad((x, y) => (x <= y ? hsl(y * 45) : null));
};
$('#rainbow').onclick = () => {
  stopChase();
  forEachPad((x, y) => hsl(((x + y) / 14) * 300));
};
$('#white').onclick = () => {
  stopChase();
  forEachPad(() => '#ffffff');
};
$('#controls').onclick = () => {
  device().controls.forEach((c, i) => {
    if (c.led) setCtl(c.id, hsl(i * 20));
  });
};
$('#levels').onclick = () => {
  stopChase();
  // columns: red, green, blue, white ramps; rows: 8 levels from dim (bottom) to full (top)
  forEachPad((x, y) => {
    const v = Math.round(((8 - y) / 8) * 255);
    const k = x % 4;
    return { r: k === 0 || k === 3 ? v : 0, g: k === 1 || k === 3 ? v : 0, b: k === 2 || k === 3 ? v : 0 };
  });
};
$('#chase').onclick = () => {
  stopChase();
  let frame = 0;
  let last = performance.now();
  let frames = 0;
  const step = () => {
    frame++;
    frames++;
    forEachPad((x, y) => ((x + y * 8) === frame % 64 ? '#ffffff' : (x + y * 8) === (frame - 1) % 64 ? '#404040' : null));
    const now = performance.now();
    if (now - last > 2000) {
      log(`chase: ${((frames * 1000) / (now - last)).toFixed(1)} full-grid updates/s requested`);
      frames = 0;
      last = now;
    }
    chase = requestAnimationFrame(step);
  };
  step();
};
$('#clear').onclick = clearAll;
$('#scroll').onclick = () => {
  const ok = grid?.send(launchpadTextScroll(LAUNCHPAD_PRODUCT.miniMk3, 'SLOP FACTORY', { speed: 12, colour: 37 }));
  log(ok ? 'text scroll sent' : 'not connected');
};
$('#inquiry').onclick = () => log(grid?.send(MIDI_DEVICE_INQUIRY) ? 'device inquiry sent' : 'not connected');
$('#redraw').onclick = () => grid?.redraw();

function hsl(h: number): GridColour {
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (0.5 - 0.5 * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return { r: f(0), g: f(8), b: f(4) };
}

buildSurface();
if (!('requestMIDIAccess' in navigator)) {
  statusEl.textContent = 'This browser has no Web MIDI (use Chrome, Edge or Firefox).';
  statusEl.className = 'error';
}
