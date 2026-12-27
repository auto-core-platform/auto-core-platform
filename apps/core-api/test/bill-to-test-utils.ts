import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { cleanupTestTenantGraph } from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

/** A company that pays invoices for someone else, with 30 days payment terms. */
export function createCompanyPayer(
  prisma: PrismaService,
  tenantId: string,
  name: 'Bau' | 'Leasing',
  extra: Record<string, unknown> = {},
) {
  return prisma.customer.create({
    data: {
      tenant_id: tenantId,
      type: 'COMPANY',
      company_name: `Synthetic ${name} GmbH`,
      first_name: 'Synthetic',
      last_name: name,
      email: `billing-${randomUUID()}@${name.toLowerCase()}.example`,
      address_street: `${name}weg 1`,
      address_zip: '1010',
      address_city: 'Wien',
      address_country: 'AT',
      payment_terms_days: 30,
      ...extra,
    },
  });
}

/** Opens a workshop order for a new vehicle of the customer. */
export async function createOrderForNewVehicle(options: {
  app: INestApplication;
  prisma: PrismaService;
  tenantId: string;
  token: string;
  customerId: string;
  billToCustomerId?: string;
}) {
  const { app, prisma, tenantId, token, customerId, billToCustomerId } =
    options;
  const vehicle = await prisma.vehicle.create({
    data: {
      tenant_id: tenantId,
      vin: `WVW${randomUUID().replace(/-/g, '').slice(0, 14).toUpperCase()}`,
      make: 'VW',
      model: 'Golf',
      year: 2022,
      customer_id: customerId,
    },
  });
  return request(app.getHttpServer())
    .post('/api/workshop/orders')
    .set('Authorization', `Bearer ${token}`)
    .send({
      customerId,
      vehicleId: vehicle.id,
      odometer: 1000,
      fuelLevel: 50,
      ...(billToCustomerId ? { billToCustomerId } : {}),
    })
    .expect(201);
}

export async function cleanupTenantsAndApp(
  app: INestApplication | undefined,
  prisma: PrismaService | undefined,
  tenantIds: string[],
) {
  for (const id of tenantIds) {
    if (prisma && id) await cleanupTestTenantGraph(prisma, id);
  }
  if (app) await teardownTestApp(app);
}
