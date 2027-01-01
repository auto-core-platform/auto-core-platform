import {
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  calendarDateInTimeZone,
  resolveSiteTimeZone,
} from '../sales/helpers/invoice-number.helpers.js';
import { SiteContextService } from '../site/site-context.service.js';
import type { SetClosingDateDto } from './dto/fiscal-closing.dto.js';
import { FinanceService } from './finance.service.js';
import {
  periodChangeStamp,
  recordPeriodChange,
} from './finance-lock-date-audit.js';
import { lockFinanceSettings } from './fiscal-lock.helpers.js';
import {
  ensureLegalEntityFinanceSettings,
  resolveLegalEntityId,
} from './legal-entity-finance-settings.helpers.js';

const isoDay = (date: Date): string => date.toISOString().slice(0, 10);

type ClosingChange = {
  current: string | null;
  lockDay: string | null;
  next: string | null;
  today: string;
  reason: string | undefined;
};

function refuse(code: string, message: string): UnprocessableEntityException {
  return new UnprocessableEntityException({ code, message });
}

/** Nothing was exported from a month in closing, so the date may move back, but with a reason. */
export function assertClosingChange(change: ClosingChange): void {
  const { current, lockDay, next, today, reason } = change;
  if (next !== null && next >= today) {
    throw refuse(
      'FISCAL_CLOSING_DATE_MUST_BE_PAST',
      'The closing date must be before today.',
    );
  }
  if (next !== null && lockDay !== null && next <= lockDay) {
    throw refuse(
      'FISCAL_CLOSING_DATE_NOT_AFTER_LOCK',
      'The closing date must be after the lock date.',
    );
  }
  const movesBack = current !== null && (next === null || next < current);
  if (movesBack && !reason) {
    throw refuse(
      'FISCAL_CLOSING_REASON_REQUIRED',
      'Opening a month in closing again needs a reason.',
    );
  }
}

/** AUT-4900 (ADR-0003): closes a month for everyone but accounting, or opens it again. */
@Injectable()
export class FiscalClosingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly audit: AuditService,
    private readonly finance: FinanceService,
  ) {}

  async setClosingDate(data: SetClosingDateDto, legalEntityId?: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const tenantSettings = await this.finance.ensureTenantSettings(tenantId);
    const activeSite = (await this.siteContext.tryGetSite?.()) ?? null;
    const next = data.closing_date;
    return this.prisma.$transaction(async (tx) => {
      // Same row lock as every booking: a booking of someone else is either done before or refused.
      await lockFinanceSettings(tx, tenantId);
      const entityId = await resolveLegalEntityId(tx, tenantId, {
        legalEntityId,
        siteId: activeSite?.id,
      });
      if (!entityId) throw new NotFoundException('Legal entity not found.');
      const settings = await ensureLegalEntityFinanceSettings(
        tx,
        tenantId,
        entityId,
      );
      const before = settings.closing_date;
      const current = before && isoDay(before);
      const result = { legal_entity_id: entityId, closing_date: next };
      if (next === current) return result;
      assertClosingChange({
        current,
        lockDay: settings.lock_date && isoDay(settings.lock_date),
        next,
        today: calendarDateInTimeZone(
          new Date(),
          await resolveSiteTimeZone(tx, tenantId, activeSite?.id ?? null),
        ),
        reason: data.reason,
      });
      const after = next === null ? null : new Date(`${next}T00:00:00.000Z`);
      await tx.legalEntityFinanceSettings.update({
        where: { id: settings.id, tenant_id: tenantId },
        data: { closing_date: after, ...periodChangeStamp() },
      });
      await recordPeriodChange(tx, this.audit, {
        tenantId,
        legalEntityId: entityId,
        settingsId: tenantSettings.id,
        dates: { closing_date: { before, after } },
        reason: data.reason ? { closing_reason: data.reason } : undefined,
      });
      return result;
    });
  }
}
