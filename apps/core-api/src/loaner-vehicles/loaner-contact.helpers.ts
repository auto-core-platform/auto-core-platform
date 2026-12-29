import { LoanerBookingStatus, type Prisma } from '@prisma/client';
import { getLoanerNow } from './loaner-clock.js';
import { userDisplayName } from '../settlement/settlement.mapper.js';
import type { PrismaService } from '../prisma/prisma.service.js';

type Client = Pick<PrismaService, 'loanerBooking' | 'user'>;

export interface LoanerContactInput {
  tenantId: string;
  siteId: string;
  bookingId: string;
  /** Identity of the caller as the auth layer knows it. */
  firebaseUid: string | undefined;
  note: string | undefined;
}

/** Who made the call; the name is kept as it was, like the time. */
async function findContactAuthor(
  client: Client,
  tenantId: string,
  firebaseUid: string | undefined,
): Promise<
  Pick<
    Prisma.LoanerBookingUncheckedUpdateManyInput,
    'contacted_by_user_id' | 'contacted_by_name'
  >
> {
  const user = firebaseUid
    ? await client.user.findFirst({
        where: { firebaseUid, active_tenant_id: tenantId },
        select: { id: true, firstName: true, lastName: true, email: true },
      })
    : null;
  return {
    contacted_by_user_id: user?.id ?? null,
    contacted_by_name: userDisplayName(user),
  };
}

/** Records the latest contact on an open loan of the site; false when there is none to record it on. */
export async function recordLoanerContact(
  client: Client,
  input: LoanerContactInput,
): Promise<boolean> {
  const author = await findContactAuthor(
    client,
    input.tenantId,
    input.firebaseUid,
  );
  const result = await client.loanerBooking.updateMany({
    where: {
      tenant_id: input.tenantId,
      id: input.bookingId,
      status: {
        in: [LoanerBookingStatus.RESERVED, LoanerBookingStatus.HANDED_OVER],
      },
      loaner_vehicle: { site_id: input.siteId },
    },
    data: {
      ...author,
      contacted_at: getLoanerNow(),
      contact_note: input.note?.trim() || null,
    },
  });
  return result.count > 0;
}
