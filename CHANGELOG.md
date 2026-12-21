# Changelog

## 0.7.0

* **Grid controllers: every Launchpad and the LinnStrument** (`docs/GRID-CONTROLLERS.md`,
  sections 9 to 14). New profiles, all in `GRID_DEVICES`:
  * `launchpadX`, `launchpadProMk3` (the full Pro [MK3] surface: shift, both side columns, Track
    Select and the lower row, logo), `launchpadPro2015` (Standalone port, Programmer layout,
    6-bit RGB, side LED), `launchpadMk2` (Session layout, 6-bit RGB), `launchpadLegacy` (the
    original Launchpad, Launchpad S and Launchpad Mini MK1/MK2: X-Y layout, red/green LEDs).
  * `linnstrument` (either size, asks the instrument which on firmware 2.4.0 and later, guards
    against lighting the wrong cells until it knows), `linnstrument128`, `linnstrument200` and
    `createLinnStrument(opts)`: User Firmware Mode, 16 or 25 x 8 cells plus the switch column,
    release velocity, pressure and optional X (14-bit) / Y position, the ten LED colours.
  * New events: `pressure` (polyphonic or channel) and `position`; `releaseVelocity` on pad
    releases. Controls may have a `depth` (a second row on an edge). `gridSurfaceLayout(device)`
    places every pad and control on one rectangle; the hardware tester uses it and lets you pick
    the profile.
  * Profiles may implement `reset()` (stateful parsers) and `identify()` (a query whose reply
    picks the model before the controller takes the device over).
  * `createLaunchpadProfile` and `mk3PortMatcher` build the RGB Launchpads from a description;
    `launchpadRgb63Messages` is the Pro (2015) / MK2 LED message.
* **Breaking:** `GridEvent` now includes `GridPressureEvent` and `GridPositionEvent`. TypeScript
  code that reads `e.id` or `e.down` after ruling out only `'pad'` must check for `'control'`.
  The Mini [MK3]'s logo is now corner index 1 (top right), following the new corner convention
  (0 top-left, clockwise); it was 0.

## 0.6.0

* **Grid controllers** (`@slopfactory/core/grid-controller`, `docs/GRID-CONTROLLERS.md`): MIDI
  grid controllers over Web MIDI, starting with the Novation Launchpad Mini [MK3].
  * `requestGridMidiAccess()`: MIDI access with SysEx, failures as `GridMidiError` codes
    (`unsupported`, `insecure`, `denied`, `failed`).
  * `GridController`: finds a supported device (`findGridPorts` pairs its input and output ports
    by name), takes it over (Programmer mode), emits pad and control events in grid coordinates
    (`x` from the left, `y` from the top), keeps RGB LED state by position and sends only
    changes, batched per microtask. Unplugging releases held pads; replugging takes the device
    over again and redraws. `close()` and page hide hand the device back (LEDs off, Live mode).
  * Device profiles (`GridDevice`) hold every hardware detail as pure functions;
    `launchpadMiniMk3` is the first (`GRID_DEVICES`). Novation MK3-family SysEx builders
    (`novation.ts`) are shared with the Launchpad X and Pro [MK3].
  * Every message is checked against the worked examples in Novation's Programmer's Reference
    Manual. A hardware tester page (`npm run grid-tester`) and a checklist for a real device are
    included; the hardware checks have not been run yet.

## 0.5.0

* **Kits and sample libraries** (`@slopfactory/core/kits`, `docs/KITS.md`): one sample and kit
  management system for every instrument, extracted from The Breakery's INGREDIENTS and KITS and
  made generic.
  * `KitLibrary`: samples imported once (decoded to validate, original bytes kept in the
    application's SampleStore, indexed with name, format, size, duration, sample rate and
    channels), deduplicated by SHA-256; kits that refer to samples (duplicate and rename copy no
    audio; deleting never removes a sample another kit or the application uses); a decoded-audio
    cache within a memory budget; default and current kit.
  * `KitSession` + `KitHost`: the shared workflow (NEW, SAVE, SAVE AS, LOAD, RENAME, DUPLICATE,
    DELETE, IMPORT, EXPORT, SET DEFAULT) with UNSAVED tracking, `restore` and `resume`. The
    application supplies its state as a kit and back; Core never touches tracks or sequencing.
  * Roles (`DRUM_ROLES`, open to application roles) and `mapKit`: kits onto an application's
    targets by role, index, capacity and accepted alternates, reporting (never dropping) what
    cannot be placed.
  * Portable kit files (`.kit.zip`, format `slopfactory-kit` 1): a manifest and the original
    sample bytes, with strict, limited reading of untrusted archives and a legacy hook.
  * `IndexedDbKitStore` (kits, sample index, preferences; all-or-nothing commits; schema 1) and
    `MemoryKitStore`.
  * `Auditioner` (previews on the application's AudioContext), `migrateOnce` (resumable,
    non-destructive migrations), `installBundledKits` (kits shipped with an application).
* `readZip(bytes, opts)` takes limits (`maxEntries`, `maxEntryBytes`, `maxTotalBytes`) and stops
  a deflated entry that expands beyond them while it expands (`ZipLimitError`). Without options
  it behaves as before.

## 0.4.0

