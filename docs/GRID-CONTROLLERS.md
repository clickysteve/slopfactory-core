# Grid controllers

`@slopfactory/core/grid-controller` lets any Slop Factory application use a MIDI grid
controller (an 8x8 pad grid with RGB LEDs and buttons around it) through Web MIDI, without
knowing the hardware's MIDI implementation. The first supported device is the **Novation
Launchpad Mini [MK3]**. The design leaves room for others, starting with the Launchpad Pro [MK3]
(section 10).

This document is the reference for using the module and for the Launchpad Mini [MK3]'s MIDI
implementation. Everything about the hardware comes from Novation's own documents (section 11),
not from memory. What could only be checked against the documents, not a real device, is
listed in section 9.

Contents:

1. [What it provides](#1-what-it-provides)
2. [Quick start](#2-quick-start)
3. [Browser requirements and Web MIDI permissions](#3-browser-requirements-and-web-midi-permissions)
4. [Detecting and connecting](#4-detecting-and-connecting)
5. [Receiving pad and button events](#5-receiving-pad-and-button-events)
6. [Controlling LEDs](#6-controlling-leds)
7. [Disconnection, reconnection and cleanup](#7-disconnection-reconnection-and-cleanup)
8. [Launchpad Mini [MK3] MIDI implementation](#8-launchpad-mini-mk3-midi-implementation)
9. [What needs a real device](#9-what-needs-a-real-device)
10. [Adding another controller (and the Launchpad Pro [MK3])](#10-adding-another-controller)
11. [Sources](#11-sources)

## 1. What it provides

| Part | File | What it does |
|---|---|---|
| Types | `src/grid-controller/types.ts` | Grid coordinates, colours, events, and the `GridDevice` contract every device profile fulfils |
| Web MIDI | `src/grid-controller/webmidi.ts` | `requestGridMidiAccess()` (asks for SysEx, maps failures to error codes), `findGridPorts()` (finds supported devices and pairs their input and output ports) |
| Controller | `src/grid-controller/controller.ts` | `GridController`: connects, takes the device over, emits events, keeps LED state, sends only changed LEDs, handles unplug/replug, page hide and `close()` |
| Novation messages | `src/grid-controller/novation.ts` | The SysEx messages shared by the Mini [MK3], X and Pro [MK3]: header, Programmer/Live switch, LED lighting (RGB, palette, flash, pulse), text scroll, brightness, Device Inquiry |
| Mini [MK3] profile | `src/grid-controller/launchpad-mini-mk3.ts` | `launchpadMiniMk3`: port matching, coordinate mapping, controls, input parsing, LED messages |
| Index | `src/grid-controller/index.ts` | Exports all of the above and `GRID_DEVICES` (every supported profile) |
| Hardware tester | `tools/grid-tester/` | A page that exercises a real device without any instrument (`npm run grid-tester`) |
| Tests | `test/grid-controller.test.ts`, `e2e/grid-controller.spec.ts` | Manual byte vectors, mapping, parsing, LED generation, port matching, connection life cycle (unit); the built package in Chromium (browser) |

The rule that keeps it small: **the controller knows no MIDI numbers, and a device profile knows
no Web MIDI.** A profile is a plain object of pure functions (bytes in, bytes out), so it is
tested without a browser and adding a device touches nothing else.

Deliberately not included (add them when an application needs them): MIDI clock to the device
(for synced flashing), palette-based LED state in the controller, Launchpad Custom modes, DAW
mode and faders, several devices in one controller (use one `GridController` per device),
LED animation helpers.

## 2. Quick start

Install Core (a tag that includes this module, 0.6.0 or later) as `docs/RELEASING.md` describes:

```bash
npm install "git+https://github.com/clickysteve/slopfactory-core.git#v0.6.0"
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
  });

  grid.setControl('logo', '#ffffff'); // can be set before a device is connected
  grid.start(); // connects now, or when a Launchpad is plugged in
};

// later, when the application no longer wants the controller:
// grid.close();   // all LEDs off, device back to Live mode, listeners removed
```

`tools/grid-tester/main.ts` is a complete, working example (about 250 lines).

## 3. Browser requirements and Web MIDI permissions

* **Web MIDI with SysEx is required.** The Launchpad is switched into Programmer mode and lit in
  RGB with SysEx messages. Without SysEx permission the device cannot be taken over.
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
* **Port sharing.** Web MIDI ports are not exclusive. A DAW, Novation Components, another tab or
  another application driving the same Launchpad will fight over its mode and LEDs. Close them
  first. DAWs normally use the Launchpad's DAW interface, which this module never touches, but a
  DAW with a Launchpad script will still put the device in its own mode.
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
  (plug, unplug). The first supported device found is taken over.
* `grid.status`: `'idle'` (not started, or released while the page is hidden), `'searching'`,
  `'connected'`, `'closed'`.
* `grid.device`: the connected device's profile (`name`, `columns`, `rows`, `controls`,
  `velocitySensitive`), or `null`.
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
  it (for the Mini [MK3]: the "MIDI" interface, never the "DAW" one, section 8.1). The input and
  output of one device are paired by name with direction words removed (`MIDIIN2 (LPMiniMK3)`
  pairs with `MIDIOUT2 (LPMiniMK3)`, `LPMiniMK3 MIDI In` with `LPMiniMK3 MIDI Out`), then by
  order.
* **Taking over** sends the profile's `openMessages()` (for the Mini [MK3]: Programmer mode) and
  then every LED, so the device shows exactly the application's LED state.

## 5. Receiving pad and button events

```ts
const stop = grid.onEvent((e) => {
  if (e.type === 'pad') {
    // e.x: 0..7 from the left, e.y: 0..7 from the TOP, e.down, e.velocity (0..1)
  } else {
    // e.type === 'control': e.id ('up', 'session', 'scene-1', ...), e.down, e.velocity
  }
});
stop(); // unsubscribe
```

* **Coordinates** are the same on every device and match how an application draws a grid on
  screen: `x` = column from the left, `y` = row from the top, both from 0. The hardware's own
  numbering (the Launchpad counts rows from the bottom) never reaches the application.
* **Controls** outside the grid have stable ids, labels and positions in `grid.device.controls`
  (`{ id, label, edge: 'top' | 'right' | 'left' | 'bottom' | 'corner', index, input, led }`), so
  an application can either name a specific button (`'session'`) or assign functions by
  position (`edge === 'right'`, `index` 0 = top) and work on any device. The Mini [MK3]'s ids are
  in section 8.4.
* **Velocity** is 0..1. Devices without velocity-sensitive pads (`device.velocitySensitive ===
  false`, as on the Mini [MK3]) report every press at full velocity; use a fixed velocity for
  notes placed from them.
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
  off. The Launchpad takes 7 bits per channel (0..127), so values are scaled by 127/255; any
  channel below 2 (out of 255) rounds to 0, so `'#010101'` is off and `'#020202'` is the dimmest
  grey. `gridRgb()` and `gridRgb7()` convert.
* **State, not messages.** The controller keeps the colour the application asked for at every
  position and sends only LEDs whose colour changed since the last send. Setting the same colour
  again sends nothing. Many changes in one task go out together, split into as few SysEx
  messages as the device allows (the whole Mini [MK3] surface fits in one 413-byte message).
* **Device-independent and persistent.** LED state is kept by grid position and control id, so
  it can be set before a device connects and is redrawn in full whenever a device is taken over
  (first connection, replug, page shown again).
* **Animation**: setting the whole grid every animation frame is fine; in Chromium the tester's
  chase test requests about 60 full-grid updates a second, each sending only the pads that
  changed. What the device itself sustains needs a real device (section 9).
* **Device extras** (text scroll, brightness, flashing/pulsing palette colours) are raw messages
  from `novation.ts`, sent with `grid.send(bytes)`:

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
* **`close()`**: sends the profile's `closeMessages()` (for the Mini [MK3]: every LED off, then
  Live mode, in which the device draws its own modes again), stops listening to Web MIDI and the
  page, removes all listeners and sets `closed`. A closed controller cannot be restarted; create
  a new one. Call it when the application stops using the controller (a "Disconnect" button,
  leaving a view, tearing down the app).
* **Page hide** (`releaseOnPageHide`, on by default): on `pagehide` (tab closed, navigated away,
  page frozen for the back/forward cache) the device is handed back the same way and the
  controller goes `idle`; on `pageshow` it is taken over again. Without this a closed tab would
  leave the Launchpad in Programmer mode showing the application's last LEDs until it is
  power-cycled or another program takes it.
* Nothing is sent to the device at import time, and importing the module touches no browser
  global.

## 8. Launchpad Mini [MK3] MIDI implementation

Everything in this section is from the Launchpad Mini [MK3] Programmer's Reference Manual and
User Guide (section 11). Hex values are written `0Dh` as in the manual, decimal in brackets.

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
section 9.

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
and `miniMk3PadFromNote(note)` convert.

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
| `logo` | Novation logo (LED only, not a button) | 99 | corner 0 |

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
9, check 15). In the bootloader, the top two rows select the USB device ID (1 to 16, default 1); give each of
several identical devices its own ID. It also toggles the "Onboarding" mass-storage device,
sets brightness, shows the bootloader and application versions, and the bottom right green pad
starts the application.

## 9. What needs a real device

The unit and browser tests check every byte against the manual and the controller's behaviour
against simulated ports. These things can only be confirmed with a Launchpad Mini [MK3]
attached; run `npm run grid-tester`, open the printed localhost URL in Chrome or Edge, click
Connect and go through the list. Record the results (browser, OS, firmware from "Device
inquiry") in this section when done.

| # | Check | Expected | How (tester) |
|---|---|---|---|
| 1 | Port names on each OS | The MIDI interface is matched, the DAW interface is not (see the port list under the log) | Connect; read the port list |
| 2 | Programmer mode engages | Device goes dark, then shows the tester's LEDs; mode buttons stop changing modes | Connect |
| 3 | Orientation | Top-left red, top-right green, bottom-left blue, bottom-right white | Orientation: corners |
| 4 | Every pad and button reports the right coordinate / id, press and release | Log lines match the pressed position; held pads outlined on screen | Press each pad and button |
| 5 | Pad velocity | 1.000 on every press (no velocity sensitivity) | Press softly and hard |
| 6 | Every LED lights, including the 16 buttons and the logo | All lit | All white, Controls + logo |
| 7 | 7-bit RGB levels look right | Eight distinct brightness steps per column | 7-bit levels |
| 8 | Update rate | Chase runs smoothly at the logged rate, no lag building up | Chase |
| 9 | Unplug while holding a pad | Release logged, status `searching` | Hold a pad, pull the cable |
| 10 | Replug | Status `connected`, the previous picture comes back | Plug back in |
| 11 | Close | Device returns to its normal Session/Keys display | Close |
| 12 | Tab closed while connected | Device returns to Live mode | Close the tab |
| 13 | Text scroll, Device Inquiry reply | Text scrolls; firmware version logged | Scroll text, Device inquiry |
| 14 | Firefox | Same as above after the add-on prompt | Repeat in Firefox |
| 15 | Bootloader button | Which button, held at power-up, opens the bootloader (the manual says "Capture MIDI"; probably User) | Unplug, hold User, plug in |

Status: **not yet run on hardware** (written 2026-12-21 from the manuals).

## 10. Adding another controller

A device is a `GridDevice` object (`src/grid-controller/types.ts`). To add one:

1. **Collect the documents first**: the vendor's programmer's reference and user guide. Take
   every number and label from them; note page references in the profile's header comment. Do
   not write protocol details from memory.
2. **Write the profile** in `src/grid-controller/<vendor>-<model>.ts`:
   * `id`, `name`, `columns`, `rows`, `velocitySensitive`;
   * `controls`: every button and LED outside the grid with a stable id, its printed label,
     `edge` and `index` (so applications can map functions by position);
   * `matchPort(name)`: which Web MIDI port names are the interface to drive (and which to
     refuse);
   * `openMessages()` / `closeMessages()`: take over and hand back;
   * `parse(bytes)`: incoming message to a `GridEvent` (or null), converting to `x` from the
     left and `y` from the top;
   * `padLed(x, y)`, `controlLed(id)`, `leds` (every LED number), and `ledMessages(updates)`
     (7-bit RGB updates to messages, split to the device's limits).
   Shared protocol pieces go in a vendor file (as `novation.ts`), not the profile.
3. **Register it** in `GRID_DEVICES` in `src/grid-controller/index.ts`, export it, and add it to
   `docs/API.md`.
4. **Test it** in `test/grid-controller.test.ts`: the manual's worked examples as byte vectors,
   the coordinate mapping both ways, every control id, parsing, LED splitting, port names
   (including the ones to refuse), and one connection life cycle with the fake access.
5. **Document it** here (a section like 8) and add its hardware checklist to section 9.

If the device has input the event types cannot express (pressure, faders, encoders), add a new
event type to `GridEvent` in `types.ts` rather than overloading `velocity`; applications that
switch on `e.type` ignore types they do not know.

### 10.1 Launchpad Pro [MK3]: what is involved

From the Launchpad Pro [MK3] Programmer's Reference Guide (2020-04-15). It is the same family,
so most of it is already here:

| Aspect | Mini [MK3] | Pro [MK3] | Work |
|---|---|---|---|
| SysEx header | `... 02 0Dh` | `... 02 0Eh` (`LAUNCHPAD_PRODUCT.proMk3`) | none |
| Programmer / Live | `0Eh 01h` / `00h` | the same | none (`launchpadProgrammerMode`) |
| LED SysEx | `03h`, types 0-3, 81 specs | `03h`, types 0-3, **106** specs | none (`launchpadLedMessages(..., 106)`) |
| Select layout | `00h <layout>` | `00h <layout> <page> 00h`, Programmer = `11h` | only if layouts are used (not needed for Programmer mode) |
| USB interfaces | DAW, MIDI | **MIDI (first on Windows), DIN, DAW (third on Windows)** | new `matchPort`. The order differs from the Mini's: on Windows the MIDI interface is the *first* one. If Windows names it like the Mini's first interface (plain `LPProMK3`, no `MIDI` word; unverified), the Mini's rule ("contains MIDI") would refuse the right port and accept `MIDIIN2 (LPProMK3)`, which is DIN. Match `LPProMK3 MIDI` on macOS/Linux and settle the Windows rule with the real port list (section 9, check 1). |
| Grid | notes 11..88 | notes 11..88 | none (same formula) |
| Buttons | top 91-98, right 19-89, logo 99 | top CC 91-98 plus CC 90 (top left), right 19-89, **left column CC 80 (top) .. 10 (bottom)**, **two bottom rows: CC 101-108 (touching the grid) and CC 1-8 below**, LED 99 | `controls` with edges `left` and `bottom`; the bottom edge needs two rows, so give the lower row its own ids (index 0-7 each) |
| Button labels | from its User Guide | top: Shift (90), Left (91), Right (92), Session (93), Note (94), Chord (95), Custom (96), Sequencer (97), Projects (98); left: Up (80), Down (70), Clear (60), Duplicate (50), Quantise (40), Fixed Length (30), Play (20), Record (10); bottom row 1: Track Select 1-8 (101-108); bottom row 2: Record Arm (1), Mute (2), Solo (3), Volume (4), Pan (5), Sends (6), Device (7), Stop Clip (8) | take from the Pro [MK3] User Guide's hardware overview and the programmer layout figure (p19). The numbers are confirmed by that figure; the labels come from Grid Theory's notes (below) and need checking against the User Guide before shipping |
| Velocity | none | velocity-sensitive pads | `velocitySensitive: true` |
| Pressure | none | polyphonic aftertouch or channel pressure (a device setting) | new `pressure` event type, and parsing of `A0h` / `D0h` |
| Total LEDs | 81 | 64 + 8 + 1 + 8 + 8 + 8 + 8 + 1 = 106 | `leds` list |

So the Pro [MK3] is roughly: one new profile file (about the size of the Mini's), one new event
type for pressure, the tests from step 4, and an hour with the hardware for section 9's
checklist. Nothing in the controller changes, except handling the new event type in
`onMidi`'s held-state bookkeeping (pressure is neither a press nor a release).

## 11. Sources

* Novation, *Launchpad Mini [MK3] Programmer's Reference Manual* (23 pages):
  <https://fael-downloads-prod.focusrite.com/customer/prod/s3fs-public/downloads/Launchpad%20Mini%20-%20Programmers%20Reference%20Manual.pdf>
* Novation, *Launchpad Mini [MK3] User Guide* (hardware overview, modes, bootloader):
  <https://fael-downloads-prod.focusrite.com/customer/prod/s3fs-public/downloads/Launchpad%20Mini%20-%20User%20Guide.pdf>
* Novation, *Launchpad Pro [MK3] Programmer's Reference Guide*, 2020-04-15:
  <https://fael-downloads-prod.focusrite.com/customer/prod/s3fs-public/downloads/LPP3_prog_ref_guide_200415.pdf>
* Grid Theory's Launchpad support (JUCE/C++ MIDI plugin; branch `claude/dazzling-mendel-uztxsq`
  of `clickysteve/grid-theory`, `Source/Controllers/LaunchpadProtocol.h` and
  `Tests/LaunchpadTests.cpp`; Pro [MK3], X, Mini [MK3], Pro 2015, MK2 and the original
  Launchpad/S/Mini) was read for port naming, per-model differences and lessons learned, and its
  Mini [MK3] numbers agree with this module's. Its main lesson is the rule this document follows:
  its first Pro [MK3] button map was written from memory and had the two bottom rows swapped.
  Grid Theory cannot import this module (it is C++, this is browser TypeScript); the two share
  the protocol knowledge, not code.
