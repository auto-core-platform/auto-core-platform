import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import type { CreateWorkshopOrderDto } from './dto/create-workshop-order.dto.js';
import { WorkshopIntakeService } from './workshop-intake.service.js';
import { OnlineBookingNotificationService } from '../online-booking/online-booking-notification.service.js';
import { InventoryValuationService } from '../inventory/inventory-valuation.service.js';
import { WorkshopScheduleService } from './workshop-schedule.service.js';
import { PartsRequisitionService } from '../parts-requisition/parts-requisition.service.js';
import { VEHICLE_IDENTITY_RESET } from '../vehicle/vehicle-identity.util.js';
import { DomainEventStoreService } from '../domain-event-store/domain-event-store.service.js';
import { RequestContextService } from '../common/services/request-context.service.js';
import type { RegisterIntakeDto } from './dto/register-intake.dto.js';
import { asFake } from '../invoices/invoice-fixtures.spec.support.js';
import { WorkshopOrderReadyEmailService } from './workshop-order-ready-email.service.js';
import {
  mockPrisma,
  mockSiteContext,
  resetWorkshopMocks,
  workshopPrismaProvider,
  workshopTenantProvider,
  Prisma,
  WorkshopLineItemType,
  WorkshopOrderStatus,
  WorkshopPartLineExecutionStatus,
  WorkshopTaskStatus,
  workshopSiteProvider,
  workshopAuthorizedSiteProvider,
  workshopLedgerProvider,
  workshopPositionPlanProvider,
} from './workshop.spec.support.js';

// AUT-2479: an order needs a customer with names and address.
const COMPLETE_CUSTOMER = {
  id: 'c-1',
  type: 'PRIVATE',
  first_name: 'Max',
  last_name: 'Muster',
  address_street: 'Hauptstraße 1',
  address_zip: '1010',
  address_city: 'Wien',
  address_country: 'AT',
};

