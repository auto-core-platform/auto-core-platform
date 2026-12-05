import { Injectable } from '@nestjs/common';
import { BadRequestError } from '../../../common/errors/application-errors.js';
import { TenantContextService } from '../../../common/services/tenant-context.service.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import type { CreateTyreWheelDto } from '../../../tyre-measurement/tyre-measurement.dto.js';
import { TyreScannerReadingService } from '../../../tyre-storage/tyre-scanner-reading.service.js';
import { parseTyreDot } from '../../../tyre-measurement/tyre-dot.js';
import { TyreStorageClock } from '../../../tyre-storage/tyre-storage.clock.js';
import { TyreStorageService } from '../../../tyre-storage/tyre-storage.service.js';
import { ScannerBusinessError } from '../scanner-errors.js';
import type { ScannerSiteTarget } from '../scanner-site-runner.service.js';
import {
  parseConditions,
  parseSpecification,
  type ConditionReading,
} from './depot-input.js';
import { ScannerDepotReadService } from './depot-read.service.js';
import type { DepotOrderView } from './depot-view.js';

const OCCUPIED_BIN = 'A20602';
const NO_VEHICLE = 'A20603';

/** Position order of `dot_codes` (ADR-0044 section 9). */
const DOT_POSITIONS = ['FL', 'FR', 'RL', 'RR'] as const;

/**
 * Write side of the depot operations (ADR-0044 section 9). It maps the contract onto the existing tyre storage
 * services (check-in, move, check-out, inspection, update) and holds no tyre rule of its own: status transitions,
 * roles, the vehicle requirement and the legal evaluation stay in those services.
 */
@Injectable()
export class ScannerDepotWriteService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly storage: TyreStorageService,
    private readonly readings: TyreScannerReadingService,
    private readonly read: ScannerDepotReadService,
    private readonly clock: TyreStorageClock,
  ) {}

  /** `NEW` / `ON_VEHICLE` check in, `IN_STORAGE` moves. A bin that holds another set needs `Force`. */
  async assign(
    input: {
      id: string | undefined;
      storageCode: string | undefined;
      force: boolean;
    },
    target: ScannerSiteTarget,
  ): Promise<void> {
    const code = input.storageCode?.trim();
    if (!code) {
      throw new BadRequestError('StorageCode is required');
    }
    const set = await this.read.findById(input.id, target);
    const location = await this.read.resolveStorage(code, target);
    if (location.type === 'bin' && !input.force) {
      const tenantId = await this.tenantContext.getTenantId();
      const occupant = await this.prisma.tyreSet.findFirst({
        where: {
          tenant_id: tenantId,
          site_id: target.siteId,
          location_id: location.id,
          status: 'IN_STORAGE',
          id: { not: set.id },
        },
        select: { id: true },
      });
      if (occupant) {
        throw new ScannerBusinessError(
          OCCUPIED_BIN,
          'The storage location already holds another set.',
        );
      }
    }
    const dto = { locationId: location.id };
    if (set.status === 'IN_STORAGE') {
      await this.storage.move(set.id, dto);
    } else {
      await this.storage.checkIn(set.id, dto);
    }
  }

  /** The existing check-out; it needs no vehicle because the scanner sends no wheel readings. */
  async remove(
    id: string | undefined,
    target: ScannerSiteTarget,
  ): Promise<void> {
    const set = await this.read.findById(id, target);
    await this.storage.checkOut(set.id, {});
  }

  /** Records the readings once per unchanged content; a repeat succeeds without a second measurement. */
  async recordConditions(
    id: string | undefined,
    request: Record<string, unknown>,
    target: ScannerSiteTarget,
  ): Promise<string> {
    const conditions = parseConditions(request);
    const set = await this.read.findById(id, target);
    if (!set.vehicle) {
      throw new ScannerBusinessError(
        NO_VEHICLE,
        'A measurement needs the set to have a vehicle.',
      );
    }
    const now = this.clock.now();
    const wheels = conditions.readings.map((reading) =>
      wheelOf(reading, set, now),
    );
    await this.readings.record(set.id, { wheels, note: conditions.note });
    return set.id;
  }

  /** Updates brand, model, dimension, rim type and DOT codes of the set. No measurement is written. */
  async recordSpecification(
    id: string | undefined,
    request: Record<string, unknown>,
    target: ScannerSiteTarget,
  ): Promise<string> {
    const spec = parseSpecification(request, this.clock.now());
    const set = await this.read.findById(id, target);
    const dotCodes = DOT_POSITIONS.map(
      (_, index) => spec.dots[index] ?? set.dotCodes[index] ?? '',
    );
    await this.storage.update(set.id, {
      ...(spec.brand === undefined ? {} : { brand: spec.brand }),
      ...(spec.model === undefined ? {} : { model: spec.model }),
      ...(spec.dimension === undefined ? {} : { dimension: spec.dimension }),
      ...(spec.rimType === undefined ? {} : { rimType: spec.rimType }),
      ...(spec.dots.some((dot) => dot !== undefined) ? { dotCodes } : {}),
    });
    return set.id;
  }
}

function isValidDot(dot: string, now: Date): boolean {
  try {
    parseTyreDot(dot, now);
    return true;
  } catch {
    return false;
  }
}

/** The wheel snapshot: the reading plus what the set knows about its tyres, so the evaluation sees the DOT age. */
function wheelOf(
  reading: ConditionReading,
  set: DepotOrderView,
  now: Date,
): CreateTyreWheelDto {
  const dot =
    set.dotCodes[DOT_POSITIONS.findIndex((p) => p === reading.position)];
  return {
    position: reading.position,
    treadMiddleMm: reading.profileDepth,
    season: set.season,
    brand: set.brand,
    model: set.model,
    size: set.dimension,
    dot: dot && isValidDot(dot, now) ? dot : null,
    damages: reading.damages,
  };
}
