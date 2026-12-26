import { BadRequestException } from '@nestjs/common';
import type { BankStatementField } from './bank-matching.errors.js';
import { assignFallbackRefs } from './bank-fallback-ref.js';
import { decodeCamt053 } from './camt053.encoding.js';

/** The XML is well-formed camt.053 but the file contains no statement text at all. */
export class Camt053EmptyError extends BadRequestException {}

/** A valid camt.053 file whose entry (1-based) or statement lacks required content. */
export class Camt053ContentError extends BadRequestException {
  constructor(
    message: string,
    readonly entry: number | null,
    /** The entry field that is missing or invalid; null for statement-level errors (AUT-2546). */
    readonly field: BankStatementField | null = null,
  ) {
    super(message);
  }
}
import { Prisma } from '@prisma/client';

export type ParsedCamt053Entry = {
  isCredit: boolean;
  amount: string;
  currency: string;
  nonEur: boolean;
  bookingDate: string;
  valueDate: string | null;
  bankRef: string;
  remitterName: string | null;
  remitterIban: string | null;
  referenceText: string | null;
  /** Debit the bank booked as a reversal (`RvslInd` or return info): a returned direct debit (AUT-2912). */
  isReturnDebit: boolean;
  /**
   * Set on a payment split out of a collective booking (AUT-2911): the
   * reference and total of the original booking, so an earlier import that
   * stored the booking as one row is recognised and not doubled.
   */
  collectiveParent?: { bankRef: string; amount: string };
  /** The bank sent no reference: `bankRef` is built from the content (AUT-2929). */
  hasFallbackRef?: boolean;
  /** Payments of a collective booking kept as one entry (amounts missing or not adding up). */
  collectiveCount?: number;
};

export type ParsedCamt053Statement = {
  statementId: string | null;
  receivingIban: string;
  /** Period the statement covers (`FrToDt`), ISO dates; null when the file omits it. */
  periodFrom: string | null;
  periodTo: string | null;
  /** AUT-2926: booked balances (`OPBD`/`PRCD`, `CLBD`); null when the file has none we can use. */
  openingBalance: ParsedCamt053Balance | null;
  closingBalance: ParsedCamt053Balance | null;
  /** Page of a paginated statement (`StmtPgntn`, else `MsgPgntn`); null when not paginated. */
  page: { isFirst: boolean; isLast: boolean } | null;
  entries: ParsedCamt053Entry[];
  /** Pending entries (`PDNG`): not booked yet, so never imported (AUT-2927). */
  pendingCount: number;
};

export type ParsedCamt053Balance = {
  /** Signed decimal: a debit balance is negative. */
  amount: string;
  currency: string;
};

export type ParsedCamt053File = {
  statements: ParsedCamt053Statement[];
};

type XmlNode = {
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
};

function isAllowedXmlCodePoint(cp: number): boolean {
  return (
    cp === 0x9 ||
    cp === 0xa ||
    cp === 0xd ||
    (cp >= 0x20 && cp <= 0xd7ff) ||
    (cp >= 0xe000 && cp <= 0xfffd) ||
    (cp >= 0x10000 && cp <= 0x10ffff)
  );
}

function decodeXmlEntities(input: string): string {
  return input.replace(
    /&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g,
    (_, entity: string) => {
      if (entity === 'amp') return '&';
      if (entity === 'lt') return '<';
      if (entity === 'gt') return '>';
      if (entity === 'quot') return '"';
      if (entity === 'apos') return "'";
      const codePoint = entity.startsWith('#x')
        ? Number.parseInt(entity.slice(2), 16)
        : Number.parseInt(entity.slice(1), 10);
      if (!isAllowedXmlCodePoint(codePoint)) {
        throw new BadRequestException(
          'Malformed XML: invalid character reference.',
        );
      }
      return String.fromCodePoint(codePoint);
    },
  );
}

function stripNamespacePrefix(tagName: string): string {
  const colon = tagName.indexOf(':');
  return colon >= 0 ? tagName.slice(colon + 1) : tagName;
}

