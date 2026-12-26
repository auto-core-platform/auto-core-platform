import type { ExportFileFormatter } from '../common/export-file/file-formatter.js';
import { sanitizeCsvInjectionValue } from '../import/csv-parse.util.js';

export interface WarrantyFileColumn {
  header: string;
}

/**
 * The claim file of a brand: a title line and one line per claim, semicolon separated, with a byte
 * order mark so that spreadsheet programs read umlauts. Columns follow the order of the portal.
 */
export const warrantyCsvFormatter: ExportFileFormatter<
  readonly string[],
  readonly WarrantyFileColumn[],
  never
> = {
  extension: () => 'csv',
  render(rows, columns) {
    const cell = (value: string) => {
      const safe = sanitizeCsvInjectionValue(value.replace(/\p{Cc}+/gu, ' '));
      return /[;"]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
    };
    const lines = [columns.map((column) => column.header), ...rows].map(
      (values) => values.map(cell).join(';'),
    );
    return {
      content: Buffer.from(`\uFEFF${lines.join('\r\n')}\r\n`, 'utf8'),
      issues: [],
    };
  },
};
