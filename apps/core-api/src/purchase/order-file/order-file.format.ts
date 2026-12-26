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
  'orderDate',
  'vin',
  'storagePlace',
  'backOrder',
  'shortOrderNumber',
  'lineCount',
  'totalQuantity',
  'fileCounter',
] as const;

export type OrderField = (typeof ORDER_FIELDS)[number];

/** What a header or trailer record may name: values of the order or of the file, not of one line. */
export const ORDER_RECORD_FIELDS: readonly OrderField[] = [
  'customerNumber',
  'orderNumber',
  'orderType',
  'wantedDate',
  'fixed',
  'orderDate',
  'backOrder',
  'shortOrderNumber',
  'lineCount',
  'totalQuantity',
  'fileCounter',
];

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
  /** Quantities are multiplied by this, e.g. 1000 for thousandths. */
  factor?: number;
  /** Part numbers: remove the brand's prefix of the ordering setup. */
  dropBrandPrefix?: boolean;
  /** Back order: the texts for allowed and not allowed. */
  yesText?: string;
  noText?: string;
}

export interface OrderFileSpec {
  fileType: (typeof ORDER_FILE_TYPES)[number];
  delimiter: (typeof ORDER_DELIMITERS)[number];
  charset: (typeof ORDER_CHARSETS)[number];
  lineEnd: (typeof ORDER_LINE_ENDS)[number];
  header: boolean;
  wholeQuantities: boolean;
  columns: OrderFileColumn[];
  /** A record before the lines, with its own columns. */
  headerRecord?: OrderFileColumn[];
  /** A record after the lines. */
  trailerRecord?: OrderFileColumn[];
  /** Name of the file; see `orderFileName` for the placeholders. */
  fileName?: string;
  /** Name of an empty file that tells the portal the order file is complete. */
  signalFile?: string;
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
  orderDate: Date | null;
  vin: string;
  storagePlace: string;
  backOrder: boolean;
  /** The prefix that `dropBrandPrefix` removes. */
  brandPrefix: string;
  shortOrderNumber: string;
  fileCounter: string;
}

export type OrderFileIssueCode =
  | 'MISSING_PART_NUMBER'
  | 'TOO_LONG'
  | 'FORMULA'
  | 'NOT_WHOLE'
  | 'BAD_CHARACTER'
  | 'UNKNOWN_ORDER_TYPE'
  | 'NO_SHORT_NUMBER';

export interface OrderFileIssue {
  /** 0: a header or trailer record. */
  line: number;
  field: OrderField;
  code: OrderFileIssueCode;
}
