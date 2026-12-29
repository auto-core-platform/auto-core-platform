import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { normalizeVehicleMakeAlias } from '../catalog/vehicle-make-alias.util.js';
import { VEHICLE_IDENTITY_PROVIDER } from './vehicle-identity.provider.js';
import type {
  VehicleIdentityProvider,
  VehicleIdentityProviderResult,
} from './vehicle-identity.provider.js';
import {
  createIdentityInputFingerprint,
  normalizeVehicleIdentityValue,
  normalizeVehicleVin,
  stripVehicleIdentityResolutionState,
} from './vehicle-identity.util.js';
import { isValidVinFormat } from '../import/vin.validation.js';
import { vehicleIdentityProviderUnavailable } from './vehicle-identity.errors.js';
import {
  mergeVehicleIdentity,
  type VehicleIdentityDifference,
} from './vehicle-identity-merge.js';
import { loadVehicleMakeKey } from './vehicle-make-brand.js';

const MAX_IDENTITY_TRANSACTION_ATTEMPTS = 2;

const RESOLUTION_SELECT = {
  id: true,
  vin: true,
  plate: true,
  make: true,
  model: true,
  year: true,
  engine_code: true,
  fuel_type: true,
  power_kw: true,
  hsn: true,
  tsn: true,
  make_brand_id: true,
  identity_resolution_generation: true,
  identity_resolution_token: true,
} satisfies Prisma.VehicleSelect;

type ResolutionVehicle = Prisma.VehicleGetPayload<{
  select: typeof RESOLUTION_SELECT;
}>;

/** Every value the lookup was compared against, so a concurrent edit is never overwritten. */
function buildResolutionGuard(
  tenantId: string,
  vehicle: ResolutionVehicle,
): Prisma.VehicleWhereInput {
  return { ...vehicle, tenant_id: tenantId };
}

/** AUT-3647: data providers only know 17-character VINs, not the short chassis numbers of old vehicles. */
function assertProviderVin(vin: string | null): void {
  if (normalizeVehicleVin(vin)?.length !== 17) {
    throw new BadRequestException(
      'Identity resolution needs a 17-character VIN',
    );
  }
}

