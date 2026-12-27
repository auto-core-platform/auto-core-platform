import { Inject, Injectable } from '@nestjs/common';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import type { ListOldPayersQueryDto } from './dto/vehicle-old-payer.dto.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { viennaIsoDay } from '../vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import {
  describeOldPayers,
  findOldPayerCandidates,
} from './vehicle-old-payer.query.js';
import { dayToDate } from './vehicle-party-date.util.js';
import { lockVehicleForPartyWrite } from './vehicle-party.writer.js';
import { assertPartyWriteAccess } from './vehicle-party-access.js';

const DEFAULT_LIMIT = 25;

@Injectable()
export class VehicleOldPayerService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
  ) {}

  async list({ page = 1, limit = DEFAULT_LIMIT }: ListOldPayersQueryDto = {}) {
    const tenantId = await this.tenantContext.getTenantId();
    const day = today();
    const all = await findOldPayerCandidates(this.prisma, tenantId, day);
    const onPage = all.slice((page - 1) * limit, page * limit);
    return {
      data: await describeOldPayers(this.prisma, tenantId, day, onPage),
      total: all.length,
      page,
      limit,
    };
  }

  /**
   * Ends the chosen payers on the day the present owner started. An id that is no longer on the list (already
   * corrected, or of another tenant) changes nothing.
   */
  async end(partyIds: string[]) {
    assertPartyWriteAccess(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const chosen = new Set(partyIds);
    const ended = await this.prisma.$transaction(async (tx) => {
      const day = today();
      const listed = async () =>
        (await findOldPayerCandidates(tx, tenantId, day)).filter((row) =>
          chosen.has(row.party_id),
        );
      for (const row of await listed()) {
        await lockVehicleForPartyWrite(tx, tenantId, row.vehicle_id);
      }
      // Read again under the locks: a payer or owner changed meanwhile must not get an outdated end day.
      const rows = await listed();
      for (const row of rows) {
        await tx.vehicleParty.update({
          where: {
            tenant_id_id: { tenant_id: tenantId, id: row.party_id },
          },
          data: { valid_to: dayToDate(row.owner_since) },
        });
      }
      return rows.length;
    });
    return { ended };
  }
}

function today(): string {
  return viennaIsoDay(new Date());
}
