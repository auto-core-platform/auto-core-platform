import { describe, expect, it, vi } from 'vitest';
import {
  assertCanCreatePickerlOrder,
  createPickerlTaskAndInspection,
} from './workshop-pickerl.helpers.js';
import { executeCreateWorkshopOrder } from './workshop-intake.helpers.js';

describe('workshop-pickerl.helpers', () => {
  it('blocks TECH from creating Pickerl orders', () => {
    expect(() => assertCanCreatePickerlOrder('TECH')).toThrow(
      'Only OWNER, ADMIN, or SALES can create a §57a workshop order.',
    );
  });

  it('creates a §57a task and snapshots its tenant template labels', async () => {
    const template = {
      id: 'template-1',
      title: '§57a Vorbereitung',
      items: [
        { id: 'item-1', label: 'Beleuchtung', unit: null },
        { id: 'item-2', label: 'Bremsen', unit: null },
      ],
    };
    const workshopTaskCreate = vi.fn().mockResolvedValue({ id: 'task-1' });
    const workshopInspectionCreate = vi.fn().mockResolvedValue({
      id: 'inspection-1',
    });
    const tx: any = {
      inspectionTemplate: {
        findFirst: vi.fn().mockResolvedValue(template),
      },
      workshopTask: { create: workshopTaskCreate },
      workshopInspection: { create: workshopInspectionCreate },
    };

    await createPickerlTaskAndInspection(tx, 'tenant-1', 'order-1');

    expect(tx.inspectionTemplate.findFirst).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-1',
        code: 'PICKERL_57A_PREP',
        version: 1,
        is_active: true,
      },
      include: {
        items: {
          where: { tenant_id: 'tenant-1', is_active: true },
          orderBy: { sort_order: 'asc' },
        },
      },
    });
    expect(workshopTaskCreate).toHaveBeenCalledWith({
      data: {
        tenant_id: 'tenant-1',
        workshop_order_id: 'order-1',
        title: '§57a Begutachtung',
        is_pickerl: true,
      },
    });
    expect(workshopInspectionCreate).toHaveBeenCalledWith({
      data: {
        tenant_id: 'tenant-1',
        workshop_order_id: 'order-1',
        workshop_task_id: 'task-1',
        inspection_template_id: 'template-1',
        title: '§57a Vorbereitung',
        items: {
          create: [
            {
              inspection_template_item_id: 'item-1',
              label_snapshot: 'Beleuchtung',
              unit: null,
            },
            {
              inspection_template_item_id: 'item-2',
              label_snapshot: 'Bremsen',
              unit: null,
            },
          ],
        },
      },
    });
  });

  it('returns the existing open §57a order scoped to the active tenant and site', async () => {
    const existingOrder = {
      id: 'order-1',
      tasks: [{ title: '§57a Begutachtung' }],
    };
    const findFirst = vi.fn().mockResolvedValue(existingOrder);
    const services: any = {
      prisma: {
        vehicleParty: { findMany: vi.fn().mockResolvedValue([]) },
        vehicle: {
          findFirst: vi.fn().mockResolvedValue({ id: 'vehicle-1' }),
        },
        customer: {
          findFirst: vi.fn().mockResolvedValue({
            id: 'customer-1',
            type: 'PRIVATE',
            first_name: 'Max',
            last_name: 'Muster',
            address_street: 'Hauptstraße 1',
            address_zip: '1010',
            address_city: 'Wien',
            address_country: 'AT',
          }),
        },
        workshopOrder: { findFirst },
      },
      tenantContext: {
        getTenantId: vi.fn().mockResolvedValue('tenant-1'),
        getAuthenticatedUser: vi.fn().mockReturnValue({ role: 'SALES' }),
      },
      siteContext: { getSiteId: vi.fn().mockResolvedValue('site-1') },
      scheduleService: {},
    };

    await expect(
      executeCreateWorkshopOrder(
        services,
        {
          customerId: 'customer-1',
          vehicleId: 'vehicle-1',
          odometer: 18000,
          fuelLevel: 50,
          createPickerlTask: true,
        },
        vi.fn(),
      ),
    ).resolves.toBe(existingOrder);
    expect(findFirst).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-1',
        site_id: 'site-1',
        vehicle_id: 'vehicle-1',
        status: { in: ['SCHEDULED', 'INTAKE', 'IN_PROGRESS'] },
        inspections: {
          some: {
            inspection_template: {
              tenant_id: 'tenant-1',
              code: 'PICKERL_57A_PREP',
            },
          },
        },
      },
      include: expect.any(Object),
    });
  });
});
