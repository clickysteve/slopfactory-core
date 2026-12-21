# Grid controllers

`@slopfactory/core/grid-controller` lets any Slop Factory application use a MIDI grid
controller (a grid of pads with LEDs, and buttons around it) through Web MIDI, without knowing
the hardware's MIDI implementation. Supported devices:

| Device | Profile | Grid | Velocity | Pressure | LEDs | Section |
|---|---|---|---|---|---|---|
| Novation Launchpad Mini [MK3] | `launchpadMiniMk3` | 8 x 8 | no | no | RGB, 7 bit | 8 |
| Novation Launchpad X | `launchpadX` | 8 x 8 | yes | yes | RGB, 7 bit | 9 |
| Novation Launchpad Pro [MK3] | `launchpadProMk3` | 8 x 8 | yes | yes | RGB, 7 bit | 10 |
| Novation Launchpad Pro (2015) | `launchpadPro2015` | 8 x 8 | yes | yes | RGB, 6 bit | 11 |
| Novation Launchpad MK2 | `launchpadMk2` | 8 x 8 | no | no | RGB, 6 bit | 12 |
| Novation Launchpad, Launchpad S, Launchpad Mini (MK1, MK2) | `launchpadLegacy` | 8 x 8 | no | no | red / green, 4 levels each | 13 |
| Roger Linn Design LinnStrument 128 / 200 | `linnstrument` (either), `linnstrument128`, `linnstrument200` | 16 x 8 / 25 x 8 | yes | yes, plus X/Y position | 10 colours | 14 |

This document is the reference for using the module and for each device's MIDI implementation.
Everything about the hardware comes from the vendors' own documents (section 17), not from
memory; the few things that are inferred say so. Nothing has been run on real hardware yet:
section 15 lists what needs a device.

Contents:

