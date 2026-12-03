/**
 * AUT-1146 Read-only Spike: KVA-Vorschlag aus ähnlichen Aufträgen.
 *
 * Strictly read-only prototype:
 * - Evaluates deterministic similarity on in-memory fixtures (no LLM, no writes).
 * - Optionally counts completed orders with LABOR lines for a single tenant
 *   using tenant-scoped COUNT queries only (no customer/order row dumps).
 * - Refuses DB execution when CI=true so it cannot run against prod from CI.
 */
import 'dotenv/config';
import { PrismaClient, WorkshopLineItemType, WorkshopOrderStatus } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { isDirectRun } from './is-direct-run.mjs';

const DEFAULT_WINDOW_DAYS = 365;
const DEFAULT_MIN_MATCHES = 5;
const COMPLETED_STATUSES: WorkshopOrderStatus[] = [
  WorkshopOrderStatus.COMPLETED,
  WorkshopOrderStatus.INVOICED,
];

export type FixturePreset = 'above-gate' | 'below-gate';

export type LaborLineSummary = {
  laborOperationId?: string | null;
  itemNo: string;
  quantity: number;
  unitPrice: number;
};

export type CompletedOrderSummary = {
  id: string;
  status: 'SCHEDULED' | 'INTAKE' | 'IN_PROGRESS' | 'COMPLETED' | 'INVOICED';
  createdAt: Date;
  vehicleMake: string;
  laborLines: LaborLineSummary[];
};

export type SimilarOrderQuery = {
  vehicleMake: string;
  laborOperationId?: string | null;
  itemNo?: string;
  asOf: Date;
  windowDays?: number;
  minMatches?: number;
};

export type SimilarOrderProposal = {
  sampleSize: number;
  medianQuantity: number;
  medianUnitPrice: number;
  minUnitPrice: number;
  maxUnitPrice: number;
};

export type SimilarOrderEvaluation = {
  completedOrdersWithLaborCount: number;
  matchCount: number;
  gateThreshold: number;
  gateStatus: 'MEETS_GATE' | 'BELOW_GATE';
  proposal: SimilarOrderProposal | null;
};

export type CompletedOrderCountStore = {
  workshopOrder: {
    count: (args: { where: Record<string, unknown> }) => Promise<number>;
  };
};

export type SpikeKvaCliArgs = {
  fixture?: FixturePreset;
  tenantId?: string;
};

function normalizeText(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase();
}

function getOperationBucketKey(input: {
  laborOperationId?: string | null;
  itemNo?: string | null;
}): string | null {
  const operationId = (input.laborOperationId ?? '').trim();
  if (operationId) {
    return `op:${operationId}`;
  }
  const normalizedItemNo = normalizeText(input.itemNo);
  if (normalizedItemNo) {
    return `item:${normalizedItemNo}`;
  }
  return null;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid];
  }
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

function lineMatchesQuery(
  line: LaborLineSummary,
  query: SimilarOrderQuery,
): boolean {
  const queryKey = getOperationBucketKey(query);
  if (!queryKey) {
    return false;
  }
  return getOperationBucketKey(line) === queryKey;
}

export function evaluateSimilarOrderMatches(
  orders: readonly CompletedOrderSummary[],
  query: SimilarOrderQuery,
): SimilarOrderEvaluation {
  const windowDays = query.windowDays ?? DEFAULT_WINDOW_DAYS;
  const gateThreshold = query.minMatches ?? DEFAULT_MIN_MATCHES;
  const windowStartMs =
    query.asOf.getTime() - windowDays * 24 * 60 * 60 * 1000;
  const targetMake = normalizeText(query.vehicleMake);

  let completedOrdersWithLaborCount = 0;
  const matchedLines: LaborLineSummary[] = [];

  for (const order of orders) {
    const isCompleted =
      order.status === 'COMPLETED' || order.status === 'INVOICED';
    if (!isCompleted || order.laborLines.length === 0) {
      continue;
    }

    completedOrdersWithLaborCount += 1;

    const createdMs = order.createdAt.getTime();
    if (createdMs < windowStartMs || createdMs > query.asOf.getTime()) {
      continue;
    }

    if (normalizeText(order.vehicleMake) !== targetMake) {
      continue;
    }

    const matchingLine = order.laborLines.find((line) =>
      lineMatchesQuery(line, query),
    );
    if (matchingLine) {
      matchedLines.push(matchingLine);
    }
  }

  const matchCount = matchedLines.length;
  if (matchCount < gateThreshold) {
    return {
      completedOrdersWithLaborCount,
      matchCount,
      gateThreshold,
      gateStatus: 'BELOW_GATE',
      proposal: null,
    };
  }

  const quantities = matchedLines.map((line) => line.quantity);
  const unitPrices = matchedLines.map((line) => line.unitPrice);

  return {
    completedOrdersWithLaborCount,
    matchCount,
    gateThreshold,
    gateStatus: 'MEETS_GATE',
    proposal: {
      sampleSize: matchCount,
      medianQuantity: median(quantities),
      medianUnitPrice: median(unitPrices),
      minUnitPrice: Math.min(...unitPrices),
      maxUnitPrice: Math.max(...unitPrices),
    },
  };
}

