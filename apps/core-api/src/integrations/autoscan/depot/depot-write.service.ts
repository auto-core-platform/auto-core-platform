import {
  axleValue,
  mergeAxleValues,
} from '../../../tyre-storage/tyre-set-wheel-summary.js';
import { Injectable } from '@nestjs/common';
import { BadRequestError } from '../../../common/errors/application-errors.js';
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
    private readonly storage: TyreStorageService,
    private readonly readings: TyreScannerReadingService,
    private readonly read: ScannerDepotReadService,
    private readonly clock: TyreStorageClock,
  ) {}

  /** `NEW` / `ON_VEHICLE` check in, `IN_STORAGE` moves. */
  async assign(
    input: {
      id: string | undefined;
      storageCode: string | undefined;
    },
    target: ScannerSiteTarget,
  ): Promise<void> {
    const code = input.storageCode?.trim();
    if (!code) {
      throw new BadRequestError('StorageCode is required');
    }
    const set = await this.read.findById(input.id, target);
    const location = await this.read.resolveStorage(code, target);
    // The scanner cannot ask back; it stores into a shared bin as before.
    const dto = { locationId: location.id, confirmOccupiedBin: true };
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
    const brand = mergeAxleValues(spec.brand, set.brand);
    const model = mergeAxleValues(spec.model, set.model);
    const dimension = mergeAxleValues(spec.dimension, set.dimension);
    await this.storage.update(set.id, {
      ...(brand === undefined ? {} : { brand }),
      ...(model === undefined ? {} : { model }),
      ...(dimension === undefined ? {} : { dimension }),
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
    brand: axleValue(set.brand, reading.position),
    model: axleValue(set.model, reading.position),
    size: axleValue(set.dimension, reading.position),
    dot: dot && isValidDot(dot, now) ? dot : null,
    damages: reading.damages,
  };
}
