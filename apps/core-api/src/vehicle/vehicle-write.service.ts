import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { CreateVehicleDto } from './dto/create-vehicle.dto.js';
import type { UpdateVehicleDto } from './dto/update-vehicle.dto.js';
import {
  assertVehicleRegulatoryFields,
  normalizeVehicleRegulatoryFields,
} from './vehicle-regulatory.validation.js';
import { assertVehicleYear } from './vehicle-year.validation.js';
import { viennaIsoDay } from '../vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import {
  assertVehicleVin,
  normalizeVehicleVin,
} from './vehicle-identity.util.js';
import {
  buildExpectedValuesWhere,
  VEHICLE_FIELD_CONFLICT_CODE,
} from './vehicle-field-conflict.js';
import {
  VehiclePersistenceService,
  type ResolveCustomFields,
} from './vehicle-persistence.service.js';
import type { ExistingVehicleIdentity } from './vehicle-write.mapper.js';
import {
  buildVehicleCreatePayload,
  buildVehicleUpdatePayload,
} from './vehicle-write.mapper.js';
import type { ClearedCustomFieldDto } from './dto/cleared-custom-field.dto.js';

@Injectable()
export class VehicleWriteService {
  constructor(private readonly persistence: VehiclePersistenceService) {}

  async loadExistingIdentity(
    id: string,
    tenantId: string,
  ): Promise<ExistingVehicleIdentity> {
    const existingVehicle = await this.persistence.findIdentityForUpdate(
      id,
      tenantId,
    );

    if (!existingVehicle) {
      throw new NotFoundException(`Vehicle with ID ${id} not found`);
    }

    return existingVehicle;
  }

  async prepareCreate(
    dto: CreateVehicleDto,
    tenantId: string,
  ): Promise<Prisma.VehicleUncheckedCreateInput> {
    if (dto.customer_id) {
      await this.assertCustomerExists(dto.customer_id, tenantId);
    }

    const normalizedDto = normalizeVehicleRegulatoryFields(dto);
    assertVehicleRegulatoryFields(normalizedDto);
    assertVehicleYear(dto.year);
    assertVehicleVin(dto.vin, dto.year);

    const makeBrandId = await this.persistence.findMakeBrandId(
      tenantId,
      dto.make,
    );

    return {
      ...buildVehicleCreatePayload(normalizedDto, tenantId),
      make_brand_id: makeBrandId,
    };
  }

  async prepareUpdate(
    existingVehicle: ExistingVehicleIdentity,
    dto: UpdateVehicleDto,
    tenantId: string,
  ): Promise<Prisma.VehicleUncheckedUpdateManyInput> {
    if (dto.customer_id) {
      await this.assertCustomerExists(dto.customer_id, tenantId);
    }

    const normalizedDto = normalizeVehicleRegulatoryFields(dto);
    assertVehicleRegulatoryFields(normalizedDto);
    assertVehicleYear(dto.year);
    if (
      dto.vin !== undefined &&
      normalizeVehicleVin(dto.vin) !== normalizeVehicleVin(existingVehicle.vin)
    ) {
      assertVehicleVin(dto.vin, dto.year ?? existingVehicle.year);
    }

    const payload = buildVehicleUpdatePayload(existingVehicle, normalizedDto);
    if (dto.make === undefined) {
      return payload;
    }
    return {
      ...payload,
      make_brand_id: await this.persistence.findMakeBrandId(tenantId, dto.make),
    };
  }

  /**
   * Applies the guarded update and re-reads the row with its customer. A changed customer_id
   * also hands the OWNER party over in the same transaction. Throws
   * a conflict when VIN or plate changed under us, and not-found when the row
   * is gone.
   */
  async applyUpdate(
    id: string,
    tenantId: string,
    existingVehicle: ExistingVehicleIdentity,
    data: Prisma.VehicleUncheckedUpdateManyInput,
    resolveCustomFields?: ResolveCustomFields,
    ownerValidFrom?: string,
    expectedValues?: UpdateVehicleDto['expected_values'],
    keepPartyIds?: string[],
    keepCustomFieldKeys?: string[],
    clearedCustomFields?: ClearedCustomFieldDto[],
  ) {
    const expectedWhere = buildExpectedValuesWhere(expectedValues, data);
    const updatedCount =
      data.customer_id === undefined
        ? await this.persistence.updateIfIdentityUnchanged(
            id,
            tenantId,
            existingVehicle,
            data,
            resolveCustomFields,
            expectedWhere,
          )
        : await this.persistence.updateIfIdentityUnchangedWithMainContact({
            id,
            tenantId,
            existingVehicle,
            data,
            customerId: data.customer_id as string | null,
            today: viennaIsoDay(new Date()),
            ownerValidFrom,
            keepPartyIds,
            keepCustomFieldKeys,
            clearedCustomFields,
            resolveCustomFields,
            expectedWhere,
          });

    if (updatedCount === 0) {
      await this.throwStaleOrMissing(id, tenantId, expectedWhere);
    }

    const updatedVehicle = await this.persistence.findVehicleWithCustomer(
      id,
      tenantId,
    );

    if (!updatedVehicle) {
      throw new NotFoundException('Vehicle not found');
    }

    return updatedVehicle;
  }

  private async assertCustomerExists(
    customerId: string,
    tenantId: string,
  ): Promise<void> {
    const exists = await this.persistence.customerExists(customerId, tenantId);

    if (!exists) {
      throw new NotFoundException(`Customer with ID ${customerId} not found`);
    }
  }

  private async throwStaleOrMissing(
    id: string,
    tenantId: string,
    expectedWhere?: Prisma.VehicleWhereInput,
  ): Promise<never> {
    const stillExists = await this.persistence.vehicleExists(id, tenantId);

    if (stillExists) {
      if (
        expectedWhere &&
        !(await this.persistence.vehicleExists(id, tenantId, expectedWhere))
      ) {
        throw new ConflictException({
          code: VEHICLE_FIELD_CONFLICT_CODE,
          message: 'The vehicle was changed by someone else in the meantime.',
        });
      }
      throw new ConflictException(
        'Vehicle VIN or plate changed while updating; please retry',
      );
    }

    throw new NotFoundException('Vehicle not found');
  }
}
