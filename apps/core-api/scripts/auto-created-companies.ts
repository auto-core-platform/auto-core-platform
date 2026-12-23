/**
 * AUT-4345: find and remove companies that a read request created by mistake
 * (an Austrian company named like the tenant, with the single site MAIN and no
 * company data, next to another company).
 *
 * Default lists the candidates with whatever blocks their removal; nothing is
 * written. Only the company named with --remove is deleted, and only if nothing
 * blocks it.
 *
 * Usage (from repository root):
 *   npm run companies:auto-created --workspace=core-api
 *   npm run companies:auto-created --workspace=core-api -- --remove=<legalEntityId>
 */
import 'dotenv/config';
import { resolve } from 'node:path';
import { Prisma, PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  countParkedVehicles,
  deleteSitePrerequisites,
} from '../src/site/site.helpers.js';

/** Rows the automatic creation (or merely opening a settings page) leaves behind. */
const REMOVED_WITH_COMPANY = [
  'sites',
  'workshop_opening_hours',
  'workshop_holidays',
  'storage_locations',
  'legal_entity_accounting_profiles',
  'legal_entity_finance_settings',
];
const AUTO_LOCATION_CODES = ['TRANSIT', 'LOT'];

export type AutoCreatedCompany = {
  tenantId: string;
  legalEntityId: string;
  siteId: string;
  createdAt: Date;
  /** Data that refers to the company or site; non-empty means it is not removed. */
  blockers: string[];
};

type Db = PrismaClient | Prisma.TransactionClient;

async function countReferences(
  db: Db,
  column: 'site_id' | 'legal_entity_id',
  id: string,
): Promise<string[]> {
  const tables = await db.$queryRaw<{ table_name: string }[]>`
    SELECT table_name::text FROM information_schema.columns
    WHERE table_schema = current_schema() AND column_name = ${column}
    ORDER BY table_name`;
  const found: string[] = [];
  for (const { table_name } of tables) {
    if (REMOVED_WITH_COMPANY.includes(table_name)) continue;
    const [{ total }] = await db.$queryRaw<{ total: number }[]>(
      Prisma.sql`SELECT COUNT(*)::int AS total FROM ${Prisma.raw(`"${table_name}"`)}
                 WHERE ${Prisma.raw(`"${column}"`)} = ${id}`,
    );
    if (total > 0) found.push(`${table_name}: ${total}`);
  }
  return found;
}

async function findBlockers(
  db: Db,
  tenantId: string,
  legalEntityId: string,
  siteId: string,
): Promise<string[]> {
  const otherLocations = await db.storageLocation.count({
    where: {
      tenant_id: tenantId,
      site_id: siteId,
      code: { notIn: AUTO_LOCATION_CODES },
    },
  });
  const parked = await countParkedVehicles(db, tenantId, siteId);
  return [
    ...(await countReferences(db, 'site_id', siteId)),
    ...(await countReferences(db, 'legal_entity_id', legalEntityId)),
    ...(otherLocations > 0 ? [`storage_locations: ${otherLocations}`] : []),
    ...(parked > 0 ? [`parked vehicles: ${parked}`] : []),
  ];
}

export async function findAutoCreatedCompanies(
  db: Db,
): Promise<AutoCreatedCompany[]> {
  const entities = await db.legalEntity.findMany({
    where: {
      country_iso: 'AT',
      address_street: null,
      tax_number: null,
      vat_id: null,
      iban: null,
    },
    include: {
      tenant: {
        select: { name: true, _count: { select: { legalEntities: true } } },
      },
      sites: { select: { id: true, code: true } },
    },
    orderBy: [{ tenant_id: 'asc' }, { createdAt: 'asc' }],
  });
  const candidates = entities.filter(
    (entity) =>
      entity.name === entity.tenant.name &&
      entity.tenant._count.legalEntities > 1 &&
      entity.sites.length === 1 &&
      entity.sites[0].code === 'MAIN',
  );
  const companies: AutoCreatedCompany[] = [];
  for (const entity of candidates) {
    const siteId = entity.sites[0].id;
    companies.push({
      tenantId: entity.tenant_id,
      legalEntityId: entity.id,
      siteId,
      createdAt: entity.createdAt,
      blockers: await findBlockers(db, entity.tenant_id, entity.id, siteId),
    });
  }
  return companies;
}

export async function removeAutoCreatedCompany(
  prisma: PrismaClient,
  legalEntityId: string,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const company = (await findAutoCreatedCompanies(tx)).find(
      (candidate) => candidate.legalEntityId === legalEntityId,
    );
    if (!company) {
      throw new Error(
        `${legalEntityId} is not an automatically created company.`,
      );
    }
    if (company.blockers.length > 0) {
      throw new Error(
        `${legalEntityId} is in use and was not removed (${company.blockers.join(', ')}).`,
      );
    }
    const { tenantId, siteId } = company;
    const ofCompany = { tenant_id: tenantId, legal_entity_id: legalEntityId };
    await tx.legalEntityAccountingProfile.deleteMany({ where: ofCompany });
    await tx.legalEntityFinanceSettings.deleteMany({ where: ofCompany });
    await tx.storageLocation.deleteMany({
      where: { tenant_id: tenantId, site_id: siteId, is_system: false },
    });
    await tx.user.updateMany({
      where: { active_site_id: siteId },
      data: { active_site_id: null },
    });
    await deleteSitePrerequisites(tx, tenantId, siteId, true);
    await tx.legalEntity.delete({ where: { id: legalEntityId } });
  });
}

export function parseRemoveArgument(argv: string[]): string | null {
  const flags = argv.slice(2);
  if (flags.length === 0) return null;
  const match = /^--remove=(\S+)$/.exec(flags[0]);
  if (flags.length > 1 || !match) {
    throw new Error(
      'Usage: companies:auto-created -- [--remove=<legalEntityId>]',
    );
  }
  return match[1];
}

async function runCli(): Promise<void> {
  const remove = parseRemoveArgument(process.argv);
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL environment variable is not set.');
  }
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
  });
  try {
    if (remove) {
      await removeAutoCreatedCompany(prisma, remove);
      console.log(`Removed ${remove}.`);
    } else {
      console.log(
        JSON.stringify(await findAutoCreatedCompanies(prisma), null, 2),
      );
    }
  } finally {
    await prisma.$disconnect();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  runCli().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
