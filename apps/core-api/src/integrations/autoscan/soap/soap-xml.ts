import { XMLParser, XMLValidator } from 'fast-xml-parser';

/** Target namespace of autoscan's `DmsEndpointService` contract. */
export const AUTOSCAN_NAMESPACE = 'http://autoscan.cssteam.at';

/** Body-size cap of the SOAP endpoint. The largest contract request is far below it. */
export const SOAP_BODY_LIMIT_BYTES = 256 * 1024;

const MAX_NESTED_TAGS = 32;
const OPERATION_NAME = /^[A-Za-z][A-Za-z0-9]{0,63}$/;

/**
 * Anything that opens a markup declaration other than a comment or CDATA: DOCTYPE, ENTITY, ELEMENT, ATTLIST. The
 * check runs on the raw text, so no entity is ever defined or expanded (XXE, billion laughs).
 */
const MARKUP_DECLARATION = /<!(?!--|\[CDATA\[)/;

export type SoapRejection = 'declaration' | 'malformed' | 'not_soap';

export class SoapRequestRejectedError extends Error {
  constructor(readonly reason: SoapRejection) {
    super(`SOAP request rejected: ${reason}`);
    this.name = 'SoapRequestRejectedError';
  }
}

/** The operation (first child of the SOAP body) and its `request` element, as strings. */
export type SoapCall = {
  operation: string;
  request: Record<string, unknown>;
};

const parser = new XMLParser({
  ignoreAttributes: true,
  ignoreDeclaration: true,
  removeNSPrefix: true,
  parseTagValue: false,
  trimValues: true,
  // Only the five predefined entities exist, because declarations are rejected before parsing.
  processEntities: true,
  htmlEntities: false,
  maxNestedTags: MAX_NESTED_TAGS,
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseSoapCall(xml: string): SoapCall {
  if (MARKUP_DECLARATION.test(xml)) {
    throw new SoapRequestRejectedError('declaration');
  }
  let document: unknown;
  try {
    if (XMLValidator.validate(xml) !== true) {
      throw new SoapRequestRejectedError('malformed');
    }
    document = parser.parse(xml);
  } catch (error) {
    if (error instanceof SoapRequestRejectedError) {
      throw error;
    }
    throw new SoapRequestRejectedError('malformed');
  }

  const envelope = isRecord(document) ? document['Envelope'] : undefined;
  const body = isRecord(envelope) ? envelope['Body'] : undefined;
  if (!isRecord(body)) {
    throw new SoapRequestRejectedError('not_soap');
  }
  const [operation] = Object.keys(body);
  if (!operation || !OPERATION_NAME.test(operation)) {
    throw new SoapRequestRejectedError('not_soap');
  }
  const content = body[operation];
  const request = isRecord(content) ? content['request'] : undefined;
  return { operation, request: isRecord(request) ? request : {} };
}

/** The operation a `SOAPAction` header names (`"http://autoscan.cssteam.at/GetHealth"`), or undefined if absent. */
export function operationFromSoapAction(
  header: string | undefined,
): string | undefined {
  const value = header?.trim().replace(/^"|"$/g, '');
  if (!value) {
    return undefined;
  }
  return value.slice(
    Math.max(value.lastIndexOf('/'), value.lastIndexOf('#')) + 1,
  );
}

export function readString(
  request: Record<string, unknown>,
  field: string,
): string | undefined {
  const value = request[field];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}
