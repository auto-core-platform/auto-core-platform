/**
 * Bounded reading of received XML (AUT-4301, ADR-0054 section 8). Pure: no database, network or
 * clock. Nothing outside the bytes is ever resolved.
 */
import { XMLParser, XMLValidator } from 'fast-xml-parser';

/** The input limit of the validator service. */
export const SUPPLIER_XML_MAX_BYTES = 5 * 1024 * 1024;

const MAX_NESTED_TAGS = 64;
/** The root element must start within this part of the file. */
const ROOT_SEARCH_BYTES = 64 * 1024;

/**
 * Anything that opens a markup declaration other than a comment or CDATA: DOCTYPE, ENTITY,
 * ELEMENT, ATTLIST. The check runs on the raw text, so no entity is ever defined or expanded.
 */
const MARKUP_DECLARATION = /<!(?!--|\[CDATA\[)/;
const DECLARED_ENCODING = /^<\?xml\s[^>]*?\bencoding\s*=\s*["']([^"'>]*)["']/;
const XML_START = /^\s*<(?:\?xml|!--|!DOCTYPE|[A-Za-z_])/;

export type EInvoiceSyntax = 'CII' | 'UBL';

/** Root element and namespace of the two EN 16931 syntaxes. */
const ROOTS: Readonly<Record<string, EInvoiceSyntax>> = {
  'urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100#CrossIndustryInvoice':
    'CII',
  'urn:oasis:names:specification:ubl:schema:xsd:Invoice-2#Invoice': 'UBL',
  'urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2#CreditNote': 'UBL',
};

export type SupplierXmlRejection =
  | 'XML_TOO_LARGE'
  | 'XML_ENCODING_UNSUPPORTED'
  | 'XML_DECLARATION_FORBIDDEN'
  | 'XML_MALFORMED'
  | 'UNSUPPORTED_PROFILE';

export class SupplierXmlRejectedError extends Error {
  constructor(readonly code: SupplierXmlRejection) {
    super(code);
    this.name = 'SupplierXmlRejectedError';
  }
}

export type SupplierXmlDocument = {
  syntax: EInvoiceSyntax;
  /** Local name of the root element. */
  rootName: string;
  root: unknown;
};

const PREDEFINED_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};
const REFERENCE = /&(?:#(\d+)|#x([\da-fA-F]+)|(amp|lt|gt|quot|apos));/g;
/** The characters that XML 1.0 allows. */
const XML_CHARACTER = /^[\t\n\r -\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]$/u;

/** Character references and the five predefined entities; nothing else exists without a DOCTYPE. */
function decodeReferences(text: string): string {
  return text.replace(
    REFERENCE,
    (_reference, decimal?: string, hex?: string, name?: string) => {
      if (name) return PREDEFINED_ENTITIES[name];
      const code = hex ? Number.parseInt(hex, 16) : Number(decimal);
      const character = String.fromCodePoint(code);
      if (!XML_CHARACTER.test(character)) throw rejected('XML_MALFORMED');
      return character;
    },
  );
}

const ignored = () => undefined;

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  ignoreDeclaration: true,
  ignorePiTags: true,
  removeNSPrefix: true,
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  processEntities: true,
  // The built-in decoder leaves character references such as &#252; as they are.
  entityDecoder: {
    decode: decodeReferences,
    setExternalEntities: ignored,
    addInputEntities: ignored,
    reset: ignored,
    setXmlVersion: ignored,
  },
  maxNestedTags: MAX_NESTED_TAGS,
});

/** A UTF-16 file is XML too; it is refused later with its own finding. */
export function looksLikeXml(bytes: Uint8Array): boolean {
  return XML_START.test(headText(bytes));
}

/** Recognises an invoice by root element and namespace, never by file name. */
export function detectInvoiceSyntax(bytes: Uint8Array): EInvoiceSyntax | null {
  return readRoot(headText(bytes))?.syntax ?? null;
}

export function parseSupplierXml(bytes: Uint8Array): SupplierXmlDocument {
  if (bytes.byteLength > SUPPLIER_XML_MAX_BYTES)
    throw rejected('XML_TOO_LARGE');
  const xml = decodeUtf8(bytes);
  if (MARKUP_DECLARATION.test(xml)) throw rejected('XML_DECLARATION_FORBIDDEN');
  const document = parseDocument(xml);
  const root = readRoot(xml.slice(0, ROOT_SEARCH_BYTES));
  if (!root) throw rejected('UNSUPPORTED_PROFILE');
  return { ...root, root: child(document, root.rootName) };
}

function rejected(code: SupplierXmlRejection): SupplierXmlRejectedError {
  return new SupplierXmlRejectedError(code);
}

