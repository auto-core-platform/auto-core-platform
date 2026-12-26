/** AUT-4579: one order file from the order, its supplier setting and the numbers of the file. */
import {
  ORDER_RECORD_FIELDS,
  type OrderFileIssue,
  type OrderFileIssueCode,
  type OrderFileSpec,
} from './order-file.format.js';
import {
  ORDER_FILE_FORMATTERS,
  orderFileName,
} from './order-file.formatter.js';
import {
  formatFor,
  orderTypesOf,
  toRows,
  type LoadedOrder,
  type LoadedSetting,
  type OrderFileLine,
} from './order-file.loader.js';
import type { FileNumbers } from './order-file.numbers.js';

const DEFAULT_NAME = '{order}-{brand}';

export const columnsOf = (spec: OrderFileSpec) => [
  ...(spec.headerRecord ?? []),
  ...spec.columns,
  ...(spec.trailerRecord ?? []),
];

export const specOf = (format: { spec: unknown }) =>
  format.spec as OrderFileSpec;

export function usesShortNumber(spec: OrderFileSpec): boolean {
  return (
    columnsOf(spec).some((column) => column.field === 'shortOrderNumber') ||
    [spec.fileName, spec.signalFile].some((name) => name?.includes('{short}'))
  );
}

/** Field names that only make sense in a line, found in a header or trailer record. */
export function lineFieldsInRecords(spec: OrderFileSpec): boolean {
  return [...(spec.headerRecord ?? []), ...(spec.trailerRecord ?? [])].some(
    (column) => !ORDER_RECORD_FIELDS.includes(column.field),
  );
}

/** Problems the formatter cannot see: they depend on the supplier setting. */
function settingIssues(
  loaded: LoadedOrder,
  setting: LoadedSetting,
  spec: OrderFileSpec,
  lines: OrderFileLine[],
  numbers: FileNumbers,
): OrderFileIssue[] {
  const issues: OrderFileIssue[] = [];
  const type = loaded.order.order_type;
  const unknownType =
    Boolean(type) &&
    columnsOf(spec).some((column) => column.field === 'orderType') &&
    !orderTypesOf(setting.order_types).some((entry) => entry.name === type);
  if (unknownType) {
    // An issue of a line, not an API error code.
    const code: OrderFileIssueCode = 'UNKNOWN_ORDER_TYPE';
    for (const line of lines) {
      issues.push({ line: line.lineNumber, field: 'orderType', code });
    }
  }
  if (usesShortNumber(spec) && numbers.shortNumber === null) {
    const code: OrderFileIssueCode = 'NO_SHORT_NUMBER';
    issues.push({ line: 0, field: 'shortOrderNumber', code });
  }
  return issues;
}

function fileNames(
  loaded: LoadedOrder,
  setting: LoadedSetting,
  spec: OrderFileSpec,
  numbers: FileNumbers,
  extension: string,
  today: Date,
) {
  const values = {
    order: loaded.order.order_number,
    brand: setting.brand?.name ?? 'default',
    customer:
      setting.customer_number ?? loaded.order.vendor.own_customer_number ?? '',
    date: today.toISOString().slice(0, 10).replaceAll('-', ''),
    counter: String(numbers.fileCounter),
    short: String(numbers.shortNumber ?? ''),
  };
  const filename = orderFileName(
    spec.fileName || DEFAULT_NAME,
    values,
    extension,
  );
  const name = filename.replace(/\.[^.]*$/, '');
  return {
    filename,
    signalFilename: spec.signalFile
      ? orderFileName(spec.signalFile, { ...values, name })
      : null,
  };
}

/** `null` when the setting orders without a file. */
export function buildFile(
  loaded: LoadedOrder,
  setting: LoadedSetting,
  lines: OrderFileLine[],
  numbers: FileNumbers,
) {
  const format = formatFor(setting, loaded.order.order_type);
  const formatter = format && ORDER_FILE_FORMATTERS[format.kind];
  if (setting.method !== 'FILE' || !format || !formatter) return null;
  const spec = specOf(format);
  const rows = toRows(loaded, lines, setting, numbers);
  const { content, issues } = formatter.render(rows, spec);
  return {
    content,
    issues: [
      ...issues,
      ...settingIssues(loaded, setting, spec, lines, numbers),
    ],
    charset: spec.charset.replace('-bom', ''),
    ...fileNames(
      loaded,
      setting,
      spec,
      numbers,
      formatter.extension(spec),
      new Date(),
    ),
  };
}
