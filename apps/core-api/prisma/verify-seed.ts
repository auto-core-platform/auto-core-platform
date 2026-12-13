import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import {
    DEMO_GEWAHRLEISTUNG_CASES,
    type DemoGewaehrleistungCase,
    DEMO_GEWAHRLEISTUNG_SALE_NUMBERS,
    demoGewaehrleistungDates,
} from '../src/prisma/fixtures/gewaehrleistung-demo.constants.js';
import { computeGewaehrleistung } from '../src/vehicle-stock/gewaehrleistung/compute-gewaehrleistung.js';
import { addIsoDays, viennaIsoDay } from '../src/vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';

const connectionString = process.env.DATABASE_URL;
const pool = new Pool({ connectionString });
const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });

function asIsoDate(value: Date | null): string | null {
    return value?.toISOString().slice(0, 10) ?? null;
}

async function verify() {
    console.log('--- Verification Started ---');

    // 1. Warehouses
    const locations = await prisma.storageLocation.findMany();
    console.log(`Warehouses found: ${locations.length} (Expected: 3)`);
    locations.forEach((l) => console.log(` - ${l.name}`));

    // 2. Catalog Items
    const itemCount = await prisma.catalogItem.count();
    console.log(`Total items found: ${itemCount} (Expected: 50)`);

    // 3. Supersession Chain
    const partA = await prisma.catalogItem.findUnique({
        where: { sku: '06J-115-403-C' },
    });
    const partB = await prisma.catalogItem.findUnique({
        where: { sku: '06J-115-403-Q' },
    });
    const partC = await prisma.catalogItem.findUnique({
        where: { sku: '06J-115-561-B' },
    });

    if (partA && partB && partC) {
        console.log(
            `Chain Link 1: ${partA.sku} -> ${partA.superseded_by_id === partB.id ? 'Correct (Part B)' : 'Incorrect'}`,
        );
        console.log(
            `Chain Link 2: ${partB.sku} -> ${partB.superseded_by_id === partC.id ? 'Correct (Part C)' : 'Incorrect'}`,
        );
    } else {
        console.log('Error: Could not find supersession parts');
    }

    // 4. Stock for Chain
    const stockA = await prisma.inventoryStock.findFirst({
        where: { catalog_item_id: partA?.id },
    });
    const stockB = await prisma.inventoryStock.findFirst({
        where: { catalog_item_id: partB?.id },
    });
    const stockC = await prisma.inventoryStock.findFirst({
        where: { catalog_item_id: partC?.id },
    });

    console.log(`Stock for A: ${stockA ? 'Exists (Incorrect)' : 'None (Correct)'}`);
    console.log(`Stock for B: ${stockB ? 'Exists (Incorrect)' : 'None (Correct)'}`);
    console.log(
        `Stock for C: ${stockC ? `Found: ${stockC.quantity_on_hand.toString()} (Correct)` : 'None (Incorrect)'}`,
    );

    const stockVehicles = await prisma.vehicle.findMany({
        where: {
            inventory_role: { in: ['USED', 'NEW', 'DEMO'] },
            stock_status: { not: null },
        },
        select: {
            purchases: {
                where: { status: 'RECEIVED' },
                select: { received_at: true },
            },
            ledger_entries: {
                where: { entry_type: 'PURCHASE' },
                orderBy: { posting_date: 'asc' },
                take: 1,
                select: { posting_date: true },
            },
        },
    });
    const ageBuckets = new Set<string>();
    const today = new Date();
    const utcToday = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
    for (const vehicle of stockVehicles) {
        const stockIn =
            vehicle.purchases.find((purchase) => purchase.received_at)?.received_at ??
            vehicle.ledger_entries[0]?.posting_date;
        if (!stockIn) continue;
        const utcStockIn = Date.UTC(stockIn.getUTCFullYear(), stockIn.getUTCMonth(), stockIn.getUTCDate());
        const days = Math.floor((utcToday - utcStockIn) / 86_400_000);
        ageBuckets.add(
            days <= 30 ? '0_30' : days <= 60 ? '31_60' : days <= 90 ? '61_90' : days <= 180 ? '91_180' : 'over_180',
        );
    }
    const expectedAgeBuckets = ['0_30', '31_60', '61_90', '91_180', 'over_180'];
    const missingAgeBuckets = expectedAgeBuckets.filter((bucket) => !ageBuckets.has(bucket));
    if (missingAgeBuckets.length > 0) {
        throw new Error(`Vehicle stock demo is missing age buckets: ${missingAgeBuckets.join(', ')}`);
    }
    console.log(`Vehicle stock age buckets verified: ${expectedAgeBuckets.join(', ')}`);

    await verifyGewaehrleistungDemo();

    await verifyDefaultWorkshopBranding();

    console.log('--- Verification Finished ---');
}

