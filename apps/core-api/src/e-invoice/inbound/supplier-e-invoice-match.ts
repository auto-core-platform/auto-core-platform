/**
 * Finds the order line of each invoice line (AUT-4302): delivery note or order number first, then the
 * part number. Pure: no database, network or clock. Nothing is guessed: two possible lines stay open.
 */
import { compactDocumentNumber } from '../../common/utils/document-search.util.js';
import { normalizeIdentifier } from '../../common/utils/identifier-search.util.js';
import { normalizeImportUnit } from '../../import/import-german-values.js';
import { normalizeCatalogCode } from '../../inventory/catalog-code-match.js';
import type {
  SupplierEInvoiceContent,
  SupplierEInvoiceContentLine,
} from './supplier-e-invoice-content.js';
import { usableQuantity } from './supplier-e-invoice-draft.js';

/** A shorter number in free text is as likely a quantity, a size or a year. */
const MIN_TEXT_NUMBER_LENGTH = 5;

export const LINE_MATCH_REASONS = [
  'REFERENCE_NOT_FOUND',
  'PART_NOT_FOUND',
  'SEVERAL',
  'CONTRADICTION',
  'UNIT',
  'NO_PART_NUMBER',
] as const;

export type LineMatchReason = (typeof LINE_MATCH_REASONS)[number];

/** An order line that can still be billed. All numbers and codes are normalized. */
export type MatchOrderLine = {
  itemId: string;
  orderNumbers: ReadonlySet<string>;
  deliveryNotes: ReadonlySet<string>;
  partCodes: ReadonlySet<string>;
  /** Codes of the predecessors and successors of the ordered part. */
  chainCodes: ReadonlySet<string>;
  unit: string;
};

export type MatchPool = {
  lines: MatchOrderLine[];
  /** All numbers of this vendor in the tenant: they tell that a text names an order or a delivery. */
  knownOrderNumbers: ReadonlySet<string>;
  knownDeliveryNotes: ReadonlySet<string>;
};

export type LineMatch = {
  lineNo: number;
  /** Set only when there is no doubt. */
  itemId: string | null;
  /** A person must choose before the bill can be posted. */
  isOpen: boolean;
  reason: LineMatchReason | null;
  candidateItemIds: string[];
};

type Outcome = Omit<LineMatch, 'lineNo'>;
type References = { orders: string[]; notes: string[] };
type Narrowed =
  | { lines: MatchOrderLine[] }
  | { reason: 'REFERENCE_NOT_FOUND' | 'CONTRADICTION' };

/** A part number as it is compared, or null when it has a letter that is no part of a code. */
export function partCode(value: string | null): string | null {
  return value && normalizeIdentifier(value) !== ''
    ? normalizeCatalogCode(value)
    : null;
}

export function matchInvoiceLines(
  content: SupplierEInvoiceContent,
  pool: MatchPool,
): LineMatch[] {
  const header = narrowByHeader(content, pool);
  return content.lines.map((line) => ({
    lineNo: line.no,
    ...matchLine(line, pool, header),
  }));
}

const settled = (reason: LineMatchReason | null = null): Outcome => ({
  itemId: null,
  isOpen: false,
  reason,
  candidateItemIds: [],
});

const open = (
  reason: LineMatchReason,
  candidates: readonly MatchOrderLine[] = [],
): Outcome => ({
  itemId: null,
  isOpen: true,
  reason,
  candidateItemIds: candidates.map((line) => line.itemId).sort(),
});

function matchLine(
  line: SupplierEInvoiceContentLine,
  pool: MatchPool,
  header: MatchOrderLine[],
): Outcome {
  if (line.kind !== 'ITEM' || Number(line.netAmount) < 0) return settled();
  const references = lineReferences(line, pool);
  const hasReference = references.orders.length + references.notes.length > 0;
  if (!hasReference && !hasPartNumber(line)) {
    // The file does not say whether this is freight, a deposit or goods.
    return settled(pool.lines.length > 0 ? 'NO_PART_NUMBER' : null);
  }
  const narrowed: Narrowed = hasReference
    ? narrow(pool.lines, references)
    : { lines: header };
  const outcome =
    'reason' in narrowed
      ? open(narrowed.reason)
      : matchPart(line, narrowed.lines, hasReference);
  return withUsableUnit(line, outcome, pool);
}

