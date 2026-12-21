/**
 * Where everything on a device sits, as cells of one rectangle: the grid in the middle, the
 * controls around it by edge, index and depth. For drawing an on-screen copy of any device.
 */
import type { GridControlInfo, GridDevice } from './types';
export type GridSurfaceCell = {
    row: number;
    col: number;
} & ({
    kind: 'pad';
    x: number;
    y: number;
} | {
    kind: 'control';
    control: GridControlInfo;
});
export interface GridSurface {
    /** rows and columns of the whole rectangle (grid plus every edge in use) */
    rows: number;
    columns: number;
    /** every pad and control, each once; empty positions are simply absent */
    cells: GridSurfaceCell[];
}
/** Lays out a device's pads and controls on one rectangle (row 0 at the top, column 0 at the left). */
export declare function gridSurfaceLayout(device: Pick<GridDevice, 'columns' | 'rows' | 'controls'>): GridSurface;
