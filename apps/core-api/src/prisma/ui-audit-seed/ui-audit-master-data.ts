import { CustomerType, EmployeeRole } from '@prisma/client';
import { CustomerService } from '../../customer/customer.service.js';
import { VehicleService } from '../../vehicle/vehicle.service.js';
import { runAs, service, type UiAuditSeedContext } from './ui-audit-context.js';
import { ensureUiAuditMechanicEmployee } from './ui-audit-mechanic.js';

/** Customers the UI audit seed owns; the email is the idempotency key. */
const CUSTOMERS = [
  {
    key: 'huber',
    first_name: 'Johanna',
    last_name: 'Huber',
    street: 'Mariahilfer Straße 112',
    zip: '1070',
    city: 'Wien',
  },
  {
    key: 'gruber',
    first_name: 'Markus',
    last_name: 'Gruber',
    street: 'Herrengasse 7',
    zip: '8010',
    city: 'Graz',
  },
  {
    key: 'wagner',
    first_name: 'Elisabeth',
    last_name: 'Wagner',
    street: 'Favoritenstraße 45',
    zip: '1100',
    city: 'Wien',
  },
  {
    key: 'pichler',
    first_name: 'Stefan',
    last_name: 'Pichler',
    street: 'Linzer Straße 300',
    zip: '1140',
    city: 'Wien',
  },
  {
    key: 'steiner',
    first_name: 'Andrea',
    last_name: 'Steiner',
    street: 'Annenstraße 21',
    zip: '8020',
    city: 'Graz',
  },
  {
    key: 'moser',
    first_name: 'Gerhard',
    last_name: 'Moser',
    street: 'Wagramer Straße 81',
    zip: '1220',
    city: 'Wien',
  },
  {
    key: 'bau',
    first_name: 'Karin',
    last_name: 'Leitner',
    company: 'Leitner Bau GmbH',
    street: 'Industriestraße 12',
    zip: '2351',
    city: 'Wiener Neudorf',
  },
] as const;

export type UiAuditCustomerKey = (typeof CUSTOMERS)[number]['key'];

/** Customer vehicles the UI audit seed owns; the VIN is the idempotency key. */
const VEHICLES = [
  {
    key: 'golf',
    customer: 'huber',
    make: 'Volkswagen',
    model: 'Golf 8 Variant',
    year: 2021,
    vin: 'WVWZZZCDZMUA00001',
    plate: 'W-123UA',
  },
  {
    key: 'octavia',
    customer: 'gruber',
    make: 'Skoda',
    model: 'Octavia Combi',
    year: 2019,
    vin: 'TMBJJ7NE0KUA00002',
    plate: 'G-482UA',
  },
  {
    key: 'a4',
    customer: 'wagner',
    make: 'Audi',
    model: 'A4 Avant',
    year: 2018,
    vin: 'WAUZZZF40JUA00003',
    plate: 'W-7741UA',
  },
  {
    key: 'clio',
    customer: 'pichler',
    make: 'Renault',
    model: 'Clio',
    year: 2020,
    vin: 'VF1RJA00X6UA00004',
    plate: 'W-90UA',
  },
  {
    key: 'yaris',
    customer: 'steiner',
    make: 'Toyota',
    model: 'Yaris Hybrid',
    year: 2022,
    vin: 'VNKKBC3C0NUA00005',
    plate: 'G-31UA',
  },
  {
    key: 'passat',
    customer: 'moser',
    make: 'Volkswagen',
    model: 'Passat',
    year: 2017,
    vin: 'WVWZZZ3CZHUA00006',
    plate: 'W-5520UA',
  },
  {
    key: 'transporter',
    customer: 'bau',
    make: 'Volkswagen',
    model: 'Transporter T6.1',
    year: 2020,
    vin: 'WV1ZZZ7HZLUA00007',
    plate: 'MD-818UA',
  },
  {
    key: 'sprinter',
    customer: 'bau',
    make: 'Mercedes-Benz',
    model: 'Sprinter 316 CDI',
    year: 2019,
    vin: 'WDB9066331UA00008',
    plate: 'MD-212UA',
  },
  {
    key: 'fabia',
    customer: 'huber',
    make: 'Skoda',
    model: 'Fabia',
    year: 2016,
    vin: 'TMBEJ6NJ0GUA00009',
    plate: 'W-3301UA',
  },
] as const;

export type UiAuditVehicleKey = (typeof VEHICLES)[number]['key'];

export type UiAuditMasterData = {
  customers: Record<UiAuditCustomerKey, string>;
  vehicles: Record<UiAuditVehicleKey, { id: string; customerId: string }>;
  bays: { main: string[]; graz: string[] };
  mechanicEmployeeId: string;
  advisorEmployeeId: string;
  /** Employees this seed owns (mechanic, advisor, three more); only they get demo clock times. */
  seedEmployeeIds: string[];
};

/** The Graz mechanic: created here so HR clock times cover him, planned in the labor step. */
export const UI_AUDIT_GRAZ_MECHANIC = 'Stefan Wallner';

const MAIN_BAYS = ['Bühne 1', 'Bühne 2', 'Achsmessstand'];
const GRAZ_BAYS = ['Bühne G1'];

