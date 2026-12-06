export const WORKSHOP_ORDER_PREFIX = 'W:';
export const SALES_ORDER_PREFIX = 'S:';

/** The contract `Number` of a workshop order: self-discriminating, because order prefixes are per tenant. */
export const workshopContractNumber = (orderNumber: string): string =>
  `${WORKSHOP_ORDER_PREFIX}${orderNumber}`;

export type ParsedOrderNumber = {
  kind: 'workshop' | 'sales' | 'plain';
  number: string;
};

/** `W:` and `S:` name the table; a plain number is looked up in both (ADR-0044 section 10). */
export function parseOrderNumber(value: string): ParsedOrderNumber {
  const text = value.trim();
  if (text.startsWith(WORKSHOP_ORDER_PREFIX)) {
    return {
      kind: 'workshop',
      number: text.slice(WORKSHOP_ORDER_PREFIX.length).trim(),
    };
  }
  if (text.startsWith(SALES_ORDER_PREFIX)) {
    return {
      kind: 'sales',
      number: text.slice(SALES_ORDER_PREFIX.length).trim(),
    };
  }
  return { kind: 'plain', number: text };
}

/** The contract `Number` of a sales order: `S:` plus its order number. */
export const salesContractNumber = (orderNumber: string): string =>
  `${SALES_ORDER_PREFIX}${orderNumber}`;