* **Output engines** (`@slopfactory/core/engines`, `docs/OUTPUT-ENGINES.md`): The Good Bits'
  output stages as independent plugins: `goodbits.output-stage` (10 character modes),
  `goodbits.drive`, `goodbits.crunch`, plus `core.tone`. Each is bit-identical to its Good Bits
  function with steady parameters.
  * Plugin contract with separate audio (`AudioEngineDef`, block kernels) and MIDI
    (`MidiEngineDef`) interfaces; parameter descriptions (continuous, integer, boolean, enum;
    ranges, units, neutral values, smoothing) with validation and formatting.
  * `EngineRegistry` (owned by each application, no global state) and `coreEngines(ids?)` for
    per-application availability.
  * Serial output chain: plain-JSON `ChainConfig` (unknown engines kept and passed through),
    `repairChain`, presets (Core's processing presets as chains), the headless `OutputChain`
    controller with change notifications, `ChainStream`/`renderChain` (offline) and
    `createChainNode` + `chain-worklet.js` (live and OfflineAudioContext) running the same
    code. Parameter ramps and crossfades make changes, bypass and reordering click-free.
  * `MidiEngineChain`: MIDI engines in series with note-off routing owned by the chain, so no
    note can stick on bypass, removal, reconfiguration, panic or stop. No MIDI engine is built
    in (The Good Bits has none).
  * `engines.standalone.js`: the engines module as one self-contained file for applications
    without a bundler.
* `MixerOptions.masterChain` / `chainAvailable`, `Mixer.setMasterChain()`: a master output chain
  after master processing and before master gain. Built only when given, so existing mixers
  are unchanged.
* `RenderRequest.masterChain` / `chainModuleUrl`, `RenderResult.chainProcessed`: the same chain
  in offline renders, master output only (never stems).
* The combined output processor (`createChain`, `OutputFxStream`) is now built from the same
  shared stage kernels as the engines. Its output is unchanged (the bit-identity tests against
  Good Bits still pass).

## 0.3.0

* **Palettes** (`@slopfactory/core/palette`): the colour-palette system of the first Slop
  Factory application, made generic and shared: colour roles (the shared six plus each
  application's own, which follow a shared role unless a palette colours them), the style sheet
  with 1-bit fills redrawn in the palette's colours, contrast warnings, palette files that
  import across applications by the roles they share, preferences in `<app>.palette.*` (the same
  keys and shape as before, so an application moving to Core keeps its users' palettes), and the
  palette editor. Shared presets: Atari (the original black and white, id `classic`), Dark,
  Amber, Green Screen, C64, Phosphor, Pink Noise, Rave and Paper. New module only: nothing else
  changes.

## 0.2.0

* **Choke groups** (`NotePlayer` option `choke`, `RenderRequest.choke`): a note can belong to a
  group and cut the group's sounding notes, across voices, with a short anti-click fade.
  Configurable per note: `cuts`, `cutBy`, `fade`. Notes starting at the same instant do not
  cut each other. Notes without a group are never cut, so nothing changes unless an
  application assigns groups. Offline renders apply chokes from every voice, including voices
  that are not part of the current render pass, so stems match the mix.
* **`masterInsert`** (`RenderRequest`): the application's own nodes after the master (for
  example a master compressor), applied to the master output only, never to stems.
* **`masterLatencyFrames`** (`RenderRequest`): the delay a master insert adds (a compressor's
  look-ahead). The master is rendered that much longer and advanced, so it stays
  sample-aligned with the stems.
* **`preRollSeconds`** (`RenderRequest`): silence rendered before the music and discarded, so an
  application's own stateful master nodes settle as they have live (a fresh
  `DynamicsCompressorNode` attenuates for about 100 ms). Core's processors are reset where the
  music starts, so their output does not change.
* Offline renders place notes that fall exactly on a frame a hair before it, so floating-point
  rounding never makes Chromium start them a whole (interpolated) frame late.
* `createOutputFxNode(..., resetAt)` and `MixerOptions.resetAt`: a processor reset at a known
  time is part of the node's construction instead of a message that a fast offline render can
  overtake.
* `NoteHandle.stop(time, fade?)` takes an optional fade length.
* **Fix: fades scheduled ahead start at the right time.** A GATED or LOOP note's release, a
  stolen note and a stopped note now fade from their level at the note-off/stop time. Before,
  when the note-off was scheduled in advance (always offline, usually live), Chromium ramped
  from the note's start, because `cancelAndHoldAtTime` adds no hold point unless a ramp is in
  progress: held notes faded out over their whole length. The sample instrument now records
  its gain automation (`GainEnvelope`) and anchors every fade with an explicit value. ONE SHOT
  notes, which ignore note-off, were not affected unless stolen or stopped.
* The AudioWorklet and Worker files are minified.

## 0.1.0

First release: Slop Factory Core extracted from ANVIL (`src/core/` on ANVIL's
`claude/anvil-samples-processing-export-6uy6wt` branch at `b3c4dcd`) into its own package,
without behaviour changes.

* Modules: events, audio, sampler, dsp (output processing and sample transformations, with
  The Good Bits DSP vendored unchanged), render, export, storage, midi (interfaces only).
* Package: ES modules per entry point, TypeScript declarations, a self-contained
  AudioWorklet (`output-fx-worklet.js`) and Worker (`transform-worker.js`), committed and
  reproducible `dist/`.
* Tests: the Core unit tests moved from ANVIL, package and declaration checks, and Chromium
  tests against the built package.
