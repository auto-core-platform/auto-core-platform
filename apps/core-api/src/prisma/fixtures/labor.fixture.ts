import type { LaborCategory } from '@prisma/client';
import type { LaborContext, SeedPrismaClient } from './types.js';

export const LABOR_CATEGORIES_TO_SEED = [
  {
    name: 'Motor',
    description: 'Motor- und Verbrennungssystem-Arbeiten',
    sort_order: 1,
    default_hourly_rate: 95.0,
  },
  {
    name: 'Bremsen',
    description: 'Prüfung und Austausch am Bremssystem',
    sort_order: 2,
    default_hourly_rate: 95.0,
  },
  {
    name: 'Elektrik',
    description: 'Diagnose und Reparatur der Elektrik',
    sort_order: 3,
    default_hourly_rate: 95.0,
  },
  {
    name: 'Fahrwerk',
    description: 'Fahrwerk, Lenkung und Karosserie-Arbeiten',
    sort_order: 4,
    default_hourly_rate: 95.0,
  },
  {
    name: 'Getriebe',
    description: 'Getriebe, Kupplung und Antriebsstrang',
    sort_order: 5,
    default_hourly_rate: 95.0,
  },
  {
    name: 'Service',
    description: 'Routinewartung und Inspektion',
    sort_order: 6,
    default_hourly_rate: 95.0,
  },
];

/** Former English seed names; renamed in place so seeded tenants keep their category ids. */
const LEGACY_CATEGORY_NAMES: Record<string, string> = {
  Motor: 'Engine',
  Bremsen: 'Brakes',
  Elektrik: 'Electrical',
  Fahrwerk: 'Suspension',
  Getriebe: 'Transmission',
  Service: 'General Service',
};

export const LABOR_OPERATION_DEFS = [
  // Engine
  {
    code: 'ENG-001',
    description: 'Ölwechsel inkl. Ölfilter',
    standard_aw: 0.5,
    hourly_rate: 95.0,
  },
  {
    code: 'ENG-002',
    description: 'Zahnriemen wechseln',
    standard_aw: 4.0,
    hourly_rate: 95.0,
  },
  {
    code: 'ENG-003',
    description: 'Motordiagnose (Fehlerspeicher auslesen)',
    standard_aw: 0.5,
    hourly_rate: 95.0,
  },
  {
    code: 'ENG-004',
    description: 'Ventildeckeldichtung wechseln',
    standard_aw: 2.0,
    hourly_rate: 95.0,
  },
  // Brakes
  {
    code: 'BRK-001',
    description: 'Bremsbeläge vorne wechseln',
    standard_aw: 1.0,
    hourly_rate: 95.0,
  },
  {
    code: 'BRK-002',
    description: 'Bremsbeläge hinten wechseln',
    standard_aw: 1.0,
    hourly_rate: 95.0,
  },
  {
    code: 'BRK-003',
    description: 'Bremsscheiben wechseln (Vorderachse)',
    standard_aw: 1.5,
    hourly_rate: 95.0,
  },
  {
    code: 'BRK-004',
    description: 'Bremsflüssigkeit wechseln',
    standard_aw: 0.5,
    hourly_rate: 95.0,
  },
  // Electrical
  {
    code: 'ELEC-001',
    description: 'Batterie wechseln und anlernen',
    standard_aw: 0.5,
    hourly_rate: 95.0,
  },
  {
    code: 'ELEC-002',
    description: 'Lichtmaschine wechseln',
    standard_aw: 2.5,
    hourly_rate: 95.0,
  },
  {
    code: 'ELEC-003',
    description: 'Anlasser wechseln',
    standard_aw: 2.0,
    hourly_rate: 95.0,
  },
  {
    code: 'ELEC-004',
    description: 'Elektrik-Diagnose',
    standard_aw: 1.0,
    hourly_rate: 95.0,
  },
  // Suspension
  {
    code: 'SUS-001',
    description: 'Stoßdämpfer vorne wechseln (pro Seite)',
    standard_aw: 1.5,
    hourly_rate: 95.0,
  },
  {
    code: 'SUS-002',
    description: 'Stoßdämpfer hinten wechseln (pro Seite)',
    standard_aw: 1.5,
    hourly_rate: 95.0,
  },
  {
    code: 'SUS-003',
    description: 'Achsvermessung',
    standard_aw: 1.0,
    hourly_rate: 95.0,
  },
  {
    code: 'SUS-004',
    description: 'Querlenker vorne wechseln',
    standard_aw: 2.0,
    hourly_rate: 95.0,
  },
  // Transmission
  {
    code: 'TRANS-001',
    description: 'Getriebeölwechsel (Schaltgetriebe)',
    standard_aw: 0.5,
    hourly_rate: 95.0,
  },
  {
    code: 'TRANS-002',
    description: 'Kupplungssatz wechseln',
    standard_aw: 5.0,
    hourly_rate: 95.0,
  },
  {
    code: 'TRANS-003',
    description: 'Getriebe-Fehlerdiagnose',
    standard_aw: 1.0,
    hourly_rate: 95.0,
  },
  {
    code: 'TRANS-004',
    description: 'Automatikgetriebe-Ölservice',
    standard_aw: 1.0,
    hourly_rate: 95.0,
  },
  // General Service
  {
    code: 'GEN-001',
    description: 'Jahresservice klein (Öl, Filter, Kontrolle)',
    standard_aw: 1.0,
    hourly_rate: 95.0,
  },
  {
    code: 'GEN-002',
    description: 'Jahresservice groß (Inspektion)',
    standard_aw: 2.5,
    hourly_rate: 95.0,
  },
  {
    code: 'GEN-003',
    description: 'Vorbereitung §57a / Pickerl',
    standard_aw: 1.5,
    hourly_rate: 95.0,
  },
  {
    code: 'GEN-004',
    description: 'Innenraum- und Luftfilter wechseln',
    standard_aw: 0.5,
    hourly_rate: 95.0,
  },
  {
    code: 'GEN-005',
    description: 'Radwechsel (Sommer/Winter)',
    standard_aw: 0.8,
    hourly_rate: 95.0,
  },
];

