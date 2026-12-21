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
//#region src/grid-controller/layout.ts
/** Lays out a device's pads and controls on one rectangle (row 0 at the top, column 0 at the left). */
function gridSurfaceLayout(device) {
	const out = (edge) => Math.max(0, ...device.controls.filter((c) => c.edge === edge).map((c) => (c.depth ?? 0) + 1));
	const corners = new Set(device.controls.filter((c) => c.edge === "corner").map((c) => c.index));
	const top = Math.max(out("top"), corners.has(0) || corners.has(1) ? 1 : 0);
	const bottom = Math.max(out("bottom"), corners.has(2) || corners.has(3) ? 1 : 0);
	const left = Math.max(out("left"), corners.has(0) || corners.has(3) ? 1 : 0);
	const right = Math.max(out("right"), corners.has(1) || corners.has(2) ? 1 : 0);
	const rows = top + device.rows + bottom;
	const columns = left + device.columns + right;
	const cells = [];
	for (let y = 0; y < device.rows; y++) for (let x = 0; x < device.columns; x++) cells.push({
		kind: "pad",
		x,
		y,
		row: top + y,
		col: left + x
	});
	for (const control of device.controls) {
		const d = control.depth ?? 0;
		const i = control.index;
		let row;
		let col;
		switch (control.edge) {
			case "top":
				[row, col] = [top - 1 - d, left + i];
				break;
			case "bottom":
				[row, col] = [top + device.rows + d, left + i];
				break;
			case "left":
				[row, col] = [top + i, left - 1 - d];
				break;
			case "right":
				[row, col] = [top + i, left + device.columns + d];
				break;
			default:
				row = i === 2 || i === 3 ? rows - 1 : 0;
				col = i === 1 || i === 2 ? columns - 1 : 0;
		}
		cells.push({
			kind: "control",
			control,
			row,
			col
		});
	}
	return {
		rows,
		columns,
		cells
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
* Every supported device on the connected ports, in the order of `devices`, then port order.
* Inputs and outputs are paired by name (direction words removed), then by order among the
* remaining ports of that device.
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
	/** a device found but still being asked which model it is (see `GridDevice.identify`) */
	identifying = null;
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
	/**
	* Pad and control presses and releases, and pressure and position from devices that sense
	* them. Returns an unsubscribe function.
	*/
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
		return this.sendTo(out, bytes);
	}
	sendTo(out, bytes) {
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
		if (e.type === "pressure" || e.type === "position") {
			for (const fn of this.eventListeners) fn(e);
			return;
		}
		const key = e.type === "pad" ? `${e.x},${e.y}` : `#${e.id}`;
		if (e.down) this.held.set(key, e);
		else if (!this.held.delete(key)) return;
		for (const fn of this.eventListeners) fn(e);
	};
	onIdentifyMidi = (event) => {
		const id = this.identifying;
		if (!id || !event.data) return;
		for (const fn of this.messageListeners) fn(event.data);
		const device = id.session.reply(event.data);
		if (device) this.identified(device);
	};
	alive(m = this.match) {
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
		if (this.identifying) {
			if (this.alive(this.identifying.m)) return;
			this.cancelIdentify();
		}
		if (this.match) {
			if (this.alive()) return;
			this.detach();
			this.setStatus("searching");
		}
		const found = findGridPorts(this.access, this.devices).filter((m) => this.portName === void 0 || m.name === this.portName);
		if (found.length > 0) this.attach(found[0]);
	}
	attach(m) {
		this.lastError = null;
		m.input.open?.().catch(() => void 0);
		m.output.open?.().catch(() => void 0);
		const session = m.device.identify?.();
		if (!session) {
			this.take(m);
			return;
		}
		this.identifying = {
			m,
			session,
			timer: setTimeout(() => this.identified(m.device), session.timeoutMs)
		};
		m.input.addEventListener("midimessage", this.onIdentifyMidi);
		for (const msg of session.messages) this.sendTo(m.output, msg);
	}
	identified(device) {
		const id = this.identifying;
		if (!id) return;
		this.cancelIdentify();
		this.take({
			...id.m,
			device
		});
	}
	cancelIdentify() {
		const id = this.identifying;
		if (!id) return;
		clearTimeout(id.timer);
		id.m.input.removeEventListener("midimessage", this.onIdentifyMidi);
		this.identifying = null;
	}
	/** Take the device over: listen, send its open messages, draw every LED. */
	take(m) {
		this.match = m;
		m.input.addEventListener("midimessage", this.onMidi);
		m.device.reset?.();
		for (const msg of m.device.openMessages()) this.send(msg);
		this.sent.clear();
		this.flush();
		this.setStatus("connected");
	}
	/** Stop listening to the device; release anything held. Sends nothing (the device may be gone). */
	detach() {
		this.cancelIdentify();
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
			if (up.type === "pad") delete up.releaseVelocity;
			for (const fn of this.eventListeners) fn(up);
		}
	}
	/** Hand the device back (if connected) and detach. */
	release() {
		this.cancelIdentify();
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
/** Product bytes (the 6th header byte) of the Launchpads that take SysEx. */
var LAUNCHPAD_PRODUCT = {
	miniMk3: 13,
	x: 12,
	proMk3: 14,
	/** the original Launchpad Pro (2015) */
	pro2015: 16,
	mk2: 24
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
* RGB LED messages of the Launchpad Pro (2015) and Launchpad MK2:
* `<header> 0B <LED> <red> <green> <blue> [...] F7`, each channel 0..63 on the wire. Takes 7-bit
* (0..127) colours and scales them. Split so that no message carries more than `maxGroups`
* LEDs (78 on the Pro, 80 on the MK2).
*/
function launchpadRgb63Messages(product, updates, maxGroups) {
	const to63 = (v) => Math.max(0, Math.min(63, Math.round((v & 127) * 63 / 127)));
	const out = [];
	const per = Math.max(1, Math.floor(maxGroups));
	for (let i = 0; i < updates.length; i += per) {
		const msg = [...launchpadHeader(product), 11];
		for (const u of updates.slice(i, i + per)) msg.push(u.led & 127, to63(u.r), to63(u.g), to63(u.b));
		msg.push(247);
		out.push(msg);
	}
	return out;
}
/**
* Text scrolling (command 07, MK3 models only) across the pads and the right-hand buttons; the top row and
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
//#region src/grid-controller/launchpad-programmer.ts
/** Programmer layout note (= LED number) of grid pad (x from the left, y from the top), or -1. */
function launchpadPadNote(x, y) {
	if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x > 7 || y < 0 || y > 7) return -1;
	return (8 - y) * 10 + (x + 1);
}
/** Grid position of a Programmer layout note 11..88, or null. */
function launchpadPadFromNote(note) {
	const row = Math.floor(note / 10);
	const col = note % 10;
	if (row < 1 || row > 8 || col < 1 || col > 8) return null;
	return {
		x: col - 1,
		y: 8 - row
	};
}
/**
* A row of controls along one edge, numbered `first`, `first + step`, ... from index 0.
* `labels` are `[id, label]` pairs; pass `input: false` for LEDs that are not buttons.
*/
function launchpadControlRow(edge, labels, first, step, extra = {}) {
	return labels.map(([id, label], i) => ({
		id,
		label,
		edge,
		index: i,
		...extra.depth ? { depth: extra.depth } : {},
		input: true,
		led: true,
		num: first + i * step,
		...extra.kind ? { kind: extra.kind } : {}
	}));
}
/** A `GridDevice` for a Launchpad whose grid is notes 11..88 (see the file comment). */
function createLaunchpadProfile(spec) {
	const byId = new Map(spec.controls.map((c) => [c.id, c]));
	const inputCc = /* @__PURE__ */ new Map();
	const inputNote = /* @__PURE__ */ new Map();
	for (const c of spec.controls) {
		if (!c.input) continue;
		(c.kind === "note" ? inputNote : inputCc).set(c.num, c.id);
	}
	const leds = [];
	for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) leds.push(launchpadPadNote(x, y));
	for (const c of spec.controls) if (c.led) leds.push(c.num);
	function parse(bytes) {
		if (bytes.length < 2) return null;
		const status = bytes[0] & 240;
		const num = bytes[1];
		if (status === 208) return {
			type: "pressure",
			x: null,
			y: null,
			pressure: num / 127
		};
		if (bytes.length < 3) return null;
		const value = bytes[2];
		if (status === 144 || status === 128) {
			const down = status === 144 && value > 0;
			const velocity = down ? value / 127 : 0;
			const id = inputNote.get(num);
			if (id) return {
				type: "control",
				id,
				down,
				velocity
			};
			const pos = launchpadPadFromNote(num);
			return pos ? {
				type: "pad",
				x: pos.x,
				y: pos.y,
				down,
				velocity
			} : null;
		}
		if (status === 160) {
			const pos = launchpadPadFromNote(num);
			return pos ? {
				type: "pressure",
				x: pos.x,
				y: pos.y,
				pressure: value / 127
			} : null;
		}
		if (status === 176) {
			const id = inputCc.get(num);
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
	return {
		id: spec.id,
		name: spec.name,
		columns: 8,
		rows: 8,
		controls: spec.controls.map(({ num: _num, kind: _kind, ...info }) => info),
		velocitySensitive: spec.velocitySensitive,
		matchPort: spec.matchPort,
		openMessages: spec.openMessages,
		closeMessages: () => spec.closeMessages(leds),
		parse,
		padLed: launchpadPadNote,
		controlLed: (id) => {
			const c = byId.get(id);
			return c && c.led ? c.num : -1;
		},
		leds,
		ledMessages: spec.ledMessages
	};
}
/**
* Port name check for the MK3 models, whose ports are named `<prefix> MIDI` / `<prefix> DAW`
* (and `<prefix> DIN` on the Pro [MK3]). On Windows the later interfaces of a device are
* listed as `MIDIIN2 (<name>)`, `MIDIIN3 (<name>)` and so on.
*/
function mk3PortMatcher(markers, opts) {
	return (name) => {
		const n = name.toLowerCase();
		if (!markers.some((m) => n.includes(m))) return false;
		if (n.includes("daw") || (opts.reject ?? []).some((r) => n.includes(r))) return false;
		const win = /midi(?:in|out)(\d+)/.exec(n);
		if (win) return Number(win[1]) === opts.windowsInterface;
		return n.includes("midi") || opts.windowsInterface === 1;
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
var PRODUCT$4 = LAUNCHPAD_PRODUCT.miniMk3;
/** Colour specs per LED lighting message on the Mini [MK3]. */
var MINI_MK3_MAX_SPECS = 81;
/** Programmer mode note (= LED number) of grid pad (x from the left, y from the top). */
var miniMk3PadNote = launchpadPadNote;
/** Grid position of a Programmer mode note 11..88, or null. */
var miniMk3PadFromNote = launchpadPadFromNote;
var CONTROLS$5 = [
	...launchpadControlRow("top", [
		["up", "▲"],
		["down", "▼"],
		["left", "◀"],
		["right", "▶"],
		["session", "Session"],
		["drums", "Drums"],
		["keys", "Keys"],
		["user", "User"]
	], 91, 1),
	...launchpadControlRow("right", Array.from({ length: 8 }, (_, i) => [`scene-${i + 1}`, i === 7 ? "Stop Solo Mute" : "▶"]), 89, -10),
	{
		id: "logo",
		label: "Logo",
		edge: "corner",
		index: 1,
		input: false,
		led: true,
		num: 99
	}
];
/**
* Port names: macOS "LPMiniMK3 MIDI" (In/Out), Windows "MIDIIN2 (LPMiniMK3)" /
* "MIDIOUT2 (LPMiniMK3)" for the second interface, Linux "Launchpad Mini MK3 LPMiniMK3 MIDI".
* The DAW interface ("LPMiniMK3 DAW", or plain "LPMiniMK3" on Windows) is never taken: it
* belongs to a DAW's own script and does not speak Programmer mode.
*/
var matchPort$3 = mk3PortMatcher(["lpminimk3", "launchpad mini mk3"], { windowsInterface: 2 });
var ledMessages$2 = (updates) => launchpadLedMessages(PRODUCT$4, updates.map((u) => launchpadRgbSpec(u.led, u.r, u.g, u.b)), 81);
/** The Launchpad Mini [MK3] profile. Pass it to `GridController` in `devices`. */
var launchpadMiniMk3 = createLaunchpadProfile({
	id: "novation.launchpad-mini-mk3",
	name: "Launchpad Mini MK3",
	velocitySensitive: false,
	controls: CONTROLS$5,
	matchPort: matchPort$3,
	openMessages: () => [launchpadProgrammerMode(PRODUCT$4, true)],
	closeMessages: (leds) => [...ledMessages$2(leds.map((led) => ({
		led,
		r: 0,
		g: 0,
		b: 0
	}))), launchpadProgrammerMode(PRODUCT$4, false)],
	ledMessages: ledMessages$2
});
//#endregion
//#region src/grid-controller/launchpad-x.ts
/**
* Novation Launchpad X, driven in Programmer mode.
*
* From the Launchpad X Programmer's Reference Manual and User Guide (Novation):
*   - Two USB MIDI interfaces: "LPX DAW" (first on Windows) for a DAW's Session mode, and
*     "LPX MIDI" (second on Windows) for Note, Custom and Programmer modes. We drive LPX MIDI.
*   - SysEx header F0 00 20 29 02 0C. Programmer / Live switch: 0E 01 / 0E 00.
*   - Programmer mode layout: the same numbers as the Mini [MK3]: grid notes 11..88, top row
*     CC 91..98, right column CC 89 (top) .. 19 (bottom), logo LED 99.
*   - Top row (user guide): the four arrows, Session, Note, Custom, Capture MIDI. Right column
*     (Scene Launch, with Mixer subtext top to bottom): Volume, Pan, Send A, Send B, Stop Clip,
*     Mute, Solo, Record Arm.
*   - Pads are velocity-sensitive and send aftertouch: polyphonic (A0h) or channel pressure
*     (D0h), or none, as chosen on the device (Setup > AFT, or SysEx 0B). We do not change it.
*   - LED lighting SysEx (command 03): up to 81 colour specs per message.
*/
var PRODUCT$3 = LAUNCHPAD_PRODUCT.x;
/** Colour specs per LED lighting message on the Launchpad X. */
var X_MAX_SPECS = 81;
var CONTROLS$4 = [
	...launchpadControlRow("top", [
		["up", "▲"],
		["down", "▼"],
		["left", "◀"],
		["right", "▶"],
		["session", "Session"],
		["note", "Note"],
		["custom", "Custom"],
		["capture-midi", "Capture MIDI"]
	], 91, 1),
	...launchpadControlRow("right", [
		["volume", "Volume"],
		["pan", "Pan"],
		["send-a", "Send A"],
		["send-b", "Send B"],
		["stop-clip", "Stop Clip"],
		["mute", "Mute"],
		["solo", "Solo"],
		["record-arm", "Record Arm"]
	], 89, -10),
	{
		id: "logo",
		label: "Logo",
		edge: "corner",
		index: 1,
		input: false,
		led: true,
		num: 99
	}
];
var ledMessages$1 = (updates) => launchpadLedMessages(PRODUCT$3, updates.map((u) => launchpadRgbSpec(u.led, u.r, u.g, u.b)), 81);
/** The Launchpad X profile. */
var launchpadX = createLaunchpadProfile({
	id: "novation.launchpad-x",
	name: "Launchpad X",
	velocitySensitive: true,
	controls: CONTROLS$4,
	matchPort: mk3PortMatcher(["lpx", "launchpad x"], { windowsInterface: 2 }),
	openMessages: () => [launchpadProgrammerMode(PRODUCT$3, true)],
	closeMessages: (leds) => [...ledMessages$1(leds.map((led) => ({
		led,
		r: 0,
		g: 0,
		b: 0
	}))), launchpadProgrammerMode(PRODUCT$3, false)],
	ledMessages: ledMessages$1
});
//#endregion
//#region src/grid-controller/launchpad-pro-mk3.ts
/**
* Novation Launchpad Pro [MK3], driven in Programmer mode.
*
* From the Launchpad Pro [MK3] Programmer's Reference Guide (2020-04-15) and User Guide:
*   - Three USB MIDI interfaces: "LPProMK3 MIDI" (first on Windows) for Note, Chord, Custom and
*     Programmer modes; "LPProMK3 DIN" (second) for the MIDI jacks; "LPProMK3 DAW" (third) for a
*     DAW's Session mode. We drive LPProMK3 MIDI.
*   - SysEx header F0 00 20 29 02 0E. Programmer / Live switch: 0E 01 / 0E 00. The device always
*     boots into Live mode.
*   - Programmer mode layout: grid notes 11..88; top row CC 91..98 with Shift (CC 90) above the
*     left column; left column CC 80 (top) .. 10 (bottom); right column CC 89 .. 19; two rows
*     below the grid: CC 101..108 (Track Select, next to the grid) and CC 1..8 below them;
*     logo LED 99. 106 LEDs in all.
*   - Labels: top Shift, Left, Right, Session, Note, Chord, Custom, Sequencer, Projects; left
*     Up, Down, Clear, Duplicate, Quantise, Fixed Length, Play, Record; bottom (lower row)
*     Record Arm, Mute, Solo, Volume, Pan, Sends, Device, Stop Clip. The right column is the
*     Scene Launch buttons.
*   - Pads are velocity-sensitive and send polyphonic or channel aftertouch, as set on the device.
*   - LED lighting SysEx (command 03): up to 106 colour specs per message (the whole surface).
*/
var PRODUCT$2 = LAUNCHPAD_PRODUCT.proMk3;
/** Colour specs per LED lighting message on the Launchpad Pro [MK3]. */
var PRO_MK3_MAX_SPECS = 106;
var CONTROLS$3 = [
	{
		id: "shift",
		label: "Shift",
		edge: "corner",
		index: 0,
		input: true,
		led: true,
		num: 90
	},
	...launchpadControlRow("top", [
		["left", "◀"],
		["right", "▶"],
		["session", "Session"],
		["note", "Note"],
		["chord", "Chord"],
		["custom", "Custom"],
		["sequencer", "Sequencer"],
		["projects", "Projects"]
	], 91, 1),
	...launchpadControlRow("left", [
		["up", "▲"],
		["down", "▼"],
		["clear", "Clear"],
		["duplicate", "Duplicate"],
		["quantise", "Quantise"],
		["fixed-length", "Fixed Length"],
		["play", "Play"],
		["record", "Record"]
	], 80, -10),
	...launchpadControlRow("right", Array.from({ length: 8 }, (_, i) => [`scene-${i + 1}`, "▶"]), 89, -10),
	...launchpadControlRow("bottom", Array.from({ length: 8 }, (_, i) => [`track-${i + 1}`, `Track ${i + 1}`]), 101, 1),
	...launchpadControlRow("bottom", [
		["record-arm", "Record Arm"],
		["mute", "Mute"],
		["solo", "Solo"],
		["volume", "Volume"],
		["pan", "Pan"],
		["sends", "Sends"],
		["device", "Device"],
		["stop-clip", "Stop Clip"]
	], 1, 1, { depth: 1 }),
	{
		id: "logo",
		label: "Logo",
		edge: "corner",
		index: 1,
		input: false,
		led: true,
		num: 99
	}
];
var ledMessages = (updates) => launchpadLedMessages(PRODUCT$2, updates.map((u) => launchpadRgbSpec(u.led, u.r, u.g, u.b)), 106);
/** The Launchpad Pro [MK3] profile. */
var launchpadProMk3 = createLaunchpadProfile({
	id: "novation.launchpad-pro-mk3",
	name: "Launchpad Pro MK3",
	velocitySensitive: true,
	controls: CONTROLS$3,
	matchPort: mk3PortMatcher(["lppromk3", "launchpad pro mk3"], {
		windowsInterface: 1,
		reject: ["din"]
	}),
	openMessages: () => [launchpadProgrammerMode(PRODUCT$2, true)],
	closeMessages: (leds) => [...ledMessages(leds.map((led) => ({
		led,
		r: 0,
		g: 0,
		b: 0
	}))), launchpadProgrammerMode(PRODUCT$2, false)],
	ledMessages
});
//#endregion
//#region src/grid-controller/launchpad-pro-2015.ts
/**
* Novation Launchpad Pro, the original 2015 model, driven in its Programmer layout.
*
* From the Launchpad Pro Programmer's Reference Guide 1.01 (Novation):
*   - Three USB port pairs: the first for Ableton Live ("Live"), the second for the Standalone
*     layouts (Note, Drum, Fader, Programmer), the third for the MIDI jacks. We drive the second.
*   - SysEx header F0 00 20 29 02 10. Mode selection 21 <mode> (01 = Standalone, the default);
*     Standalone layout select 2C <layout> (00 Note, 01 Drum, 02 Fader, 03 Programmer).
*   - Programmer layout (figure 14): grid notes 11..88 (row * 10 + column, row 1 at the bottom);
*     round buttons as CCs: top row 91..98, left column 80 (top) .. 10, right column 89 .. 19,
*     bottom row 1..8. The side LED is LED 99. The Setup button sends nothing.
*   - Labels (figure 4): top Up, Down, Left, Right, Session, Note, Device, User; left Shift,
*     Click, Undo, Delete, Quantise, Duplicate, Double, Record; bottom Record Arm, Track Select,
*     Mute, Solo, Volume, Pan, Sends, Stop Clip. The right column has no printed labels.
*   - Pads are velocity-sensitive with aftertouch (set on the device's setup page).
*   - RGB LEDs: 0B <LED> <R> <G> <B>, each 0..63, up to 78 LEDs per message. Set all LEDs:
*     0E <colour> (does not reach the side LED).
*/
var PRODUCT$1 = LAUNCHPAD_PRODUCT.pro2015;
/** LEDs per RGB message on the Launchpad Pro (2015). */
var PRO_2015_MAX_LEDS = 78;
var CONTROLS$2 = [
	...launchpadControlRow("top", [
		["up", "▲"],
		["down", "▼"],
		["left", "◀"],
		["right", "▶"],
		["session", "Session"],
		["note", "Note"],
		["device", "Device"],
		["user", "User"]
	], 91, 1),
	...launchpadControlRow("left", [
		["shift", "Shift"],
		["click", "Click"],
		["undo", "Undo"],
		["delete", "Delete"],
		["quantise", "Quantise"],
		["duplicate", "Duplicate"],
		["double", "Double"],
		["record", "Record"]
	], 80, -10),
	...launchpadControlRow("right", Array.from({ length: 8 }, (_, i) => [`scene-${i + 1}`, "▶"]), 89, -10),
	...launchpadControlRow("bottom", [
		["record-arm", "Record Arm"],
		["track-select", "Track Select"],
		["mute", "Mute"],
		["solo", "Solo"],
		["volume", "Volume"],
		["pan", "Pan"],
		["sends", "Sends"],
		["stop-clip", "Stop Clip"]
	], 1, 1),
	{
		id: "side-led",
		label: "Side LED",
		edge: "corner",
		index: 1,
		input: false,
		led: true,
		num: 99
	}
];
var sysex$1 = (...data) => [
	...launchpadHeader(PRODUCT$1),
	...data,
	247
];
/**
* The Standalone port pair. Expected names (not checked on hardware): macOS and Live show
* "Launchpad Pro Standalone Port"; Windows lists the second pair as "MIDIIN2 (Launchpad Pro)" /
* "MIDIOUT2 (Launchpad Pro)". Linux (ALSA) names ports "... MIDI 2". The Pro [MK3] ("LPProMK3")
* is a different profile.
*/
function matchPort$2(name) {
	const n = name.toLowerCase();
	if (!n.includes("launchpad pro") || n.includes("mk3") || n.includes("lppro")) return false;
	return n.includes("standalone") || /midi(?:in|out)2\b/.test(n) || /midi 2\b/.test(n);
}
/** The Launchpad Pro (2015) profile. */
var launchpadPro2015 = createLaunchpadProfile({
	id: "novation.launchpad-pro-2015",
	name: "Launchpad Pro (2015)",
	velocitySensitive: true,
	controls: CONTROLS$2,
	matchPort: matchPort$2,
	openMessages: () => [sysex$1(33, 1), sysex$1(44, 3)],
	closeMessages: () => [
		sysex$1(14, 0),
		sysex$1(11, 99, 0, 0, 0),
		sysex$1(44, 0)
	],
	ledMessages: (updates) => launchpadRgb63Messages(PRODUCT$1, updates, 78)
});
//#endregion
//#region src/grid-controller/launchpad-mk2.ts
/**
* Novation Launchpad MK2 (2015, RGB), driven in its Session layout.
*
* From the Launchpad MK2 Programmer's Reference Manual 1.03 (Novation):
*   - SysEx header F0 00 20 29 02 18. Layout select 22 <layout> (00 = Session).
*   - Session layout, channel 1: the grid is notes 11..88 (row * 10 + column, row 1 at the
*     bottom) and the round buttons on the right are NOTES 19..89 (top = 89). The top row is
*     CC 104..111 in every layout (104 = cursor up, 106 = cursor left).
*   - Presses: Note On / CC with 127, releases with 0. No velocity or pressure.
*   - RGB LEDs: 0B <LED> <R> <G> <B>, each 0..63, up to 80 LEDs per message; LED numbers are the
*     Session layout numbers with the top row as 104..111. Set all LEDs: 0E <colour>.
*   - Labels: top row cursor up, down, left, right (the manual's examples), then Session,
*     User 1, User 2, Mixer (named as buttons in the bootloader section; CC 111 is Mixer). The right column is the scene launch
*     buttons; their printed labels are not given in the manual.
*/
var PRODUCT = LAUNCHPAD_PRODUCT.mk2;
/** LEDs per RGB message on the Launchpad MK2. */
var MK2_MAX_LEDS = 80;
var CONTROLS$1 = [...launchpadControlRow("top", [
	["up", "▲"],
	["down", "▼"],
	["left", "◀"],
	["right", "▶"],
	["session", "Session"],
	["user-1", "User 1"],
	["user-2", "User 2"],
	["mixer", "Mixer"]
], 104, 1), ...launchpadControlRow("right", Array.from({ length: 8 }, (_, i) => [`scene-${i + 1}`, "▶"]), 89, -10, { kind: "note" })];
var sysex = (...data) => [
	...launchpadHeader(PRODUCT),
	...data,
	247
];
/** "Launchpad MK2" (one port pair; Windows may number several units "2- Launchpad MK2"). */
function matchPort$1(name) {
	const n = name.toLowerCase();
	return n.includes("launchpad mk2") && !n.includes("mini");
}
/** The Launchpad MK2 profile. */
var launchpadMk2 = createLaunchpadProfile({
	id: "novation.launchpad-mk2",
	name: "Launchpad MK2",
	velocitySensitive: false,
	controls: CONTROLS$1,
	matchPort: matchPort$1,
	openMessages: () => [sysex(34, 0)],
	closeMessages: () => [sysex(14, 0)],
	ledMessages: (updates) => launchpadRgb63Messages(PRODUCT, updates, 80)
});
//#endregion
//#region src/grid-controller/launchpad-legacy.ts
/** X-Y layout note of grid pad (x from the left, y from the top), or -1. */
function legacyLaunchpadPadNote(x, y) {
	if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x > 7 || y < 0 || y > 7) return -1;
	return 16 * y + x;
}
/**
* The colour byte for 7-bit RGB: each of red and green to 4 levels (0..3). There is no blue
* LED, so blue is added half to red and half to green (blue shows as dim amber rather than off).
*/
function legacyLaunchpadColour(r, g, b) {
	const level = (v) => v < 12 ? 0 : v < 50 ? 1 : v < 95 ? 2 : 3;
	const red = level(Math.min(127, r + b / 2));
	return 16 * level(Math.min(127, g + b / 2)) + red + 12;
}
var TOP = [
	["up", "▲"],
	["down", "▼"],
	["left", "◀"],
	["right", "▶"],
	["session", "Session"],
	["user-1", "User 1"],
	["user-2", "User 2"],
	["mixer", "Mixer"]
];
var CONTROLS = [...TOP.map(([id, label], i) => ({
	id,
	label,
	edge: "top",
	index: i,
	input: true,
	led: true,
	num: 104 + i,
	cc: true
})), ...Array.from({ length: 8 }, (_, i) => ({
	id: `scene-${i + 1}`,
	label: "▶",
	edge: "right",
	index: i,
	input: true,
	led: true,
	num: 16 * i + 8,
	cc: false
}))];
/** LED numbers: the note for the grid and right column, 128 + index for the top row (CCs). */
var TOP_LED = 128;
var BY_ID = new Map(CONTROLS.map((c) => [c.id, c]));
var LEDS = [];
for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) LEDS.push(legacyLaunchpadPadNote(x, y));
for (const c of CONTROLS) LEDS.push(c.cc ? TOP_LED + c.index : c.num);
function parse(bytes) {
	if (bytes.length < 3) return null;
	const status = bytes[0] & 240;
	const num = bytes[1];
	const value = bytes[2];
	if (status === 144 || status === 128) {
		const down = status === 144 && value > 0;
		const velocity = down ? 1 : 0;
		const row = num >> 4;
		const col = num & 15;
		if (row > 7 || col > 8) return null;
		if (col === 8) return {
			type: "control",
			id: `scene-${row + 1}`,
			down,
			velocity
		};
		return {
			type: "pad",
			x: col,
			y: row,
			down,
			velocity
		};
	}
	if (status === 176 && num >= 104 && num <= 111) {
		const down = value > 0;
		return {
			type: "control",
			id: TOP[num - 104][0],
			down,
			velocity: down ? 1 : 0
		};
	}
	return null;
}
/**
* "Launchpad", "Launchpad S", "Launchpad Mini" (MK1/MK2), with or without a number prefix on
* Windows. Every newer Launchpad has a marker in its port name and its own profile.
*/
function matchPort(name) {
	const n = name.toLowerCase();
	if (!n.includes("launchpad")) return false;
	return ![
		"pro",
		"mk2",
		"mk3",
		"lpx",
		"launchpad x",
		"lpmini",
		"lppro"
	].some((m) => n.includes(m));
}
/** The Launchpad / Launchpad S / Launchpad Mini (MK1, MK2) profile. */
var launchpadLegacy = {
	id: "novation.launchpad-legacy",
	name: "Launchpad / Launchpad S / Launchpad Mini",
	columns: 8,
	rows: 8,
	controls: CONTROLS.map(({ num: _num, cc: _cc, ...info }) => info),
	velocitySensitive: false,
	matchPort,
	openMessages: () => [[
		176,
		0,
		0
	], [
		176,
		0,
		1
	]],
	closeMessages: () => [[
		176,
		0,
		0
	]],
	parse,
	padLed: legacyLaunchpadPadNote,
	controlLed: (id) => {
		const c = BY_ID.get(id);
		if (!c) return -1;
		return c.cc ? TOP_LED + c.index : c.num;
	},
	leds: LEDS,
	ledMessages: (updates) => updates.map((u) => {
		const colour = legacyLaunchpadColour(u.r, u.g, u.b);
		return u.led >= TOP_LED ? [
			176,
			104 + (u.led - TOP_LED),
			colour
		] : [
			144,
			u.led & 127,
			colour
		];
	})
};
//#endregion
//#region src/grid-controller/linnstrument.ts
/** One NRPN as six CC messages on `channel` (0..15). */
function linnstrumentNrpn(channel, param, value) {
	const st = 176 | channel & 15;
	return [
		[
			st,
			99,
			param >> 7 & 127
		],
		[
			st,
			98,
			param & 127
		],
		[
			st,
			6,
			value >> 7 & 127
		],
		[
			st,
			38,
			value & 127
		],
		[
			st,
			101,
			127
		],
		[
			st,
			100,
			127
		]
	];
}
/** The light colours, by CC 22 value. */
var LINNSTRUMENT_COLOURS = [
	{
		value: 1,
		name: "red",
		r: 255,
		g: 0,
		b: 0
	},
	{
		value: 2,
		name: "yellow",
		r: 255,
		g: 255,
		b: 0
	},
	{
		value: 3,
		name: "green",
		r: 0,
		g: 255,
		b: 0
	},
	{
		value: 4,
		name: "cyan",
		r: 0,
		g: 255,
		b: 255
	},
	{
		value: 5,
		name: "blue",
		r: 0,
		g: 0,
		b: 255
	},
	{
		value: 6,
		name: "magenta",
		r: 255,
		g: 0,
		b: 255
	},
	{
		value: 8,
		name: "white",
		r: 255,
		g: 255,
		b: 255
	},
	{
		value: 9,
		name: "orange",
		r: 255,
		g: 128,
		b: 0
	},
	{
		value: 10,
		name: "lime",
		r: 128,
		g: 255,
		b: 0
	},
	{
		value: 11,
		name: "pink",
		r: 255,
		g: 0,
		b: 128
	}
];
/**
* The nearest light colour (CC 22 value) for a 7-bit RGB colour, or 7 (off) when it is dark.
* Brightness cannot be set per cell, so only the hue counts above the darkness threshold.
*/
function linnstrumentColour(r, g, b) {
	const max = Math.max(r, g, b);
	if (max < 16) return 7;
	const n = [
		r / max,
		g / max,
		b / max
	];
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
var SWITCHES = [
	["global-settings", "Global Settings"],
	["split", "Split"],
	["switch-2", "Switch 2"],
	["switch-1", "Switch 1"],
	["octave", "Octave"],
	["volume", "Volume"],
	["preset", "Preset"],
	["per-split", "Per-Split Settings"]
];
/** X units per cell (the firmware doc: about 171). */
var X_PER_CELL = 171;
/** Rows of the surface. */
var ROWS = 8;
/** LED number of a cell: row * 32 + column (row 0 = bottom, column 0 = switch column). */
var cellLed = (column, row) => row * 32 + column;
/**
* Reads NRPNs (CC 99, 98, 6, 38) and RPNs (CC 101, 100, 6, 38) per channel, so that CC 6 and 38
* count as data entry only inside one of those, and NRPN replies can be read.
*/
var NrpnReader = class {
	/** 0 idle, 1 number MSB seen, 2 number complete, 3 value MSB seen */
	stage = new Array(16).fill(0);
	rpn = new Array(16).fill(false);
	param = new Array(16).fill(0);
	valueMsb = new Array(16).fill(0);
	reset() {
		this.stage.fill(0);
	}
	/** Feeds one CC: `'data'` if it was (N)RPN traffic, a completed NRPN, or null (an ordinary CC). */
	feed(ch, cc, v) {
		const st = this.stage[ch];
		if (cc === 99 || cc === 101) {
			const isRpn = cc === 101;
			this.stage[ch] = isRpn && v === 127 ? 0 : 1;
			this.rpn[ch] = isRpn;
			this.param[ch] = v << 7;
			return "data";
		}
		if (cc === 98 || cc === 100) {
			if (st !== 1 || this.rpn[ch] !== (cc === 100)) {
				this.stage[ch] = 0;
				return "data";
			}
			this.param[ch] |= v;
			this.stage[ch] = this.rpn[ch] && v === 127 ? 0 : 2;
			return "data";
		}
		if (cc === 6 && st === 2) {
			this.valueMsb[ch] = v;
			this.stage[ch] = 3;
			return "data";
		}
		if (cc === 38 && st === 3) {
			this.stage[ch] = 0;
			if (this.rpn[ch]) return "data";
			return {
				param: this.param[ch],
				value: this.valueMsb[ch] << 7 | v
			};
		}
		return null;
	}
};
/** A LinnStrument profile. `linnstrument`, `linnstrument128` and `linnstrument200` are ready-made ones. */
function createLinnStrument(opts = {}) {
	const model = opts.model ?? "auto";
	const columns = model === 128 ? 16 : 25;
	const pressure = opts.pressure ?? true;
	const wantX = opts.x ?? false;
	const wantY = opts.y ?? false;
	const slide = opts.slide ?? false;
	const controls = SWITCHES.map(([id, label], row) => ({
		id,
		label,
		edge: "left",
		index: 7 - row,
		input: row !== 0,
		led: row !== 0,
		row
	}));
	const byId = new Map(controls.map((c) => [c.id, c]));
	const leds = [];
	for (let row = 0; row < ROWS; row++) for (let col = row === 0 ? 1 : 0; col <= columns; col++) leds.push(cellLed(col, row));
	/** the colour value last sent to each cell, for the 'auto' profile's out-of-range guard */
	const shown = /* @__PURE__ */ new Map();
	const resetShown = () => {
		shown.clear();
		shown.set(cellLed(0, 0), 2);
	};
	resetShown();
	const nrpn = new NrpnReader();
	const xLsb = new Array(512).fill(0);
	const padLed = (x, y) => Number.isInteger(x) && Number.isInteger(y) && x >= 0 && x < columns && y >= 0 && y < ROWS ? cellLed(x + 1, 7 - y) : -1;
	function parse(bytes) {
		if (bytes.length < 3) return null;
		const status = bytes[0] & 240;
		const ch = bytes[0] & 15;
		const num = bytes[1];
		const value = bytes[2];
		if (status === 176) {
			if (nrpn.feed(ch, num, value) !== null) return null;
		}
		if (ch >= ROWS) return null;
		const row = ch;
		const y = 7 - row;
		if (status === 144 || status === 128) {
			if (num > columns) return null;
			const down = status === 144 && value > 0;
			if (num === 0) {
				const c = controls[row];
				if (!c.input) return null;
				return {
					type: "control",
					id: c.id,
					down,
					velocity: down ? value / 127 : 0
				};
			}
			if (down) return {
				type: "pad",
				x: num - 1,
				y,
				down,
				velocity: value / 127
			};
			return status === 128 ? {
				type: "pad",
				x: num - 1,
				y,
				down: false,
				velocity: 0,
				releaseVelocity: value / 127
			} : {
				type: "pad",
				x: num - 1,
				y,
				down: false,
				velocity: 0
			};
		}
		if (status === 160) {
			if (num < 1 || num > columns) return null;
			return {
				type: "pressure",
				x: num - 1,
				y,
				pressure: value / 127
			};
		}
		if (status === 176) {
			if (num >= 33 && num <= 32 + columns) {
				xLsb[ch * 32 + (num - 32)] = value;
				return null;
			}
			if (num >= 1 && num <= columns) {
				const raw = value << 7 | xLsb[ch * 32 + num];
				return {
					type: "position",
					x: num - 1,
					y,
					axis: "x",
					value: raw / X_PER_CELL - (num - 1),
					raw
				};
			}
			if (num >= 65 && num <= 64 + columns) return {
				type: "position",
				x: num - 65,
				y,
				axis: "y",
				value: value / 127,
				raw: value
			};
		}
		return null;
	}
	function openMessages() {
		const out = linnstrumentNrpn(0, 245, 1);
		for (let ch = 0; ch < ROWS; ch++) {
			if (slide) out.push([
				176 | ch,
				9,
				1
			]);
			if (wantX) out.push([
				176 | ch,
				10,
				1
			]);
			if (wantY) out.push([
				176 | ch,
				11,
				1
			]);
			if (pressure) out.push([
				176 | ch,
				12,
				1
			]);
		}
		return out;
	}
	function ledMessages(updates) {
		const out = [];
		let curCol = -1;
		let curRow = -1;
		const cursor = (col, row) => {
			if (col !== curCol) out.push([
				176,
				20,
				col
			]);
			if (row !== curRow) out.push([
				176,
				21,
				row
			]);
			curCol = col;
			curRow = row;
		};
		for (const u of updates) {
			const col = u.led % 32;
			const row = Math.floor(u.led / 32);
			const colour = linnstrumentColour(u.r, u.g, u.b);
			shown.set(u.led, colour);
			if (model === "auto" && col > 16) {
				cursor(0, row);
				out.push([
					176,
					20,
					col
				]);
				curCol = col;
				out.push([
					176,
					22,
					colour
				]);
				cursor(0, row);
				out.push([
					176,
					22,
					shown.get(cellLed(0, row)) ?? 7
				]);
				continue;
			}
			cursor(col, row);
			out.push([
				176,
				22,
				colour
			]);
		}
		return out;
	}
	const device = {
		id: model === 128 ? "linnstrument.128" : model === 200 ? "linnstrument.200" : "linnstrument",
		name: model === 128 ? "LinnStrument 128" : model === 200 ? "LinnStrument 200" : "LinnStrument",
		columns,
		rows: ROWS,
		controls: controls.map(({ row: _row, ...info }) => info),
		velocitySensitive: true,
		matchPort: (name) => name.toLowerCase().includes("linnstrument"),
		openMessages,
		closeMessages: () => linnstrumentNrpn(0, 245, 0),
		parse,
		reset: () => {
			nrpn.reset();
			xLsb.fill(0);
			resetShown();
		},
		padLed,
		controlLed: (id) => {
			const c = byId.get(id);
			return c && c.led ? cellLed(0, c.row) : -1;
		},
		leds,
		ledMessages
	};
	if (model === "auto") device.identify = () => {
		const reader = new NrpnReader();
		return {
			messages: linnstrumentNrpn(15, 299, 272),
			timeoutMs: opts.identifyTimeoutMs ?? 400,
			reply: (bytes) => {
				if (bytes.length < 3 || (bytes[0] & 240) !== 176) return null;
				const r = reader.feed(bytes[0] & 15, bytes[1], bytes[2]);
				if (r === null || r === "data" || r.param !== 272) return null;
				if (r.value !== 128 && r.value !== 200) return null;
				return createLinnStrument({
					...opts,
					model: r.value
				});
			}
		};
	};
	return device;
}
/** LinnStrument of either size: asks the model (firmware 2.4.0+), else lays out a 200. */
var linnstrument = createLinnStrument();
/** LinnStrument 128: 16 x 8 playing cells. */
var linnstrument128 = createLinnStrument({ model: 128 });
/** LinnStrument 200: 25 x 8 playing cells. */
var linnstrument200 = createLinnStrument({ model: 200 });
//#endregion
//#region src/grid-controller/index.ts
/**
* Every device profile Core supports. Their port names do not overlap, so the order only
* decides which device is taken when several are plugged in (the first found wins; pass
* `portName` to choose).
*/
var GRID_DEVICES = [
	launchpadProMk3,
	launchpadX,
	launchpadMiniMk3,
	launchpadPro2015,
	launchpadMk2,
	launchpadLegacy,
	linnstrument
];
//#endregion
export { GRID_DEVICES, GridController, GridMidiError, LAUNCHPAD_PRODUCT, LINNSTRUMENT_COLOURS, MIDI_DEVICE_INQUIRY, MINI_MK3_MAX_SPECS, MK2_MAX_LEDS, NOVATION_ID, PRO_2015_MAX_LEDS, PRO_MK3_MAX_SPECS, X_MAX_SPECS, createLaunchpadProfile, createLinnStrument, findGridPorts, gridRgb, gridRgb7, gridSurfaceLayout, launchpadBrightness, launchpadControlRow, launchpadFlashSpec, launchpadHeader, launchpadLedMessages, launchpadLegacy, launchpadMiniMk3, launchpadMk2, launchpadPadFromNote, launchpadPadNote, launchpadPaletteSpec, launchpadPro2015, launchpadProMk3, launchpadProgrammerMode, launchpadProgrammerModeQuery, launchpadPulseSpec, launchpadRgb63Messages, launchpadRgbSpec, launchpadStopTextScroll, launchpadTextScroll, launchpadX, legacyLaunchpadColour, legacyLaunchpadPadNote, linnstrument, linnstrument128, linnstrument200, linnstrumentColour, linnstrumentNrpn, miniMk3PadFromNote, miniMk3PadNote, mk3PortMatcher, parseDeviceInquiryReply, portPairKey, requestGridMidiAccess };