function parseAttributes(rawAttrs: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  let cursor = 0;
  while (cursor < rawAttrs.length) {
    const eq = rawAttrs.indexOf('=', cursor);
    if (eq < 0) break;
    const rawName = rawAttrs.slice(cursor, eq).trim();
    let valPos = eq + 1;
    while (valPos < rawAttrs.length && /\s/.test(rawAttrs[valPos])) {
      valPos++;
    }
    const quote = rawAttrs[valPos];
    if (quote !== '"' && quote !== "'") {
      cursor = valPos + 1;
      continue;
    }
    const valEnd = rawAttrs.indexOf(quote, valPos + 1);
    if (valEnd < 0) break;
    if (rawName) {
      attrs[stripNamespacePrefix(rawName)] = decodeXmlEntities(
        rawAttrs.slice(valPos + 1, valEnd),
      );
    }
    cursor = valEnd + 1;
  }
  return attrs;
}

function handleClosingTag(stack: XmlNode[], tagContent: string): void {
  const closingName = stripNamespacePrefix(tagContent.slice(1).trim());
  const top = stack.pop();
  if (!top || top.name !== closingName) {
    throw new BadRequestException(
      `Malformed XML: unexpected closing tag </${closingName}>.`,
    );
  }
}

function handleOpeningTag(stack: XmlNode[], tagContent: string): void {
  const selfClosing = tagContent.endsWith('/');
  const body = selfClosing ? tagContent.slice(0, -1).trim() : tagContent;
  const spaceIdx = body.search(/\s/);
  const rawName = spaceIdx >= 0 ? body.slice(0, spaceIdx) : body;
  const rawAttrs = spaceIdx >= 0 ? body.slice(spaceIdx + 1) : '';
  const node: XmlNode = {
    name: stripNamespacePrefix(rawName),
    attrs: parseAttributes(rawAttrs),
    children: [],
    text: '',
  };
  stack[stack.length - 1].children.push(node);
  if (!selfClosing) {
    stack.push(node);
  }
}

function stripXmlDelimitedBlock(
  xml: string,
  open: string,
  close: string,
  label: string,
): string {
  let result = '';
  let cursor = 0;
  while (cursor < xml.length) {
    const start = xml.indexOf(open, cursor);
    if (start < 0) {
      result += xml.slice(cursor);
      break;
    }
    const end = xml.indexOf(close, start + open.length);
    if (end < 0) {
      throw new BadRequestException(`Malformed XML: unclosed ${label}.`);
    }
    result += xml.slice(cursor, start);
    cursor = end + close.length;
  }
  return result;
}

function consumeXmlTag(stack: XmlNode[], cleaned: string, lt: number): number {
  if (cleaned.startsWith('<![CDATA[', lt)) {
    const end = cleaned.indexOf(']]>', lt + 9);
    if (end < 0) {
      throw new BadRequestException('Malformed XML: unclosed CDATA section.');
    }
    stack[stack.length - 1].text += cleaned.slice(lt + 9, end);
    return end + 3;
  }
  const gt = cleaned.indexOf('>', lt + 1);
  if (gt < 0) {
    throw new BadRequestException('Malformed XML: unclosed XML tag.');
  }
  const tagContent = cleaned.slice(lt + 1, gt).trim();
  if (tagContent.startsWith('/')) {
    handleClosingTag(stack, tagContent);
  } else if (tagContent) {
    handleOpeningTag(stack, tagContent);
  }
  return gt + 1;
}

