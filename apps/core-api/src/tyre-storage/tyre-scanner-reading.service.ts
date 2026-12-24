import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import type { CreateTyreWheelDto } from '../tyre-measurement/tyre-measurement.dto.js';
import { assertTyreStorageInspect } from './tyre-storage-access.js';
import {
  isSameScannerReading,
  scannerReadingRef,
} from './tyre-scanner-reading.js';
import { TyreStorageService } from './tyre-storage.service.js';

export type ScannerReading = {
  wheels: CreateTyreWheelDto[];
  /** Becomes the note of the `INSPECTED` event. */
  note?: string;
};

/**
 * Condition reading from a scanner: an `INSPECTED` event with a `SCANNER` measurement through the same
 * `TyreStorageService.inspect` the web uses (legal evaluation, vehicle and role checks included). The same reading
 * sent again since the set's last event other than `INSPECTED` records nothing and still succeeds.
 */
@Injectable()
export class TyreScannerReadingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly storage: TyreStorageService,
  ) {}

  /** True when a measurement was recorded, false when the reading repeats an earlier one. */
  async record(id: string, reading: ScannerReading): Promise<boolean> {
    assertTyreStorageInspect(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const set = await this.prisma.tyreSet.findFirst({
      where: { id, tenant_id: tenantId, site_id: siteId },
      select: { id: true },
    });
    if (!set) {
      throw new NotFoundException(`Tyre set ${id} not found`);
    }
    const { sourceRef, latestRef } = await this.referenceFor(
      { tenantId, siteId, id },
      reading,
    );
    // Only the set's latest measurement counts: A, B, A again is a correction and records a new reading.
    if (latestRef && isSameScannerReading(latestRef, sourceRef)) {
      return false;
    }
    try {
      await this.storage.inspect(
        id,
        { wheels: reading.wheels, note: reading.note },
        { source: 'SCANNER', sourceRef },
      );
    } catch (error) {
      // A parallel identical request won the unique reference; its measurement is the one reading.
      if (isSourceRefConflict(error)) {
        return false;
      }
      throw error;
    }
    return true;
  }
  /** The reference of this reading and the reference of the set's latest measurement. */
  private async referenceFor(
    scope: { tenantId: string; siteId: string; id: string },
    reading: ScannerReading,
  ): Promise<{ sourceRef: string; latestRef: string | null }> {
    const { tenantId, siteId, id } = scope;
    const lastChange = await this.prisma.tyreSetEvent.findFirst({
      where: {
        tenant_id: tenantId,
        tyre_set_id: id,
        event_type: { notIn: ['INSPECTED', 'OWNER_CHANGED'] },
      },
      orderBy: [{ occurred_at: 'desc' }, { createdAt: 'desc' }],
      select: { id: true },
    });
    const latest = await this.prisma.tyreMeasurement.findFirst({
      where: { tenant_id: tenantId, site_id: siteId, tyre_set_id: id },
      orderBy: [{ measured_at: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true, source_ref: true },
    });
    return {
      sourceRef: scannerReadingRef({
        tyreSetId: id,
        lastChangeEventId: lastChange?.id ?? null,
        latestMeasurementId: latest?.id ?? null,
        wheels: reading.wheels,
        note: reading.note ?? null,
      }),
      latestRef: latest?.source_ref ?? null,
    };
  }
}

function isSourceRefConflict(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002' &&
    JSON.stringify(error.meta?.target ?? '').includes('source_ref')
  );
}
