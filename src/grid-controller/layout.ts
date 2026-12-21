/**
 * Where everything on a device sits, as cells of one rectangle: the grid in the middle, the
 * controls around it by edge, index and depth. For drawing an on-screen copy of any device.
 */
import type { GridControlInfo, GridDevice } from './types';

export type GridSurfaceCell = { row: number; col: number } & (
  | { kind: 'pad'; x: number; y: number }
  | { kind: 'control'; control: GridControlInfo }
);

export interface GridSurface {
  /** rows and columns of the whole rectangle (grid plus every edge in use) */
  rows: number;
  columns: number;
  /** every pad and control, each once; empty positions are simply absent */
  cells: GridSurfaceCell[];
}

/** Lays out a device's pads and controls on one rectangle (row 0 at the top, column 0 at the left). */
export function gridSurfaceLayout(device: Pick<GridDevice, 'columns' | 'rows' | 'controls'>): GridSurface {
  const out = (edge: GridControlInfo['edge']) =>
    Math.max(0, ...device.controls.filter((c) => c.edge === edge).map((c) => (c.depth ?? 0) + 1));
  const corners = new Set(device.controls.filter((c) => c.edge === 'corner').map((c) => c.index));
  const top = Math.max(out('top'), corners.has(0) || corners.has(1) ? 1 : 0);
  const bottom = Math.max(out('bottom'), corners.has(2) || corners.has(3) ? 1 : 0);
  const left = Math.max(out('left'), corners.has(0) || corners.has(3) ? 1 : 0);
  const right = Math.max(out('right'), corners.has(1) || corners.has(2) ? 1 : 0);
  const rows = top + device.rows + bottom;
  const columns = left + device.columns + right;

  const cells: GridSurfaceCell[] = [];
  for (let y = 0; y < device.rows; y++) {
    for (let x = 0; x < device.columns; x++) cells.push({ kind: 'pad', x, y, row: top + y, col: left + x });
  }
  for (const control of device.controls) {
    const d = control.depth ?? 0;
    const i = control.index;
    let row: number;
    let col: number;
    switch (control.edge) {
      case 'top':
        [row, col] = [top - 1 - d, left + i];
        break;
      case 'bottom':
        [row, col] = [top + device.rows + d, left + i];
        break;
      case 'left':
        [row, col] = [top + i, left - 1 - d];
        break;
      case 'right':
        [row, col] = [top + i, left + device.columns + d];
        break;
      default:
        row = i === 2 || i === 3 ? rows - 1 : 0;
        col = i === 1 || i === 2 ? columns - 1 : 0;
    }
    cells.push({ kind: 'control', control, row, col });
  }
  return { rows, columns, cells };
}
