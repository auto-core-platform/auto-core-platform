import type { Prisma } from '@prisma/client';
import type {
  PickerlDueListExportQueryDto,
  PickerlDueListQueryDto,
} from './dto/pickerl-due-list.dto.js';
import { normalizePhone } from '../customer/customer-phone.util.js';
import {
  customerNameTermWhere,
  splitSearchTerms,
} from '../workshop/workshop-customer-name-search.helpers.js';
import { normalizePlate } from './vehicle-plate.util.js';
import {
  addMonths,
  compareUtcDates,
  endOfMonthUtc,
  parseYearMonthString,
  startOfMonthUtc,
  toViennaDayString,
  toYearMonthFromDate,
} from './pickerl/pickerl-date.util.js';
import { PICKERL_RULE_SETS } from './pickerl/pickerl-rule-sets.js';

const MIN_PHONE_SEARCH_DIGITS = 5;

export type VehiclePickerlQuery =
  PickerlDueListQueryDto | PickerlDueListExportQueryDto;

export interface VehiclePickerlDueSummary {
  status: string;
  due_month?: string | null;
  latest_valid_until?: string | null;
}

/** Shortest / longest first inspection interval across all rule sets. */
const MIN_FIRST_PICKERL_YEARS = Math.min(
  ...PICKERL_RULE_SETS.map((set) => set.intervalYears[0]),
);
const MAX_FIRST_PICKERL_YEARS = Math.max(
  ...PICKERL_RULE_SETS.map((set) => set.intervalYears[0]),
);
const MAX_TOLERANCE_MONTHS_AFTER = Math.max(
  ...PICKERL_RULE_SETS.map((set) => set.tolerance.monthsAfter),
);

export class VehiclePickerlQueryBuilder {
  static readonly DEFAULT_PAGE_SIZE = 25;
  /** Larger requests are clamped, not rejected (AUT-807), as on the vehicle list. */
  static readonly MAX_PAGE_SIZE = 50;

  static buildCustomerWhere(
    tenantId: string,
    query: VehiclePickerlQuery,
    today: Date,
  ): { where: Prisma.VehicleWhereInput; windowEndDate: Date | null } {
    const windowEndDate = this.resolveWindowEnd(query, today);
    const where: Prisma.VehicleWhereInput = {
      tenant_id: tenantId,
      inventory_role: 'CUSTOMER',
    };

    if (query.window && windowEndDate) {
      where.OR = this.buildWindowBranches(query, today, windowEndDate);
    }

    const searchWhere = this.buildSearchWhere(query.search);
    if (searchWhere) {
      where.AND = [searchWhere];
    }

    return { where, windowEndDate };
  }

  /**
   * Server-side search over all candidates (AUT-1804): normalised plate ("w pk 20" finds W-PK20), VIN,
   * customer name (every word must hit a name column, any order), make and model, phone digits and email.
   */
  static buildSearchWhere(
    search: string | undefined,
  ): Prisma.VehicleWhereInput | null {
    const text = search?.trim();
    if (!text) {
      return null;
    }
    const or: Prisma.VehicleWhereInput[] = [];
    const plateNormalized = normalizePlate(text);
    if (plateNormalized) {
      or.push({ plate_normalized: { contains: plateNormalized } });
    }
    or.push({ plate: { contains: text, mode: 'insensitive' } });
    const vinCompact = text.replace(/\s+/g, '');
    or.push({ vin: { contains: vinCompact, mode: 'insensitive' } });

    const terms = splitSearchTerms(text);
    // Every word must hit make or model, so "VW Golf" finds a Golf of make VW.
    or.push({
      AND: terms.map((term) => ({
        OR: [
          { make: { contains: term, mode: 'insensitive' } },
          { model: { contains: term, mode: 'insensitive' } },
        ],
      })),
    });
    const customer: Prisma.CustomerWhereInput[] = [
      { AND: terms.map(customerNameTermWhere) },
      { email: { contains: text, mode: 'insensitive' } },
    ];
    if (/^[\d\s+/().-]+$/.test(text)) {
      const digits = normalizePhone(text);
      // Short digit runs are plate or year fragments, not phone numbers.
      if (digits && digits.length >= MIN_PHONE_SEARCH_DIGITS) {
        customer.push({ phone_digits: { contains: digits } });
      }
    }
    or.push({ customer: { OR: customer } });
    return { OR: or };
  }

  static isWithinWindow(
    pickerlDue: VehiclePickerlDueSummary,
    query: VehiclePickerlQuery,
    windowEndDate: Date | null,
  ): boolean {
    if (query.status && pickerlDue.status !== query.status) {
      return false;
    }

    if (!query.window || !windowEndDate) {
      return true;
    }

    // OVERDUE and IN_GRACE are always included when filtering by any window.
    if (pickerlDue.status === 'OVERDUE' || pickerlDue.status === 'IN_GRACE') {
      return true;
    }

    if (!pickerlDue.due_month) {
      return query.status === 'UNKNOWN';
    }

    const dueMonthEnd = endOfMonthUtc(
      parseYearMonthString(pickerlDue.due_month),
    );
    return compareUtcDates(dueMonthEnd, windowEndDate) <= 0;
  }