/** Start of the file in the encoding of its byte order mark, UTF-8 without one. */
function headText(bytes: Uint8Array): string {
  const [first, second] = bytes;
  let encoding = 'utf-8';
  if (first === 0xff && second === 0xfe) encoding = 'utf-16le';
  if (first === 0xfe && second === 0xff) encoding = 'utf-16be';
  return new TextDecoder(encoding).decode(bytes.subarray(0, ROOT_SEARCH_BYTES));
}

function decodeUtf8(bytes: Uint8Array): string {
  let xml: string;
  try {
    xml = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw rejected('XML_ENCODING_UNSUPPORTED');
  }
  const declared = DECLARED_ENCODING.exec(xml.slice(0, 256))?.[1];
  if (declared !== undefined && !/^utf-?8$/i.test(declared)) {
    throw rejected('XML_ENCODING_UNSUPPORTED');
  }
  return xml;
}

function parseDocument(xml: string): unknown {
  let document: unknown;
  try {
    if (XMLValidator.validate(xml) === true) document = parser.parse(xml);
  } catch {
    // Too deeply nested or not readable.
  }
  if (document === undefined) throw rejected('XML_MALFORMED');
  return document;
}

/** The first start tag, after comments, processing instructions and declarations. */
function rootTagStart(text: string): number {
  let position = 0;
  for (;;) {
    const open = text.indexOf('<', position);
    if (open === -1) return -1;
    if (!/[?!]/.test(text.charAt(open + 1))) return open;
    const end = skippedMarkupEnd(text, open);
    if (end === -1) return -1;
    position = end;
  }
}

function skippedMarkupEnd(text: string, open: number): number {
  for (const [start, stop] of [
    ['<!--', '-->'],
    ['<?', '?>'],
  ]) {
    if (!text.startsWith(start, open)) continue;
    const end = text.indexOf(stop, open + start.length);
    return end === -1 ? -1 : end + stop.length;
  }
  return open + 2;
}

function readRoot(
  text: string,
): { syntax: EInvoiceSyntax; rootName: string } | null {
  const tag = /<(?:([\w.-]+):)?([\w.-]+)((?:[^<>"']|"[^"]*"|'[^']*')*)>/y;
  tag.lastIndex = rootTagStart(text);
  const match = tag.lastIndex < 0 ? null : tag.exec(text);
  if (!match) return null;
  const [, prefix, rootName, attributes] = match;
  const declaration = prefix ? `xmlns:${prefix}` : 'xmlns';
  for (const [, name, double, single] of attributes.matchAll(
    /\s([\w.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g,
  )) {
    if (name !== declaration) continue;
    const key = `${double ?? single}#${rootName}`;
    return Object.hasOwn(ROOTS, key) ? { syntax: ROOTS[key], rootName } : null;
  }
  return null;
}

/** All child elements of a name; a single one is not an array in the parsed tree. */
export function children(node: unknown, name: string): unknown[] {
  if (typeof node !== 'object' || node === null || Array.isArray(node)) {
    return [];
  }
  const value = Object.hasOwn(node, name)
    ? (node as Record<string, unknown>)[name]
    : undefined;
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

/** The first element at a path of local names. */
export function child(node: unknown, ...path: string[]): unknown {
  return path.reduce<unknown>(
    (current, name) => children(current, name)[0],
    node,
  );
}

/** Element text on one line without control characters, or null when there is none. */
export function textOf(node: unknown, maxLength = 500): string | null {
  const raw = typeof node === 'string' ? node : child(node, '#text');
  if (typeof raw !== 'string') return null;
  const text = raw.replace(/[\p{Cc}\s]+/gu, ' ').trim();
  // Never keep half of a character: PostgreSQL refuses a lone surrogate.
  return text.slice(0, maxLength).replace(/[\ud800-\udbff]$/, '') || null;
}

export function attributeOf(node: unknown, name: string): string | null {
  return textOf(child(node, `@${name}`));
}

/** A decimal with at most two decimals, or null for anything else. */
export function amountOf(node: unknown): string | null {
  const value = textOf(node);
  return value && /^-?\d{1,13}(?:\.\d{1,2})?$/.test(value) ? value : null;
}

/** Format 102 is YYYYMMDD, the only one EN 16931 allows. */
export function ciiDateOf(node: unknown): string | null {
  if (attributeOf(node, 'format') !== '102') return null;
  const match = /^(\d{4})(\d{2})(\d{2})$/.exec(textOf(node) ?? '');
  return calendarDate(match ? match.slice(1).join('-') : null);
}

/** YYYY-MM-DD, or null for anything that is no day of the calendar. The database has no year 0. */
export function calendarDate(value: string | null): string | null {
  if (!value || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const day = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().startsWith(value)
    ? value
    : null;
}
