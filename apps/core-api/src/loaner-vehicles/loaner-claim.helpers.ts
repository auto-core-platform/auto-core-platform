import {
  LegalEntityCountry,
  LoanerClaimRule,
  LoanerDamagePhase,
  StaffTaskStatus,
  TenantMemberRole,
  type Prisma,
} from '@prisma/client';
import { loadTenantDefaultLocale } from '../common/i18n/customer-document-language.js';
import { resolveTaskAssignee } from '../staff-task/responsible-person.js';
import {
  fromDayString,
  siteClock,
  toDayString,
} from '../staff-task/staff-task.time.js';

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
  workshop_order: { select: { service_advisor_id: true } },
  returned_at: true,
  damage_notes_in: true,
  damage_claim_due_on: true,
  damage_claim_rule: true,
  damage_claim_task_id: true,
  agreed_daily_rate_cents: true,
  loaner_vehicle: {
    select: {
      display_name: true,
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

type Claim = { rule: LoanerClaimRule; dueOn: Date };

/** Text and reminder day of the task, from the deadline as it stands now. */
async function reminderContent(
  tx: Prisma.TransactionClient,
  tenantId: string,
  booking: ClaimBooking,
  claim: Claim,
) {
  const loaner = booking.loaner_vehicle;
  return {
    text: loanerClaimTaskText(
      await loadTenantDefaultLocale(tx, tenantId),
      claim.rule,
      loaner.vehicle?.plate || loaner.display_name,
      claim.dueOn,
    ),
    due_on: loanerClaimReminderOn(claim.rule, claim.dueOn),
  };
}

/** The service advisor of the loan's order gets the reminder first, else whoever recorded the return (AUT-4906). */
async function createReminder(
  tx: Prisma.TransactionClient,
  input: { tenantId: string; bookingId: string; actorUserId: string | null },
  booking: ClaimBooking,
  claim: Claim,
): Promise<void> {
  const loaner = booking.loaner_vehicle;
  const assignee = await resolveTaskAssignee(tx, {
    tenantId: input.tenantId,
    siteId: loaner.site_id,
    timeZone: loaner.site.timezone,
    employeeId: booking.workshop_order?.service_advisor_id,
    now: new Date(),
    fallbackUserId: input.actorUserId,
  });
  const task = await tx.staffTask.create({
    data: {
      tenant_id: input.tenantId,
      site_id: loaner.site_id,
      customer_id: booking.customer_id,
      workshop_order_id: booking.workshop_order_id,
      ...(await reminderContent(tx, input.tenantId, booking, claim)),
      ...(assignee
        ? {
            assignee_member_id: assignee.memberId,
            unread_member_ids:
              assignee.userId === input.actorUserId ? [] : [assignee.memberId],
          }
        : { assignee_role: TenantMemberRole.OWNER }),
    },
  });
  await tx.loanerBooking.updateMany({
    where: { tenant_id: input.tenantId, id: input.bookingId },
    data: { damage_claim_task_id: task.id },
  });
}

/** Brings the one reminder of the loan up to date; a new task only when the loan has none. */
async function syncReminder(
  tx: Prisma.TransactionClient,
  input: { tenantId: string; bookingId: string; actorUserId: string | null },
  booking: ClaimBooking,
  claim: Claim,
): Promise<void> {
  const before = booking.damage_claim_due_on;
  const unchanged =
    before?.getTime() === claim.dueOn.getTime() &&
    booking.damage_claim_rule === claim.rule;
  if (unchanged) return;
  const taskId = booking.damage_claim_task_id;
  if (taskId) {
    const { count } = await tx.staffTask.updateMany({
      where: { tenant_id: input.tenantId, id: taskId },
      data: {
        ...(await reminderContent(tx, input.tenantId, booking, claim)),
        // The deadline had been removed, which closed the task: damage is back.
        ...(before
          ? {}
          : {
              status: StaffTaskStatus.OPEN,
              completed_at: null,
              completed_by_member_id: null,
              result: null,
            }),
      },
    });
    if (count > 0) return;
  }
  await createReminder(tx, input, booking, claim);
}

/** Without damage there is no deadline: it is cleared and its open reminder closed. */
async function clearClaim(
  tx: Prisma.TransactionClient,
  input: { tenantId: string; bookingId: string },
  booking: ClaimBooking,
): Promise<void> {
  if (!booking.damage_claim_due_on) return;
  await tx.loanerBooking.updateMany({
    where: { tenant_id: input.tenantId, id: input.bookingId },
    data: { damage_claim_due_on: null, damage_claim_rule: null },
  });
  if (!booking.damage_claim_task_id) return;
  await tx.staffTask.updateMany({
    where: {
      tenant_id: input.tenantId,
      id: booking.damage_claim_task_id,
      status: StaffTaskStatus.OPEN,
    },
    data: { status: StaffTaskStatus.DONE, completed_at: new Date() },
  });
}

/**
 * Sets or clears the claim deadline of a returned loan and keeps its one reminder task in step.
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
  if (!damaged) return clearClaim(tx, input, booking);
  const { site } = booking.loaner_vehicle;
  const rule = loanerClaimRule(
    site.legal_entity.country_iso,
    booking.agreed_daily_rate_cents,
  );
  const dueOn = loanerClaimDueOn(
    rule,
    siteClock(site.timezone, booking.returned_at).day,
  );
  await tx.loanerBooking.updateMany({
    where: { tenant_id: tenantId, id: bookingId },
    data: { damage_claim_due_on: dueOn, damage_claim_rule: rule },
  });
  await syncReminder(tx, input, booking, { rule, dueOn });
}
