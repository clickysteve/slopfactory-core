//#region src/grid-controller/types.ts
var HEX = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i;
/** A colour as 0..255 RGB (`null` and unreadable strings are black). */
function gridRgb(colour) {
	if (colour === null || colour === void 0) return {
		r: 0,
		g: 0,
		b: 0
	};
	if (typeof colour === "string") {
		const m = HEX.exec(colour.trim());
		if (!m) return {
			r: 0,
			g: 0,
			b: 0
		};
		const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1];
		return {
			r: parseInt(h.slice(0, 2), 16),
			g: parseInt(h.slice(2, 4), 16),
			b: parseInt(h.slice(4, 6), 16)
		};
	}
	const ch = (v) => Number.isFinite(v) ? Math.max(0, Math.min(255, Math.round(v))) : 0;
	return {
		r: ch(colour.r),
		g: ch(colour.g),
		b: ch(colour.b)
	};
}
/** A colour as the 7-bit RGB (0..127 per channel) MIDI devices take. */
function gridRgb7(colour) {
	const c = gridRgb(colour);
	const to7 = (v) => Math.round(v * 127 / 255);
	return {
		r: to7(c.r),
		g: to7(c.g),
		b: to7(c.b)
	};
}
//#endregion
//#region src/grid-controller/webmidi.ts
/** Why MIDI access could not be had, in terms an application can show. */
var GridMidiError = class extends Error {
	code;
	constructor(code, message) {
		super(message);
		this.name = "GridMidiError";
		this.code = code;
	}
};
/**
* Asks the browser for MIDI access with SysEx. Must be called from a secure context (https or
* localhost); browsers show a permission prompt, best triggered by a user gesture (a Connect
* button). Rejects with a `GridMidiError`:
*   - `unsupported`: no Web MIDI in this browser (Safari, iOS) or SysEx not supported;
*   - `insecure`: not a secure context;
*   - `denied`: the user or a policy refused the permission;
*   - `failed`: anything else.
*/
async function requestGridMidiAccess(opts = {}) {
	const g = globalThis;
	const nav = opts.navigator ?? g.navigator;
	if (!opts.navigator && g.isSecureContext === false) throw new GridMidiError("insecure", "Web MIDI needs a secure context (https or localhost).");
	if (!nav || typeof nav.requestMIDIAccess !== "function") throw new GridMidiError("unsupported", "This browser has no Web MIDI.");
	try {
		return await nav.requestMIDIAccess({ sysex: opts.sysex ?? true });
	} catch (e) {
		const name = e?.name;
		if (name === "SecurityError" || name === "NotAllowedError") throw new GridMidiError("denied", "MIDI access (with SysEx) was not allowed.");
		if (name === "NotSupportedError") throw new GridMidiError("unsupported", "MIDI access is not supported here.");
		throw new GridMidiError("failed", `MIDI access failed: ${e?.message ?? String(e)}`);
	}
}
/** Port name with direction words removed, so an input and its output compare equal. */
function portPairKey(name) {
	return name.toLowerCase().replace(/midi(in|out)(\d*)/g, "midi$2").replace(/\b(in|out|input|output)\b/g, " ").replace(/\s+/g, " ").trim();
}
function connected(map) {
	const out = [];
	map.forEach((p) => {
		if (p.state !== "disconnected") out.push(p);
	});
	return out;
}
/**
* Every supported device on the connected ports, in port order. Inputs and outputs are paired
* by name (direction words removed), then by order among the remaining ports of that device.
*/
function findGridPorts(access, devices) {
	const inputs = connected(access.inputs);
	const outputs = connected(access.outputs);
	const found = [];
	for (const device of devices) {
		const ins = inputs.filter((p) => device.matchPort(p.name ?? ""));
		const outs = outputs.filter((p) => device.matchPort(p.name ?? ""));
		const unpaired = [];
		for (const input of ins) {
			const key = portPairKey(input.name ?? "");
			const i = outs.findIndex((o) => portPairKey(o.name ?? "") === key);
			if (i < 0) {
				unpaired.push(input);
				continue;
			}
			found.push({
				device,
				input,
				output: outs[i],
				name: input.name ?? ""
			});
			outs.splice(i, 1);
		}
		for (const input of unpaired) {
			const output = outs.shift();
			if (output) found.push({
				device,
				input,
				output,
				name: input.name ?? ""
			});
		}
	}
	return found;
}
//#endregion
//#region src/grid-controller/controller.ts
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
var pack = (r, g, b) => r << 14 | g << 7 | b;
var GridController = class {
	access;
	devices;
	portName;
	autoFlush;
	releaseOnPageHide;
	state = "idle";
	match = null;
	lastError = null;
	hidden = false;
	started = false;
	flushQueued = false;
	/** desired colours (7-bit, packed) by pad "x,y" and by control id */
	pads = /* @__PURE__ */ new Map();
	controls = /* @__PURE__ */ new Map();
	/** what the device shows, by LED number (unknown LEDs are absent) */
	sent = /* @__PURE__ */ new Map();
	/** held pads ("x,y") and controls (id), with their last event, to release on disconnect */
	held = /* @__PURE__ */ new Map();
	eventListeners = /* @__PURE__ */ new Set();
	statusListeners = /* @__PURE__ */ new Set();
	messageListeners = /* @__PURE__ */ new Set();
	constructor(opts) {
		this.access = opts.access;
		this.devices = opts.devices;
		this.portName = opts.portName;
		this.autoFlush = opts.autoFlush ?? true;
		this.releaseOnPageHide = opts.releaseOnPageHide ?? true;
	}
	/** Start looking for a device (now and on every port change). Returns this. */
	start() {
		if (this.started || this.state === "closed") return this;
		this.started = true;
		this.access.addEventListener("statechange", this.onStateChange);
		const g = globalThis;
		if (this.releaseOnPageHide && typeof g.addEventListener === "function") {
			g.addEventListener("pagehide", this.onPageHide);
			g.addEventListener("pageshow", this.onPageShow);
		}
		this.setStatus("searching");
		this.reconcile();
		return this;
	}
	/** Hand the device back (Live mode), stop listening and forget all listeners. Final. */
	close() {
		if (this.state === "closed") return;
		this.release();
		this.access.removeEventListener("statechange", this.onStateChange);
		const g = globalThis;
		if (typeof g.removeEventListener === "function") {
			g.removeEventListener("pagehide", this.onPageHide);
			g.removeEventListener("pageshow", this.onPageShow);
		}
		this.setStatus("closed");
		this.eventListeners.clear();
		this.statusListeners.clear();
		this.messageListeners.clear();
	}
	get status() {
		return this.state;
	}
	/** The connected device's profile, or null. */
	get device() {
		return this.match?.device ?? null;
	}
	get info() {
		return {
			status: this.state,
			device: this.device,
			portName: this.match?.name ?? null,
			error: this.lastError
		};
	}
	/** Pad and control presses and releases. Returns an unsubscribe function. */
	onEvent(fn) {
		this.eventListeners.add(fn);
		return () => this.eventListeners.delete(fn);
	}
	/** Status changes (connected, disconnected, ...). Returns an unsubscribe function. */
	onStatus(fn) {
		this.statusListeners.add(fn);
		return () => this.statusListeners.delete(fn);
	}
	/** Every raw message from the device, including ones that are not grid events (SysEx replies). */
	onMessage(fn) {
		this.messageListeners.add(fn);
		return () => this.messageListeners.delete(fn);
	}
	/** Whether a pad is held down now. */
	isPadDown(x, y) {
		return this.held.has(`${x},${y}`);
	}
	/** Whether a control is held down now. */
	isControlDown(id) {
		return this.held.has(`#${id}`);
	}
	/** Light one grid pad (`x` from the left, `y` from the top). `null` = off. */
	setPad(x, y, colour) {
		const c = gridRgb7(colour);
		this.pads.set(`${x},${y}`, pack(c.r, c.g, c.b));
		this.changed();
	}
	/** Light a control outside the grid by id (see the device's `controls`). `null` = off. */
	setControl(id, colour) {
		const c = gridRgb7(colour);
		this.controls.set(id, pack(c.r, c.g, c.b));
		this.changed();
	}
	/** Light the grid from rows of colours: `rows[y][x]`, top row first. Missing entries are left as they are. */
	setGrid(rows) {
		rows.forEach((row, y) => row.forEach((c, x) => this.setPad(x, y, c)));
	}
	/** Every grid pad the same colour (controls unchanged). */
	fillPads(colour) {
		const { columns, rows } = this.size();
		for (let y = 0; y < rows; y++) for (let x = 0; x < columns; x++) this.setPad(x, y, colour);
	}
	/** Everything off: pads and controls. */
	clear() {
		this.pads.clear();
		this.controls.clear();
		this.changed();
	}
	/** Send the LED changes made since the last flush (only those). Does nothing when not connected. */
	flush() {
		this.flushQueued = false;
		const m = this.match;
		if (!m) return;
		const updates = this.diff(m.device);
		if (updates.length === 0) return;
		for (const msg of m.device.ledMessages(updates)) this.send(msg);
	}
	/** Resend every LED (for example after something else drew on the device). */
	redraw() {
		this.sent.clear();
		this.flush();
	}
	/**
	* Send a raw message to the connected device (device-specific extras such as text scrolling).
	* Returns false when no device is connected or sending failed.
	*/
	send(bytes) {
		const out = this.match?.output;
		if (!out) return false;
		try {
			out.send(bytes instanceof Uint8Array ? bytes : Array.from(bytes));
			return true;
		} catch (e) {
			const msg = e?.message ?? String(e);
			if (msg !== this.lastError) {
				this.lastError = msg;
				this.emitStatus();
			}
			return false;
		}
	}
	size() {
		const d = this.device;
		if (d) return {
			columns: d.columns,
			rows: d.rows
		};
		return {
			columns: Math.max(0, ...this.devices.map((x) => x.columns)),
			rows: Math.max(0, ...this.devices.map((x) => x.rows))
		};
	}
	changed() {
		if (!this.autoFlush || this.flushQueued || !this.match) return;
		this.flushQueued = true;
		queueMicrotask(() => {
			if (this.flushQueued) this.flush();
		});
	}
	diff(device) {
		const want = /* @__PURE__ */ new Map();
		for (let y = 0; y < device.rows; y++) for (let x = 0; x < device.columns; x++) want.set(device.padLed(x, y), this.pads.get(`${x},${y}`) ?? 0);
		for (const c of device.controls) {
			if (!c.led) continue;
			want.set(device.controlLed(c.id), this.controls.get(c.id) ?? 0);
		}
		const updates = [];
		for (const led of device.leds) {
			const v = want.get(led) ?? 0;
			if (this.sent.get(led) === v) continue;
			this.sent.set(led, v);
			updates.push({
				led,
				r: v >> 14 & 127,
				g: v >> 7 & 127,
				b: v & 127
			});
		}
		return updates;
	}
	onStateChange = () => this.reconcile();
	onPageHide = () => {
		if (this.state === "closed") return;
		this.hidden = true;
		this.release();
		this.setStatus("idle");
	};
	onPageShow = () => {
		if (this.state === "closed" || !this.hidden) return;
		this.hidden = false;
		this.setStatus("searching");
		this.reconcile();
	};
	onMidi = (event) => {
		const data = event.data;
		if (!data || !this.match) return;
		for (const fn of this.messageListeners) fn(data);
		const e = this.match.device.parse(data);
		if (!e) return;
		const key = e.type === "pad" ? `${e.x},${e.y}` : `#${e.id}`;
		if (e.down) this.held.set(key, e);
		else if (!this.held.delete(key)) return;
		for (const fn of this.eventListeners) fn(e);
	};
	alive() {
		const m = this.match;
		if (!m) return false;
		let input;
		let output;
		this.access.inputs.forEach((p) => {
			if (p.id === m.input.id) input = p;
		});
		this.access.outputs.forEach((p) => {
			if (p.id === m.output.id) output = p;
		});
		return !!input && !!output && input.state !== "disconnected" && output.state !== "disconnected";
	}
	/** Bring the connection in line with the ports: drop a lost device, take a found one. */
	reconcile() {
		if (this.state === "closed" || this.hidden || !this.started) return;
		if (this.match) {
			if (this.alive()) return;
			this.detach();
			this.setStatus("searching");
		}
		const found = findGridPorts(this.access, this.devices).filter((m) => this.portName === void 0 || m.name === this.portName);
		if (found.length > 0) this.attach(found[0]);
	}
	attach(m) {
		this.match = m;
		this.lastError = null;
		m.input.open?.().catch(() => void 0);
		m.output.open?.().catch(() => void 0);
		m.input.addEventListener("midimessage", this.onMidi);
		for (const msg of m.device.openMessages()) this.send(msg);
		this.sent.clear();
		this.flush();
		this.setStatus("connected");
	}
	/** Stop listening to the device; release anything held. Sends nothing (the device may be gone). */
	detach() {
		const m = this.match;
		if (!m) return;
		m.input.removeEventListener("midimessage", this.onMidi);
		this.match = null;
		this.flushQueued = false;
		this.sent.clear();
		const held = [...this.held.values()];
		this.held.clear();
		for (const e of held) {
			const up = {
				...e,
				down: false,
				velocity: 0
			};
			for (const fn of this.eventListeners) fn(up);
		}
	}
	/** Hand the device back (if connected) and detach. */
	release() {
		const m = this.match;
		if (!m) return;
		if (this.alive()) for (const msg of m.device.closeMessages()) this.send(msg);
		this.detach();
	}
	setStatus(s) {
		this.state = s;
		this.emitStatus();
	}
	emitStatus() {
		const info = this.info;
		for (const fn of this.statusListeners) fn(info);
	}
};
//#endregion
//#region src/grid-controller/novation.ts
/** Novation's SysEx manufacturer id. */
var NOVATION_ID = [
	0,
	32,
	41
];
/** Product bytes (the 6th header byte) of the MK3-family Launchpads. */
var LAUNCHPAD_PRODUCT = {
	miniMk3: 13,
	x: 12,
	proMk3: 14
};
/** `F0 00 20 29 02 <product>`: the start of every SysEx message, in both directions. */
function launchpadHeader(product) {
	return [
		240,
		...NOVATION_ID,
		2,
		product & 127
	];
}
/** Programmer / Live mode switch: `<header> 0E <mode> F7`, mode 1 = Programmer, 0 = Live. */
function launchpadProgrammerMode(product, programmer) {
	return [
		...launchpadHeader(product),
		14,
		programmer ? 1 : 0,
		247
	];
}
/** Readback request for the Programmer / Live mode (`<header> 0E F7`); the reply carries the mode. */
function launchpadProgrammerModeQuery(product) {
	return [
		...launchpadHeader(product),
		14,
		247
	];
}
/** Static colour from the 128-entry palette: lighting type 0. */
function launchpadPaletteSpec(led, colour) {
	return [
		0,
		led & 127,
		colour & 127
	];
}
/**
* Flashing: lighting type 1. Flashes between `colourA` and `colourB` (palette entries) at a 50%
* duty cycle, one period per beat of incoming MIDI clock (120 BPM, or the last clock, without one).
*/
function launchpadFlashSpec(led, colourB, colourA) {
	return [
		1,
		led & 127,
		colourB & 127,
		colourA & 127
	];
}
/** Pulsing between dark and full: lighting type 2, one period per two beats of MIDI clock. */
function launchpadPulseSpec(led, colour) {
	return [
		2,
		led & 127,
		colour & 127
	];
}
/** RGB colour: lighting type 3, each channel 0..127. */
function launchpadRgbSpec(led, r, g, b) {
	return [
		3,
		led & 127,
		r & 127,
		g & 127,
		b & 127
	];
}
/**
* LED lighting messages (`<header> 03 <spec> [<spec> ...] F7`), split so that no message carries
* more than `maxSpecs` colour specs (81 on the Mini [MK3] and X, 106 on the Pro [MK3]).
*/
function launchpadLedMessages(product, specs, maxSpecs) {
	const out = [];
	const per = Math.max(1, Math.floor(maxSpecs));
	for (let i = 0; i < specs.length; i += per) {
		const msg = [...launchpadHeader(product), 3];
		for (const s of specs.slice(i, i + per)) msg.push(...s);
		msg.push(247);
		out.push(msg);
	}
	return out;
}
/**
* Text scrolling (command 07) across the pads and the right-hand buttons; the top row and
* the logo are not covered, and covered LEDs come back when the scroll ends. Only printable
* ASCII is sent (other characters become `?`).
*/
function launchpadTextScroll(product, text, opts = {}) {
	const speed = Math.max(-64, Math.min(63, Math.round(opts.speed ?? 10)));
	const colour = opts.colour ?? 3;
	const spec = typeof colour === "number" ? [0, colour & 127] : [
		1,
		colour.r & 127,
		colour.g & 127,
		colour.b & 127
	];
	const chars = [...text].map((c) => {
		const code = c.charCodeAt(0);
		return code >= 32 && code <= 126 ? code : 63;
	});
	return [
		...launchpadHeader(product),
		7,
		opts.loop ? 1 : 0,
		speed < 0 ? speed + 128 : speed,
		...spec,
		...chars,
		247
	];
}
/** Stops any text scroll (`<header> 07 F7`). */
function launchpadStopTextScroll(product) {
	return [
		...launchpadHeader(product),
		7,
		247
	];
}
/** LED brightness, 0..127 (command 08). */
function launchpadBrightness(product, level) {
	return [
		...launchpadHeader(product),
		8,
		Math.max(0, Math.min(127, Math.round(level))),
		247
	];
}
/** The Universal Device Inquiry (`F0 7E 7F 06 01 F7`); every MK3 Launchpad answers it. */
var MIDI_DEVICE_INQUIRY = [
	240,
	126,
	127,
	6,
	1,
	247
];
/**
* Reads a Device Inquiry reply: `F0 7E <id> 06 02 <manufacturer x3> <family x4> <version x4> F7`.
* Returns null for anything else. The Mini [MK3] manual gives its family bytes as
* `13 01 00 00` (application) and `13 11 00 00` (bootloader).
*/
function parseDeviceInquiryReply(bytes) {
	const b = Array.from(bytes);
	if (b.length !== 17 || b[0] !== 240 || b[1] !== 126 || b[3] !== 6 || b[4] !== 2 || b[16] !== 247) return null;
	return {
		manufacturer: b.slice(5, 8),
		family: b.slice(8, 12),
		version: b.slice(12, 16).join("")
	};
}
//#endregion
//#region src/grid-controller/launchpad-mini-mk3.ts
/**
* Novation Launchpad Mini [MK3], driven in Programmer mode.
*
* From the Launchpad Mini [MK3] Programmer's Reference Manual and User Guide (Novation):
*   - Two USB MIDI interfaces: "LPMiniMK3 DAW" (first on Windows) for a DAW's Session mode, and
*     "LPMiniMK3 MIDI" (second on Windows, shown as "MIDIIN2 (LPMiniMK3)" / "MIDIOUT2 (...)")
*     for Custom modes and Programmer mode. We drive the MIDI interface only.
*   - SysEx header F0 00 20 29 02 0D. Programmer / Live switch: 0E 01 / 0E 00.
*   - Programmer mode layout: the 8x8 grid sends notes 11..88 (row*10 + column, row 1 at the
*     BOTTOM); the top row sends CC 91..98 (Up, Down, Left, Right, Session, Drums, Keys, User);
*     the right column sends CC 89 (top) .. 19 (bottom), the bottom one labelled Stop Solo Mute;
*     the logo is LED 99 (no button). Every LED accepts a note or a CC with the same number.
*   - Presses: Note On (90h) / CC (B0h) on channel 1; releases: Note On with velocity 0 / CC 0.
*     Note Off (80h) is also accepted as a release.
*   - The pads are not velocity- or pressure-sensitive (the Mini's feature list names neither,
*     unlike the Launchpad X and Pro [MK3]); a press is expected to carry velocity 127.
*   - LED lighting SysEx (command 03): up to 81 colour specs per message (the whole surface).
* See docs/GRID-CONTROLLERS.md for the full implementation notes and what still needs hardware.
*/
var PRODUCT = LAUNCHPAD_PRODUCT.miniMk3;
/** Colour specs per LED lighting message on the Mini [MK3]. */
var MINI_MK3_MAX_SPECS = 81;
/** Programmer mode note (= LED number) of grid pad (x from the left, y from the top). */
function miniMk3PadNote(x, y) {
	if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x > 7 || y < 0 || y > 7) return -1;
	return (8 - y) * 10 + (x + 1);
}
/** Grid position of a Programmer mode note 11..88, or null. */
function miniMk3PadFromNote(note) {
	const row = Math.floor(note / 10);
	const col = note % 10;
	if (row < 1 || row > 8 || col < 1 || col > 8) return null;
	return {
		x: col - 1,
		y: 8 - row
	};
}
var CONTROLS = [
	...[
		["up", "▲"],
		["down", "▼"],
		["left", "◀"],
		["right", "▶"],
		["session", "Session"],
		["drums", "Drums"],
		["keys", "Keys"],
		["user", "User"]
	].map(([id, label], i) => ({
		id,
		label,
		edge: "top",
		index: i,
		input: true,
		led: true,
		cc: 91 + i
	})),
	...Array.from({ length: 8 }, (_, i) => ({
		id: `scene-${i + 1}`,
		label: i === 7 ? "Stop Solo Mute" : "▶",
		edge: "right",
		index: i,
		input: true,
		led: true,
		cc: 89 - i * 10
	})),
	{
		id: "logo",
		label: "Logo",
		edge: "corner",
		index: 0,
		input: false,
		led: true,
		cc: 99
	}
];
var BY_ID = new Map(CONTROLS.map((c) => [c.id, c]));
var INPUT_BY_CC = new Map(CONTROLS.filter((c) => c.input).map((c) => [c.cc, c.id]));
var LEDS = [];
for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) LEDS.push(miniMk3PadNote(x, y));
for (const c of CONTROLS) LEDS.push(c.cc);
/**
* Port names: macOS "LPMiniMK3 MIDI" (In/Out), Windows "MIDIIN2 (LPMiniMK3)" /
* "MIDIOUT2 (LPMiniMK3)" for the second interface, Linux "Launchpad Mini MK3 LPMiniMK3 MIDI".
* The DAW interface ("LPMiniMK3 DAW", or plain "LPMiniMK3" on Windows) is never taken: it
* belongs to a DAW's own script and does not speak Programmer mode.
*/
function matchPort(name) {
	const n = name.toLowerCase();
	if (!n.includes("lpminimk3") && !n.includes("launchpad mini mk3")) return false;
	if (n.includes("daw")) return false;
	return n.includes("midi");
}
function parse(bytes) {
	if (bytes.length < 3) return null;
	const status = bytes[0] & 240;
	const num = bytes[1];
	const value = bytes[2];
	if (status === 144 || status === 128) {
		const pos = miniMk3PadFromNote(num);
		if (!pos) return null;
		const down = status === 144 && value > 0;
		return {
			type: "pad",
			x: pos.x,
			y: pos.y,
			down,
			velocity: down ? value / 127 : 0
		};
	}
	if (status === 176) {
		const id = INPUT_BY_CC.get(num);
		if (!id) return null;
		const down = value > 0;
		return {
			type: "control",
			id,
			down,
			velocity: down ? value / 127 : 0
		};
	}
	return null;
}
/** The Launchpad Mini [MK3] profile. Pass it to `GridController` in `devices`. */
var launchpadMiniMk3 = {
	id: "novation.launchpad-mini-mk3",
	name: "Launchpad Mini MK3",
	columns: 8,
	rows: 8,
	controls: CONTROLS.map(({ cc: _cc, ...info }) => info),
	velocitySensitive: false,
	matchPort,
	openMessages: () => [launchpadProgrammerMode(PRODUCT, true)],
	closeMessages: () => [...launchpadLedMessages(PRODUCT, LEDS.map((led) => launchpadRgbSpec(led, 0, 0, 0)), 81), launchpadProgrammerMode(PRODUCT, false)],
	parse,
	padLed: miniMk3PadNote,
	controlLed: (id) => {
		const c = BY_ID.get(id);
		return c && c.led ? c.cc : -1;
	},
	leds: LEDS,
	ledMessages: (updates) => launchpadLedMessages(PRODUCT, updates.map((u) => launchpadRgbSpec(u.led, u.r, u.g, u.b)), 81)
};
//#endregion
//#region src/grid-controller/index.ts
/** Every device profile Core supports, in order of preference. */
var GRID_DEVICES = [launchpadMiniMk3];
//#endregion
export { GRID_DEVICES, GridController, GridMidiError, LAUNCHPAD_PRODUCT, MIDI_DEVICE_INQUIRY, MINI_MK3_MAX_SPECS, NOVATION_ID, findGridPorts, gridRgb, gridRgb7, launchpadBrightness, launchpadFlashSpec, launchpadHeader, launchpadLedMessages, launchpadMiniMk3, launchpadPaletteSpec, launchpadProgrammerMode, launchpadProgrammerModeQuery, launchpadPulseSpec, launchpadRgbSpec, launchpadStopTextScroll, launchpadTextScroll, miniMk3PadFromNote, miniMk3PadNote, parseDeviceInquiryReply, portPairKey, requestGridMidiAccess };
