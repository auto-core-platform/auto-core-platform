import { describe, expect, it, vi } from 'vitest';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { WorkshopAppointmentConfirmationPreviewService } from './workshop-appointment-confirmation-preview.service.js';

const TENANT = 'tenant-1';
const SITE = 'site-1';

const CUSTOMER = {
  id: 'c-1',
  contact_email_ok: true,
  email: 'kunde@example.com',
  preferred_language: null,
  type: 'PRIVATE',
  first_name: 'Max',
  last_name: 'Muster',
};

const DTO = {
  vehicleId: 'v-1',
  startAt: '2026-12-10T09:00:00.000Z',
  reportedIssue: 'Service',
};

function build(options: { role?: string; vehicle?: object | null } = {}) {
  const tx = {
    vehicle: {
      findFirst: vi.fn().mockResolvedValue(
        options.vehicle === undefined
          ? {
              make: 'Opel',
              model: 'Astra',
              plate: 'W-10037T',
              customer: CUSTOMER,
            }
          : options.vehicle,
      ),
    },
    site: {
      findFirst: vi.fn().mockResolvedValue({
        timezone: 'Europe/Vienna',
        address_street: 'Hauptstraße 1',
        address_zip: '1010',
        address_city: 'Wien',
        openingHours: [],
        legal_entity: { id: 'le-1', name: 'Werkstatt Muster', phone: '123' },
      }),
    },
    tenant: {
      findFirst: vi.fn().mockResolvedValue({ default_locale: 'de' }),
    },
    workshopHoliday: { findMany: vi.fn().mockResolvedValue([]) },
  };
  const prisma = {
    $transaction: vi.fn((cb: (t: typeof tx) => unknown) => cb(tx)),
    user: {
      findFirst: vi.fn().mockResolvedValue({ id: 'user-1' }),
      findUnique: vi.fn().mockResolvedValue({ id: 'user-1' }),
    },
    tenantMember: { findFirst: vi.fn().mockResolvedValue({ id: 'tm-1' }) },
    site: { findFirst: vi.fn().mockResolvedValue({ id: SITE }) },
    siteMembership: { findFirst: vi.fn().mockResolvedValue({ id: 'm' }) },
  };
  const tenantContext = {
    getAuthenticatedUser: () => ({
      userId: 'fb-1',
      role: options.role ?? 'OWNER',
    }),
    getTenantId: vi.fn().mockResolvedValue(TENANT),
  };
  const siteContext = { getSiteId: vi.fn().mockResolvedValue(SITE) };
  const service = new WorkshopAppointmentConfirmationPreviewService(
    prisma as never,
    tenantContext as never,
    siteContext as never,
  );
  return { service, tx };
}

describe('WorkshopAppointmentConfirmationPreviewService (AUT-4132)', () => {
  it('builds the mail of a new booking from the tenant vehicle', async () => {
    const { service, tx } = build();
    const preview = await service.preview(DTO);
    expect(preview.subject).toContain('wird vergeben');
    expect(preview.text).toContain('Termin: Donnerstag, 10.12.2026, 10:00 Uhr');
    expect(preview.text).toContain('Kennzeichen: W-10037T');
    expect(preview.text).toContain('Anlass: Service');
    expect(tx.vehicle.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'v-1', tenant_id: TENANT } }),
    );
  });

  it('names the promised pickup of the form, like the sent mail (AUT-4130)', async () => {
    const { service } = build();
    const preview = await service.preview({
      ...DTO,
      pickupPromisedAt: '2026-12-10T15:00:00.000Z',
    });
    expect(preview.text).toContain(
      'Abholung zugesagt: Donnerstag, 10.12.2026, 16:00 Uhr.',
    );
  });

  it('is empty when no mail can be built', async () => {
    const { service } = build({
      vehicle: { make: 'Opel', model: 'Astra', plate: null, customer: null },
    });
    await expect(service.preview(DTO)).resolves.toEqual({
      subject: null,
      text: null,
    });
  });

  it('answers 404 for a vehicle of another tenant', async () => {
    const { service } = build({ vehicle: null });
    await expect(service.preview(DTO)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('answers 403 for a role outside the back office', async () => {
    const { service, tx } = build({ role: 'MECHANIC' });
    await expect(service.preview(DTO)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(tx.vehicle.findFirst).not.toHaveBeenCalled();
  });
});
