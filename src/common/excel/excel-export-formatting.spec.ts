import * as XlsxPopulate from 'xlsx-populate';
import { formatExcelTable } from './excel-export-formatting';

describe('formatExcelTable', () => {
  it('center-aligns headers and all values, and adds spacing and borders', async () => {
    const workbook = await XlsxPopulate.fromBlankAsync();
    const sheet = workbook.sheet(0);
    sheet.cell(1, 1).value('Header');
    sheet.cell(2, 1).value(42);
    sheet.cell(2, 2).value('Project name');

    formatExcelTable(sheet);

    expect(sheet.cell(1, 1).style('horizontalAlignment')).toBe('center');
    expect(sheet.cell(2, 1).style('horizontalAlignment')).toBe('center');
    expect(sheet.cell(2, 2).style('horizontalAlignment')).toBe('center');
    expect(sheet.cell(2, 2).style('verticalAlignment')).toBe('center');
    expect(sheet.cell(2, 2).style('indent')).toBe(0);
    expect(sheet.cell(2, 2).style('borderStyle')).toMatchObject({
      top: 'thin',
      bottom: 'thin',
      left: 'thin',
      right: 'thin',
    });
    expect(sheet.row(1).height()).toBe(24);

    const exportedWorkbook = await XlsxPopulate.fromDataAsync(
      await workbook.outputAsync(),
    );
    const exportedSheet = exportedWorkbook.sheet(0);
    expect(exportedSheet.cell(2, 1).style('horizontalAlignment')).toBe(
      'center',
    );
    expect(exportedSheet.cell(2, 2).style('horizontalAlignment')).toBe(
      'center',
    );
  });
});