/** Resolve category_id from an operation code prefix, or null if no match. */
export function resolveCategoryId(
  code: string,
  categoryByPrefix: Record<string, string>,
): string | null {
  for (const prefix of Object.keys(categoryByPrefix)) {
    if (code.startsWith(`${prefix}-`)) {
      return categoryByPrefix[prefix];
    }
  }
  return null;
}

export async function seedLabor(
  prisma: SeedPrismaClient,
  tenantId: string,
): Promise<LaborContext> {
  console.log('Seeding Labor Categories and Operations...');

  for (const cat of LABOR_CATEGORIES_TO_SEED) {
    const legacyName = LEGACY_CATEGORY_NAMES[cat.name];
    const hasGerman = await prisma.laborCategory.findFirst({
      where: { tenant_id: tenantId, name: cat.name },
      select: { id: true },
    });
    if (legacyName && !hasGerman) {
      await prisma.laborCategory.updateMany({
        where: { tenant_id: tenantId, name: legacyName },
        data: { name: cat.name },
      });
    }
  }

  const categoryRecords: LaborCategory[] = await Promise.all(
    LABOR_CATEGORIES_TO_SEED.map((cat) =>
      prisma.laborCategory.upsert({
        where: { tenant_id_name: { tenant_id: tenantId, name: cat.name } },
        update: {
          description: cat.description,
          sort_order: cat.sort_order,
          default_hourly_rate: cat.default_hourly_rate,
        },
        create: { tenant_id: tenantId, ...cat },
      }),
    ),
  );

  const [
    catEngine,
    catBrakes,
    catElectrical,
    catSuspension,
    catTransmission,
    catGeneral,
  ] = categoryRecords;

  const categoryByPrefix: Record<string, string> = {
    ENG: catEngine.id,
    BRK: catBrakes.id,
    ELEC: catElectrical.id,
    SUS: catSuspension.id,
    TRANS: catTransmission.id,
    GEN: catGeneral.id,
  };

  await Promise.all(
    LABOR_OPERATION_DEFS.map((op) =>
      prisma.laborOperation.upsert({
        where: { tenant_id_code: { tenant_id: tenantId, code: op.code } },
        update: {
          description: op.description,
          standard_aw: op.standard_aw,
          hourly_rate: op.hourly_rate,
          category_id: resolveCategoryId(op.code, categoryByPrefix),
        },
        create: {
          tenant_id: tenantId,
          code: op.code,
          description: op.description,
          standard_aw: op.standard_aw,
          hourly_rate: op.hourly_rate,
          category_id: resolveCategoryId(op.code, categoryByPrefix),
        },
      }),
    ),
  );

  console.log(
    'Categorizing any existing uncategorized LaborOperation records in batch...',
  );
  let categorizedCount = 0;
  for (const [prefix, catId] of Object.entries(categoryByPrefix)) {
    const result = await prisma.laborOperation.updateMany({
      where: {
        tenant_id: tenantId,
        category_id: null,
        code: { startsWith: `${prefix}-` },
      },
      data: {
        category_id: catId,
      },
    });
    categorizedCount += result.count;
  }

  console.log('Seeding specific LaborFitments (for testing)...');
  const [opOilChange, opBrakePad] = await Promise.all([
    prisma.laborOperation.findFirst({
      where: { code: 'ENG-001', tenant_id: tenantId },
    }),
    prisma.laborOperation.findFirst({
      where: { code: 'BRK-001', tenant_id: tenantId },
    }),
  ]);

  async function ensureLaborFitment(data: {
    tenant_id: string;
    labor_operation_id: string;
    make: string;
    model: string;
    year_from: number;
    year_to: number;
  }) {
    const existing = await prisma.laborFitment.findFirst({
      where: {
        tenant_id: data.tenant_id,
        labor_operation_id: data.labor_operation_id,
        make: data.make,
        model: data.model,
        year_from: data.year_from,
        year_to: data.year_to,
      },
      select: { id: true },
    });
    if (!existing) {
      await prisma.laborFitment.create({ data });
    }
  }

  if (opOilChange) {
    await ensureLaborFitment({
      tenant_id: tenantId,
      labor_operation_id: opOilChange.id,
      make: 'Volkswagen',
      model: 'Golf VII',
      year_from: 2012,
      year_to: 2020,
    });
  }

  if (opBrakePad) {
    await ensureLaborFitment({
      tenant_id: tenantId,
      labor_operation_id: opBrakePad.id,
      make: 'Audi',
      model: 'A4 B9',
      year_from: 2015,
      year_to: 2023,
    });
  }

  return {
    categoryRecords,
    categorizedCount,
  };
}