  static matchesContactedFilter(
    lastContactedAt: string | Date | null | undefined,
    query: VehiclePickerlQuery,
    today: Date,
    lastContactOutcome?: string | null,
  ): boolean {
    if (!query.contacted) {
      return true;
    }
    if (query.contacted === 'no_answer') {
      return lastContactOutcome === 'NO_ANSWER';
    }
    if (query.contacted === 'declined') {
      return lastContactOutcome === 'DECLINED';
    }
    if (query.contacted === 'yes') {
      return Boolean(lastContactedAt);
    }
    if (query.contacted === 'no') {
      return !lastContactedAt;
    }
    if (query.contacted === 'older_than') {
      if (!lastContactedAt) {
        return false;
      }
      const days =
        query.contactedDays && query.contactedDays > 0
          ? query.contactedDays
          : 14;
      const cutoffMs = today.getTime() - days * 86_400_000;
      const contactedMs =
        lastContactedAt instanceof Date
          ? lastContactedAt.getTime()
          : new Date(lastContactedAt).getTime();
      return contactedMs < cutoffMs;
    }
    return true;
  }

  /** AUT-1813: "follow-up due" keeps rows whose latest follow-up day is today (Vienna) or earlier. */
  static matchesFollowUpFilter(
    followUpOn: string | null | undefined,
    query: VehiclePickerlQuery,
    today: Date,
  ): boolean {
    if (query.followUp !== 'due') {
      return true;
    }
    return Boolean(followUpOn) && followUpOn! <= toViennaDayString(today);
  }

  /**
   * Sort: OVERDUE, IN_GRACE (soonest grace end first), DUE_SOON, OK, UNKNOWN;
   * by due_month ascending within a status.
   */
  static compareRows(
    left: { pickerl_due: VehiclePickerlDueSummary },
    right: { pickerl_due: VehiclePickerlDueSummary },
  ): number {
    const rankDiff =
      rankPickerlStatus(left.pickerl_due.status) -
      rankPickerlStatus(right.pickerl_due.status);
    if (rankDiff !== 0) return rankDiff;

    if (left.pickerl_due.status === 'IN_GRACE') {
      const graceDiff = (
        left.pickerl_due.latest_valid_until ?? '9999-12-31'
      ).localeCompare(right.pickerl_due.latest_valid_until ?? '9999-12-31');
      if (graceDiff !== 0) return graceDiff;
    }

    const leftMonth = left.pickerl_due.due_month || '9999-99';
    const rightMonth = right.pickerl_due.due_month || '9999-99';
    return leftMonth.localeCompare(rightMonth);
  }

  static resolvePage(query: { page?: number; pageSize?: number }) {
    const page = query.page && query.page > 0 ? query.page : 1;
    const requestedSize =
      query.pageSize && query.pageSize > 0
        ? query.pageSize
        : VehiclePickerlQueryBuilder.DEFAULT_PAGE_SIZE;
    const pageSize = Math.min(
      requestedSize,
      VehiclePickerlQueryBuilder.MAX_PAGE_SIZE,
    );

    return { page, pageSize, skip: (page - 1) * pageSize };
  }

  private static resolveWindowEnd(
    query: VehiclePickerlQuery,
    today: Date,
  ): Date | null {
    if (!query.window) {
      return null;
    }

    return new Date(
      Date.UTC(
        today.getUTCFullYear(),
        today.getUTCMonth(),
        today.getUTCDate() + query.window,
        23,
        59,
        59,
        999,
      ),
    );
  }

  private static buildWindowBranches(
    query: VehiclePickerlQuery,
    today: Date,
    windowEndDate: Date,
  ): Prisma.VehicleWhereInput[] {
    const branches: Prisma.VehicleWhereInput[] = [
      {
        inspection_records: {
          some: validUntilBeforeMonth(
            today.getUTCFullYear(),
            today.getUTCMonth() + 1,
          ),
        },
      },
      {
        inspection_records: {
          some: validUntilOnOrBeforeMonth(
            windowEndDate.getUTCFullYear(),
            windowEndDate.getUTCMonth() + 1,
          ),
        },
      },
    ];

    // First Pickerl without any inspection record is derived from the first
    // registration. Bounded on both sides: vehicles past their tolerance turn
    // UNKNOWN (own branch below) and must not be loaded for every window.
    branches.push({
      inspection_records: { none: {} },
      first_registration_date: {
        gte: startOfMonthUtc(
          addMonths(
            toYearMonthFromDate(today),
            -(MAX_FIRST_PICKERL_YEARS * 12 + MAX_TOLERANCE_MONTHS_AFTER),
          ),
        ),
        lte: new Date(
          Date.UTC(
            windowEndDate.getUTCFullYear() - MIN_FIRST_PICKERL_YEARS,
            windowEndDate.getUTCMonth() + 1,
            0,
            23,
            59,
            59,
            999,
          ),
        ),
      },
    });

    if (query.status === 'UNKNOWN') {
      branches.push({ inspection_records: { none: {} } });
    }

    return branches;
  }
}

function rankPickerlStatus(status: string): number {
  const ranks: Record<string, number> = {
    OVERDUE: 1,
    IN_GRACE: 2,
    DUE_SOON: 3,
    OK: 4,
  };
  return ranks[status] ?? 5;
}

function validUntilOnOrBeforeMonth(year: number, month: number) {
  return {
    OR: [
      { plaketten_valid_until_year: { lt: year } },
      {
        AND: [
          { plaketten_valid_until_year: year },
          { plaketten_valid_until_month: { lte: month } },
        ],
      },
    ],
  };
}

function validUntilBeforeMonth(year: number, month: number) {
  return {
    OR: [
      { plaketten_valid_until_year: { lt: year } },
      {
        AND: [
          { plaketten_valid_until_year: year },
          { plaketten_valid_until_month: { lt: month } },
        ],
      },
    ],
  };
}