function loadGewaehrleistungSales() {
    return prisma.vehicleSale.findMany({
        where: {
            tenant: { is: { slug: 'default-workshop' } },
            sale_number: { in: [...DEMO_GEWAHRLEISTUNG_SALE_NUMBERS] },
        },
        include: {
            site: { select: { code: true } },
            vehicle: {
                select: {
                    inventory_role: true,
                    stock_status: true,
                    ledger_entries: {
                        select: { entry_type: true, amount: true, vehicle_sale_id: true },
                    },
                },
            },
            customer: {
                select: {
                    type: true,
                    email: true,
                    phone: true,
                    address_street: true,
                    address_zip: true,
                    address_city: true,
                    address_country: true,
                },
            },
            invoice: {
                select: {
                    status: true,
                    tax_mode: true,
                    vehicle_sale_id: true,
                    items: { select: { id: true } },
                },
            },
        },
    });
}

type GewaehrleistungSaleRow = Awaited<ReturnType<typeof loadGewaehrleistungSales>>[number];

function expectedGewaehrleistungFacts(today: string, demoCase: DemoGewaehrleistungCase) {
    const dates = demoGewaehrleistungDates(today, demoCase);
    const consumer = demoCase.endsInDays !== null;
    const snapshot = computeGewaehrleistung({
        contractConcludedAt: dates.contractConcludedAt,
        handedOverAt: dates.handedOverAt,
        buyerIsConsumer: consumer,
        shortenedNegotiated: demoCase.shortened,
        firstRegistrationDate: dates.firstRegistrationDate,
    });
    return {
        contract: asIsoDate(dates.contractConcludedAt),
        handover: asIsoDate(dates.handedOverAt),
        consumer,
        shortened: demoCase.shortened,
        baseEnd: asIsoDate(snapshot.baseEndsOn),
        presumptionEnd: asIsoDate(snapshot.presumptionEndsOn),
        ruleVersion: snapshot.ruleVersion,
        customerType: consumer ? 'PRIVATE' : 'COMPANY',
        customerEmail: demoCase.email,
        status: demoCase.cancelled ? 'CANCELLED' : 'INVOICED',
        siteCode: demoCase.site === 'grz' ? 'GRZ' : 'MAIN',
    };
}

function actualGewaehrleistungFacts(sale: GewaehrleistungSaleRow) {
    return {
        contract: asIsoDate(sale.contract_concluded_at),
        handover: asIsoDate(sale.handed_over_at),
        consumer: sale.buyer_is_consumer,
        shortened: sale.gewaehrleistung_shortened_negotiated,
        baseEnd: asIsoDate(sale.gewaehrleistung_ends_on),
        presumptionEnd: asIsoDate(sale.presumption_ends_on),
        ruleVersion: sale.gewaehrleistung_rule_version,
        customerType: sale.customer.type,
        customerEmail: sale.customer.email,
        status: sale.status,
        siteCode: sale.site?.code,
    };
}

function invoiceMatches(sale: GewaehrleistungSaleRow): boolean {
    const invoice = sale.invoice;
    if (!invoice) return false;
    return [
        invoice.status === 'FINALIZED',
        invoice.tax_mode === 'MARGIN_SCHEME',
        invoice.vehicle_sale_id === sale.id,
        invoice.items.length === 1,
    ].every(Boolean);
}

function ledgerMatches(sale: GewaehrleistungSaleRow): boolean {
    const entries = sale.vehicle.ledger_entries;
    return [
        entries.some((entry) => entry.entry_type === 'PURCHASE' && entry.amount.gt(0)),
        entries.some((entry) => entry.entry_type === 'SALE' && entry.amount.lt(0) && entry.vehicle_sale_id === sale.id),
    ].every(Boolean);
}

function hasInvoicedSaleRecords(sale: GewaehrleistungSaleRow): boolean {
    const handedOver = sale.vehicle.inventory_role === 'CUSTOMER' && sale.vehicle.stock_status === null;
    return handedOver && invoiceMatches(sale) && ledgerMatches(sale);
}