1. [What it provides](#1-what-it-provides)
2. [Quick start](#2-quick-start)
3. [Browser requirements and Web MIDI permissions](#3-browser-requirements-and-web-midi-permissions)
4. [Detecting and connecting](#4-detecting-and-connecting)
5. [Receiving pad and button events](#5-receiving-pad-and-button-events)
6. [Controlling LEDs](#6-controlling-leds)
7. [Disconnection, reconnection and cleanup](#7-disconnection-reconnection-and-cleanup)
8. [Launchpad Mini [MK3] MIDI implementation](#8-launchpad-mini-mk3-midi-implementation)
9. [Launchpad X](#9-launchpad-x-midi-implementation)
10. [Launchpad Pro [MK3]](#10-launchpad-pro-mk3-midi-implementation)
11. [Launchpad Pro (2015)](#11-launchpad-pro-2015-midi-implementation)
12. [Launchpad MK2](#12-launchpad-mk2-midi-implementation)
13. [Launchpad, Launchpad S and Launchpad Mini (MK1, MK2)](#13-launchpad-launchpad-s-and-launchpad-mini-mk1-mk2)
14. [LinnStrument 128 and 200](#14-linnstrument-128-and-200)
15. [What needs a real device](#15-what-needs-a-real-device)
16. [Adding another controller](#16-adding-another-controller)
17. [Sources](#17-sources)

## 1. What it provides

| Part | File | What it does |
|---|---|---|
| Types | `src/grid-controller/types.ts` | Grid coordinates, colours, events, and the `GridDevice` contract every device profile fulfils |
| Surface layout | `src/grid-controller/layout.ts` | `gridSurfaceLayout(device)`: where every pad and control sits on one rectangle, for drawing an on-screen copy of any device |
| Web MIDI | `src/grid-controller/webmidi.ts` | `requestGridMidiAccess()` (asks for SysEx, maps failures to error codes), `findGridPorts()` (finds supported devices and pairs their input and output ports) |
| Controller | `src/grid-controller/controller.ts` | `GridController`: connects, takes the device over, emits events, keeps LED state, sends only changed LEDs, handles unplug/replug, page hide and `close()` |
| Novation messages | `src/grid-controller/novation.ts` | The SysEx messages shared by the Mini [MK3], X and Pro [MK3]: header, Programmer/Live switch, LED lighting (RGB, palette, flash, pulse), text scroll, brightness, Device Inquiry; the 2015 models' 6-bit RGB message |
| Launchpad layout and factory | `src/grid-controller/launchpad-programmer.ts` | The shared 11..88 grid numbering, `createLaunchpadProfile` (parsing, LEDs, controls from a description), port-name rules for the MK3 models |
| Device profiles | `src/grid-controller/launchpad-mini-mk3.ts`, `launchpad-x.ts`, `launchpad-pro-mk3.ts`, `launchpad-pro-2015.ts`, `launchpad-mk2.ts`, `launchpad-legacy.ts`, `linnstrument.ts` | One per device (sections 8 to 14): port matching, coordinate mapping, controls, input parsing, LED messages |
| Index | `src/grid-controller/index.ts` | Exports all of the above and `GRID_DEVICES` (every supported profile) |
| Hardware tester | `tools/grid-tester/` | A page that exercises a real device without any instrument (`npm run grid-tester`) |
| Tests | `test/grid-controller.test.ts`, `e2e/grid-controller.spec.ts` | Byte vectors from the documents, mapping, parsing, LED generation, a port-name table across every profile, connection life cycle and model identification (unit); the built package in Chromium (browser) |

The rule that keeps it small: **the controller knows no MIDI numbers, and a device profile knows
no Web MIDI.** A profile is a plain object of pure functions (bytes in, bytes out), so it is
tested without a browser and adding a device touches nothing else.

Deliberately not included (add them when an application needs them): MIDI clock to the device
(for synced flashing), palette-based LED state in the controller, Launchpad Custom modes, DAW
mode and faders, several devices in one controller (use one `GridController` per device),
LED animation helpers, the LinnStrument's text and light-run messages (firmware 2.4.0).

## 2. Quick start

Install Core (a tag that includes this module: 0.6.0 for the Mini [MK3] alone, 0.7.0 for every
device here) as `docs/RELEASING.md` describes:

```bash
npm install "git+https://github.com/clickysteve/slopfactory-core.git#v0.7.0"
```

Then:

```ts
import {
  GRID_DEVICES,
  GridController,
  GridMidiError,
  requestGridMidiAccess,
} from '@slopfactory/core/grid-controller';

connectButton.onclick = async () => {
  let access;
  try {
    access = await requestGridMidiAccess(); // shows the browser's MIDI + SysEx prompt
  } catch (e) {
    if (e instanceof GridMidiError) showMessage(e.code, e.message); // unsupported | insecure | denied | failed
    return;
  }

  const grid = new GridController({ access, devices: GRID_DEVICES });

  grid.onStatus((s) => showStatus(s.status, s.device?.name)); // searching / connected / ...

  grid.onEvent((e) => {
    if (e.type === 'pad' && e.down) {
      toggleStep(e.x, e.y);
      grid.setPad(e.x, e.y, isOn(e.x, e.y) ? '#ff8000' : null);
    }
    if (e.type === 'control' && e.id === 'right' && e.down) nextPage();
    // e.type 'pressure' and 'position' come from pressure-sensitive devices; ignore them if unused
  });

  grid.setControl('logo', '#ffffff'); // can be set before a device is connected
  grid.start(); // connects now, or when a supported device is plugged in
};

// later, when the application no longer wants the controller:
// grid.close();   // all LEDs off, device handed back (Live mode on a Launchpad), listeners removed
```

`tools/grid-tester/main.ts` is a complete, working example (about 250 lines).

## 3. Browser requirements and Web MIDI permissions

* **Web MIDI with SysEx is required** for the Launchpads with RGB LEDs, which are switched into
  Programmer mode (or a layout) and lit with SysEx messages. The legacy Launchpads and the
  LinnStrument need no SysEx, but `requestGridMidiAccess()` asks for it by default; pass
  `{ sysex: false }` to ask for plain MIDI when only those are used.
* **Secure context.** Web MIDI is only available on https pages and `http://localhost`.
  `requestGridMidiAccess()` rejects with code `insecure` elsewhere.
* **Permission prompt.** Chromium-based browsers ask the user to allow the site to "control and
  reprogram your MIDI devices" when SysEx is requested (recent versions prompt for any MIDI
  access). Call `requestGridMidiAccess()` from a user gesture (a Connect button) so the prompt
  appears at a sensible moment; a refusal rejects with code `denied`. A site that was refused
  stays refused until the user changes the site permission in the browser.
* **Browser support** (at the time of writing; check before relying on it):
  * Chrome, Edge, Opera and other Chromium browsers on macOS, Windows, Linux, ChromeOS and
    Android: supported. This is what Core is tested with.
  * Firefox (108 and later): supported. Firefox asks the user to install a generated "site
    permission add-on" the first time a site requests MIDI.
  * Safari (macOS and iOS) and every iOS browser: no Web MIDI. `requestGridMidiAccess()`
    rejects with `unsupported`.
* **A machine with no MIDI system** (Linux with no ALSA sequencer, such as containers and CI
  runners) makes Chromium reject with `InvalidStateError: Platform dependent initialization
  failed`; `requestGridMidiAccess()` turns that into code `failed`.
* **Port sharing.** Web MIDI ports are not exclusive. A DAW, Novation Components, the
  LinnStrument editor, another tab or another application driving the same device will fight
  over its mode and LEDs. Close them first. DAWs normally use a Launchpad's DAW interface, which
  this module never touches, but a DAW with a Launchpad script will still put the device in its
  own mode.
* **One page at a time.** Each tab that opens the device sends its own messages; have only one
  tab own a controller.
* **Timing.** Messages are sent immediately (no Web MIDI timestamps). LED changes are batched per
  microtask, so many `setPad` calls in one task go out as one SysEx message.

## 4. Detecting and connecting

```ts
const access = await requestGridMidiAccess();          // { sysex: true } by default
const grid = new GridController({
  access,
  devices: GRID_DEVICES,     // profiles to look for, in order of preference
  portName: undefined,       // optional: only the device on this input port name
  autoFlush: true,           // send LED changes on the next microtask (default)
  releaseOnPageHide: true,   // hand the device back on pagehide, take it again on pageshow (default)
});
grid.start();
```

* `start()` looks at the connected ports now and again on every Web MIDI `statechange`
  (plug, unplug). The first supported device found is taken over: the first profile in
  `devices` that matches a port, on the first such port. No two profiles match the same port
  name (a test checks a table of real and expected names), so the order only matters when
  several devices are plugged in.
* **Identifying the model.** A profile with an `identify()` hook (the `linnstrument` profile,
  because both sizes share one port name) is asked first: the controller sends its query,
  stays `searching` while it waits, and takes the device over with the profile the reply names,
  or with the matched profile after the timeout (section 14).
* `grid.status`: `'idle'` (not started, or released while the page is hidden), `'searching'`,
  `'connected'`, `'closed'`.
* `grid.device`: the connected device's profile (`name`, `columns`, `rows`, `controls`,
  `velocitySensitive`), or `null`. Grids differ in size (a LinnStrument 200 is 25 x 8), so read
  `columns` and `rows` rather than assuming 8 x 8.
* `grid.info`: `{ status, device, portName, error }`; `onStatus(fn)` is called with it on every
  change. `error` holds the last failure to send (for example when SysEx was not granted).
* **Finding devices without connecting** (for a device picker):
  `findGridPorts(access, GRID_DEVICES)` returns `{ device, input, output, name }[]` for every
  supported device on connected ports. Pass the chosen `name` as `portName`.
* **Several devices**: one `GridController` per device, each with its `portName`. On Windows, a
  second identical device's ports are named with a prefix such as `2- MIDIIN2 (LPMiniMK3)`.
  For a Launchpad Mini [MK3] Novation also provides a USB device ID (1 to 16) in the
  bootloader (section 8.9); give each device its own.
* **How ports are matched.** Each profile's `matchPort(name)` decides which port names belong to
  it (for the Mini [MK3]: the "MIDI" interface, never the "DAW" one, section 8.1; for the
  Launchpad Pro (2015): the Standalone port, section 11). The input and
  output of one device are paired by name with direction words removed (`MIDIIN2 (LPMiniMK3)`
  pairs with `MIDIOUT2 (LPMiniMK3)`, `LPMiniMK3 MIDI In` with `LPMiniMK3 MIDI Out`), then by
  order.
* **Taking over** sends the profile's `openMessages()` (for the Mini [MK3]: Programmer mode; for
  the LinnStrument: User Firmware Mode and the per-row options) and then every LED, so the
  device shows exactly the application's LED state.

## 5. Receiving pad and button events

```ts
const stop = grid.onEvent((e) => {
  switch (e.type) {
    case 'pad':
      // e.x from the left, e.y from the TOP (0-based), e.down, e.velocity (0..1),
      // e.releaseVelocity on release from devices that measure it (LinnStrument)
      break;
    case 'control':
      // e.id ('up', 'session', 'scene-1', ...), e.down, e.velocity
      break;
    case 'pressure':
      // e.x, e.y of the pressed pad (both null for channel pressure), e.pressure (0..1)
      break;
    case 'position':
      // LinnStrument with X / Y enabled: e.x, e.y, e.axis ('x' | 'y'), e.value (about 0..1 across the pad), e.raw
      break;
  }
});
stop(); // unsubscribe
```

Code that only cares about presses can ignore the other types, but TypeScript code that reads
`e.down` after ruling out only `'pad'` must now check for `'control'` (the union grew in 0.7.0).

* **Coordinates** are the same on every device and match how an application draws a grid on
  screen: `x` = column from the left, `y` = row from the top, both from 0. The hardware's own
  numbering (the Launchpad counts rows from the bottom) never reaches the application.
* **Controls** outside the grid have stable ids, labels and positions in `grid.device.controls`
  (`{ id, label, edge: 'top' | 'right' | 'left' | 'bottom' | 'corner', index, depth?, input,
  led }`), so an application can either name a specific button (`'session'`) or assign
  functions by position (`edge === 'right'`, `index` 0 = top) and work on any device. `index`
  counts grid cells along the edge; `depth` 1 marks a second row on the same edge (the Pro
  [MK3]'s lowest row); corners are indexed 0 top-left, 1 top-right, 2 bottom-right, 3
  bottom-left. Each device's ids are in its section.
* **Drawing the device on screen**: `gridSurfaceLayout(grid.device)` returns `{ rows, columns,
  cells }`, every pad and control with its row and column on one rectangle (a Mini [MK3] is
  9 x 9, a Pro [MK3] 11 x 10, a LinnStrument 200 8 x 26). The tester draws its mirror from it.
* **Velocity** is 0..1. Devices without velocity-sensitive pads (`device.velocitySensitive ===
  false`, as on the Mini [MK3], MK2 and legacy Launchpads) report every press at full velocity;
  use a fixed velocity for notes placed from them.
* **Pressure and position** are not presses: they do not change `isPadDown`, and they are not
  paired with releases. A Launchpad sends pressure as polyphonic aftertouch or as channel
  pressure depending on its own setting; the module does not change device settings.
* **Press and release always pair up.** Each press is followed by exactly one release, even when
  the device is unplugged while a pad is held (the controller sends the releases itself) or a
  release arrives with no press (it is dropped). `grid.isPadDown(x, y)` and
  `grid.isControlDown(id)` give the held state for hold-and-press combinations.
* **Anything else the device sends** (SysEx replies such as the Device Inquiry answer) reaches
  `grid.onMessage((bytes) => ...)`, which sees every incoming message, events included.

## 6. Controlling LEDs

```ts
grid.setPad(x, y, '#ff0000');                 // one pad
grid.setPad(x, y, { r: 255, g: 128, b: 0 });  // RGB 0..255
grid.setPad(x, y, null);                      // off
grid.setControl('scene-1', '#00ff00');        // a button or the logo, by id
grid.setGrid([['#f00', null, '#0f0'], ...]);  // rows[y][x], top row first; missing entries untouched
grid.fillPads('#202020');                     // every pad (controls untouched)
grid.clear();                                 // everything off, pads and controls
grid.flush();                                 // send now (otherwise on the next microtask)
grid.redraw();                                // resend every LED
```

* **Colours**: `'#rrggbb'`, `'#rgb'`, `{ r, g, b }` (0..255) or `null`. Unreadable strings are
  off. The controller works in 7 bits per channel (0..127), so values are scaled by 127/255; any
  channel below 2 (out of 255) rounds to 0, so `'#010101'` is off and `'#020202'` is the dimmest
  grey. `gridRgb()` and `gridRgb7()` convert. Each profile then shows what its hardware can: the
  MK3 Launchpads all 7 bits, the Pro (2015) and MK2 6 bits, the legacy Launchpads four levels of
  red and green (blue folded into both), the LinnStrument the nearest of its ten colours (no
  brightness; dark colours are off). Design colour schemes that survive that.
* **State, not messages.** The controller keeps the colour the application asked for at every
  position and sends only LEDs whose colour changed since the last send. Setting the same colour
  again sends nothing. Many changes in one task go out together, split into as few SysEx
  messages as the device allows (the whole Mini [MK3] surface fits in one 413-byte message).
* **Device-independent and persistent.** LED state is kept by grid position and control id, so
  it can be set before a device connects and is redrawn in full whenever a device is taken over
  (first connection, replug, page shown again).
* **Animation**: setting the whole grid every animation frame is fine; in Chromium the tester's
  chase test requests about 60 full-grid updates a second, each sending only the pads that
  changed. What the device itself sustains needs a real device (section 15).
* **Device extras** (text scroll, brightness, flashing/pulsing palette colours on the MK3
  Launchpads) are raw messages from `novation.ts`, sent with `grid.send(bytes)`:

  ```ts
  import { LAUNCHPAD_PRODUCT, launchpadTextScroll, launchpadLedMessages, launchpadFlashSpec } from '@slopfactory/core/grid-controller';
  const P = LAUNCHPAD_PRODUCT.miniMk3;
  grid.send(launchpadTextScroll(P, 'HELLO', { speed: 10, colour: 21 }));
  // flash pad (0,0) between palette 5 (red) and 0 (off); the controller's diff does not know about it
  grid.send(launchpadLedMessages(P, [launchpadFlashSpec(grid.device!.padLed(0, 0), 5, 0)], 81)[0]);
  ```

  Raw sends bypass the controller's LED state: the next `setPad` on that LED, or `redraw()`,
  replaces them.

## 7. Disconnection, reconnection and cleanup

* **Unplugging** the device: the controller stops listening, releases held pads and controls
  (release events), sends nothing (the device is gone) and goes back to `searching`.
* **Plugging it back in** (or another supported device): it is taken over again and every LED is
  redrawn from the kept state. The application does nothing.
* **`close()`**: sends the profile's `closeMessages()` (for the MK3 Launchpads: every LED off,
  then Live mode, in which the device draws its own modes again; for the LinnStrument: leaving
  User Firmware Mode), stops listening to Web MIDI and the
  page, removes all listeners and sets `closed`. A closed controller cannot be restarted; create
  a new one. Call it when the application stops using the controller (a "Disconnect" button,
  leaving a view, tearing down the app).
* **Page hide** (`releaseOnPageHide`, on by default): on `pagehide` (tab closed, navigated away,
  page frozen for the back/forward cache) the device is handed back the same way and the
  controller goes `idle`; on `pageshow` it is taken over again. Without this a closed tab would
  leave a Launchpad in Programmer mode (or a LinnStrument in User Firmware Mode) showing the
  application's last LEDs until it is power-cycled or another program takes it.
* Nothing is sent to the device at import time, and importing the module touches no browser
  global.

## 8. Launchpad Mini [MK3] MIDI implementation

Everything in this section is from the Launchpad Mini [MK3] Programmer's Reference Manual and
User Guide (section 17). Hex values are written `0Dh` as in the manual, decimal in brackets.

### 8.1 USB MIDI interfaces (ports)

The Mini [MK3] presents **two** MIDI interfaces over USB:

| Interface | macOS / Linux name | Windows name | Used for |
|---|---|---|---|
| DAW | `LPMiniMK3 DAW In` / `Out` | first interface (expected: `LPMiniMK3`) | a DAW's Session mode control (Ableton Live's script) |
| MIDI | `LPMiniMK3 MIDI In` / `Out` | second interface (expected: `MIDIIN2 (LPMiniMK3)` / `MIDIOUT2 (LPMiniMK3)`) | Custom modes' MIDI, external MIDI, **Programmer mode and lighting** |

This module drives the **MIDI** interface only. Its matching rule: the name contains
`LPMiniMK3` (or `Launchpad Mini MK3`), does not contain `DAW`, and contains `MIDI` (which also
covers Windows' `MIDIIN2`/`MIDIOUT2` prefix, and rejects Windows' plain `LPMiniMK3`, the DAW
interface). Exact port names differ between operating systems and Chromium versions; see
section 15.

### 8.2 Modes

| Mode | What it is | How to get there |
|---|---|---|
| Live mode | The normal modes: Session (needs DAW mode), Drums, Keys, User (the last three are Custom modes 1-3). Mode buttons work. | Power-on default; SysEx `0Eh 00h` (returns to Session layout, or Custom mode 2 Keys when not in DAW mode) |
| **Programmer mode** | Every pad and button sends one message and every LED is lit by messages; the device does nothing on its own. The Setup menu (hold Session) is disabled. | SysEx `0Eh 01h`, or from the device: hold Session, press the bottom Scene Launch button |
| Lighting Custom modes | Custom mode 3 (User) by factory default: grid only, lit by notes; "Ghost mode" extends lighting to the buttons | Device mode buttons, or the Select Layout SysEx `00h 06h` |
| DAW mode | Enables Session and DAW Fader layouts on the DAW interface; state cleared on entry | SysEx `10h 01h` (`10h 00h` = Standalone) |

**This module uses Programmer mode** (`openMessages`) and returns to Live mode on close. The
manual says to switch back to Live mode when done.

### 8.3 SysEx

Every SysEx message, in both directions, starts with the header

```
F0h 00h 20h 29h 02h 0Dh        (240 0 32 41 2 13)
```

then a command byte. Commands that have a readback are queried by sending the header, the
command and `F7h`; the device answers with the header, the command, its data and `F7h`.

| Command | Code | Data | Readback |
|---|---|---|---|
| Select Layout | `00h` | `<layout>`: `00h` Session (DAW mode only), `04h` Custom 1 (Drums), `05h` Custom 2 (Keys), `06h` Custom 3 (User, lighting), `0Dh` DAW Faders (DAW mode only), `7Fh` Programmer | yes |
| DAW Fader setup | `01h` | `00h <orientation> <fader>...` (DAW mode) | yes |
| **LED lighting** | `03h` | `<colourspec>...`, up to **81** per message | no |
| Text scrolling | `07h` | `[<loop> [<speed> [<colourspec> [<text>]]]]` | no |
| Brightness | `08h` | `<brightness>` 0..127 | yes |
| LED sleep | `09h` | `<mode>`: 0 LEDs off, 1 on | yes |
| LED feedback | `0Ah` | `<internal> <external>`, 0/1 each | yes |
| **Programmer / Live** | `0Eh` | `<mode>`: 1 Programmer, 0 Live | yes |
| DAW / Standalone | `10h` | `<mode>`: 1 DAW, 0 Standalone | yes |
| Clear DAW state | `12h` | `<session> 00h <controlchanges>` | no |
| Session button colour | `14h` | `<active> <inactive>` (palette entries) | yes |

Examples (each is a test in `test/grid-controller.test.ts`):

```
Programmer mode:      F0 00 20 29 02 0D 0E 01 F7
Live mode:            F0 00 20 29 02 0D 0E 00 F7
LED example:          F0 00 20 29 02 0D 03 00 0B 0D 01 0C 15 17 02 0D 25 F7
                      (pad 11 static yellow, pad 12 flashing green, pad 13 pulsing turquoise)
Text "Hello World":   F0 00 20 29 02 0D 07 01 07 00 25 48 65 6C 6C 6F 20 57 6F 72 6C 64 F7
                      (looping, 7 pads/s, palette 37)
```

**Universal Device Inquiry**: send `F0 7E 7F 06 01 F7`; the Mini [MK3] answers
`F0 7E 00 06 02 00 20 29 13 01 00 00 <v1 v2 v3 v4> F7` from the application (`13 11` from the
bootloader), the four version bytes being one decimal digit each. `parseDeviceInquiryReply()`
reads it (the tester's "Device inquiry" button shows the firmware version).

### 8.4 Programmer mode layout

Every control has one number. The grid sends **Note On** messages; every button sends **Control
Change** messages; every LED accepts either a note or a CC with its number.

```
 CC91 CC92 CC93 CC94 CC95 CC96 CC97 CC98   CC99      <- top row buttons, logo (LED 99)
  81   82   83   84   85   86   87   88    CC89
  71   72   73   74   75   76   77   78    CC79
  61   62   63   64   65   66   67   68    CC69
  51   52   53   54   55   56   57   58    CC59      <- right column buttons
  41   42   43   44   45   46   47   48    CC49
  31   32   33   34   35   36   37   38    CC39
  21   22   23   24   25   26   27   28    CC29
  11   12   13   14   15   16   17   18    CC19
```

Grid pad number = `10 * row + column`, row 1 at the **bottom**, column 1 at the left. In this
module's coordinates (`y` from the top): **note = (8 - y) * 10 + (x + 1)**, so `(0, 0)` is 81
(upper left), `(0, 7)` is 11 (lower left), `(7, 7)` is 18 (lower right). `miniMk3PadNote(x, y)`
and `miniMk3PadFromNote(note)` convert (aliases of `launchpadPadNote` / `launchpadPadFromNote`, which
every Launchpad with this numbering shares).

Control ids (labels from the User Guide's hardware overview):

| id | Label | CC / LED | edge, index |
|---|---|---|---|
| `up` | ▲ | 91 | top 0 |
| `down` | ▼ | 92 | top 1 |
| `left` | ◀ | 93 | top 2 |
| `right` | ▶ | 94 | top 3 |
| `session` | Session | 95 | top 4 |
| `drums` | Drums | 96 | top 5 |
| `keys` | Keys | 97 | top 6 |
| `user` | User | 98 | top 7 |
| `scene-1` .. `scene-7` | ▶ (Scene Launch) | 89, 79, 69, 59, 49, 39, 29 | right 0..6 (top to bottom) |
| `scene-8` | Stop Solo Mute | 19 | right 7 |
| `logo` | Novation logo (LED only, not a button) | 99 | corner 1 (top right) |

81 LEDs in all: 64 pads, 16 buttons, the logo.

### 8.5 Input messages (device to host, MIDI interface, Programmer mode)

| What | Message |
|---|---|
| Pad pressed | `90h <note 11..88> <velocity>` |
| Pad released | `90h <note> 00h` (the device sends Note On with velocity 0; Note Off `80h` is also accepted by the parser) |
| Button pressed | `B0h <cc> 7Fh` (any non-zero value counts) |
| Button released | `B0h <cc> 00h` |

The Mini [MK3]'s pads are **not velocity- or pressure-sensitive** (its feature list names
neither, unlike the Launchpad X and Pro [MK3]), so presses are expected at velocity 127 and no
aftertouch is sent. The parser reads any channel (the manual shows channel 1).

### 8.6 Lighting LEDs

Two ways, both in Programmer mode and Lighting Custom modes:

**MIDI events** (note or CC, the number selects the LED, the velocity/value is a palette entry
0..127); the **channel** selects how it lights:

| Channel | Note / CC | Lighting |
|---|---|---|
| 1 | `90h` / `B0h` | static |
| 2 | `91h` / `B1h` | flashing: between the static or pulsing colour (A) and this one (B), 50% duty, one period per beat |
| 3 | `92h` / `B2h` | pulsing: dark to full, one period per two beats |

Flashing and pulsing follow incoming MIDI beat clock, or 120 BPM (or the last clock) without one.
Manual examples: `90 0B 05` lower left static red; `91 51 13` upper left flashing green;
`92 12 2D` lower right pulsing blue; `90 12 00` or `80 12 00` off.

**LED lighting SysEx** (command `03h`), the method this module uses: a list of colour specs,
each `<type> <LED> <data>`, LED numbers always the Programmer mode numbers:

| Type | Data | Builder |
|---|---|---|
| 0 static | palette entry (1 byte) | `launchpadPaletteSpec(led, colour)` |
| 1 flashing | colour B, colour A (2 bytes) | `launchpadFlashSpec(led, colourB, colourA)` |
| 2 pulsing | palette entry (1 byte) | `launchpadPulseSpec(led, colour)` |
| 3 RGB | red, green, blue, 0..127 each | `launchpadRgbSpec(led, r, g, b)` |

Up to 81 specs per message. `launchpadLedMessages(product, specs, max)` splits longer lists.

**Palette.** 128 colours, shown in the manual only as a colour chart (no RGB values are
published). Useful entries read from the chart and the manual's examples: 0 off, 3 white,
5 red, 9 orange, 13 yellow, 21 green, 37 turquoise/cyan, 45 blue, 53 magenta. The module uses
RGB (type 3) for all its own lighting, so the palette is only needed for flashing and pulsing.

### 8.7 Text scrolling, brightness, sleep, feedback

* **Text** (`07h`): scrolls across the pads and the right column; the top row and the logo are
  not covered, and covered LEDs return when the scroll ends. `<loop>` 0/1; `<speed>` in pads per
  second, values 40h and above are negative (scroll left to right); colour spec `00h <palette>`
  or `01h <r> <g> <b>`; then ASCII text. An empty message (`07h F7h`) stops a scroll; omitting
  the text changes the running scroll's settings. `launchpadTextScroll()`,
  `launchpadStopTextScroll()`.
* **Brightness** (`08h`): 0..127 (the Setup menu offers 8 levels). `launchpadBrightness()`. Low
  brightness may be needed for some hosts to power the device.
* **Sleep** (`09h`): 0 turns all LEDs off until woken by this message or by touching the device.
* **LED feedback** (`0Ah`): internal (pads light when played) and external (incoming notes on
  the MIDI interface light pads). The module does not change these.

### 8.8 Limitations and behaviour to know

* SysEx is needed to enter Programmer mode remotely and for RGB colours.
* Programmer mode disables the Setup menu until Live mode is selected again.
* There is no readback of LED colours: the host must keep the LED state (the controller does).
* Pads have no velocity or pressure; there is no aftertouch.
* Flashing and pulsing are palette-only and tied to MIDI clock (or 120 BPM).
* The DAW interface belongs to the DAW; a DAW with a Launchpad script running at the same time
  will change the device's mode.
* The manual does not say whether the Mini [MK3] keeps Programmer mode over a power cycle (the
  Pro [MK3] manual says it always boots into Live mode). The controller takes the device over on
  every connection, so it does not depend on it.

### 8.9 Bootloader and device ID

The manual says to hold the **Capture MIDI** button while plugging in to reach the bootloader.
The Mini [MK3] has no button with that name (it is the Launchpad X's top right button, so the
sentence looks copied from the X manual); which Mini [MK3] button it means is unverified (section
15). In the bootloader, the top two rows select the USB device ID (1 to 16, default 1); give each of
several identical devices its own ID. It also toggles the "Onboarding" mass-storage device,
sets brightness, shows the bootloader and application versions, and the bottom right green pad
starts the application.

## 9. Launchpad X MIDI implementation

From the Launchpad X Programmer's Reference Manual and the Launchpad X User Guide (v2). The
Launchpad X is the Mini [MK3]'s bigger sibling: the same Programmer mode layout and SysEx
commands, with velocity- and pressure-sensitive pads. Profile: `launchpadX`.

| Aspect | Launchpad X |
|---|---|
| USB interfaces | `LPX DAW` (first on Windows) for a DAW's Session mode; `LPX MIDI` (second on Windows) for Note, Custom and Programmer modes. The module drives **LPX MIDI**: names containing `LPX` or `Launchpad X`, never `DAW`, and on Windows only the second interface (`MIDIIN2 (...)`). |
| SysEx header | `F0 00 20 29 02 0C` (`LAUNCHPAD_PRODUCT.x`) |
| Take over / hand back | Programmer mode `0E 01`; on close every LED off, then Live mode `0E 00` |
| Layout | identical to the Mini [MK3] (section 8.4): grid notes 11..88, top row CC 91..98, right column CC 89 (top) .. 19, logo LED 99. 81 LEDs. |
| LED SysEx | command `03`, colour spec types 0-3, up to **81** specs: the whole surface in one message |
| Velocity | yes (curve set on the device, or SysEx `04`) |
| Pressure | polyphonic aftertouch (`A0h`, the pad's note) or channel pressure (`D0h`), or off, chosen on the device (Setup, AFT) or by SysEx `0B <type> <threshold>`. The module reports whichever arrives and changes nothing. |
| Text scroll, brightness | `07`, `08` as on the Mini [MK3] (`launchpadTextScroll(LAUNCHPAD_PRODUCT.x, ...)`) |

Control ids. Top row labels from the User Guide's hardware overview; the right column carries
the Mixer subtext printed on the Scene Launch buttons ("from top to bottom: Volume, Pan, Send A,
Send B, Stop Clip, Mute, Solo, Record Arm").

| id | Label | CC / LED | edge, index |
|---|---|---|---|
| `up`, `down`, `left`, `right` | ▲ ▼ ◀ ▶ | 91, 92, 93, 94 | top 0..3 |
| `session` | Session | 95 | top 4 |
| `note` | Note | 96 | top 5 |
| `custom` | Custom | 97 | top 6 |
| `capture-midi` | Capture MIDI | 98 | top 7 |
| `volume`, `pan`, `send-a`, `send-b` | Volume, Pan, Send A, Send B | 89, 79, 69, 59 | right 0..3 |
| `stop-clip`, `mute`, `solo`, `record-arm` | Stop Clip, Mute, Solo, Record Arm | 49, 39, 29, 19 | right 4..7 |
| `logo` | logo (LED only) | 99 | corner 1 (top right) |

## 10. Launchpad Pro [MK3] MIDI implementation

From the Launchpad Pro [MK3] Programmer's Reference Guide (2020-04-15) and the Launchpad Pro
[MK3] User Guide (hardware overview, page 11). Profile: `launchpadProMk3`.

| Aspect | Launchpad Pro [MK3] |
|---|---|
| USB interfaces | **three**: `LPProMK3 MIDI` (first on Windows) for Note, Chord, Custom and Programmer modes; `LPProMK3 DIN` (second) for the MIDI jacks; `LPProMK3 DAW` (third) for a DAW. The module drives **LPProMK3 MIDI**: names containing `LPProMK3` or `Launchpad Pro MK3`, never `DAW` or `DIN`, and on Windows only the first interface (`MIDIIN2 (...)` and `MIDIIN3 (...)` are refused). |
| SysEx header | `F0 00 20 29 02 0E` (`LAUNCHPAD_PRODUCT.proMk3`) |
| Take over / hand back | Programmer mode `0E 01`; on close every LED off, then Live mode `0E 00`. The guide notes the device **always boots into Live mode**, and that Programmer mode makes the Settings menu unreachable until another layout is selected. (Select Layout `00 <layout> <page> 00` with layout `11h` is the other way in; the module does not need it.) |
| LED SysEx | command `03`, types 0-3, up to **106** specs: the whole surface in one message |
| Velocity, pressure | velocity-sensitive; polyphonic or channel aftertouch as set on the device |

Programmer mode layout (numbers from the programmer's reference; Shift = CC 90 and Track Select
= CC 101..108 are also named in its text):

```
 CC90 CC91 CC92 CC93 CC94 CC95 CC96 CC97 CC98  LED99   <- Shift, top row, logo
 CC80  81   82   83   84   85   86   87   88   CC89
 CC70  71   72   73   74   75   76   77   78   CC79
 CC60  61   62   63   64   65   66   67   68   CC69
 CC50  51   52   53   54   55   56   57   58   CC59
 CC40  41   42   43   44   45   46   47   48   CC49
 CC30  31   32   33   34   35   36   37   38   CC39
 CC20  21   22   23   24   25   26   27   28   CC29
 CC10  11   12   13   14   15   16   17   18   CC19
      CC101 ...                         CC108          <- Track Select (touching the grid)
      CC1  CC2  CC3  CC4  CC5  CC6  CC7  CC8           <- lower row
```

Control ids (labels read from the User Guide's hardware photo):

| id | Label | CC / LED | edge, index |
|---|---|---|---|
| `shift` | Shift | 90 | corner 0 (top left) |
| `left`, `right` | ◀ ▶ | 91, 92 | top 0, 1 |
| `session`, `note`, `chord`, `custom`, `sequencer`, `projects` | Session, Note, Chord, Custom, Sequencer, Projects | 93..98 | top 2..7 |
| `up`, `down` | ▲ ▼ | 80, 70 | left 0, 1 |
| `clear`, `duplicate`, `quantise`, `fixed-length` | Clear, Duplicate, Quantise, Fixed Length | 60, 50, 40, 30 | left 2..5 |
| `play`, `record` | Play (▷), Record (○, "Capture MIDI" under it) | 20, 10 | left 6, 7 |
| `scene-1` .. `scene-8` | ▶ (Scene Launch; sequencer subtexts Patterns ... Print to Clip) | 89 .. 19 | right 0..7 |
| `track-1` .. `track-8` | (unlabelled Track Select) | 101 .. 108 | bottom 0..7, depth 0 |
| `record-arm`, `mute`, `solo`, `volume` | Record Arm, Mute, Solo, Volume | 1, 2, 3, 4 | bottom 0..3, depth 1 |
| `pan`, `sends`, `device`, `stop-clip` | Pan, Sends, Device, Stop Clip | 5, 6, 7, 8 | bottom 4..7, depth 1 |
| `logo` | logo (LED only) | 99 | corner 1 (top right) |

The Setup button (bottom left) sends nothing in Programmer mode and is not a control. 106 LEDs:
64 pads, 41 buttons, the logo.

## 11. Launchpad Pro (2015) MIDI implementation

From the Launchpad Pro Programmer's Reference Guide 1.01 (figures 4 and 14 for the layout and
labels). The original Launchpad Pro predates the MK3 protocol: its own SysEx commands, and RGB at
6 bits per channel. Profile: `launchpadPro2015`.

| Aspect | Launchpad Pro (2015) |
|---|---|
| USB interfaces | **three port pairs**: the first for Ableton Live, the **second for the Standalone layouts** (Note, Drum, Fader, Programmer), the third for the MIDI jacks. The module drives the second. Port names are not in the guide; expected (unverified): `Launchpad Pro Standalone Port` (how Live and macOS show it), `MIDIIN2 (Launchpad Pro)` on Windows, `Launchpad Pro MIDI 2` on Linux. The match: contains `Launchpad Pro`, not `MK3`, and one of those markers. |
| SysEx header | `F0 00 20 29 02 10` (`LAUNCHPAD_PRODUCT.pro2015`) |
| Take over | Mode selection `21 01` (Standalone, the default), then Standalone layout select `2C 03` (Programmer) |
| Hand back | Set all LEDs `0E 00` (does not reach the side LED), side LED off `0B 63 00 00 00`, then `2C 00` (Note layout) |
| Layout | Programmer layout, figure 14: grid notes 11..88; round buttons CC: top 91..98, left 80 (top) .. 10, right 89 .. 19, bottom 1..8. Side LED 99. The Setup button sends nothing. 97 LEDs. |
| LED SysEx | RGB `0B <LED> <R> <G> <B>`, **0..63** per channel, up to **78** LEDs per message (`launchpadRgb63Messages`); the module scales 7-bit colours by 63/127. Also: `0A` palette, `0C`/`0D` column/row, `0E` all, `0F` RGB grid, `23` flash, `28` pulse, `14` text (different from the MK3's `07`). |
| Velocity, pressure | velocity-sensitive pads with aftertouch, configured on the device's setup page |
| Device Inquiry reply | family `51 00 00 00` |

Control ids (figure 4 labels; the figure prints the cursor buttons as Up, Down, Left, Right, and
the guide's example confirms "cursor left" is CC 93):

| id | Label | CC / LED | edge, index |
|---|---|---|---|
| `up`, `down`, `left`, `right` | ▲ ▼ ◀ ▶ | 91..94 | top 0..3 |
| `session`, `note`, `device`, `user` | Session, Note, Device, User | 95..98 | top 4..7 |
| `shift`, `click`, `undo`, `delete` | Shift, Click, Undo, Delete | 80, 70, 60, 50 | left 0..3 |
| `quantise`, `duplicate`, `double`, `record` | Quantise, Duplicate, Double, Record | 40, 30, 20, 10 | left 4..7 |
| `scene-1` .. `scene-8` | ▶ (no printed labels) | 89 .. 19 | right 0..7 |
| `record-arm`, `track-select`, `mute`, `solo` | Record Arm, Track Select, Mute, Solo | 1..4 | bottom 0..3 |
| `volume`, `pan`, `sends`, `stop-clip` | Volume, Pan, Sends, Stop Clip | 5..8 | bottom 4..7 |
| `side-led` | side LED (LED only) | 99 | corner 1 |

## 12. Launchpad MK2 MIDI implementation

From the Launchpad MK2 Programmer's Reference Manual 1.03. RGB like the 2015 Pro, without
velocity or pressure. Profile: `launchpadMk2`.

| Aspect | Launchpad MK2 |
|---|---|
| USB interfaces | one port pair, `Launchpad MK2` (Windows numbers further units, `2- Launchpad MK2`) |
| SysEx header | `F0 00 20 29 02 18` (`LAUNCHPAD_PRODUCT.mk2`) |
| Take over | Layout select `22 00` (Session layout, which uses channel 1) |
| Hand back | Set all LEDs `0E 00` |
| Layout | Session layout: grid notes 11..88; the **right-hand round buttons are notes** 89 (top) .. 19; the top row is **CC 104..111** in every layout. 80 LEDs. |
| Input | `90h <note> 7Fh` / `00h`, `B0h <cc> 7Fh` / `00h`: always full velocity |
| LED SysEx | RGB `0B <LED> <R> <G> <B>`, 0..63, up to **80** LEDs per message; LED numbers are the Session layout's with the top row as 104..111 |
| Device Inquiry reply | family `69 00 00 00` |

Control ids: `up` (104), `down` (105), `left` (106, the manual's "cursor left"), `right` (107),
`session` (108), `user-1` (109), `user-2` (110), `mixer` (111, the manual's Mixer example), all
top 0..7; `scene-1` .. `scene-8` (notes 89 .. 19), right 0..7. The manual names the Session,
User 1, User 2 and Mixer buttons; it does not print the right column's labels.

## 13. Launchpad, Launchpad S and Launchpad Mini (MK1, MK2)

From the Launchpad Programmer's Reference and the Launchpad S Programmer's Reference Manual
1.02. Red and green LEDs only, no SysEx. Profile: `launchpadLegacy`.

**Mini MK1/MK2 is an inference.** Novation publishes no programmer's reference for the Launchpad
Mini MK1/MK2; it behaves as a small Launchpad S, and libraries that support it ship the
original Launchpad reference for it. Treat it as unverified until a real Mini has been through
the checklist.

| Aspect | Launchpad / S / Mini |
|---|---|
| USB interface | one port pair: `Launchpad`, `Launchpad S`, `Launchpad Mini` (Windows may prefix a number). Matched as anything containing `Launchpad` that carries none of the newer models' markers (`Pro`, `MK2`, `MK3`, `LPX`, `Launchpad X`). Everything is on channel 1. |
| Take over | Reset `B0 00 00` (all LEDs off, settings to power-on values), then X-Y layout `B0 00 01` |
| Hand back | Reset `B0 00 00` |
| Layout | X-Y layout: **note = 16 * row + column**, row 0 at the **top**, column 0 at the left, so it maps directly to `(x, y)`; column 8 is the round button at the right end of each row (`scene-1` .. `scene-8`). The top row of round buttons is **CC 104..111** ("the leftmost (cursor up/learn) is 68h"). 80 LEDs. |
| Input | full velocity (`7Fh`) on press, `00h` on release |
| LEDs | Note On (CC for the top row) with **colour = 16 * green + red + 12**, red and green 0..3. The 12 sets both double-buffering "copy" bits, so the change shows at once. The S manual's examples: `0Fh` red, `3Ch` green, `3Fh` amber, `0Ch` off. |

Colour conversion (`legacyLaunchpadColour`): each of red and green to four levels; blue has no
LED, so half of it is added to each of red and green (a blue pad shows dim amber rather than
nothing). The S manual's faster "rapid LED update" (channel 3) and double-buffering are not
used; the controller's diffing keeps traffic low.

Control ids: `up`, `down`, `left`, `right`, `session`, `user-1`, `user-2`, `mixer` (CC 104..111,
top 0..7), `scene-1` .. `scene-8` (right 0..7). Printed labels differ by model: the Launchpad and
Launchpad S print the cursor arrows, Session, User 1, User 2 and Mixer (the S manual mentions the
mixer button); the Mini prints 1-8 on the top row and A-H on the right.

## 14. LinnStrument 128 and 200

From `user_firmware_mode.md` and `midi.md` in Roger Linn Design's LinnStrument firmware
repository (Apache-2.0). The LinnStrument is not a Launchpad-style controller: 8 rows of
pressure- and position-sensing cells, 25 columns on the 200 and 16 on the 128, plus a column of
control switches, with ten fixed light colours. **User Firmware Mode** turns it into a surface
that reports every touch and lights cells on request. Profiles: `linnstrument` (either size),
`linnstrument128`, `linnstrument200`, and `createLinnStrument(options)`.

| Aspect | LinnStrument |
|---|---|
| USB interface | one port pair, `LinnStrument MIDI` |
| NRPN | six CCs on one channel: `99` number MSB, `98` number LSB, `6` value MSB, `38` value LSB, then `101 127`, `100 127` (the null RPN, so a later CC 6 or 38 is not taken as more data). `linnstrumentNrpn(channel, param, value)` |
| Take over | NRPN 245 = 1 (enter User Firmware Mode), then on each row channel the per-row options: CC 12 = 1 (pressure, on by default), CC 10 (X), CC 11 (Y), CC 9 (slide) when asked for |
| Hand back | NRPN 245 = 0: the instrument's own firmware returns, and the light layer is cleared |
| Layout | rows are channels 1..8, **bottom to top**; columns are note numbers, column 0 the switch column, playing columns from 1. The module's `x` = column - 1, `y` = 7 - row. |
| Input | press: Note On with the strike velocity; release: Note Off with a **release velocity** (`releaseVelocity` on the event: 1 = lifted instantly) |
| Pressure | Z as polyphonic pressure, per cell (`pressure` events) |
| Position | X: 14-bit, LSB on CC 32 + column then MSB on CC 0 + column, 0 at the left edge of the playing surface, about 171 per cell (calibration dependent); Y: CC 64 + column, 0..127 bottom to top. Reported as `position` events with `value` about 0..1 across the cell and `raw`. Off unless the profile asks (`createLinnStrument({ x: true, y: true })`). |
| Lights | CC 20 column, CC 21 row (0 = bottom), CC 22 colour. The module sends CC 20 and CC 21 only when the cursor moves. |
| Colours | 1 red, 2 yellow, 3 green, 4 cyan, 5 blue, 6 magenta, 8 white, 9 orange, 10 lime, 11 pink; 0, 7 and 12+ are off. No per-cell brightness: `linnstrumentColour` picks the nearest hue and treats anything darker than 16/127 as off. |

**Which model?** Both sizes name their port `LinnStrument MIDI`. The `linnstrument` profile asks
before taking over: NRPN 299 with value 272 on channel 16, answered by firmware **2.4.0 and later**
with NRPN 272 = 128 or 200 on the same channel; the controller then uses `linnstrument128` or
`linnstrument200` (with the same options). Older firmware (2.3.x, current at the time of
writing) does not answer; after 400 ms the controller keeps the 25-column layout. On a 128 the
right nine columns then never report. Lighting them needs care: the firmware ignores a CC 20
past the instrument's columns and **keeps the previous column**, so a plain write would recolour
some other cell. While the size is unknown the profile therefore parks the cursor on the switch
column before each write past column 16 and then restores that switch cell's colour, which is
right on both sizes. If the size is known, pass `linnstrument128` or `linnstrument200` instead:
no question is asked and no guard is needed. This is the `GridDevice.identify()` hook (section
16).

**The column 6 rule.** Column 6's X arrives on CC 6 and CC 38, the NRPN data-entry controllers.
The firmware doc says to treat them as data entry only right after CC 99 and 98 on that channel
(and the instrument sends RPN 0 or 6 on a split's channels if its pitch bend range or MPE
settings change over NRPN while the mode is on). The profile's parser tracks NRPN and RPN state
per channel for this, which is why it keeps state and has `reset()`.

Control ids (column 0, the firmware's names for the switch rows):

| id | Row (channel) | edge, index |
|---|---|---|
| `per-split` (Per-Split Settings) | 7 (8) | left 0 |
| `preset` | 6 (7) | left 1 |
| `volume` | 5 (6) | left 2 |
| `octave` | 4 (5) | left 3 |
| `switch-1` | 3 (4) | left 4 |
| `switch-2` | 2 (3) | left 5 |
| `split` | 1 (2) | left 6 |
| `global-settings` (neither button nor LED, see below) | 0 (1) | left 7 |

Behaviour to know:

* The **Global Settings** cell opens the instrument's settings panel instead of reporting a
  press. While that panel is open no touches are reported and the module's lights are hidden;
  they come back when it closes. The firmware lights that cell yellow in User Firmware Mode to
  show the player where it is; the module never paints over it.
* The mode is **lost on power-down**, and the player can leave it from Global Settings (hold OS
  Update for a second). Either way the instrument announces NRPN 245 = 0 on channel 9; the
  module does not act on that announcement yet, so lights stay dark until the next connection
  or `redraw()` after the player re-enters the mode.
* Touch tracking is the firmware's: at most three touches per column, and the fourth corner of a
  rectangle of three held cells is rejected as a phantom.
* The firmware decimates each value to about every 8 ms over USB (CC 13 changes it; the module
  leaves it).
* With slide mode on, a finger crossing into the next cell arrives as CC 119 (ignored), a press
  on the new cell and a release of the old one: the controller's events follow the finger.
* Column 1's X uses CC 1 and column 7's CC 7 (mod wheel, volume): never forward a row's channel
  to a synth unfiltered.
* Firmware 2.4.0 also adds faster light runs (CC 25) and text (CC 26-29). The module does not use
  them yet, since 2.3.x does not have them.

## 15. What needs a real device

The unit and browser tests check every byte against the vendors' documents and the controller's
behaviour against simulated ports. These things can only be confirmed with the hardware
attached: run `npm run grid-tester`, open the printed localhost URL in Chrome or Edge, pick the
profile (or leave "Any supported device"), click Connect and go through the list. Record the
results (browser, OS, firmware from "Device inquiry") here when done.

**Every device** (the rows that do not apply to a device are marked in its own table below):

| # | Check | Expected | How (tester) |
|---|---|---|---|
| 1 | Port names on each OS | The right interface is matched (`*` in the port list under the log), the others are not | Connect; read the port list |
| 2 | Take-over | Device goes dark, then shows the tester's LEDs; its own modes stop responding | Connect |
| 3 | Orientation | Top-left red, top-right green, bottom-left blue, bottom-right white | Orientation: corners |
| 4 | Every pad and button reports the right coordinate / id, press and release | Log lines match the pressed position; held pads outlined on screen | Press each pad and button |
| 5 | Velocity | Real velocity on sensitive devices; 1.000 on the others | Press softly and hard |
| 6 | Every LED lights | All pads, buttons and the logo / side LED lit | All white, Controls + logo |
| 7 | Colour levels | Distinct steps per column (7-bit on MK3 models, 6-bit on Pro 2015 / MK2, 4 levels of red and green on the legacy models, hues only on the LinnStrument) | 7-bit levels |
| 8 | Update rate | Chase runs smoothly at the logged rate, no lag building up | Chase |
| 9 | Unplug while holding a pad | Release logged, status `searching` | Hold a pad, pull the cable |
| 10 | Replug | Status `connected`, the previous picture comes back | Plug back in |
| 11 | Close | Device returns to its normal behaviour | Close |
| 12 | Tab closed while connected | Device is handed back | Close the tab |
| 13 | Firefox | Same as above after the add-on prompt | Repeat in Firefox |

**Per device:**

| Device | Extra checks |
|---|---|
| Launchpad Mini [MK3] | Text scroll and Device Inquiry reply (firmware logged). Bootloader button: the manual says "Capture MIDI", which the Mini does not have (section 8.9); probably User. |
| Launchpad X | Pressure: with aftertouch set to polyphonic, `pressure` lines carry the pad; set to channel pressure, they read `channel`. Windows port names (expected `MIDIIN2 (LPX MIDI)` for the driven interface). Text scroll. |
| Launchpad Pro [MK3] | The two bottom rows land on `track-*` (upper) and `record-arm` .. `stop-clip` (lower); Shift reports; Setup does not. Pressure as on the X. Windows: the **first** interface is driven; confirm its name (expected `LPProMK3 MIDI`) and that `MIDIIN2`/`MIDIIN3` are refused. |
| Launchpad Pro (2015) | **Port names**: unverified everywhere (expected `Launchpad Pro Standalone Port`, `MIDIIN2 (Launchpad Pro)`, `Launchpad Pro MIDI 2`). Programmer layout engages over `21 01` + `2C 03`; side LED lights; close returns to Note layout with every LED (side LED included) off. Pressure. |
| Launchpad MK2 | Right column reports as `scene-*` (notes); top row as CC 104..111; close clears the LEDs. |
| Launchpad / S / Mini MK1-MK2 | The **Mini MK1/MK2 protocol is inferred** (section 13): check it first. Colours: red, green and amber steps look right; blue shows dim amber. Reset on close. |
| LinnStrument 128 / 200 | Firmware 2.4.0+: the model is identified (status shows "LinnStrument 128" / "200"); 2.3.x: falls back after 400 ms to 25 columns, and on a 128 lighting columns 17-25 must not recolour any other cell. Global Settings stays yellow and opens its panel. Pressure on every cell; release velocity logged. With `createLinnStrument({ x: true, y: true })`: position lines, including column 6. Mode survives a replug? (expected: no, the controller re-enters it). Player leaving the mode from Global Settings: lights go dark (known gap, section 14). |

Status: **not yet run on hardware** (written 2026-12-21 from the documents).

## 16. Adding another controller

A device is a `GridDevice` object (`src/grid-controller/types.ts`). To add one:

1. **Collect the documents first**: the vendor's programmer's reference and user guide. Take
   every number and label from them; note page references in the profile's header comment. Do
   not write protocol details from memory, and mark anything inferred as such.
2. **Write the profile** in `src/grid-controller/<vendor>-<model>.ts`:
   * `id`, `name`, `columns`, `rows`, `velocitySensitive`;
   * `controls`: every button and LED outside the grid with a stable id, its printed label,
     `edge`, `index` and (for a second row on one edge) `depth`, so applications can map
     functions by position and `gridSurfaceLayout` can draw it;
   * `matchPort(name)`: which Web MIDI port names are the interface to drive (and which to
     refuse); make sure no other profile matches them (the port-name table test);
   * `openMessages()` / `closeMessages()`: take over and hand back;
   * `parse(bytes)`: incoming message to a `GridEvent` (or null), converting to `x` from the
     left and `y` from the top. If it keeps state between messages, add `reset()`;
   * `padLed(x, y)`, `controlLed(id)`, `leds` (every LED number), and `ledMessages(updates)`
     (7-bit RGB updates to messages, split to the device's limits, quantised to what it shows);
   * optionally `identify()`, when one port name covers several models: queries to send, a
     timeout, and a reply reader that returns the right profile.
   A Launchpad-style device whose grid is notes 11..88 can use `createLaunchpadProfile` from
   `launchpad-programmer.ts` (as the Mini [MK3], X, Pro [MK3], Pro 2015 and MK2 do) and only
   describe its controls, ports and messages. Shared protocol pieces go in a vendor file (as
   `novation.ts`), not the profile.
3. **Register it** in `GRID_DEVICES` in `src/grid-controller/index.ts`, export it, and add it to
   `docs/API.md`.
4. **Test it** in `test/grid-controller.test.ts`: the documents' worked examples as byte vectors,
   the coordinate mapping, every control id, parsing, LED splitting, the port-name table
   (including the names to refuse), and, if it identifies, the controller's identify path.
5. **Document it** here (a section like 9 to 14) and add its checks to section 15.

If the device has input the event types cannot express (faders, encoders), add a new event type
to `GridEvent` in `types.ts` rather than overloading an existing one. Adding a type is a
breaking change for TypeScript code that reads `e.down` or `e.id` after only ruling out
`'pad'`; note it in the changelog.

## 17. Sources

Novation (Focusrite) documents, read in full for this module:

* *Launchpad Mini [MK3] Programmer's Reference Manual* and *User Guide*:
  <https://fael-downloads-prod.focusrite.com/customer/prod/s3fs-public/downloads/Launchpad%20Mini%20-%20Programmers%20Reference%20Manual.pdf>,
  <https://fael-downloads-prod.focusrite.com/customer/prod/s3fs-public/downloads/Launchpad%20Mini%20-%20User%20Guide.pdf>
* *Launchpad X Programmer's Reference Manual* (29 pages) and *Launchpad X User Guide* v2:
  <https://fael-downloads-prod.focusrite.com/customer/prod/s3fs-public/downloads/Launchpad%20X%20-%20Programmers%20Reference%20Manual.pdf>,
  <https://fael-downloads-prod.focusrite.com/customer/prod/downloads/launchpad_x_user_guide_v2_en.pdf>
* *Launchpad Pro [MK3] Programmer's Reference Guide*, 2020-04-15:
  <https://fael-downloads-prod.focusrite.com/customer/prod/s3fs-public/downloads/LPP3_prog_ref_guide_200415.pdf>.
  The *Launchpad Pro [MK3] User Guide*'s hardware overview (page 11) was read from the Danish
  edition (`launchpad_pro_mk3_user_guide_v1_da.pdf` on the same host), whose photo shows the
  English labels printed on the device.
* *Launchpad Pro Programmer's Reference Guide* 1.01 (2015 model):
  <https://fael-downloads-prod.focusrite.com/customer/prod/s3fs-public/downloads/Launchpad%20Pro%20Programmers%20Reference%20Guide%201.01.pdf>
* *Launchpad MK2 Programmer's Reference Manual* 1.03:
  <https://fael-downloads-prod.focusrite.com/customer/prod/s3fs-public/downloads/Launchpad%20MK2%20Programmers%20Reference%20Manual%20v1.03.pdf>
* *Launchpad S Programmer's Reference Manual* 1.02:
  <https://fael-downloads-prod.focusrite.com/customer/prod/s3fs-public/novation/downloads/4700/launchpad-s-prm.pdf>
* *Launchpad Programmer's Reference* (the original Launchpad):
  <https://fael-downloads-prod.focusrite.com/customer/prod/downloads/launchpad-programmers-reference.pdf>

Roger Linn Design:

* LinnStrument firmware repository, `user_firmware_mode.md` and `midi.md` (Apache-2.0), read at
  commit `46a5e03` (2026-12-18): <https://github.com/rogerlinndesign/linnstrument-firmware>.
  The switch-row names are the firmware's own (`GLOBAL_SETTINGS_ROW` .. `PER_SPLIT_ROW`).

Other:

* Grid Theory's Launchpad support (JUCE/C++ MIDI plugin; branch `claude/dazzling-mendel-uztxsq`
  of `clickysteve/grid-theory`, `Source/Controllers/LaunchpadProtocol.h`) was read for port
  naming and per-model differences, and agrees with this module's numbers. Its main lesson is
  the rule this document follows: its first Pro [MK3] button map was written from memory and had
  the two bottom rows swapped. Grid Theory cannot import this module (it is C++, this is browser
  TypeScript); the two share the protocol knowledge, not code.
