/**
 * Grid controllers (Novation Launchpad Mini [MK3] first): Web MIDI access and port matching,
 * a device-neutral controller with grid coordinates, input events and RGB LED state, and
 * device profiles that hold every hardware detail. See docs/GRID-CONTROLLERS.md.
 */
export * from './types';
export * from './webmidi';
export * from './controller';
export * from './novation';
export * from './launchpad-mini-mk3';

import { launchpadMiniMk3 } from './launchpad-mini-mk3';
import type { GridDevice } from './types';

/** Every device profile Core supports, in order of preference. */
export const GRID_DEVICES: readonly GridDevice[] = [launchpadMiniMk3];