function parseXmlDocument(xml: string): XmlNode {
  if (/<!(?:DOCTYPE|ENTITY)\b/i.test(xml)) {
    throw new BadRequestException(
      'XML DOCTYPE and ENTITY declarations are not permitted.',
    );
  }
  const withoutBom = xml.startsWith('\uFEFF') ? xml.slice(1) : xml;
  const withoutComments = stripXmlDelimitedBlock(
    withoutBom,
    '<!--',
    '-->',
    'comment',
  );
  const cleaned = stripXmlDelimitedBlock(
    withoutComments,
    '<?',
    '?>',
    'processing instruction',
  ).trim();
  if (!cleaned) {
    throw new Camt053EmptyError('Bank statement XML is empty.');
  }

  const root: XmlNode = { name: '__root__', attrs: {}, children: [], text: '' };
  const stack: XmlNode[] = [root];
  let cursor = 0;
  while (cursor < cleaned.length) {
    const lt = cleaned.indexOf('<', cursor);
    if (lt < 0) {
      stack[stack.length - 1].text += decodeXmlEntities(cleaned.slice(cursor));
      break;
    }
    if (lt > cursor) {
      stack[stack.length - 1].text += decodeXmlEntities(
        cleaned.slice(cursor, lt),
      );
    }
    cursor = consumeXmlTag(stack, cleaned, lt);
  }

  if (stack.length !== 1 || root.children.length !== 1) {
    throw new BadRequestException('Malformed XML: unclosed or missing root.');
  }
  return root.children[0];
}

function child(node: XmlNode | undefined, name: string): XmlNode | undefined {
  return node?.children.find((c) => c.name === name);
}

function children(node: XmlNode | undefined, name: string): XmlNode[] {
  return node?.children.filter((c) => c.name === name) ?? [];
}

