import type { Prisma } from '@prisma/client';
import { buildPrivacyStaleWhere } from './customer-privacy-stale-filter.js';
import { MARKETING_FLAGS } from './customer-marketing-flags.js';

/** List filter "Werbung gesperrt" (AUT-4333): advertising block or privacy objection. */
export const ADVERTISING_BLOCKED_WHERE: Prisma.CustomerWhereInput = {
  OR: MARKETING_FLAGS.map((flag) => ({
    custom_fields: { path: [flag], equals: true },
  })),
};

/** The optional computed filters of the offset customer list. */
export async function buildOffsetExtraFilters(
  db: Parameters<typeof buildPrivacyStaleWhere>[0],
  tenantId: string,
  wanted: { privacyStale: boolean; advertisingBlocked: boolean },
): Promise<Prisma.CustomerWhereInput[]> {
  return [
    ...(wanted.privacyStale
      ? [await buildPrivacyStaleWhere(db, tenantId)]
      : []),
    ...(wanted.advertisingBlocked ? [ADVERTISING_BLOCKED_WHERE] : []),
  ];
}
