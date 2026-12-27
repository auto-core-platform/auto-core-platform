import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  cleanDb,
  seedTenantFoundation,
  seedFinance,
  seedBrands,
  seedVendors,
  seedInventory,
  seedLabor,
  seedCustomersAndVehicles,
  seedDemoSiteAccess,
  seedDemoUsers,
  seedDemoWorkshopAccountingProfile,
  seedDemoWorkshopDocumentBranding,
  seedVehicleStockAgeDemo,
  seedDemoGewaehrleistungSales,
  seedDemoVehicleTradeInExample,
  seedPickerlInspectionTemplate,
  seedAnnahmeCheckInspectionTemplate,
} from '../src/prisma/fixtures/index.js';
import { assertLocalSeedTarget } from '../src/prisma/fixtures/destructive-seed-guard.js';

// This seed starts by wiping every tenant (AUT-4264): refuse anything but a local database.
assertLocalSeedTarget('Demo seed (wipes all tenants)', process.env.NODE_ENV, {
  DATABASE_URL: process.env.DATABASE_URL,
  DATABASE_URL_POOLED: process.env.DATABASE_URL_POOLED,
});

const connectionString = process.env.DATABASE_URL;
const pool = new Pool({ connectionString });
const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });

async function main() {
  await cleanDb(prisma);

  const foundation = await seedTenantFoundation(prisma);
  const finance = await seedFinance(prisma, foundation.defaultTenant.id);
  await seedPickerlInspectionTemplate(prisma, foundation.defaultTenant.id);
  await seedAnnahmeCheckInspectionTemplate(prisma, foundation.defaultTenant.id);
  await seedDemoWorkshopAccountingProfile(
    prisma,
    foundation.defaultTenant.id,
    foundation.defaultLegalEntity.id,
    finance.revenueGroups,
  );
  await seedDemoWorkshopDocumentBranding(
    prisma,
    foundation.defaultTenant.id,
    foundation.defaultLegalEntity.id,
  );
  const brands = await seedBrands(prisma, foundation.defaultTenant.id);
  const inventory = await seedInventory(prisma, foundation, finance, brands.allBrands);
  const labor = await seedLabor(prisma, foundation.defaultTenant.id);
  const vendors = await seedVendors(prisma, foundation.defaultTenant.id, brands.allBrands);
  const customers = await seedCustomersAndVehicles(prisma, foundation.defaultTenant.id);
  await seedDemoUsers(prisma, foundation);
  await seedDemoSiteAccess(prisma, foundation);
  await seedVehicleStockAgeDemo(prisma, foundation, inventory.showroom);
  await seedDemoGewaehrleistungSales(
    prisma,
    foundation,
    inventory.showroom,
    vendors[0],
  );
  await seedDemoVehicleTradeInExample(
    prisma,
    foundation,
    inventory.showroom,
    vendors[0],
  );

  console.log('Seed completed successfully!');
  console.log('✓ All inventory movements recorded as transactions');
  console.log('✓ Stock cache updated accordingly');
  console.log('✓ Revenue groups and default finance settings created');
  console.log('✓ Brands (Dual/Pure) created and linked to items');
  console.log(`✓ ${labor.categoryRecords.length} labor categories created/updated`);
  console.log(`✓ Labor operations seeded and categorized in batch`);
  console.log(`✓ ${vendors.length} vendors created (one per brand)`);
  console.log(`✓ ${customers.customers.length} customers and their vehicles created`);
  console.log('✓ 3 synthetic vehicle sales with Gewährleistung snapshots created');
}

main()
  .catch((e) => {
    console.error('SEED_FAILURE_START');
    console.error(e);
    if (e.code) console.error('Error Code:', e.code);
    if (e.meta) console.error('Error Meta:', JSON.stringify(e.meta));
    console.error('SEED_FAILURE_END');
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
    await pool.end();
  });
