export interface VirtualWindowInput {
  itemCount: number;
  columns: number;
  rowHeight: number;
  scrollTop: number;
  viewportHeight: number;
  overscan?: number;
}

export interface VirtualWindow {
  columns: number;
  startRow: number;
  endRow: number;
  startIndex: number;
  endIndex: number;
  offsetTop: number;
  totalHeight: number;
}

export function computeVirtualWindow(input: VirtualWindowInput): VirtualWindow {
  const columns = Math.max(1, Math.floor(input.columns));
  const rowHeight = Math.max(1, input.rowHeight);
  const overscan = Math.max(0, input.overscan ?? 2);
  if (input.itemCount <= 0) {
    return {
      columns,
      startRow: 0,
      endRow: 0,
      startIndex: 0,
      endIndex: 0,
      offsetTop: 0,
      totalHeight: 0,
    };
  }
  const totalRows = Math.ceil(input.itemCount / columns);
  const visibleStartRow = Math.floor(Math.max(0, input.scrollTop) / rowHeight);
  const visibleEndRow = Math.ceil(
    (Math.max(0, input.scrollTop) + Math.max(0, input.viewportHeight)) / rowHeight,
  );
  const startRow = Math.max(0, visibleStartRow - overscan);
  const endRow = Math.min(totalRows, Math.max(visibleEndRow + overscan, startRow + 1));
  const startIndex = Math.min(input.itemCount, startRow * columns);
  const endIndex = Math.min(input.itemCount, endRow * columns);
  return {
    columns,
    startRow,
    endRow,
    startIndex,
    endIndex,
    offsetTop: startRow * rowHeight,
    totalHeight: totalRows * rowHeight,
  };
}