export async function seedUiAuditMasterData(
  ctx: UiAuditSeedContext,
): Promise<UiAuditMasterData> {
  const bays = {
    main: await upsertBays(ctx, ctx.sites.main, MAIN_BAYS),
    graz: await upsertBays(ctx, ctx.sites.graz, GRAZ_BAYS),
  };
  const mechanicEmployeeId = await ensureUiAuditMechanicEmployee(ctx);
  const advisorEmployeeId = await ensureEmployee(ctx, {
    name: 'Sabine Kern',
    role: EmployeeRole.SERVICE_ADVISOR,
  });
  const mechanicTwoId = await ensureEmployee(ctx, {
    name: 'Florian Brandl',
    role: EmployeeRole.MECHANIC,
  });
  const partsClerkId = await ensureEmployee(ctx, {
    name: 'Petra Zach',
    role: EmployeeRole.PARTS_CLERK,
  });
  const grazMechanicId = await ensureEmployee(ctx, {
    name: UI_AUDIT_GRAZ_MECHANIC,
    role: EmployeeRole.MECHANIC,
  });

  const customers = {} as Record<UiAuditCustomerKey, string>;
  for (const customer of CUSTOMERS) {
    customers[customer.key] = await ensureCustomer(ctx, customer);
  }
  const vehicles = {} as UiAuditMasterData['vehicles'];
  for (const vehicle of VEHICLES) {
    const customerId = customers[vehicle.customer];
    vehicles[vehicle.key] = {
      id: await ensureVehicle(ctx, vehicle, customerId),
      customerId,
    };
  }
  ctx.log(
    `master data: ${CUSTOMERS.length} customers, ${VEHICLES.length} vehicles, ${MAIN_BAYS.length + GRAZ_BAYS.length} bays`,
  );
  return {
    customers,
    vehicles,
    bays,
    mechanicEmployeeId,
    advisorEmployeeId,
    seedEmployeeIds: [
      mechanicEmployeeId,
      advisorEmployeeId,
      mechanicTwoId,
      partsClerkId,
      grazMechanicId,
    ],
  };
}

export async function upsertBays(
  ctx: UiAuditSeedContext,
  siteId: string,
  names: string[],
): Promise<string[]> {
  const ids: string[] = [];
  for (const [index, name] of names.entries()) {
    // Read first: an unconditional upsert-update writes an audit_logs row on every re-run.
    const existing = await ctx.prisma.bay.findFirst({
      where: { tenant_id: ctx.tenantId, site_id: siteId, name },
      select: { id: true, is_active: true },
    });
    if (!existing) {
      const created = await ctx.prisma.bay.create({
        data: {
          tenant_id: ctx.tenantId,
          site_id: siteId,
          name,
          sort_order: index,
        },
        select: { id: true },
      });
      ids.push(created.id);
      continue;
    }
    if (!existing.is_active) {
      await ctx.prisma.bay.update({
        where: { id: existing.id },
        data: { is_active: true },
      });
    }
    ids.push(existing.id);
  }
  return ids;
}

export async function ensureEmployee(
  ctx: UiAuditSeedContext,
  input: { name: string; role: EmployeeRole },
): Promise<string> {
  const existing = await ctx.prisma.employee.findFirst({
    where: { tenant_id: ctx.tenantId, name: input.name },
    select: { id: true },
  });
  if (existing) return existing.id;
  const created = await ctx.prisma.employee.create({
    data: {
      tenant_id: ctx.tenantId,
      name: input.name,
      role: input.role,
      hired_on: new Date('2021-09-01T00:00:00.000Z'),
      annual_leave_minutes: 25 * 8 * 60,
    },
    select: { id: true },
  });
  return created.id;
}

async function ensureCustomer(
  ctx: UiAuditSeedContext,
  input: (typeof CUSTOMERS)[number],
): Promise<string> {
  const email = `uia-${input.key}@demo.auto.core.at`;
  const existing = await ctx.prisma.customer.findFirst({
    where: { tenant_id: ctx.tenantId, email },
    select: { id: true },
  });
  if (existing) return existing.id;
  const company = 'company' in input ? input.company : undefined;
  const created = await runAs(ctx, ctx.sites.main, () =>
    service(ctx, CustomerService).create({
      type: company ? CustomerType.COMPANY : CustomerType.PRIVATE,
      company_name: company,
      first_name: input.first_name,
      last_name: input.last_name,
      email,
      phone: '+43 660 1234567',
      address_street: input.street,
      address_zip: input.zip,
      address_city: input.city,
      address_country: 'AT',
    }),
  );
  return created.id;
}

async function ensureVehicle(
  ctx: UiAuditSeedContext,
  input: (typeof VEHICLES)[number],
  customerId: string,
): Promise<string> {
  const existing = await ctx.prisma.vehicle.findFirst({
    where: { tenant_id: ctx.tenantId, vin: input.vin },
    select: { id: true },
  });
  if (existing) return existing.id;
  const created = await runAs(ctx, ctx.sites.main, () =>
    service(ctx, VehicleService).create({
      make: input.make,
      model: input.model,
      year: input.year,
      vin: input.vin,
      plate: input.plate,
      customer_id: customerId,
    }),
  );
  if (!created) throw new Error(`Vehicle ${input.vin} was not created`);
  return created.id;
}
