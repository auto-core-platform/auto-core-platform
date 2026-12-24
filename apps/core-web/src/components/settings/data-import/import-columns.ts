import type { TFunction } from 'i18next'

/**
 * Identity of the uploaded CSV columns. A repeated heading gets its position appended, so each
 * column can be picked on its own. The key is stored in the mapping: it must stay in step with
 * `importColumnKeys` of the backend (`csv-parse.util.ts`) and is therefore not translated.
 */
const POSITION_SUFFIX = / \(Spalte (\d+)\)$/

const REPORT_COLUMNS = new Set(['row_no', 'error_field', 'error_message', 'error_code', 'note'])

export function importColumnKeys(headers: string[]): string[] {
  return headers.map((header, index) =>
    headers.indexOf(header) === headers.lastIndexOf(header)
      ? header
      : `${header} (Spalte ${index + 1})`,
  )
}

export function importColumnHeading(column: string): string {
  return column.replace(POSITION_SUFFIX, '')
}

/** The column name in the UI language. */
export function formatImportColumn(column: string, t: TFunction<['settings', 'common']>): string {
  const position = POSITION_SUFFIX.exec(column)?.[1]
  if (!position) return column
  return t('dataImport.mapping.columnPosition', { header: importColumnHeading(column), position })
}

/** Columns with a value in any row. The added columns of an error report are not source data. */
export function filledImportColumns(columns: string[], rows: string[][]): string[] {
  const isErrorReport = columns[0] === 'row_no' && columns.includes('error_code')
  return columns.filter(
    (column, index) =>
      !(isErrorReport && REPORT_COLUMNS.has(column)) && rows.some((row) => row[index]?.trim()),
  )
}

export function skippedImportColumns(
  filledColumns: string[],
  mapping: Record<string, string>,
): string[] {
  const mapped = new Set(Object.values(mapping))
  return filledColumns.filter((column) => !mapped.has(column))
}

/** Columns that more than one field reads. */
export function reusedImportColumns(mapping: Record<string, string>): Set<string> {
  const columns = Object.values(mapping).filter(Boolean)
  return new Set(columns.filter((column, index) => columns.indexOf(column) !== index))
}
