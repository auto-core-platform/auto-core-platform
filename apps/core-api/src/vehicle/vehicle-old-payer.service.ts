import { Inject, Injectable } from '@nestjs/common';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { viennaIsoDay } from '../vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import { findOldPayers } from './vehicle-old-payer.query.js';
import { dayToDate } from './vehicle-party-date.util.js';
import { lockVehicleForPartyWrite } from './vehicle-party.writer.js';
import { assertPartyWriteAccess } from './vehicle-party-access.js';

@Injectable()
export class VehicleOldPayerService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
  ) {}

  async list() {
    const tenantId = await this.tenantContext.getTenantId();
    return {
      data: await findOldPayers(this.prisma, tenantId, today()),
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
      const rows = (await findOldPayers(tx, tenantId, today())).filter((row) =>
        chosen.has(row.party_id),
      );
      for (const row of rows) {
        await lockVehicleForPartyWrite(tx, tenantId, row.vehicle_id);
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