function hasCompleteContact(customer: GewaehrleistungSaleRow['customer']): boolean {
    return [
        customer.phone,
        customer.address_street,
        customer.address_zip,
        customer.address_city,
        customer.address_country,
    ].every((value) => Boolean(value?.trim()));
}

function findGewaehrleistungCase(sale: GewaehrleistungSaleRow): DemoGewaehrleistungCase {
    const demoCase = DEMO_GEWAHRLEISTUNG_CASES.find((c) => c.saleNumber === sale.sale_number);
    if (!demoCase) {
        throw new Error(`Unexpected AUT-408 demo sale: ${sale.sale_number}`);
    }
    return demoCase;
}

function verifyGewaehrleistungSale(today: string, sale: GewaehrleistungSaleRow) {
    const demoCase = findGewaehrleistungCase(sale);
    const actual = actualGewaehrleistungFacts(sale);
    if (JSON.stringify(actual) !== JSON.stringify(expectedGewaehrleistungFacts(today, demoCase))) {
        throw new Error(`AUT-408 demo sale ${sale.sale_number} facts/snapshot mismatch: ${JSON.stringify(actual)}`);
    }
    const recordsOk = demoCase.cancelled ? !sale.invoice : hasInvoicedSaleRecords(sale);
    const distinct = actual.contract !== actual.handover && hasCompleteContact(sale.customer);
    if (!distinct || !recordsOk) {
        throw new Error(`AUT-408 demo sale ${sale.sale_number} is not a distinct sold-vehicle example`);
    }
}

/** AUT-1779: the due list needs cases in every window, one ending today and one that ended yesterday. */
function missingGewaehrleistungWindows(today: string, sales: GewaehrleistungSaleRow[]): string[] {
    const endDays = sales
        .filter((sale) => sale.status === 'INVOICED' && sale.buyer_is_consumer && sale.site?.code === 'MAIN')
        .map((sale) => asIsoDate(sale.gewaehrleistung_ends_on));
    const inWindow = (from: number, to: number) =>
        endDays.some((day) => day !== null && day >= addIsoDays(today, from) && day <= addIsoDays(today, to));
    const windows: Record<string, [number, number]> = {
        endsToday: [0, 0],
        endedYesterday: [-1, -1],
        within30: [0, 30],
        within31to60: [31, 60],
        within61to90: [61, 90],
    };
    return Object.entries(windows)
        .filter(([, [from, to]]) => !inWindow(from, to))
        .map(([name]) => name);
}

async function verifyGewaehrleistungDemo() {
    const sales = await loadGewaehrleistungSales();
    if (sales.length !== DEMO_GEWAHRLEISTUNG_SALE_NUMBERS.length) {
        throw new Error(
            `Expected ${DEMO_GEWAHRLEISTUNG_SALE_NUMBERS.length} AUT-408 demo sales, found ${sales.length}`,
        );
    }
    const today = viennaIsoDay(new Date());
    sales.forEach((sale) => verifyGewaehrleistungSale(today, sale));
    const missingWindows = missingGewaehrleistungWindows(today, sales);
    if (missingWindows.length > 0) {
        throw new Error(`Gewährleistung demo is missing cases: ${missingWindows.join(', ')}`);
    }
    console.log(
        'AUT-408 Gewährleistung demo sales verified: relative 30/60/90 day, today, yesterday, second site, cancelled, B2B',
    );
}

async function verifyDefaultWorkshopBranding() {
    const brandProfile = await prisma.documentBrandProfile.findFirst({
        where: {
            tenant: { is: { slug: 'default-workshop' } },
        },
        include: { activeLogoAsset: true },
    });
    const isConfirmed = Boolean(
        brandProfile &&
        brandProfile.active_revision >= 1 &&
        brandProfile.confirmed_at &&
        brandProfile.active_logo_asset_id &&
        brandProfile.activeLogoAsset?.state === 'READY',
    );
    if (!isConfirmed) {
        throw new Error('Default Workshop document branding profile is not confirmed with a READY logo asset');
    }
    console.log('Document branding profile verified: confirmed with READY demo logo');
}

verify()
    .catch(console.error)
    .finally(async () => {
        await prisma.$disconnect();
        await pool.end();
    });
