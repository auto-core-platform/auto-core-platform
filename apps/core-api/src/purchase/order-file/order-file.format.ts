/** AUT-4579: the setup of a free order file format. Programmed formats of a brand may use their own shape. */
export const ORDER_FIELDS = [
  'customerNumber',
  'orderNumber',
  'lineNumber',
  'partNumber',
  'quantity',
  'unit',
  'orderType',
  'wantedDate',
  'reference',
  'description',
  'fixed',
] as const;

export type OrderField = (typeof ORDER_FIELDS)[number];

export const ORDER_FILE_TYPES = ['CSV', 'FIXED'] as const;
export const ORDER_CHARSETS = [
  'utf-8',
  'utf-8-bom',
  'windows-1252',
  'iso-8859-1',
] as const;
export const ORDER_LINE_ENDS = ['CRLF', 'LF'] as const;
export const ORDER_DELIMITERS = [';', ',', '|', '\t'] as const;
export const ORDER_DATE_FORMATS = [
  'DD.MM.YYYY',
  'YYYY-MM-DD',
  'YYYYMMDD',
] as const;
/** `left` pads in front of the value (numbers), `right` behind it (text). */
export const ORDER_PADS = ['none', 'left', 'right'] as const;

export interface OrderFileColumn {
  field: OrderField;
  /** Only for `fixed`. */
  text?: string;
  header?: string;
  length?: number;
  pad?: (typeof ORDER_PADS)[number];
  padChar?: string;
  decimalSeparator?: '.' | ',';
  /** Part numbers: remove spaces and dots. */
  stripSeparators?: boolean;
  dateFormat?: (typeof ORDER_DATE_FORMATS)[number];
}

export interface OrderFileSpec {
  fileType: (typeof ORDER_FILE_TYPES)[number];
  delimiter: (typeof ORDER_DELIMITERS)[number];
  charset: (typeof ORDER_CHARSETS)[number];
  lineEnd: (typeof ORDER_LINE_ENDS)[number];
  header: boolean;
  wholeQuantities: boolean;
  columns: OrderFileColumn[];
}

/** One order line with everything a file can name. */
export interface OrderRow {
  customerNumber: string;
  orderNumber: string;
  lineNumber: string;
  partNumber: string;
  /** Decimal text with `.`, e.g. `2` or `0.5`. */
  quantity: string;
  unit: string;
  orderType: string;
  wantedDate: Date | null;
  reference: string;
  description: string;
}

export type OrderFileIssueCode =
  | 'MISSING_PART_NUMBER'
  | 'TOO_LONG'
  | 'FORMULA'
  | 'NOT_WHOLE'
  | 'BAD_CHARACTER'
  | 'UNKNOWN_ORDER_TYPE';

export interface OrderFileIssue {
  line: number;
  field: OrderField;
  code: OrderFileIssueCode;
}
