import type { Prisma } from '@prisma/client';
import { escapeLike } from '../common/utils/like-escape.util.js';
import { normalizeIdentifier } from '../common/utils/identifier-search.util.js';
import { phoneWhere } from '../customer/customer-search-where.js';
import { foldSearchText } from '../search/phonetic.js';
import { normalizePlate } from '../vehicle/vehicle-plate.util.js';

/** Longest accepted search text; the list DTOs reject more, other callers are cut here. */
export const MAX_WORKSHOP_ORDER_SEARCH_LENGTH = 100;
/** Extra words are ignored, so one request cannot build an unbounded where clause. */
const MAX_SEARCH_WORDS = 8;

/** "wo20260072" and "wo 2026 0072" are the number "WO-2026-0072"; "20260072" is "2026-0072". */
const COMPACT_ORDER_NUMBER_RE = /^([A-Za-z]{0,6})(20\d{2})(\d{3,8})$/;

/** `contains` on user input: `%`, `_` and `\` are ordinary characters. */
function textContains(value: string): Prisma.StringFilter {
  return { contains: escapeLike(value), mode: 'insensitive' };
}

/** `search_key` is stored folded (ß/ss, umlauts, accents), so "Mueller" finds "Müller". */
function foldedKeyWhere(word: string) {
  const folded = foldSearchText(word);
  return folded ? [{ search_key: { contains: escapeLike(folded) } }] : [];
}

function plateWhere(value: string): Prisma.VehicleWhereInput[] {
  const plate = normalizePlate(value);
  return plate ? [{ plate_normalized: { contains: escapeLike(plate) } }] : [];
}

/** AUT-2050: part number (separators ignored) or description of an open part line of the order. */
function openPartLineWhere(
  tenantId: string,
  value: string,
): Prisma.WorkshopOrderWhereInput {
  const normalized = normalizeIdentifier(value);
  return {
    tasks: {
      some: {
        tenant_id: tenantId,
        line_items: {
          some: {
            type: 'PART',
            OR: [
              { part_execution_status: null },
              { part_execution_status: { in: ['REQUESTED', 'PENDING_PICK'] } },
            ],
            AND: [
              {
                OR: [
                  { description: textContains(value) },
                  { item_no: textContains(value) },
                  ...(normalized
                    ? [
                        {
                          item_no_search: {
                            contains: normalized,
                            mode: 'insensitive' as const,
                          },
                        },
                      ]
                    : []),
                ],
              },
            ],
          },
        },
      },
    },
  };
}

/** Everything one word may hit: number, customer, car, Kundenwunsch, tasks, mechanic and open part lines. */
function wordWhere(
  tenantId: string,
  word: string,
): Prisma.WorkshopOrderWhereInput {
  const text = textContains(word);
  const phone = phoneWhere(word);
  return {
    OR: [
      { order_number: text },
      { key_tag: text },
      {
        customer: {
          OR: [
            { first_name: text },
            { last_name: text },
            { company_name: text },
            ...foldedKeyWhere(word),
            { email: text },
            { phone: text },
            ...(phone ? [phone] : []),
          ],
        },
      },
      {
        vehicle: {
          OR: [
            { make: text },
            { model: text },
            ...foldedKeyWhere(word),
            { plate: text },
            ...plateWhere(word),
            { vin: text },
          ],
        },
      },
      { reported_issue: text },
      { mechanic: { name: text } },
      {
        tasks: {
          some: {
            tenant_id: tenantId,
            OR: [{ title: text }, { mechanic: { name: text } }],
          },
        },
      },
      openPartLineWhere(tenantId, word),
    ],
  };
}

/** Matches of the whole input that its single words cannot express: spaced phone, plate and numbers. */
function wholeInputWhere(
  tenantId: string,
  query: string,
): Prisma.WorkshopOrderWhereInput[] {
  const compact = COMPACT_ORDER_NUMBER_RE.exec(query.replace(/[\s-]/g, ''));
  const number = compact?.slice(1).filter(Boolean).join('-');
  if (!/\s/.test(query)) {
    return number ? [{ order_number: textContains(number) }] : [];
  }
  const phone = phoneWhere(query);
  const plate = /\d/.test(query) ? plateWhere(query) : [];
  return [
    ...(number ? [{ order_number: textContains(number) }] : []),
    {
      customer: {
        OR: [{ phone: textContains(query) }, ...(phone ? [phone] : [])],
      },
    },
    ...(plate.length > 0 ? [{ vehicle: { OR: plate } }] : []),
    openPartLineWhere(tenantId, query),
  ];
}

/**
 * AUT-4024: every word must hit some field of the order (AND across words, in any order), or the input as a whole is a
 * phone number, plate, order number or part line. Returns the `OR` branches of the list search.
 */
export function workshopOrderSearchBranches(
  tenantId: string,
  search: string,
): Prisma.WorkshopOrderWhereInput[] {
  const query = search.slice(0, MAX_WORKSHOP_ORDER_SEARCH_LENGTH).trim();
  const words = query.split(/\s+/).slice(0, MAX_SEARCH_WORDS);
  return [
    { AND: words.map((word) => wordWhere(tenantId, word)) },
    ...wholeInputWhere(tenantId, query),
  ];
}