describe('WorkshopIntakeService', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  let service: WorkshopIntakeService;
  const rescheduleOrder = vi.fn();

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        WorkshopIntakeService,
        workshopPrismaProvider,
        workshopTenantProvider,
        workshopSiteProvider,
        workshopAuthorizedSiteProvider,
        {
          provide: WorkshopScheduleService,
          useValue: { assertCanBook: vi.fn(), rescheduleOrder },
        },
        {
          provide: PartsRequisitionService,
          useValue: { releaseReservation: vi.fn() },
        },
        {
          provide: DomainEventStoreService,
          useValue: { appendInTx: vi.fn() },
        },
        {
          provide: RequestContextService,
          useValue: { getTraceId: vi.fn() },
        },
        {
          provide: WorkshopOrderReadyEmailService,
          useValue: { loadNoticeForOrder: vi.fn().mockResolvedValue(null) },
        },
        workshopPositionPlanProvider,
        { provide: OnlineBookingNotificationService, useValue: {} },
        workshopLedgerProvider,
        { provide: InventoryValuationService, useValue: {} },
      ],
    }).compile();

    service = module.get(WorkshopIntakeService);
    resetWorkshopMocks();
    rescheduleOrder.mockReset();
  });
  it('creates workshop order with generated order number', async () => {
    vi.useFakeTimers({
      now: new Date('2026-06-15T10:00:00Z'),
      toNotFake: [
        'nextTick',
        'setImmediate',
        'setTimeout',
        'setInterval',
        'queueMicrotask',
      ],
    });
    mockPrisma.customer.findFirst.mockResolvedValue(COMPLETE_CUSTOMER);
    mockPrisma.vehicle.findFirst.mockResolvedValue({ id: 'v-1' });
    mockPrisma.workshopOrder.findMany.mockResolvedValue([]);
    mockPrisma.financeSettings.upsert.mockResolvedValue({ id: 1 });
    mockPrisma.financeSettings.findFirst.mockResolvedValue({
      workshop_order_prefix: 'WO-{YYYY}-',
    });
    mockPrisma.financeSettings.updateMany.mockResolvedValue({ count: 0 });
    mockPrisma.financeSettings.update.mockResolvedValue({
      next_workshop_order_number: 2,
      workshop_order_prefix: 'WO-{YYYY}-',
    });
    mockPrisma.workshopOrder.create.mockResolvedValue({
      id: 'wo-1',
      order_number: 'WO-2026-0001',
      status: WorkshopOrderStatus.INTAKE,
      customer: { id: 'c-1' },
      vehicle: { id: 'v-1' },
      tasks: [],
    });

    const result = await service.create({
      customerId: 'c-1',
      vehicleId: 'v-1',
      odometer: 10000,
      fuelLevel: 50,
      notes: 'Noise check',
    });

    expect(mockPrisma.$transaction).toHaveBeenCalled();
    expect(mockPrisma.financeSettings.upsert).toHaveBeenCalled();
    expect(mockPrisma.workshopOrder.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          order_number: 'WO-2026-0001',
          site_id: 'site-1',
        }),
      }),
    );
    expect(result.order_number).toBe('WO-2026-0001');
  });

  it.each([
    [
      'create (agent create_workshop_order)',
      (dto: CreateWorkshopOrderDto) => service.create(dto),
    ],
    [
      'createAtSite (agent and registration-document order)',
      (dto: CreateWorkshopOrderDto) => service.createAtSite(dto, 'site-1'),
    ],
  ])(
    'AUT-2479: %s refuses a customer without address and creates no order',
    async (_label, run) => {
      mockPrisma.customer.findFirst.mockResolvedValue({
        ...COMPLETE_CUSTOMER,
        address_street: null,
        address_zip: '',
        address_city: null,
      });
      mockPrisma.vehicle.findFirst.mockResolvedValue({ id: 'v-1' });

      const error = await run({
        customerId: 'c-1',
        vehicleId: 'v-1',
        odometer: 10000,
        fuelLevel: 50,
      }).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(UnprocessableEntityException);
      expect(
        (error as UnprocessableEntityException).getResponse(),
      ).toMatchObject({
        code: 'CUSTOMER_IDENTITY_INCOMPLETE',
        missingFields: ['address_street', 'address_zip', 'address_city'],
      });
      expect(mockPrisma.workshopOrder.create).not.toHaveBeenCalled();
    },
  );

  it('clears identity fields when intake changes an existing vehicle plate', async () => {
    mockPrisma.customer.findFirst.mockResolvedValue(COMPLETE_CUSTOMER);
    mockPrisma.vehicle.findFirst
      .mockResolvedValueOnce({
        id: 'v-1',
        vin: 'WVWZZZ1KZAW000001',
        plate: 'OLD-1',
      })
      .mockResolvedValueOnce({ customer_id: null })
      .mockResolvedValueOnce({
        id: 'v-1',
        vin: 'WVWZZZ1KZAW000001',
        plate: 'NEW-1',
        customer: { id: 'c-1' },
      });
    mockPrisma.vehicle.updateMany.mockResolvedValue({ count: 1 });

    await service.register({
      confirmOwnerChange: true,
      customerId: 'c-1',
      vin: 'WVWZZZ1KZAW000001',
      plate: 'NEW-1',
      make: 'Volkswagen',
      model: 'Golf',
      year: 2018,
    });

    expect(mockPrisma.vehicle.findFirst).toHaveBeenNthCalledWith(1, {
      where: {
        tenant_id: '00000000-0000-0000-0000-000000000001',
        vin: 'WVWZZZ1KZAW000001',
      },
      select: {
        id: true,
        vin: true,
        plate: true,
        identity_resolution_generation: true,
        identity_resolution_token: true,
      },
    });
    expect(mockPrisma.vehicle.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'v-1',
        tenant_id: '00000000-0000-0000-0000-000000000001',
        vin: 'WVWZZZ1KZAW000001',
        plate: 'OLD-1',
        identity_resolution_generation: null,
        identity_resolution_token: null,
      },
      data: {
        plate: 'NEW-1',
        plate_normalized: 'NEW1',
        ...VEHICLE_IDENTITY_RESET,
        identity_resolution_token: null,
      },
    });
    // customer_id is written by the party writer, together with the OWNER party.
    expect(mockPrisma.vehicleParty.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        vehicle_id: 'v-1',
        customer_id: 'c-1',
        role: 'OWNER',
      }),
    });
    expect(mockPrisma.vehicle.updateMany).toHaveBeenLastCalledWith({
      where: {
        id: 'v-1',
        tenant_id: '00000000-0000-0000-0000-000000000001',
      },
      data: { customer_id: 'c-1' },
    });
    expect(mockPrisma.vehicle.findFirst).toHaveBeenNthCalledWith(4, {
      where: {
        id: 'v-1',
        tenant_id: '00000000-0000-0000-0000-000000000001',
      },
      include: { customer: true },
    });
  });

  it('AUT-1947: rejects a build year above next year with VEHICLE_YEAR_OUT_OF_RANGE', async () => {
    await expect(
      service.register({
        customerId: 'c-1',
        vin: 'WVWZZZ1KZAW000001',
        plate: 'NEW-1',
        make: 'Opel',
        model: 'Astra',
        year: 2099,
      }),
    ).rejects.toMatchObject({
      response: { code: 'VEHICLE_YEAR_OUT_OF_RANGE', field: 'year' },
    });
    expect(mockPrisma.vehicle.updateMany).not.toHaveBeenCalled();
  });

  it('does not expose identity resolution state from a registered vehicle response', async () => {
    mockPrisma.customer.findFirst.mockResolvedValue(COMPLETE_CUSTOMER);
    mockPrisma.vehicle.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null);
    mockPrisma.vehicle.create.mockResolvedValue({
      id: 'v-1',
      vin: 'WVWZZZ1KZAW000001',
      plate: 'PL-1',
      identity_resolution_generation: 'generation-1',
      identity_resolution_token: 'token-1',
      customer: { id: 'c-1' },
    });
    mockPrisma.vehicle.findFirst.mockResolvedValue({
      id: 'v-1',
      vin: 'WVWZZZ1KZAW000001',
      plate: 'PL-1',
      identity_resolution_generation: 'generation-1',
      identity_resolution_token: 'token-1',
      customer: { id: 'c-1' },
    });

    const result = await service.register({
      customerId: 'c-1',
      vin: 'WVWZZZ1KZAW000001',
      plate: 'PL-1',
      make: 'Volkswagen',
      model: 'Golf',
      year: 2018,
    });

    expect(result).not.toHaveProperty('identity_resolution_generation');
    expect(result).not.toHaveProperty('identity_resolution_token');
  });

  it('does not clear identity fields when intake reuses a vehicle with an equivalent normalized plate', async () => {
    mockPrisma.customer.findFirst.mockResolvedValue(COMPLETE_CUSTOMER);
    mockPrisma.vehicle.findFirst
      .mockResolvedValueOnce({
        id: 'v-1',
        plate: ' pl-1 ',
      })
      .mockResolvedValueOnce({
        id: 'v-1',
        vin: 'WVWZZZ1KZAW000001',
        plate: 'PL-1',
        customer: { id: 'c-1' },
      });
    mockPrisma.vehicle.updateMany.mockResolvedValue({ count: 1 });

    await service.register({
      confirmOwnerChange: true,
      customerId: 'c-1',
      vin: 'WVWZZZ1KZAW000001',
      plate: 'PL-1',
      make: 'Volkswagen',
      model: 'Golf',
      year: 2018,
    });

    const updateData = mockPrisma.vehicle.updateMany.mock.calls[0][0].data;
    expect(updateData).toEqual({
      plate: 'PL-1',
      plate_normalized: 'PL1',
    });
    for (const resetKey of Object.keys(VEHICLE_IDENTITY_RESET)) {
      expect(updateData).not.toHaveProperty(resetKey);
    }
  });

  it('rejects a stale intake update after identity resolution advances the generation', async () => {
    mockPrisma.customer.findFirst.mockResolvedValue(COMPLETE_CUSTOMER);
    mockPrisma.vehicle.findFirst.mockResolvedValue({
      id: 'v-1',
      vin: 'WVWZZZ1KZAW000001',
      plate: 'OLD-1',
      identity_resolution_generation: 'generation-1',
      identity_resolution_token: null,
    });
    mockPrisma.vehicle.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      service.register({
        confirmOwnerChange: true,
        customerId: 'c-1',
        vin: 'WVWZZZ1KZAW000001',
        plate: 'NEW-1',
        make: 'Volkswagen',
        model: 'Golf',
        year: 2018,
      }),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(mockPrisma.vehicle.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'v-1',
        tenant_id: '00000000-0000-0000-0000-000000000001',
        vin: 'WVWZZZ1KZAW000001',
        plate: 'OLD-1',
        identity_resolution_generation: 'generation-1',
        identity_resolution_token: null,
      },
      data: expect.objectContaining({
        plate: 'NEW-1',
        ...VEHICLE_IDENTITY_RESET,
      }),
    });
    expect(mockPrisma.vehicleParty.create).not.toHaveBeenCalled();
    expect(mockPrisma.vehicle.upsert).not.toHaveBeenCalled();
  });

  it('strips spaces and hyphens and upper-cases the VIN when looking up and creating a registered vehicle', async () => {
    mockPrisma.customer.findFirst.mockResolvedValue(COMPLETE_CUSTOMER);
    mockPrisma.vehicle.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null);
    mockPrisma.vehicle.create.mockResolvedValue({
      id: 'v-1',
      vin: 'VF1ABC12345678901',
      plate: 'PL-1',
      customer: { id: 'c-1' },
    });
    mockPrisma.vehicle.findFirst.mockResolvedValue({
      id: 'v-1',
      vin: 'VF1ABC12345678901',
      plate: 'PL-1',
      customer: { id: 'c-1' },
    });

    await service.register({
      customerId: 'c-1',
      vin: ' vf1 abc-1234 5678 901 ',
      plate: 'PL-1',
      make: 'Peugeot',
      model: '308',
      year: 2024,
    });

    expect(mockPrisma.vehicle.findFirst).toHaveBeenCalledWith({
      where: {
        tenant_id: '00000000-0000-0000-0000-000000000001',
        vin: 'VF1ABC12345678901',
      },
      select: {
        id: true,
        vin: true,
        plate: true,
        identity_resolution_generation: true,
        identity_resolution_token: true,
      },
    });
    expect(mockPrisma.vehicle.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          vin: 'VF1ABC12345678901',
          plate: 'PL-1',
          plate_normalized: 'PL1',
        }),
      }),
    );
    expect(mockPrisma.vehicle.upsert).not.toHaveBeenCalled();
  });

  it('does not expose identity resolution state from a workshop order vehicle', async () => {
    mockPrisma.vehicle.findFirst.mockResolvedValue({ id: 'v-1' });
    mockPrisma.customer.findFirst.mockResolvedValue(COMPLETE_CUSTOMER);
    mockPrisma.workshopOrder.findMany.mockResolvedValue([]);
    mockPrisma.workshopOrder.findFirst.mockResolvedValue(null);
    mockPrisma.financeSettings.upsert.mockResolvedValue({ id: 1 });
    mockPrisma.financeSettings.findFirst.mockResolvedValue({
      workshop_order_prefix: 'WO-{YYYY}-',
    });
    mockPrisma.financeSettings.updateMany.mockResolvedValue({ count: 0 });
    mockPrisma.financeSettings.update.mockResolvedValue({
      next_workshop_order_number: 2,
      workshop_order_prefix: 'WO-{YYYY}-',
    });
    mockPrisma.workshopOrder.create.mockResolvedValue({
      id: 'wo-1',
      order_number: 'WO-2026-0001',
      status: WorkshopOrderStatus.INTAKE,
      customer: { id: 'c-1' },
      vehicle: {
        id: 'v-1',
        identity_resolution_generation: 'generation-1',
        identity_resolution_token: 'token-1',
      },
      tasks: [],
    });

    const result = await service.create({
      customerId: 'c-1',
      vehicleId: 'v-1',
      odometer: 10000,
      fuelLevel: 50,
    });

    expect(result.vehicle).not.toHaveProperty('identity_resolution_generation');
    expect(result.vehicle).not.toHaveProperty('identity_resolution_token');
  });

  it('does not expose identity resolution state from direct or customer-nested search vehicles', async () => {
    Object.assign(mockPrisma, {
      inspectionExchangeImport: { findMany: vi.fn().mockResolvedValue([]) },
      externalInspectionResult: { findMany: vi.fn().mockResolvedValue([]) },
    });
    mockPrisma.vehicle.findMany.mockResolvedValue([
      {
        id: 'v-1',
        identity_resolution_generation: 'generation-1',
        identity_resolution_token: 'token-1',
        customer: null,
      },
    ]);
    mockPrisma.customer.findMany.mockResolvedValue([
      {
        id: 'c-1',
        vehicles: [
          {
            id: 'v-2',
            identity_resolution_generation: 'generation-2',
            identity_resolution_token: 'token-2',
          },
        ],
      },
    ]);
    mockPrisma.vehicle.count.mockResolvedValue(1);
    mockPrisma.customer.count.mockResolvedValue(1);

    const result = await service.search('VIN');

    expect(result.data.vehicles[0]).not.toHaveProperty(
      'identity_resolution_generation',
    );
    expect(result.data.vehicles[0]).not.toHaveProperty(
      'identity_resolution_token',
    );
    expect(result.data.customers[0].vehicles[0]).not.toHaveProperty(
      'identity_resolution_generation',
    );
    expect(result.data.customers[0].vehicles[0]).not.toHaveProperty(
      'identity_resolution_token',
    );
  });

  it('looks up and creates a registered vehicle with a nullable blank VIN', async () => {
    mockPrisma.customer.findFirst.mockResolvedValue(COMPLETE_CUSTOMER);
    mockPrisma.vehicle.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null);
    mockPrisma.vehicle.create.mockResolvedValue({
      id: 'v-1',
      vin: null,
      plate: 'PL-1',
      customer: { id: 'c-1' },
    });
    mockPrisma.vehicle.findFirst.mockResolvedValue({
      id: 'v-1',
      vin: null,
      plate: 'PL-1',
      customer: { id: 'c-1' },
    });

    await service.register({
      customerId: 'c-1',
      vin: '   ',
      plate: 'PL-1',
      make: 'Peugeot',
      model: '308',
      year: 2024,
    });

    // No VIN: the legacy-contact check, the duplicate check and the lookup run over the normalized plate, then the read-back.
    expect(mockPrisma.vehicle.findFirst).toHaveBeenCalledTimes(5);
    expect(mockPrisma.vehicle.findFirst).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: {
          tenant_id: '00000000-0000-0000-0000-000000000001',
          plate_normalized: 'PL1',
        },
      }),
    );
    expect(mockPrisma.vehicle.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'v-1' }),
      }),
    );
    expect(mockPrisma.vehicle.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ vin: null }),
      }),
    );
  });

  it('creates a new VIN-less vehicle when no plate matches', async () => {
    mockPrisma.customer.findFirst.mockResolvedValue(COMPLETE_CUSTOMER);
    mockPrisma.vehicle.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null);
    mockPrisma.vehicle.create.mockResolvedValue({
      id: 'v-1',
      vin: null,
      plate: 'NEW-PLATE',
      customer: { id: 'c-1' },
    });
    mockPrisma.vehicle.findFirst.mockResolvedValue({
      id: 'v-1',
      vin: null,
      plate: 'NEW-PLATE',
      customer: { id: 'c-1' },
    });

    const result = await service.register({
      customerId: 'c-1',
      vin: '   ',
      plate: 'NEW-PLATE',
      make: 'Peugeot',
      model: '308',
      year: 2024,
    });

    // No plate match either: the reads are the contact check, the duplicate check, the lookup, the stored main
    // contact and the read-back.
    expect(mockPrisma.vehicle.findFirst).toHaveBeenCalledTimes(5);
    expect(mockPrisma.vehicle.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ vin: null }),
      }),
    );
    expect(result.id).toBe('v-1');
  });

  it('registers a plate-only vehicle without a VIN and keeps the tenant scope', async () => {
    mockPrisma.customer.findFirst.mockResolvedValue(COMPLETE_CUSTOMER);
    mockPrisma.vehicle.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValue({ id: 'v-1', vin: null, plate: 'W 778 NEU' });
    mockPrisma.vehicle.create.mockResolvedValue({ id: 'v-1' });

    await service.register({
      customerId: 'c-1',
      plate: 'w-778 neu',
      make: 'Opel',
      model: 'Astra',
      year: 2015,
    });

    expect(mockPrisma.vehicle.findFirst).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: {
          tenant_id: '00000000-0000-0000-0000-000000000001',
          plate_normalized: 'W778NEU',
        },
      }),
    );
    expect(mockPrisma.vehicle.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          tenant_id: '00000000-0000-0000-0000-000000000001',
          vin: null,
          plate_normalized: 'W778NEU',
        }),
      }),
    );
  });

  it('answers 409 when a VIN-less intake hits an existing plate', async () => {
    mockPrisma.customer.findFirst.mockResolvedValue(COMPLETE_CUSTOMER);
    mockPrisma.vehicle.findFirst.mockResolvedValueOnce({
      id: 'v-9',
      plate: 'W 778 NEU',
      make: 'Opel',
      model: 'Astra',
      customer_id: 'c-other',
      customer: {
        id: 'c-other',
        first_name: 'Max',
        last_name: 'M',
        company_name: null,
      },
    });

    await expect(
      service.register({
        customerId: 'c-1',
        plate: 'W778NEU',
        make: 'Opel',
        model: 'Astra',
        year: 2015,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(mockPrisma.vehicle.create).not.toHaveBeenCalled();
  });

  it('lets the owner register a VIN-only intake of their own vehicle without a 409', async () => {
    mockPrisma.customer.findFirst.mockResolvedValue(COMPLETE_CUSTOMER);
    mockPrisma.vehicle.findFirst
      .mockResolvedValueOnce({
        id: 'v-1',
        plate: 'OLD-1',
        customer_id: 'c-1',
        customer: null,
      })
      .mockResolvedValueOnce({
        id: 'v-1',
        vin: 'WVWZZZ1KZAW000001',
        plate: 'OLD-1',
        identity_resolution_generation: null,
        identity_resolution_token: null,
      })
      .mockResolvedValue({
        id: 'v-1',
        vin: 'WVWZZZ1KZAW000001',
        plate: 'OLD-1',
      });
    mockPrisma.vehicle.updateMany.mockResolvedValue({ count: 1 });

    const result = await service.register({
      customerId: 'c-1',
      vin: 'WVWZZZ1KZAW000001',
      make: 'Opel',
      model: 'Astra',
      year: 2015,
    });

    expect(result.id).toBe('v-1');
    expect(mockPrisma.vehicle.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'v-1',
          vin: 'WVWZZZ1KZAW000001',
          plate: 'OLD-1',
        }),
      }),
    );
  });

  it('keeps the stored plate when a VIN-only intake matches a known vehicle', async () => {
    mockPrisma.customer.findFirst.mockResolvedValue(COMPLETE_CUSTOMER);
    mockPrisma.vehicle.findFirst
      .mockResolvedValueOnce({
        id: 'v-1',
        vin: 'WVWZZZ1KZAW000001',
        plate: 'OLD-1',
        identity_resolution_generation: null,
        identity_resolution_token: null,
      })
      .mockResolvedValue({
        id: 'v-1',
        vin: 'WVWZZZ1KZAW000001',
        plate: 'OLD-1',
      });
    mockPrisma.vehicle.updateMany.mockResolvedValue({ count: 1 });

    await service.register({
      confirmOwnerChange: true,
      customerId: 'c-1',
      vin: 'WVWZZZ1KZAW000001',
      make: 'Opel',
      model: 'Astra',
      year: 2015,
    });

    const call = mockPrisma.vehicle.updateMany.mock.calls[0][0];
    expect(call.data.plate).toBeUndefined();
    expect(call.data).not.toHaveProperty('identity_resolution_generation');
  });

  it('rejects a concurrent vehicle creation instead of overwriting its intake identity', async () => {
    mockPrisma.customer.findFirst.mockResolvedValue(COMPLETE_CUSTOMER);
    mockPrisma.vehicle.findFirst.mockResolvedValue(null);
    mockPrisma.vehicle.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('duplicate VIN', {
        code: 'P2002',
        clientVersion: '7.10.0',
      }),
    );

    await expect(
      service.register({
        customerId: 'c-1',
        vin: ' vf1abc12345678901 ',
        plate: 'STALE-PLATE',
        make: 'Peugeot',
        model: '308',
        year: 2024,
      }),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(mockPrisma.vehicle.upsert).not.toHaveBeenCalled();
  });

  it('promotes the closest scheduled order instead of minting a new number', async () => {
    mockPrisma.customer.findFirst.mockResolvedValue(COMPLETE_CUSTOMER);
    mockPrisma.vehicle.findFirst.mockResolvedValue({ id: 'v-1' });
    mockPrisma.workshopOrder.findMany.mockResolvedValue([
      {
        id: 'wo-scheduled',
        order_number: 'WO-2026-0042',
        scheduled_start_at: new Date('2026-08-21T10:00:00.000Z'),
      },
    ]);
    mockPrisma.workshopTaskLineItem.findMany.mockResolvedValue([]);
    mockPrisma.workshopOrder.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      id: 'wo-scheduled',
      order_number: 'WO-2026-0042',
      status: WorkshopOrderStatus.INTAKE,
      odometer: 12000,
      fuel_level: 60,
      customer: { id: 'c-1' },
      vehicle: { id: 'v-1' },
      tasks: [],
    });

    const result = await service.create({
      customerId: 'c-1',
      vehicleId: 'v-1',
      odometer: 12000,
      fuelLevel: 60,
      reportedIssue: 'Brake noise',
      scheduledOrderId: 'wo-scheduled',
    });

    expect(mockPrisma.workshopOrder.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'wo-scheduled',
        tenant_id: '00000000-0000-0000-0000-000000000001',
        site_id: 'site-1',
        status: WorkshopOrderStatus.SCHEDULED,
      },
      data: {
        intake_snapshot: expect.objectContaining({ vehicleMileage: null }),
        status: WorkshopOrderStatus.INTAKE,
        reschedule_notice_from_start_at: null,
        odometer: 12000,
        fuel_level: 60,
        reported_issue: 'Brake noise',
        notes: undefined,
      },
    });
    expect(mockPrisma.workshopOrder.findFirst).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ site_id: 'site-1' }),
      }),
    );
    expect(mockPrisma.financeSettings.update).not.toHaveBeenCalled();
    expect(mockPrisma.workshopOrder.create).not.toHaveBeenCalled();
    expect(result.order_number).toBe('WO-2026-0042');
    expect(result.status).toBe(WorkshopOrderStatus.INTAKE);
  });

  it('picks the scheduled order closest to now when several exist', async () => {
    // Without a decision only an appointment of today is taken over (AUT-1955). "Now + 30 min" is tomorrow in
    // Europe/Vienna after 23:30, so the clock is pinned to a weekday morning; only Date is faked.
    vi.useFakeTimers({
      now: new Date('2026-06-15T08:00:00.000Z'),
      toNotFake: [
        'nextTick',
        'setImmediate',
        'clearImmediate',
        'setTimeout',
        'clearTimeout',
        'setInterval',
        'clearInterval',
        'queueMicrotask',
      ],
    });
    mockPrisma.customer.findFirst.mockResolvedValue(COMPLETE_CUSTOMER);
    mockPrisma.vehicle.findFirst.mockResolvedValue({ id: 'v-1' });
    const now = Date.now();
    mockPrisma.workshopOrder.findMany.mockResolvedValue([
      {
        id: 'wo-far',
        scheduled_start_at: new Date(now + 24 * 60 * 60 * 1000),
      },
      {
        id: 'wo-close',
        scheduled_start_at: new Date(now + 30 * 60 * 1000),
      },
    ]);
    mockPrisma.workshopOrder.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      id: 'wo-close',
      order_number: 'WO-2026-0043',
      status: WorkshopOrderStatus.INTAKE,
      customer: { id: 'c-1' },
      vehicle: { id: 'v-1' },
      tasks: [],
    });

    await service.create({
      customerId: 'c-1',
      vehicleId: 'v-1',
      odometer: 10000,
      fuelLevel: 50,
    });

    expect(mockPrisma.workshopOrder.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'wo-close' }),
      }),
    );
  });

  it('rejects a second active order on the same vehicle', async () => {
    mockPrisma.customer.findFirst.mockResolvedValue(COMPLETE_CUSTOMER);
    mockPrisma.vehicle.findFirst.mockResolvedValue({ id: 'v-1' });
    mockPrisma.workshopOrder.findMany.mockResolvedValue([]);
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      id: 'wo-live',
      order_number: 'WO-2026-0007',
    });

    const error = await service
      .create({
        customerId: 'c-1',
        vehicleId: 'v-1',
        odometer: 10000,
        fuelLevel: 50,
      })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toEqual({
      code: 'VEHICLE_HAS_ACTIVE_ORDER',
      message: 'Vehicle already has active order WO-2026-0007',
      orderId: 'wo-live',
      orderNumber: 'WO-2026-0007',
    });
    expect(mockPrisma.workshopOrder.create).not.toHaveBeenCalled();
  });

  it('rejects concurrent promote when another request already moved the order', async () => {
    mockPrisma.customer.findFirst.mockResolvedValue(COMPLETE_CUSTOMER);
    mockPrisma.vehicle.findFirst.mockResolvedValue({ id: 'v-1' });
    mockPrisma.workshopOrder.findMany.mockResolvedValue([
      {
        id: 'wo-scheduled',
        order_number: 'WO-2026-0042',
        scheduled_start_at: new Date('2026-08-21T10:00:00.000Z'),
      },
    ]);
    mockPrisma.workshopOrder.updateMany.mockResolvedValue({ count: 0 });
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      id: 'wo-scheduled',
      order_number: 'WO-2026-0042',
    });

    const error = await service
      .create({
        customerId: 'c-1',
        vehicleId: 'v-1',
        odometer: 12000,
        fuelLevel: 60,
        scheduledOrderId: 'wo-scheduled',
      })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toEqual({
      code: 'VEHICLE_HAS_ACTIVE_ORDER',
      message: 'Vehicle already has active order WO-2026-0042',
      orderId: 'wo-scheduled',
      orderNumber: 'WO-2026-0042',
    });
    expect(mockPrisma.workshopOrder.create).not.toHaveBeenCalled();
  });

  it('normalizes labor metadata fields in workshop order response', async () => {
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      id: 'wo-1',
      status: WorkshopOrderStatus.IN_PROGRESS,
      customer: { id: 'c-1' },
      vehicle: { id: 'v-1' },
      invoice: null,
      tasks: [
        {
          id: 't-1',
          status: WorkshopTaskStatus.NOT_STARTED,
          line_items: [
            {
              id: 'li-1',
              type: WorkshopLineItemType.LABOR,
              item_no: 'LAB-001',
              description: 'Brake labor',
              quantity: new Prisma.Decimal(1),
              unit_price: new Prisma.Decimal(100),
              part_execution_status: null,
              labor_operation_id: '550e8400-e29b-41d4-a716-446655440000',
              standard_aw: new Prisma.Decimal(0),
              actual_hours: new Prisma.Decimal(1.25),
              internal_cost_rate: new Prisma.Decimal(0),
            },
            {
              id: 'li-2',
              type: WorkshopLineItemType.PART,
              item_no: 'PART-001',
              description: 'Pad',
              quantity: new Prisma.Decimal(1),
              unit_price: new Prisma.Decimal(90),
              part_execution_status:
                WorkshopPartLineExecutionStatus.PENDING_PICK,
              labor_operation_id: null,
              standard_aw: null,
              actual_hours: null,
              internal_cost_rate: null,
            },
          ],
        },
      ],
    });

    const result = await service.findOne('wo-1');
    const lineItem = result.tasks[0].lineItems[0];
    expect(lineItem.laborOperationId).toBe(
      '550e8400-e29b-41d4-a716-446655440000',
    );
    expect(lineItem.standardAw).toBe(0);
    expect(lineItem.actualHours).toBe(1.25);
    expect(lineItem.internalCostRate).toBe(0);

    const partLineItem = result.tasks[0].lineItems[1];
    expect(partLineItem.laborOperationId).toBeNull();
    expect(partLineItem.standardAw).toBeNull();
    expect(partLineItem.actualHours).toBeNull();
    expect(partLineItem.internalCostRate).toBeNull();
    expect(partLineItem.partExecutionStatus).toBe(
      WorkshopPartLineExecutionStatus.PENDING_PICK,
    );

    expect(result.labor_summary.line_items).toHaveLength(1);
    expect(result.labor_summary.totals).toEqual({
      revenue: 100,
      cost: 0,
      margin: 100,
      margin_percent: 100,
      standard_hours: 0,
      actual_hours: 1.25,
      efficiency: 0,
    });
    expect(result.labor_summary.has_cost_data).toBe(true);
  });

  it('shows clocked time as Ist unless actual hours were entered by hand (AUT-2468)', async () => {
    const laborLine = (id: string, actual: number | null) => ({
      id,
      type: WorkshopLineItemType.LABOR,
      item_no: 'LAB-001',
      description: 'Labor',
      quantity: new Prisma.Decimal(1),
      unit_price: new Prisma.Decimal(100),
      part_execution_status: null,
      labor_operation_id: null,
      standard_aw: null,
      actual_hours: actual === null ? null : new Prisma.Decimal(actual),
      internal_cost_rate: null,
    });
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      id: 'wo-1',
      status: WorkshopOrderStatus.IN_PROGRESS,
      customer: { id: 'c-1' },
      vehicle: { id: 'v-1' },
      invoice: null,
      tasks: [
        {
          id: 't-clocked',
          status: WorkshopTaskStatus.DONE,
          line_items: [laborLine('li-1', null)],
        },
        {
          id: 't-manual',
          status: WorkshopTaskStatus.DONE,
          line_items: [laborLine('li-2', 2)],
        },
        {
          id: 't-none',
          status: WorkshopTaskStatus.NOT_STARTED,
          line_items: [laborLine('li-3', null)],
        },
      ],
    });
    const at = (minutes: number) => new Date(Date.UTC(2026, 0, 5, 8, minutes));
    mockPrisma.laborEntry.findMany.mockResolvedValue([
      { workshop_task_id: 't-clocked', started_at: at(0), ended_at: at(30) },
      { workshop_task_id: 't-manual', started_at: at(0), ended_at: at(45) },
      { workshop_task_id: 't-none', started_at: at(50), ended_at: null },
    ]);

    const result = await service.findOne('wo-1');

    expect(result.tasks.map((task) => task.trackedHours)).toEqual([
      0.5, 0.75, 0,
    ]);
    // AUT-4060: a running entry is reported with its start, not summed.
    expect(result.tasks.map((task) => task.runningStartedAt)).toEqual([
      [],
      [],
      [at(50).toISOString()],
    ]);
    // 0.5 clocked + 2 manual (manual wins over the 0.75 clocked) + 0 untouched.
    expect(result.labor_summary.totals.actual_hours).toBe(2.5);
    // Billing is untouched: revenue still comes from qty x unit price.
    expect(result.labor_summary.totals.revenue).toBe(300);
  });

  it('keeps trackedHours on the order returned by an order edit (AUT-2468)', async () => {
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      id: 'wo-1',
      status: WorkshopOrderStatus.SCHEDULED,
      customer: { id: 'c-1' },
      vehicle: { id: 'v-1' },
      site_id: 'site-1',
      vehicle_id: 'v-1',
      bay_id: 'bay-1',
      mechanic_id: null,
      tasks: [],
    });
    mockPrisma.workshopOrder.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.workshopOrder.findFirstOrThrow.mockResolvedValue({
      id: 'wo-1',
      status: WorkshopOrderStatus.SCHEDULED,
      customer: { id: 'c-1' },
      vehicle: { id: 'v-1' },
      invoice: null,
      tasks: [{ id: 't-1', status: WorkshopTaskStatus.DONE, line_items: [] }],
    });
    const start = new Date(Date.UTC(2026, 0, 5, 8, 0));
    mockPrisma.laborEntry.findMany.mockResolvedValue([
      {
        workshop_task_id: 't-1',
        started_at: start,
        ended_at: new Date(start.getTime() + 30 * 60_000),
      },
    ]);

    const result = await service.updateOrder('wo-1', { notes: 'Rückruf' });

    expect(result.tasks[0].trackedHours).toBe(0.5);
  });

  it('keeps the checklist flag on the order returned by an order edit (AUT-3204)', async () => {
    const order = {
      id: 'wo-1',
      status: WorkshopOrderStatus.SCHEDULED,
      customer: { id: 'c-1' },
      vehicle: { id: 'v-1' },
      site_id: 'site-1',
      vehicle_id: 'v-1',
      bay_id: 'bay-1',
      mechanic_id: null,
      tasks: [],
    };
    const task = (id: string) => ({
      id,
      is_pickerl: true,
      status: WorkshopTaskStatus.NOT_STARTED,
      line_items: [],
    });
    mockPrisma.workshopOrder.findFirst.mockResolvedValue(order);
    mockPrisma.workshopOrder.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.workshopOrder.findFirstOrThrow.mockResolvedValue({
      ...order,
      invoice: null,
      tasks: [task('t-with'), task('t-without')],
    });
    mockPrisma.workshopInspection.findMany.mockResolvedValue([
      { workshop_task_id: 't-with' },
    ]);

    const result = await service.updateOrder('wo-1', { notes: 'Rückruf' });

    expect(result.tasks.map((t) => t.has_pickerl_checklist)).toEqual([
      true,
      false,
    ]);
  });

  it('shows the number of the old system on an imported order (AUT-631)', async () => {
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      id: 'wo-1',
      status: WorkshopOrderStatus.INTAKE,
      tasks: [],
    });
    mockPrisma.externalIdMapping.findMany.mockResolvedValue(
      ['O001', 'number:O001:OLD-W01'].map((external_id) => ({
        entity_id: 'wo-1',
        source_system: 'legacy-dms',
        external_id,
      })),
    );

    const result = await service.findOne('wo-1');

    expect(result.legacy_ids).toEqual([
      { source_system: 'legacy-dms', external_id: 'OLD-W01' },
    ]);
  });

  it('scopes workshop order lists to the active site', async () => {
    mockPrisma.workshopOrder.findMany.mockResolvedValue([]);
    mockPrisma.workshopOrder.count.mockResolvedValue(0);

    await service.findAll({});

    expect(mockPrisma.workshopOrder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ site_id: 'site-1' }),
      }),
    );
    expect(mockPrisma.workshopOrder.count).toHaveBeenCalledWith({
      where: expect.objectContaining({ site_id: 'site-1' }),
    });
  });

  it('does not expose a workshop order outside the active site', async () => {
    mockPrisma.workshopOrder.findFirst.mockResolvedValue(null);

    await expect(service.findOne('wo-other-site')).rejects.toBeInstanceOf(
      NotFoundException,
    );

    expect(mockPrisma.workshopOrder.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'wo-other-site',
          tenant_id: '00000000-0000-0000-0000-000000000001',
          site_id: 'site-1',
        },
      }),
    );
  });

  it('reschedules within a transaction when schedule fields are patched', async () => {
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      id: 'wo-1',
      site_id: 'site-1',
      status: WorkshopOrderStatus.SCHEDULED,
      vehicle_id: 'v-1',
      bay_id: 'bay-1',
      mechanic_id: null,
      scheduled_start_at: new Date('2026-08-21T08:00:00.000Z'),
      scheduled_end_at: new Date('2026-08-21T09:00:00.000Z'),
      customer: { id: 'c-1' },
      vehicle: { id: 'v-1' },
      invoice: null,
      tasks: [],
    });

    rescheduleOrder.mockResolvedValue({
      bayId: 'bay-1',
      mechanicId: null,
      start: new Date('2026-08-21T10:00:00.000Z'),
      end: new Date('2026-08-21T11:00:00.000Z'),
    });

    mockPrisma.workshopOrder.update.mockResolvedValue({
      id: 'wo-1',
      order_number: 'WO-2026-0001',
      status: WorkshopOrderStatus.SCHEDULED,
      bay_id: 'bay-1',
      mechanic_id: null,
      scheduled_start_at: new Date('2026-08-21T10:00:00.000Z'),
      scheduled_end_at: new Date('2026-08-21T11:00:00.000Z'),
      customer: { id: 'c-1' },
      vehicle: { id: 'v-1' },
      invoice: null,
      tasks: [],
    });
    mockPrisma.workshopOrder.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.workshopOrder.findFirstOrThrow.mockResolvedValue({
      id: 'wo-1',
      order_number: 'WO-2026-0001',
      status: WorkshopOrderStatus.SCHEDULED,
      bay_id: 'bay-1',
      mechanic_id: null,
      scheduled_start_at: new Date('2026-08-21T10:00:00.000Z'),
      scheduled_end_at: new Date('2026-08-21T11:00:00.000Z'),
      customer: { id: 'c-1' },
      vehicle: { id: 'v-1' },
      invoice: null,
      tasks: [],
    });

    await service.updateOrder('wo-1', {
      scheduledStartAt: '2026-08-21T10:00:00.000Z',
      scheduledEndAt: '2026-08-21T11:00:00.000Z',
    });

    expect(mockPrisma.$transaction).toHaveBeenCalled();
    expect(rescheduleOrder).toHaveBeenCalledWith(
      'wo-1',
      expect.objectContaining({ vehicle_id: 'v-1', bay_id: 'bay-1' }),
      expect.objectContaining({
        scheduledStartAt: '2026-08-21T10:00:00.000Z',
        scheduledEndAt: '2026-08-21T11:00:00.000Z',
      }),
      expect.anything(),
    );
    expect(mockPrisma.workshopOrder.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'wo-1',
          tenant_id: '00000000-0000-0000-0000-000000000001',
          site_id: 'site-1',
        },
        data: expect.objectContaining({
          scheduled_start_at: new Date('2026-08-21T10:00:00.000Z'),
          scheduled_end_at: new Date('2026-08-21T11:00:00.000Z'),
        }),
      }),
    );
  });

  it('matches existing customer by email when customerId is omitted in register', async () => {
    mockPrisma.vehicle.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null);
    mockPrisma.customer.findFirst.mockResolvedValue({ id: 'c-matched' });
    mockPrisma.customer.findMany.mockResolvedValueOnce([
      { id: 'c-matched', first_name: '', last_name: '' },
    ]);
    mockPrisma.vehicle.create.mockResolvedValue({
      id: 'v-1',
      plate: 'PL-1',
      customer: { id: 'c-matched' },
    });
    mockPrisma.vehicle.findFirst.mockResolvedValue({
      id: 'v-1',
      plate: 'PL-1',
      customer: { id: 'c-matched' },
    });

    await service.register(
      asFake<RegisterIntakeDto>({
        email: 'john@example.com',
        plate: 'PL-1',
        make: 'VW',
      }),
    );

    expect(mockPrisma.customer.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: '00000000-0000-0000-0000-000000000001',
          email: { equals: 'john@example.com', mode: 'insensitive' },
        },
      }),
    );
    expect(mockPrisma.vehicleParty.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        vehicle_id: 'v-1',
        customer_id: 'c-matched',
        role: 'OWNER',
      }),
    });
  });

  it('creates new private customer when customerId and existing email do not match in register', async () => {
    mockPrisma.vehicle.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null);
    // The email lookup finds nobody; the party writer then finds the created customer.
    mockPrisma.customer.findMany.mockResolvedValue([]);
    mockPrisma.customer.findFirst.mockResolvedValue({ id: 'c-new' });
    mockPrisma.customer.create.mockResolvedValue({ id: 'c-new' });
    mockPrisma.vehicle.create.mockResolvedValue({
      id: 'v-1',
      plate: 'PL-2',
      customer: { id: 'c-new' },
    });
    mockPrisma.vehicle.findFirst.mockResolvedValue({
      id: 'v-1',
      plate: 'PL-2',
      customer: { id: 'c-new' },
    });

    await service.register(
      asFake<RegisterIntakeDto>({
        firstName: 'Alice',
        lastName: 'Smith',
        email: 'alice@example.com',
        phone: '+43123456',
        addressStreet: 'Hauptstraße 1',
        addressZip: '1010',
        addressCity: 'Wien',
        plate: 'PL-2',
        make: 'VW',
      }),
    );

    expect(mockPrisma.customer.create).toHaveBeenCalledWith({
      data: {
        tenant_id: '00000000-0000-0000-0000-000000000001',
        first_name: 'Alice',
        last_name: 'Smith',
        email: 'alice@example.com',
        phone: '+43123456',
        phone_digits: '0123456',
        type: 'PRIVATE',
        address_street: 'Hauptstraße 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
      },
    });
    expect(mockPrisma.vehicleParty.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        vehicle_id: 'v-1',
        customer_id: 'c-new',
        role: 'OWNER',
      }),
    });
  });

  describe('guarded site retargeting', () => {
    it('rejects retargeting when order is in INTAKE status', async () => {
      mockPrisma.workshopOrder.findFirst.mockResolvedValue({
        id: 'wo-1',
        site_id: 'site-1',
        status: WorkshopOrderStatus.INTAKE,
      });

      await expect(
        service.updateOrder('wo-1', { siteId: 'site-2', bayId: 'bay-2' }),
      ).rejects.toThrow(UnprocessableEntityException);
    });

    it('rejects retargeting when bayId is missing', async () => {
      mockPrisma.workshopOrder.findFirst.mockResolvedValue({
        id: 'wo-1',
        site_id: 'site-1',
        status: WorkshopOrderStatus.SCHEDULED,
      });
      mockPrisma.user.findUnique.mockResolvedValue({ id: 'u-1' });
      mockPrisma.tenantMember.findFirst.mockResolvedValue({ id: 'tm-1' });
      mockPrisma.siteMembership.findFirst.mockResolvedValue({ id: 'sm-1' });

      await expect(
        service.updateOrder('wo-1', { siteId: 'site-2' }),
      ).rejects.toThrow(UnprocessableEntityException);
    });

    it('rejects retargeting when bay does not belong to target site', async () => {
      mockPrisma.workshopOrder.findFirst.mockResolvedValue({
        id: 'wo-1',
        site_id: 'site-1',
        status: WorkshopOrderStatus.SCHEDULED,
      });
      mockPrisma.user.findUnique.mockResolvedValue({ id: 'u-1' });
      mockPrisma.tenantMember.findFirst.mockResolvedValue({ id: 'tm-1' });
      mockPrisma.siteMembership.findFirst.mockResolvedValue({ id: 'sm-1' });
      mockPrisma.bay.findFirst.mockResolvedValue(null);

      await expect(
        service.updateOrder('wo-1', { siteId: 'site-2', bayId: 'bay-1' }),
      ).rejects.toThrow(UnprocessableEntityException);
    });

    it('rejects retargeting when expectedSiteId does not match', async () => {
      mockPrisma.workshopOrder.findFirst.mockResolvedValue({
        id: 'wo-1',
        site_id: 'site-1',
        status: WorkshopOrderStatus.SCHEDULED,
      });

      await expect(
        service.updateOrder('wo-1', {
          siteId: 'site-2',
          expectedSiteId: 'site-wrong',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('retargets successfully when in SCHEDULED with valid target bay', async () => {
      mockPrisma.workshopOrder.findFirst.mockResolvedValue({
        id: 'wo-1',
        site_id: 'site-1',
        status: WorkshopOrderStatus.SCHEDULED,
        order_number: 'WO-2026-0001',
      });
      mockPrisma.user.findUnique.mockResolvedValue({ id: 'u-1' });
      mockPrisma.tenantMember.findFirst.mockResolvedValue({ id: 'tm-1' });
      mockPrisma.siteMembership.findFirst.mockResolvedValue({ id: 'sm-1' });
      mockPrisma.bay.findFirst.mockResolvedValue({
        id: 'bay-2',
        site_id: 'site-2',
      });
      mockPrisma.$queryRaw.mockResolvedValue([
        { id: 'site-1', is_active: true },
        { id: 'site-2', is_active: true },
      ]);
      mockPrisma.workshopTask.findMany.mockResolvedValue([]);
      mockPrisma.partsReservation.findMany.mockResolvedValue([]);
      mockPrisma.workshopOrder.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.workshopOrder.findFirstOrThrow.mockResolvedValue({
        id: 'wo-1',
        site_id: 'site-2',
        bay_id: 'bay-2',
        status: WorkshopOrderStatus.SCHEDULED,
        order_number: 'WO-2026-0001',
        tasks: [],
      });

      const result = await service.updateOrder('wo-1', {
        siteId: 'site-2',
        bayId: 'bay-2',
      });

      expect(mockPrisma.partsReservation.findMany).toHaveBeenCalled();
      expect(result.site_id).toBe('site-2');
    });

    it('loads a scheduled order from authorized sites when the active site differs', async () => {
      mockSiteContext.getSiteId.mockResolvedValue('site-2');
      mockSiteContext.listAuthorizedSiteIds.mockResolvedValue([
        'site-1',
        'site-2',
      ]);
      mockPrisma.workshopOrder.findFirst.mockResolvedValue({
        id: 'wo-1',
        site_id: 'site-1',
        status: WorkshopOrderStatus.SCHEDULED,
        order_number: 'WO-2026-0001',
      });
      mockPrisma.user.findUnique.mockResolvedValue({ id: 'u-1' });
      mockPrisma.tenantMember.findFirst.mockResolvedValue({ id: 'tm-1' });
      mockPrisma.siteMembership.findFirst.mockResolvedValue({ id: 'sm-1' });
      mockPrisma.bay.findFirst.mockResolvedValue({
        id: 'bay-2',
        site_id: 'site-2',
      });
      mockPrisma.$queryRaw.mockResolvedValue([
        { id: 'site-1', is_active: true },
        { id: 'site-2', is_active: true },
      ]);
      mockPrisma.workshopTask.findMany.mockResolvedValue([]);
      mockPrisma.partsReservation.findMany.mockResolvedValue([]);
      mockPrisma.workshopOrder.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.workshopOrder.findFirstOrThrow.mockResolvedValue({
        id: 'wo-1',
        site_id: 'site-2',
        bay_id: 'bay-2',
        status: WorkshopOrderStatus.SCHEDULED,
        order_number: 'WO-2026-0001',
        tasks: [],
      });

      const result = await service.updateOrder('wo-1', {
        siteId: 'site-2',
        bayId: 'bay-2',
      });

      expect(mockPrisma.workshopOrder.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: 'wo-1',
            tenant_id: '00000000-0000-0000-0000-000000000001',
            site_id: { in: ['site-1', 'site-2'] },
          },
        }),
      );
      expect(result.site_id).toBe('site-2');
    });
  });
});
