import {
  LegalEntityCountry,
  LoanerClaimRule,
  LoanerDamagePhase,
  TenantMemberRole,
  type Prisma,
} from '@prisma/client';
import { loadTenantDefaultLocale } from '../common/i18n/customer-document-language.js';
import {
  fromDayString,
  siteClock,
  toDayString,
} from '../staff-task/staff-task.time.js';
import { readTermsSnapshot } from './loaner-terms.helpers.js';

/** AUT-3992: which legal deadline a damage claim has after the return. */
export function loanerClaimRule(
  country: LegalEntityCountry,
  dailyRateCents: number | null,
): LoanerClaimRule {
  if (country === LegalEntityCountry.DE) return LoanerClaimRule.DE_6_MONTHS;
  return (dailyRateCents ?? 0) > 0
    ? LoanerClaimRule.AT_COURT_1_YEAR
    : LoanerClaimRule.AT_NOTIFY_30_DAYS;
}

/** A day that does not exist in the target month becomes its last day. */
function addMonths(day: Date, months: number): Date {
  const result = new Date(day);
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months);
  const lastDay = new Date(
    Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0),
  ).getUTCDate();
  result.setUTCDate(Math.min(day.getUTCDate(), lastDay));
  return result;
}

const addDays = (day: Date, days: number): Date =>
  new Date(day.getTime() + days * 86_400_000);

/** `returnDay` is the calendar day of the return at the site. */
export function loanerClaimDueOn(
  rule: LoanerClaimRule,
  returnDay: string,
): Date {
  const day = fromDayString(returnDay);
  if (rule === LoanerClaimRule.AT_NOTIFY_30_DAYS) return addDays(day, 30);
  return addMonths(day, rule === LoanerClaimRule.AT_COURT_1_YEAR ? 12 : 6);
}

/** The reminder task falls due before the deadline: a week for 30 days, a month otherwise. */
export function loanerClaimReminderOn(
  rule: LoanerClaimRule,
  dueOn: Date,
): Date {
  return addDays(dueOn, rule === LoanerClaimRule.AT_NOTIFY_30_DAYS ? -7 : -30);
}

const TASK_TEXT: Record<'de' | 'en', Record<LoanerClaimRule, string>> = {
  de: {
    AT_NOTIFY_30_DAYS: 'dem Kunden schriftlich melden bis',
    AT_COURT_1_YEAR: 'gerichtlich geltend machen bis',
    DE_6_MONTHS: 'Ersatz geltend machen bis',
  },
  en: {
    AT_NOTIFY_30_DAYS: 'notify the customer in writing by',
    AT_COURT_1_YEAR: 'file the claim in court by',
    DE_6_MONTHS: 'assert the claim by',
  },
};

const TASK_PREFIX = { de: 'Schaden am Ersatzwagen', en: 'Loaner damage' };

export function loanerClaimTaskText(
  locale: 'de' | 'en',
  rule: LoanerClaimRule,
  plate: string,
  dueOn: Date,
): string {
  const day = toDayString(dueOn);
  const shown = locale === 'de' ? day.split('-').reverse().join('.') : day;
  return `${TASK_PREFIX[locale]} ${plate}: ${TASK_TEXT[locale][rule]} ${shown}`;
}

const CLAIM_BOOKING_SELECT = {
  customer_id: true,
  workshop_order_id: true,
  returned_at: true,
  damage_notes_in: true,
  damage_claim_due_on: true,
  terms_snapshot: true,
  loaner_vehicle: {
    select: {
      display_name: true,
      daily_rate_cents: true,
      site_id: true,
      vehicle: { select: { plate: true } },
      site: {
        select: {
          timezone: true,
          legal_entity: { select: { country_iso: true } },
        },
      },
    },
  },
} as const;

type ClaimBooking = Prisma.LoanerBookingGetPayload<{
  select: typeof CLAIM_BOOKING_SELECT;
}>;

async function createReminder(
  tx: Prisma.TransactionClient,
  input: { tenantId: string; actorUserId: string | null },
  booking: ClaimBooking,
  claim: { rule: LoanerClaimRule; dueOn: Date },
): Promise<void> {
  const member = input.actorUserId
    ? await tx.tenantMember.findFirst({
        where: {
          tenant_id: input.tenantId,
          user_id: input.actorUserId,
          is_active: true,
        },
        select: { id: true },
      })
    : null;
  const locale = await loadTenantDefaultLocale(tx, input.tenantId);
  const loaner = booking.loaner_vehicle;
  await tx.staffTask.create({
    data: {
      tenant_id: input.tenantId,
      site_id: loaner.site_id,
      customer_id: booking.customer_id,
      workshop_order_id: booking.workshop_order_id,
      text: loanerClaimTaskText(
        locale,
        claim.rule,
        loaner.vehicle?.plate || loaner.display_name,
        claim.dueOn,
      ),
      due_on: loanerClaimReminderOn(claim.rule, claim.dueOn),
      ...(member
        ? { assignee_member_id: member.id }
        : { assignee_role: TenantMemberRole.OWNER }),
    },
  });
}

/**
 * Sets or clears the claim deadline of a returned loan and, the first time, adds the reminder task.
 * Runs inside the return or correction transaction, after the damages are written.
 */
export async function syncLoanerDamageClaim(
  tx: Prisma.TransactionClient,
  input: { tenantId: string; bookingId: string; actorUserId: string | null },
): Promise<void> {
  const { tenantId, bookingId } = input;
  const booking = await tx.loanerBooking.findFirstOrThrow({
    where: { tenant_id: tenantId, id: bookingId },
    select: CLAIM_BOOKING_SELECT,
  });
  if (!booking.returned_at) return;
  const damaged =
    Boolean(booking.damage_notes_in?.trim()) ||
    (await tx.loanerVehicleDamage.count({
      where: {
        tenant_id: tenantId,
        booking_id: bookingId,
        phase: LoanerDamagePhase.RETURN,
      },
    })) > 0;
  if (!damaged) {
    if (!booking.damage_claim_due_on) return;
    await tx.loanerBooking.updateMany({
      where: { tenant_id: tenantId, id: bookingId },
      data: { damage_claim_due_on: null, damage_claim_rule: null },
    });
    return;
  }
  const { site } = booking.loaner_vehicle;
  const rule = loanerClaimRule(
    site.legal_entity.country_iso,
    readTermsSnapshot(booking.terms_snapshot)?.dailyRateCents ??
      booking.loaner_vehicle.daily_rate_cents,
  );
  const dueOn = loanerClaimDueOn(
    rule,
    siteClock(site.timezone, booking.returned_at).day,
  );
  await tx.loanerBooking.updateMany({
    where: { tenant_id: tenantId, id: bookingId },
    data: { damage_claim_due_on: dueOn, damage_claim_rule: rule },
  });
  if (!booking.damage_claim_due_on) {
    await createReminder(tx, input, booking, { rule, dueOn });
  }
}
