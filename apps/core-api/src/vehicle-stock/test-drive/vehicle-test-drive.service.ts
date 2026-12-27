import {
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { VehicleStockStatus, type VehicleTestDrive } from '@prisma/client';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { assertCustomerNotErased } from '../../customer/customer-erased.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { SiteContextService } from '../../site/site-context.service.js';
import type {
  CreateVehicleTestDriveDto,
  VehicleTestDriveDto,
  VehicleTestDriveProtocolDto,
} from './vehicle-test-drive.dto.js';

/** Same statuses a car can be sold in: it stands in the yard and is for sale. */
const DRIVABLE_STATUSES: VehicleStockStatus[] = [
  VehicleStockStatus.IN_STOCK,
  VehicleStockStatus.RESERVED,
];

function mapRetained(row: VehicleTestDrive): VehicleTestDriveDto {
  return {
    id: row.id,
    vehicleId: row.vehicle_id,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    plate: row.plate,
    mileageOut: row.mileage_out,
    knownDamages: row.known_damages,
    driverName: row.driver_name,
    driverCompanyName: row.driver_company_name,
    driverAddress: row.driver_address,
    driverPhone: row.driver_phone,
    licenceChecked: row.licence_checked,
    licenceCheckedName: row.licence_checked_name,
  };
}

/** `erase_after` marks an erased customer: the retained driver is left out of every ordinary read (AUT-3987). */
function mapTestDrive(row: VehicleTestDrive): VehicleTestDriveDto {
  const mapped = mapRetained(row);
  if (row.erase_after === null) return mapped;
  return {
    ...mapped,
    knownDamages: null,
    driverName: null,
    driverCompanyName: null,
    driverAddress: null,
    driverPhone: null,
  };
}

const unprocessable = (code: string, message: string) =>
  new UnprocessableEntityException({ code, message });

@Injectable()
export class VehicleTestDriveService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
  ) {}

  async list(vehicleId: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const rows = await this.prisma.vehicleTestDrive.findMany({
      where: { tenant_id: tenantId, site_id: siteId, vehicle_id: vehicleId },
      orderBy: [{ starts_at: 'desc' }, { id: 'asc' }],
    });
    return { data: rows.map(mapTestDrive) };
  }

  /** Retained drivers of erased customers, on every site; the permission limits it to the service lead. */
  async driverRecords(vehicleId: string) {
    const tenantId = await this.tenantContext.getTenantId();
    // site-scope-exempt: an authority inquiry covers every site, as for loaner driver records
    const rows = await this.prisma.vehicleTestDrive.findMany({
      // Expired rows are hidden even before the daily purge has removed their data.
      where: {
        tenant_id: tenantId,
        vehicle_id: vehicleId,
        erase_after: { gt: new Date() },
      },
      orderBy: [{ starts_at: 'desc' }, { id: 'asc' }],
    });
    return {
      data: rows.map((row) => ({
        ...mapRetained(row),
        retainUntil: row.erase_after!,
      })),
    };
  }

  async create(vehicleId: string, dto: CreateVehicleTestDriveDto) {
    if (!dto.licenceChecked) {
      throw unprocessable(
        'VEHICLE_TEST_DRIVE_LICENCE_UNCHECKED',
        'The driving licence must be checked before a test drive',
      );
    }
    const startsAt = new Date(dto.startsAt);
    const endsAt = new Date(dto.endsAt);
    if (endsAt <= startsAt) {
      throw unprocessable(
        'VEHICLE_TEST_DRIVE_PERIOD_INVALID',
        'The return must be after the start',
      );
    }
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const vehicle = await this.prisma.vehicle.findFirst({
      where: {
        id: vehicleId,
        tenant_id: tenantId,
        location: { site_id: siteId },
      },
      select: { stock_status: true, mileage: true },
    });
    if (!vehicle) {
      throw new NotFoundException({
        code: 'VEHICLE_NOT_FOUND',
        message: `Vehicle ${vehicleId} not found`,
      });
    }
    if (
      !vehicle.stock_status ||
      !DRIVABLE_STATUSES.includes(vehicle.stock_status)
    ) {
      throw unprocessable(
        'VEHICLE_TEST_DRIVE_NOT_AVAILABLE',
        'The vehicle is not available for a test drive',
      );
    }
    const customer = await this.prisma.customer.findFirst({
      where: { id: dto.customerId, tenant_id: tenantId },
      select: {
        company_name: true,
        phone: true,
        address_street: true,
        address_zip: true,
        address_city: true,
      },
    });
    if (!customer) {
      throw new NotFoundException({
        code: 'CUSTOMER_NOT_FOUND',
        message: `Customer ${dto.customerId} not found`,
      });
    }
    await assertCustomerNotErased(this.prisma, tenantId, dto.customerId);
    const userId = this.tenantContext.getAuthenticatedUser()?.userId ?? null;
    const user = userId
      ? await this.prisma.user.findFirst({
          where: { id: userId },
          select: { firstName: true, lastName: true, email: true },
        })
      : null;
    const city = [customer.address_zip, customer.address_city]
      .filter(Boolean)
      .join(' ');
    const row = await this.prisma.vehicleTestDrive.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        vehicle_id: vehicleId,
        customer_id: dto.customerId,
        starts_at: startsAt,
        ends_at: endsAt,
        plate: dto.plate.trim(),
        mileage_out: vehicle.mileage,
        known_damages: dto.knownDamages?.trim() || null,
        driver_name: dto.driverName.trim(),
        driver_company_name: customer.company_name,
        driver_address:
          [customer.address_street, city].filter(Boolean).join(', ') || null,
        driver_phone: customer.phone,
        licence_checked: true,
        licence_checked_name: user
          ? [user.firstName, user.lastName].filter(Boolean).join(' ') ||
            user.email
          : null,
        created_by_user_id: userId,
      },
    });
    return mapTestDrive(row);
  }

  /** Everything the printed protocol shows. */
  async protocol(id: string): Promise<VehicleTestDriveProtocolDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const row = await this.prisma.vehicleTestDrive.findFirst({
      where: { id, tenant_id: tenantId, site_id: siteId },
      include: {
        vehicle: { select: { make: true, model: true, vin: true } },
        site: {
          select: {
            legal_entity: {
              select: {
                name: true,
                address_street: true,
                address_zip: true,
                address_city: true,
                phone: true,
                email: true,
              },
            },
          },
        },
      },
    });
    if (!row) {
      throw new NotFoundException({
        code: 'VEHICLE_TEST_DRIVE_NOT_FOUND',
        message: `Test drive ${id} not found`,
      });
    }
    const entity = row.site.legal_entity;
    return {
      ...mapTestDrive(row),
      make: row.vehicle.make,
      model: row.vehicle.model,
      vin: row.vehicle.vin,
      operator: {
        name: entity.name,
        addressStreet: entity.address_street,
        addressZip: entity.address_zip,
        addressCity: entity.address_city,
        phone: entity.phone,
        email: entity.email,
      },
    };
  }
}