function textOf(node: XmlNode | undefined): string | null {
  if (!node) return null;
  const trimmed = node.text.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function pathText(node: XmlNode | undefined, ...path: string[]): string | null {
  let curr: XmlNode | undefined = node;
  for (const seg of path) {
    curr = child(curr, seg);
    if (!curr) return null;
  }
  return textOf(curr);
}

export function normalizeIban(raw: string): string {
  return raw.replace(/\s+/g, '').toUpperCase();
}

function parseIsoDateOnly(
  node: XmlNode | undefined,
  entryIndex: number,
  field: 'BookgDt' | 'ValDt',
): string | null {
  const dt = pathText(node, 'Dt') ?? pathText(node, 'DtTm');
  if (!dt) return null;
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(dt);
  const parsed = match ? new Date(`${match[1]}T00:00:00.000Z`) : null;
  if (
    !match ||
    !parsed ||
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== match[1]
  ) {
    throw new Camt053ContentError(
      `Entry #${entryIndex + 1} has an invalid ${field} "${dt}".`,
      entryIndex + 1,
      field === 'ValDt' ? 'VALUE_DATE' : 'DATE',
    );
  }
  return match[1];
}

/** `Sts` as text or `<Cd>`; a missing status means booked. */
function entryStatus(entry: XmlNode): string {
  const stsNode = child(entry, 'Sts');
  const code = textOf(stsNode) ?? pathText(stsNode, 'Cd');
  return code?.toUpperCase() ?? 'BOOK';
}

function extractBankRef(
  entry: XmlNode,
  txDtls: XmlNode | undefined,
  isCredit: boolean,
  entryIndex: number,
): string | null {
  const ref =
    textOf(child(entry, 'AcctSvcrRef')) ??
    pathText(txDtls, 'Refs', 'AcctSvcrRef') ??
    pathText(txDtls, 'Refs', 'TxId') ??
    textOf(child(entry, 'NtryRef'));
  if (ref) return ref;
  if (isCredit) {
    throw new Camt053ContentError(
      `Credit entry #${entryIndex + 1} is missing a stable bank transaction reference (AcctSvcrRef, TxId, or NtryRef).`,
      entryIndex + 1,
      'REFERENCE',
    );
  }
  return null;
}

/** Without a bank reference, assignFallbackRefs fills `bankRef` per statement. */
function bankRefFields(bankRef: string | null) {
  return bankRef === null ? { bankRef: '', hasFallbackRef: true } : { bankRef };
}

function extractRemitterName(
  txDtls: XmlNode | undefined,
  isCredit: boolean,
): string | null {
  // The counterparty is the debtor on incoming payments and the creditor on debits.
  const [party, ultimateParty] = isCredit
    ? ['Dbtr', 'UltmtDbtr']
    : ['Cdtr', 'UltmtCdtr'];
  return (
    pathText(txDtls, 'RltdPties', party, 'Nm') ??
    pathText(txDtls, 'RltdPties', party, 'Pty', 'Nm') ??
    pathText(txDtls, 'RltdPties', ultimateParty, 'Nm') ??
    pathText(txDtls, 'RltdPties', ultimateParty, 'Pty', 'Nm')
  );
}

function extractRemitterIban(
  txDtls: XmlNode | undefined,
  isCredit: boolean,
): string | null {
  // On a debit DbtrAcct is our own account; the payee's account is CdtrAcct (AUT-2914).
  const raw = pathText(
    txDtls,
    'RltdPties',
    isCredit ? 'DbtrAcct' : 'CdtrAcct',
    'Id',
    'IBAN',
  );
  return raw ? normalizeIban(raw) : null;
}

function extractReferenceText(
  entry: XmlNode,
  txDtls: XmlNode | undefined,
): string | null {
  const rmtInf = child(txDtls, 'RmtInf');
  const ustrd = children(rmtInf, 'Ustrd')
    .map((n) => textOf(n))
    .filter((v): v is string => v !== null);
  const strdRef = pathText(rmtInf, 'Strd', 'CdtrRefInf', 'Ref');
  const parts = [...ustrd, ...(strdRef ? [strdRef] : [])];
  if (parts.length > 0) return parts.join(' ');
  return (
    textOf(child(txDtls, 'AddtlTxInf')) ?? textOf(child(entry, 'AddtlNtryInf'))
  );
}

function isTrueFlag(value: string | null): boolean {
  return value !== null && ['true', '1'].includes(value.toLowerCase());
}

/** `RvslInd` on the entry or its details, or a `RtrInf` return block on the transaction. */
function isReversalEntry(entry: XmlNode, txDtls: XmlNode | undefined): boolean {
  return (
    isTrueFlag(textOf(child(entry, 'RvslInd'))) ||
    isTrueFlag(textOf(child(txDtls, 'RvslInd'))) ||
    child(txDtls, 'RtrInf') !== undefined
  );
}

function entryFlags(
  entry: XmlNode,
  txDtls: XmlNode | undefined,
  isCredit: boolean,
  currency: string,
) {
  return {
    nonEur: isCredit && currency !== 'EUR',
    isReturnDebit: !isCredit && isReversalEntry(entry, txDtls),
  };
}

function parseEntry(entry: XmlNode, entryIndex: number): ParsedCamt053Entry[] {
  if (entryStatus(entry) !== 'BOOK') {
    return [];
  }

  const cdtDbt = textOf(child(entry, 'CdtDbtInd'))?.toUpperCase();
  if (cdtDbt !== 'CRDT' && cdtDbt !== 'DBIT') {
    throw new Camt053ContentError(
      `Entry #${entryIndex + 1} has invalid or missing CdtDbtInd.`,
      entryIndex + 1,
      'DIRECTION',
    );
  }
  const isCredit = cdtDbt === 'CRDT';

  const amtNode = child(entry, 'Amt');
  const rawAmt = textOf(amtNode);
  const currency = amtNode?.attrs.Ccy?.trim().toUpperCase();
  if (!rawAmt || !/^\d{1,10}(?:\.\d{1,2})?$/.test(rawAmt) || !currency) {
    throw new Camt053ContentError(
      `Entry #${entryIndex + 1} has invalid or missing Amt/Ccy.`,
      entryIndex + 1,
      'AMOUNT',
    );
  }
  const amount = new Prisma.Decimal(rawAmt).toFixed(2);

  const bookingDate = parseIsoDateOnly(
    child(entry, 'BookgDt'),
    entryIndex,
    'BookgDt',
  );
  if (!bookingDate) {
    throw new Camt053ContentError(
      `Entry #${entryIndex + 1} is missing BookgDt.`,
      entryIndex + 1,
      'DATE',
    );
  }
  const valueDate = parseIsoDateOnly(
    child(entry, 'ValDt'),
    entryIndex,
    'ValDt',
  );

  const txList = children(child(entry, 'NtryDtls'), 'TxDtls');
  const txDtls = txList[0];
  const bankRef = extractBankRef(entry, txDtls, isCredit, entryIndex);

  const base: ParsedCamt053Entry = {
    isCredit,
    amount,
    currency,
    ...entryFlags(entry, txDtls, isCredit, currency),
    bookingDate,
    valueDate,
    ...bankRefFields(bankRef),
    remitterName: extractRemitterName(txDtls, isCredit),
    remitterIban: extractRemitterIban(txDtls, isCredit),
    referenceText: extractReferenceText(entry, txDtls),
  };
  if (txList.length < 2) return [base];
  return expandCollective(entry, txList, base);
}

function txAmount(txDtls: XmlNode, currency: string): Prisma.Decimal | null {
  const amt = child(child(child(txDtls, 'AmtDtls'), 'TxAmt'), 'Amt');
  const raw = textOf(amt);
  const ccy = amt?.attrs.Ccy?.trim().toUpperCase();
  if (!raw || ccy !== currency || !/^\d{1,10}(?:\.\d{1,2})?$/.test(raw)) {
    return null;
  }
  return new Prisma.Decimal(raw);
}

function joinDistinct(values: (string | null)[]): string | null {
  const parts = [...new Set(values.filter((v): v is string => v !== null))];
  return parts.length > 0 ? parts.join(' / ') : null;
}

/**
 * Suffix per payment: the payment's own reference when every payment has a
 * distinct one (stable if the bank reorders the TxDtls), else its position.
 * A booking first imported split and later delivered without amounts is not
 * recognised as the same booking (known edge case).
 */
function splitRefs(txList: XmlNode[]): string[] {
  const own = txList.map(
    (tx) =>
      pathText(tx, 'Refs', 'AcctSvcrRef') ??
      pathText(tx, 'Refs', 'TxId') ??
      pathText(tx, 'Refs', 'EndToEndId'),
  );
  const usable =
    own.every((r) => r !== null && r !== 'NOTPROVIDED') &&
    new Set(own).size === own.length;
  return usable ? (own as string[]) : txList.map((_, i) => String(i + 1));
}

/**
 * A booking with several TxDtls (Sammelbuchung) becomes one entry per
 * payment when every payment states its amount and they add up to the
 * booking. Otherwise it stays one entry that names every payer and purpose
 * and says it is a collective booking (AUT-2911).
 */
function expandCollective(
  entry: XmlNode,
  txList: XmlNode[],
  base: ParsedCamt053Entry,
): ParsedCamt053Entry[] {
  const amounts = txList.map((tx) => txAmount(tx, base.currency));
  const total = amounts.every((a) => a !== null)
    ? amounts.reduce((sum, a) => sum.plus(a), new Prisma.Decimal(0))
    : null;
  const splittable =
    total !== null &&
    total.equals(new Prisma.Decimal(base.amount)) &&
    amounts.every((a) => a!.gt(0));
  if (splittable) {
    const refs = splitRefs(txList);
    const collectiveParent = { bankRef: base.bankRef, amount: base.amount };
    return txList.map((tx, i) => ({
      ...base,
      amount: amounts[i]!.toFixed(2),
      bankRef: `${base.bankRef}/${refs[i]}`,
      remitterName: extractRemitterName(tx, base.isCredit),
      remitterIban: extractRemitterIban(tx, base.isCredit),
      referenceText: extractReferenceText(entry, tx),
      collectiveParent,
    }));
  }
  const texts = joinDistinct(
    txList.map((tx) => extractReferenceText(entry, tx)),
  );
  return [
    {
      ...base,
      remitterName: joinDistinct(
        txList.map((tx) => extractRemitterName(tx, base.isCredit)),
      ),
      // One IBAN would belong to only one of the payers.
      remitterIban: null,
      referenceText: texts,
      collectiveCount: txList.length,
    },
  ];
}

function isoDatePart(value: string | null): string | null {
  const date = value?.trim().slice(0, 10) ?? '';
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null;
}

/** Intermediate balances of a page (`SubTp` INTM) are not the statement's balances. */
function findBalance(
  stmt: XmlNode,
  code: 'OPBD' | 'PRCD' | 'CLBD',
): ParsedCamt053Balance | null {
  const bal = children(stmt, 'Bal').find(
    (node) =>
      pathText(node, 'Tp', 'CdOrPrtry', 'Cd') === code &&
      pathText(node, 'Tp', 'SubTp', 'Cd') !== 'INTM',
  );
  const amt = child(bal, 'Amt');
  const raw = textOf(amt);
  const currency = amt?.attrs.Ccy?.trim().toUpperCase();
  const direction = pathText(bal, 'CdtDbtInd')?.toUpperCase();
  // An unreadable balance never rejects the file: it imports like one without balances.
  if (!raw || !/^\d{1,11}(?:\.\d{1,2})?$/.test(raw) || !currency) return null;
  if (direction !== 'CRDT' && direction !== 'DBIT') return null;
  const value = new Prisma.Decimal(raw);
  return {
    amount: (direction === 'DBIT' ? value.negated() : value).toFixed(2),
    currency,
  };
}

function parsePage(node: XmlNode | undefined): ParsedCamt053Statement['page'] {
  if (!node) return null;
  return {
    isFirst: Number(pathText(node, 'PgNb')) === 1,
    isLast: isTrueFlag(pathText(node, 'LastPgInd')),
  };
}

export function parseCamt053(xmlInput: string | Buffer): ParsedCamt053File {
  const xml = typeof xmlInput === 'string' ? xmlInput : decodeCamt053(xmlInput);
  const doc = parseXmlDocument(xml);
  if (doc.name !== 'Document') {
    throw new BadRequestException(
      'Invalid camt.053 XML: expected <Document> root element.',
    );
  }
  const xmlns = doc.attrs.xmlns ?? '';
  if (xmlns && !xmlns.includes('camt.053')) {
    throw new BadRequestException(
      `Unsupported XML namespace "${xmlns}". Expected camt.053.`,
    );
  }
  const bkToCstmrStmt = child(doc, 'BkToCstmrStmt');
  if (!bkToCstmrStmt) {
    throw new BadRequestException(
      'Invalid camt.053 XML: missing <BkToCstmrStmt>.',
    );
  }
  const stmtNodes = children(bkToCstmrStmt, 'Stmt');
  if (stmtNodes.length === 0) {
    throw new BadRequestException(
      'Invalid camt.053 XML: no <Stmt> elements found.',
    );
  }

  const messagePage = child(child(bkToCstmrStmt, 'GrpHdr'), 'MsgPgntn');
  // Pages of one statement share their Id and count identical bookings together.
  const fallbackCounts = new Map<string, Map<string, number>>();
  const countsOf = (key: string) => {
    const counts = fallbackCounts.get(key) ?? new Map<string, number>();
    fallbackCounts.set(key, counts);
    return counts;
  };
  const statements: ParsedCamt053Statement[] = stmtNodes.map((stmt, idx) => {
    const rawIban = pathText(stmt, 'Acct', 'Id', 'IBAN');
    if (!rawIban) {
      throw new Camt053ContentError(
        `Statement #${idx + 1} is missing <Acct><Id><IBAN>.`,
        null,
      );
    }
    const ntries = children(stmt, 'Ntry');
    const statementId = textOf(child(stmt, 'Id'));
    const entries = assignFallbackRefs(
      ntries.flatMap((entry, entryIdx) => parseEntry(entry, entryIdx)),
      countsOf(statementId ?? `#${idx}`),
    );

    return {
      statementId,
      receivingIban: normalizeIban(rawIban),
      periodFrom: isoDatePart(pathText(stmt, 'FrToDt', 'FrDtTm')),
      periodTo: isoDatePart(pathText(stmt, 'FrToDt', 'ToDtTm')),
      openingBalance: findBalance(stmt, 'OPBD') ?? findBalance(stmt, 'PRCD'),
      closingBalance: findBalance(stmt, 'CLBD'),
      page: parsePage(child(stmt, 'StmtPgntn') ?? messagePage),
      entries,
      pendingCount: ntries.filter((entry) => entryStatus(entry) === 'PDNG')
        .length,
    };
  });

  return { statements };
}