const hasPartNumber = (line: SupplierEInvoiceContentLine): boolean =>
  Boolean(line.sellerPartNo ?? line.buyerPartNo ?? line.gtin);

/** Delivery note first, then order number. An unknown number never falls back to another order. */
function narrow(
  lines: readonly MatchOrderLine[],
  { orders, notes }: References,
): Narrowed {
  const byNote = lines.filter((line) => hasAny(line.deliveryNotes, notes));
  const byOrder = lines.filter((line) => hasAny(line.orderNumbers, orders));
  if (
    (notes.length > 0 && byNote.length === 0) ||
    (orders.length > 0 && byOrder.length === 0)
  ) {
    return { reason: 'REFERENCE_NOT_FOUND' };
  }
  if (notes.length === 0) return { lines: byOrder };
  if (orders.length === 0) return { lines: byNote };
  const both = byNote.filter((line) => byOrder.includes(line));
  return both.length > 0 ? { lines: both } : { reason: 'CONTRADICTION' };
}

const hasAny = (known: ReadonlySet<string>, wanted: string[]): boolean =>
  wanted.some((value) => known.has(value));

/** The numbers of the whole document only narrow the search of lines that name none themselves. */
function narrowByHeader(
  content: SupplierEInvoiceContent,
  pool: MatchPool,
): MatchOrderLine[] {
  const references = {
    orders: compactAll([content.orderNumber]),
    notes: compactAll([content.deliveryNoteNumber]),
  };
  if (references.orders.length + references.notes.length === 0) {
    return pool.lines;
  }
  const narrowed = narrow(pool.lines, references);
  return 'lines' in narrowed ? narrowed.lines : [];
}

function lineReferences(
  line: SupplierEInvoiceContentLine,
  pool: MatchPool,
): References {
  const numbers = numbersInText([line.note, line.description, line.name]);
  const notes = numbers.filter((value) => pool.knownDeliveryNotes.has(value));
  const orders = numbers.filter(
    (value) => pool.knownOrderNumbers.has(value) && !notes.includes(value),
  );
  return {
    orders: [...new Set([...compactAll(line.orderRefs), ...orders])],
    notes: [...new Set([...compactAll(line.deliveryNoteRefs), ...notes])],
  };
}

const compactAll = (values: Array<string | null>): string[] =>
  values
    .map((value) => compactDocumentNumber(value ?? ''))
    .filter((value) => value !== '');

/** Whole words of a text, without the punctuation around them. */
const numbersInText = (texts: Array<string | null>): string[] =>
  texts
    .flatMap((text) => (text ?? '').split(/[\s,;:()[\]]+/))
    .map((word) =>
      compactDocumentNumber(
        word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''),
      ),
    )
    .filter((word) => word.length >= MIN_TEXT_NUMBER_LENGTH);

function matchPart(
  line: SupplierEInvoiceContentLine,
  lines: readonly MatchOrderLine[],
  hasReference: boolean,
): Outcome {
  const codes = [line.sellerPartNo, line.buyerPartNo, line.gtin].flatMap(
    (value) => partCode(value) ?? [],
  );
  const exact = lines.filter((candidate) => hasAny(candidate.partCodes, codes));
  const hits =
    exact.length > 0
      ? exact
      : lines.filter((candidate) => hasAny(candidate.chainCodes, codes));
  if (hits.length > 1) return open('SEVERAL', hits);
  if (hits.length === 0) {
    return open('PART_NOT_FOUND', hasReference ? lines : []);
  }
  return {
    itemId: hits[0].itemId,
    isOpen: false,
    reason: null,
    candidateItemIds: [hits[0].itemId],
  };
}

/** A line is linked only with a quantity in the unit of the order. */
function withUsableUnit(
  line: SupplierEInvoiceContentLine,
  outcome: Outcome,
  pool: MatchPool,
): Outcome {
  const quantity = usableQuantity(line);
  const linked = pool.lines.find(({ itemId }) => itemId === outcome.itemId);
  if (
    quantity &&
    (!linked || quantity.unit === normalizeImportUnit(linked.unit))
  ) {
    return outcome;
  }
  return { ...outcome, itemId: null, isOpen: true, reason: 'UNIT' };
}
