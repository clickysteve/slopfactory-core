/**
 * Grid controllers: Web MIDI access and port matching, a device-neutral controller with grid
 * coordinates, input events and RGB LED state, and device profiles that hold every hardware
 * detail (every RGB and red/green Launchpad, and the LinnStrument 128 and 200).
 * See docs/GRID-CONTROLLERS.md.
 */
export * from './types';
export * from './layout';
export * from './webmidi';
export * from './controller';
export * from './novation';
export * from './launchpad-programmer';
export * from './launchpad-mini-mk3';
export * from './launchpad-x';
export * from './launchpad-pro-mk3';
export * from './launchpad-pro-2015';
export * from './launchpad-mk2';
export * from './launchpad-legacy';
export * from './linnstrument';

import { launchpadLegacy } from './launchpad-legacy';
import { launchpadMiniMk3 } from './launchpad-mini-mk3';
import { launchpadMk2 } from './launchpad-mk2';
import { launchpadPro2015 } from './launchpad-pro-2015';
import { launchpadProMk3 } from './launchpad-pro-mk3';
import { launchpadX } from './launchpad-x';
import { linnstrument } from './linnstrument';
import type { GridDevice } from './types';

/**
 * Every device profile Core supports. Their port names do not overlap, so the order only
 * decides which device is taken when several are plugged in (the first found wins; pass
 * `portName` to choose).
 */
export const GRID_DEVICES: readonly GridDevice[] = [
  launchpadProMk3,
  launchpadX,
  launchpadMiniMk3,
  launchpadPro2015,
  launchpadMk2,
  launchpadLegacy,
  linnstrument,
];
