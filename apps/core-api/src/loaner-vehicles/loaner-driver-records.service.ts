import { Injectable, NotFoundException } from '@nestjs/common';
import type { LoanerDriverHoldReason, Prisma } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  LoanerDriverRecordDto,
  LoanerDriverRecordQueryDto,
} from './dto/loaner-driver-record.dto.js';
import { getLoanerNow } from './loaner-clock.js';
import {
  LOANER_RETENTION_SELECT,
  loanerDriverRetentionEnd,
} from './loaner-driver-retention.js';

const RECORD_INCLUDE = {
  booking: { select: { loaner_vehicle: { select: LOANER_RETENTION_SELECT } } },
} as const;

type RecordRow = Prisma.LoanerDriverRecordGetPayload<{
  include: typeof RECORD_INCLUDE;
}>;

function mapRecord(row: RecordRow): LoanerDriverRecordDto {
  return {
    id: row.id,
    bookingId: row.loaner_booking_id,
    companyName: row.company_name,
    firstName: row.first_name,
    lastName: row.last_name,
    addressStreet: row.address_street,
    addressZip: row.address_zip,
    addressCity: row.address_city,
    addressCountry: row.address_country,
    plate: row.plate,
    handedOverAt: row.handed_over_at,
    returnedAt: row.returned_at,
    retainUntil: loanerDriverRetentionEnd(
      row.returned_at,
      row.booking.loaner_vehicle.site.legal_entity,
    ),
    holdReason: row.hold_reason,
  };
}

/** Retained driver data of erased customers; the permission guard limits it to the service lead (AUT-3987). */
@Injectable()
export class LoanerDriverRecordsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  async list(query: LoanerDriverRecordQueryDto) {
    const tenantId = await this.tenantContext.getTenantId();
    const plate = query.plate?.trim();
    const at = query.at ? new Date(query.at) : undefined;
    const rows = await this.prisma.loanerDriverRecord.findMany({
      where: {
        tenant_id: tenantId,
        anonymised_at: null,
        ...(plate && { plate: { contains: plate, mode: 'insensitive' } }),
        ...(at && { handed_over_at: { lte: at }, returned_at: { gte: at } }),
      },
      include: RECORD_INCLUDE,
      orderBy: [{ returned_at: 'desc' }, { id: 'asc' }],
    });
    const now = getLoanerNow();
    // Expired rows are hidden even before the daily purge has removed their data.
    return {
      data: rows
        .map(mapRecord)
        .filter((r) => r.holdReason !== null || r.retainUntil > now),
    };
  }

  async setHold(id: string, reason: LoanerDriverHoldReason | null) {
    const tenantId = await this.tenantContext.getTenantId();
    const actor = this.tenantContext.getAuthenticatedUser()?.userId ?? null;
    const result = await this.prisma.loanerDriverRecord.updateMany({
      where: { tenant_id: tenantId, id, anonymised_at: null },
      data: {
        hold_reason: reason,
        hold_set_by_user_id: reason ? actor : null,
        hold_set_at: reason ? getLoanerNow() : null,
      },
    });
    if (result.count === 0) {
      throw new NotFoundException(`Loaner driver record ${id} not found`);
    }
    const row = await this.prisma.loanerDriverRecord.findFirstOrThrow({
      where: { tenant_id: tenantId, id },
      include: RECORD_INCLUDE,
    });
    return mapRecord(row);
  }
}