export function buildFixtureDataset(
  preset: FixturePreset,
  asOf: Date,
): CompletedOrderSummary[] {
  const matchCount = preset === 'above-gate' ? 10 : 3;
  const orders: CompletedOrderSummary[] = [];

  for (let i = 0; i < matchCount; i += 1) {
    orders.push({
      id: `fixture-match-${i + 1}`,
      status: i % 2 === 0 ? 'COMPLETED' : 'INVOICED',
      createdAt: new Date(asOf.getTime() - (i + 1) * 24 * 60 * 60 * 1000),
      vehicleMake: 'Volkswagen',
      laborLines: [
        {
          laborOperationId: 'op-oil-service',
          itemNo: 'AW-OIL-01',
          quantity: 1.5,
          unitPrice: 120,
        },
      ],
    });
  }

  // Non-matching completed order with different make to mirror mixed tenant data.
  orders.push({
    id: 'fixture-other-make-1',
    status: 'COMPLETED',
    createdAt: new Date(asOf.getTime() - 10 * 24 * 60 * 60 * 1000),
    vehicleMake: 'Audi',
    laborLines: [
      {
        laborOperationId: 'op-oil-service',
        itemNo: 'AW-OIL-01',
        quantity: 1.5,
        unitPrice: 130,
      },
    ],
  });

  return orders;
}

export async function countCompletedOrdersWithLaborFromStore(
  store: CompletedOrderCountStore,
  options: { tenantId: string },
): Promise<{
  totalCompletedOrders: number;
  completedOrdersWithLabor: number;
}> {
  const totalCompletedOrders = await store.workshopOrder.count({
    where: {
      tenant_id: options.tenantId,
      status: { in: COMPLETED_STATUSES },
    },
  });

  const completedOrdersWithLabor = await store.workshopOrder.count({
    where: {
      tenant_id: options.tenantId,
      status: { in: COMPLETED_STATUSES },
      tasks: {
        some: {
          line_items: {
            some: {
              type: WorkshopLineItemType.LABOR,
            },
          },
        },
      },
    },
  });

  return {
    totalCompletedOrders,
    completedOrdersWithLabor,
  };
}

export function assertDbSpikeAllowed(env: NodeJS.ProcessEnv): void {
  if (env.CI === 'true') {
    throw new Error('Refusing to run DB spike in CI.');
  }
}

export function parseSpikeKvaArgv(argv: string[]): SpikeKvaCliArgs {
  let fixture: FixturePreset | undefined;
  let tenantId: string | undefined;

  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith('--fixture=')) {
      const value = arg.slice('--fixture='.length);
      if (value === 'above-gate' || value === 'below-gate') {
        fixture = value;
      }
    } else if (arg === '--tenant-id' && argv[i + 1]) {
      tenantId = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--tenant-id=')) {
      tenantId = arg.slice('--tenant-id='.length);
    }
  }

  if (!tenantId && !fixture) {
    fixture = 'above-gate';
  }

  return { fixture, tenantId };
}

async function runCli(): Promise<void> {
  const args = parseSpikeKvaArgv(process.argv);

  if (args.tenantId) {
    assertDbSpikeAllowed(process.env);
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error('DATABASE_URL is required when --tenant-id is used.');
    }
    const pool = new Pool({ connectionString });
    const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
    try {
      const counts = await countCompletedOrdersWithLaborFromStore(prisma, {
        tenantId: args.tenantId,
      });
      console.log(JSON.stringify(counts, null, 2));
    } finally {
      await prisma.$disconnect();
      await pool.end();
    }
    return;
  }

  const preset = args.fixture ?? 'above-gate';
  const asOf = new Date();
  const orders = buildFixtureDataset(preset, asOf);
  const result = evaluateSimilarOrderMatches(orders, {
    vehicleMake: 'Volkswagen',
    laborOperationId: 'op-oil-service',
    itemNo: 'AW-OIL-01',
    asOf,
  });
  console.log(JSON.stringify({ preset, ...result }, null, 2));
}

if (
  isDirectRun({
    moduleUrl: import.meta.url,
    moduleFilename: undefined,
    argv1: process.argv[1],
  })
) {
  runCli().catch((err: unknown) => {
    console.error(err);
    process.exitCode = 1;
  });
}
