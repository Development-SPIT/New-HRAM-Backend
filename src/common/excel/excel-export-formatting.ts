interface ExportCellStyle {
  horizontalAlignment: 'center';
  verticalAlignment: 'center';
  wrapText: boolean;
  indent: number;
  border: string;
  borderColor: string;
  bold?: boolean;
}

interface ExportCell {
  rowNumber(): number;
  style(style: ExportCellStyle): unknown;
}

interface ExportRange {
  forEach(callback: (cell: ExportCell) => void): unknown;
}

interface ExportSheet {
  usedRange(): ExportRange | undefined;
  row(rowNumber: number): { height(height: number): unknown };
}

export function formatExcelTable(sheet: ExportSheet, headerRow = 1): void {
  const range = sheet.usedRange();
  if (!range) return;

  range.forEach((cell) => {
    const rowNumber = cell.rowNumber();
    if (rowNumber < headerRow) return;

    const isHeader = rowNumber === headerRow;

    cell.style({
      horizontalAlignment: 'center',
      verticalAlignment: 'center',
      wrapText: true,
      indent: 0,
      border: 'thin',
      borderColor: 'D9E2F3',
      ...(isHeader ? { bold: true } : {}),
    });
  });

  sheet.row(headerRow).height(24);
}