@Injectable()
export class VehicleIdentityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    @Inject(VEHICLE_IDENTITY_PROVIDER)
    private readonly provider: VehicleIdentityProvider,
  ) {}

  /** Make and year for a VIN that has no vehicle yet. Writes nothing. */
  async lookupByVin(rawVin: string | undefined) {
    const available = this.provider.isAvailable();
    const vin = normalizeVehicleVin(rawVin);
    if (!available || !vin || !isValidVinFormat(vin)) {
      return { available, suggestion: null };
    }
    try {
      const { make, year } = await this.provider.resolve({ vin, plate: null });
      return { available, suggestion: { make, year: year ?? null } };
    } catch {
      // A suggestion is optional: the user types the fields as before.
      return { available, suggestion: null };
    }
  }

  /** Fills empty fields from the provider; differing filled fields are only reported. */
  async resolveIdentity(vehicleId: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const vehicle = await this.prisma.vehicle.findFirst({
      where: { id: vehicleId, tenant_id: tenantId },
      select: RESOLUTION_SELECT,
    });

    if (!vehicle) {
      throw new NotFoundException(`Vehicle with ID ${vehicleId} not found`);
    }

    const vin = normalizeVehicleIdentityValue(vehicle.vin);
    if (!vin) {
      throw new BadRequestException(
        'Vehicle VIN is required for identity resolution',
      );
    }

    assertProviderVin(vehicle.vin);

    if (!this.provider.isAvailable()) {
      throw vehicleIdentityProviderUnavailable();
    }

    // Nothing is written before the provider answered, so a failed lookup changes nothing.
    let resolvedIdentity: VehicleIdentityProviderResult;
    try {
      resolvedIdentity = await this.provider.resolve({
        vin,
        plate: normalizeVehicleIdentityValue(vehicle.plate) || null,
      });
    } catch (error: unknown) {
      const message =
        error instanceof Error
          ? error.message
          : 'Vehicle identity provider failed';
      throw new BadGatewayException(message);
    }

    const differences = await this.persistResolvedIdentity(
      tenantId,
      vehicle,
      resolvedIdentity,
    );

    const updatedVehicle = await this.prisma.vehicle.findFirst({
      where: { id: vehicleId, tenant_id: tenantId },
    });

    if (!updatedVehicle) {
      throw new NotFoundException(`Vehicle with ID ${vehicleId} not found`);
    }

    const customer = updatedVehicle.customer_id
      ? await this.prisma.customer.findFirst({
          where: { id: updatedVehicle.customer_id, tenant_id: tenantId },
        })
      : null;

    return {
      ...stripVehicleIdentityResolutionState(updatedVehicle),
      customer,
      differences,
    };
  }

  private async resolveMakeBrand(
    tenantId: string,
    decoderMake: string,
    db: PrismaService | Prisma.TransactionClient = this.prisma,
  ) {
    const alias = await db.vehicleMakeAlias.findFirst({
      where: {
        tenant_id: tenantId,
        alias_normalized: normalizeVehicleMakeAlias(decoderMake),
        brand: { tenant_id: tenantId, isVehicleMake: true },
      },
      select: { brand: { select: { id: true, name: true } } },
    });

    if (alias?.brand) {
      return alias.brand;
    }

    const displayName = decoderMake.trim();
    const normalizedDisplayName = normalizeVehicleMakeAlias(displayName);
    const existingBrand = await db.brand.findFirst({
      where: {
        tenant_id: tenantId,
        normalized_name: normalizedDisplayName,
      },
      select: {
        id: true,
        name: true,
        normalized_name: true,
        isVehicleMake: true,
        isPartManufacturer: true,
      },
    });

    if (existingBrand) {
      if (!existingBrand.isVehicleMake) {
        const updated = await db.brand.updateMany({
          where: { id: existingBrand.id, tenant_id: tenantId },
          data: { isVehicleMake: true },
        });
        if (updated.count !== 1) {
          throw new ConflictException(
            'Vehicle make changed while resolving identity; please retry',
          );
        }
      }
      return { id: existingBrand.id, name: existingBrand.name };
    }

    return db.brand.upsert({
      where: {
        tenant_id_normalized_name: {
          tenant_id: tenantId,
          normalized_name: normalizedDisplayName,
        },
      },
      update: { isVehicleMake: true },
      create: {
        tenant_id: tenantId,
        name: displayName,
        normalized_name: normalizedDisplayName,
        isVehicleMake: true,
        isPartManufacturer: false,
      },
      select: { id: true, name: true },
    });
  }

  /**
   * Writes the lookup only while the car still holds what was read before the provider call.
   * The audit extension records the old and new values of this update.
   */
  private async persistResolvedIdentity(
    tenantId: string,
    vehicle: ResolutionVehicle,
    resolvedIdentity: VehicleIdentityProviderResult,
    attempt = 1,
  ): Promise<VehicleIdentityDifference[]> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const makeKey = await loadVehicleMakeKey(tx, tenantId);
        const { fill, differences } = mergeVehicleIdentity(
          vehicle,
          resolvedIdentity,
          makeKey,
        );
        const makeAgrees = !differences.some(({ field }) => field === 'make');
        const linkBrand =
          makeAgrees &&
          (fill.make !== undefined || vehicle.make_brand_id === null);
        const makeBrand = linkBrand
          ? await this.resolveMakeBrand(tenantId, resolvedIdentity.make, tx)
          : null;
        const updated = await tx.vehicle.updateMany({
          where: buildResolutionGuard(tenantId, vehicle),
          data: {
            ...fill,
            ...(makeBrand ? { make_brand_id: makeBrand.id } : {}),
            ...(resolvedIdentity.identity_keys
              ? { identity_keys: resolvedIdentity.identity_keys }
              : {}),
            identity_input_fingerprint: createIdentityInputFingerprint(
              vehicle.vin,
              vehicle.plate,
            ),
            identity_resolved_at: new Date(),
            identity_resolution_generation: randomUUID(),
            identity_resolution_token: null,
          },
        });

        if (updated.count !== 1) {
          throw new ConflictException(
            'Vehicle changed while resolving identity; please retry',
          );
        }
        return differences;
      });
    } catch (error: unknown) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        if (attempt < MAX_IDENTITY_TRANSACTION_ATTEMPTS) {
          return this.persistResolvedIdentity(
            tenantId,
            vehicle,
            resolvedIdentity,
            attempt + 1,
          );
        }
        throw new ConflictException(
          'Vehicle identity conflicted with another update; please retry',
        );
      }
      throw error;
    }
  }
}
