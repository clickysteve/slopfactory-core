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
import type { GridDevice } from './types';
/**
 * Every device profile Core supports. Their port names do not overlap, so the order only
 * decides which device is taken when several are plugged in (the first found wins; pass
 * `portName` to choose).
 */
export declare const GRID_DEVICES: readonly GridDevice[];
