import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';

type Row = Record<string, unknown> & { id: string };
type Where = Record<string, unknown>;

function matches(row: Row, where: Where = {}): boolean {
  return Object.entries(where).every(([key, expected]) => {
    const actual = row[key];
    if (
      expected &&
      typeof expected === 'object' &&
      !(expected instanceof Date)
    ) {
      const cond = expected as {
        not?: unknown;
        lt?: number;
        in?: unknown[];
        startsWith?: string;
      };
      if (cond.startsWith !== undefined)
        return String(actual).startsWith(cond.startsWith);
      if ('not' in cond) return actual !== cond.not;
      if ('lt' in cond) return (actual as number) < (cond.lt as number);
      if ('in' in cond) return (cond.in as unknown[]).includes(actual);
    }
    return actual === expected;
  });
}

function table(rows: Row[]) {
  return {
    rows,
    findFirst: jest.fn(
      async ({ where }: { where?: Where } = {}) =>
        rows.find((row) => matches(row, where)) ?? null,
    ),
    findMany: jest.fn(async ({ where }: { where?: Where } = {}) =>
      rows.filter((row) => matches(row, where)),
    ),
  };
}

export type FakeEntity = {
  id: string;
  name?: string;
  tenant_id?: string;
  timezone?: string;
};

/**
 * Stateful in-memory stand-in for the Prisma tables behind the per-legal-entity number series
 * and lock date (AUT-1651). Entities are ordered by creation, the first one is the primary entity.
 */
export function createFinanceFakeTx(options: {
  tenantId?: string;
  entities: FakeEntity[];
  /** site id -> legal entity id */
  sites?: Record<string, string>;
  tenantPrefix?: string;
  tenantLockDate?: Date | null;
  /** Invoice numbers the tenant has already issued. */
  invoiceNumbers?: string[];
  entityRows?: Array<{
    legal_entity_id: string;
    invoice_prefix: string;
    next_invoice_number?: number;
    lock_date?: Date | null;
    closing_date?: Date | null;
  }>;
}) {
  const tenantId = options.tenantId ?? 'tenant-1';
  let seq = 0;
  const nextId = (prefix: string) => `${prefix}-${(seq += 1)}`;

  const entities = table(
    options.entities.map((entity) => ({
      tenant_id: tenantId,
      is_active: true,
      name: entity.id,
      ...entity,
    })),
  );
  const entitySettings = table(
    (options.entityRows ?? []).map((row) => ({
      id: nextId('les'),
      tenant_id: tenantId,
      next_invoice_number: 1,
      lock_date: null,
      closing_date: null,
      ...row,
    })),
  );
  const tenantSettings = table([
    {
      id: 'fs-1',
      tenant_id: tenantId,
      invoice_prefix: options.tenantPrefix ?? 'RE-{YYYY}-',
      next_invoice_number: 1,
      lock_date: options.tenantLockDate ?? null,
    },
  ]);
  const sequences = table([]);
  const creditNoteSequences = table([]);
  const invoices = table(
    (options.invoiceNumbers ?? []).map((invoice_number) => ({
      id: nextId('inv'),
      tenant_id: tenantId,
      invoice_number,
    })),
  );

  const tx = {
    $queryRaw: jest.fn(async () => [{ id: 'fs-1' }]),
    // AUT-4491: no register movements wait for a closing.
    cashMovement: { findFirst: jest.fn(async () => null) },
    legalEntity: {
      findFirst: jest.fn(
        async ({ where }: { where?: Where; orderBy?: unknown }) =>
          entities.rows.find((row) => matches(row, where)) ?? null,
      ),
      findFirstOrThrow: jest.fn(async ({ where }: { where?: Where }) =>
        entities.rows.find((row) => matches(row, where))!,
      ),
      findMany: jest.fn(
        async ({ where }: { where?: Where; orderBy?: unknown }) =>
          entities.rows
            .filter((row) => matches(row, where))
            .map(({ id, name }) => ({ id, name })),
      ),
    },
    site: {
      findFirst: jest.fn(async ({ where }: { where: { id: string } }) => {
        const legalEntityId = options.sites?.[where.id];
        const timezone = options.entities.find(
          (entity) => entity.id === legalEntityId,
        )?.timezone;
        return legalEntityId
          ? {
              legal_entity_id: legalEntityId,
              timezone: timezone ?? 'Europe/Vienna',
            }
          : null;
      }),
    },
    legalEntityFinanceSettings: {
      findFirst: entitySettings.findFirst,
      findMany: entitySettings.findMany,
      createMany: jest.fn(
        async ({ data }: { data: Array<Record<string, unknown>> }) => {
          for (const item of data) {
            const clash = entitySettings.rows.some(
              (row) =>
                row.legal_entity_id === item.legal_entity_id ||
                row.invoice_prefix === item.invoice_prefix ||
                row.delivery_note_prefix === item.delivery_note_prefix,
            );
            if (!clash) {
              entitySettings.rows.push({ id: nextId('les'), ...item });
            }
          }
          return { count: data.length };
        },
      ),
      update: jest.fn(
        async ({ where, data }: { where: Where; data: Where }) => {
          const row = entitySettings.rows.find((r) => matches(r, where));
          if (!row) throw new Error('settings row missing');
          Object.assign(row, data);
          return row;
        },
      ),
    },
    financeSettings: {
      findFirst: tenantSettings.findFirst,
      upsert: jest.fn(async () => tenantSettings.rows[0]),
      update: jest.fn(async ({ data }: { data: Where }) => {
        Object.assign(tenantSettings.rows[0], data);
        return tenantSettings.rows[0];
      }),
      updateMany: jest.fn(async ({ data }: { data: Where }) => {
        Object.assign(tenantSettings.rows[0], data);
        return { count: 1 };
      }),
    },
    creditNoteSequence: { findFirst: creditNoteSequences.findFirst },
    creditNote: {
      findMany: jest.fn(async () => []),
    },
    invoice: {
      findMany: invoices.findMany,
      count: jest.fn(
        async ({ where }: { where: Where }) =>
          invoices.rows.filter((row) => matches(row, where)).length,
      ),
    },
    invoiceSequence: {
      findFirst: sequences.findFirst,
      create: jest.fn(async ({ data }: { data: Where }) => {
        sequences.rows.push({ id: nextId('seq'), ...data });
        return data;
      }),
      upsert: jest.fn(
        async ({
          where,
          create,
        }: {
          where: {
            tenant_id_legal_entity_id_year: {
              tenant_id: string;
              legal_entity_id: string;
              year: number;
            };
          };
          create: Where;
        }) => {
          const row = sequences.rows.find((r) =>
            matches(r, where.tenant_id_legal_entity_id_year),
          );
          if (row) {
            row.current = (row.current as number) + 1;
            return row;
          }
          const created = { id: nextId('seq'), ...create } as Row;
          sequences.rows.push(created);
          return created;
        },
      ),
      updateMany: jest.fn(
        async ({
          where,
          data,
        }: {
          where: Where;
          data: { current: number | { increment: number } };
        }) => {
          const hits = sequences.rows.filter((r) => matches(r, where));
          for (const row of hits) {
            row.current =
              typeof data.current === 'number'
                ? data.current
                : (row.current as number) + data.current.increment;
          }
          return { count: hits.length };
        },
      ),
    },
    // AUT-4520: the settings response carries the tenant's payment mode for new customers.
    tenant: {
      findUniqueOrThrow: jest.fn(async () => ({
        default_customer_payment_mode: 'ON_ACCOUNT',
      })),
      update: jest.fn(async () => ({})),
    },
  };

  const prisma = {
    ...tx,
    $transaction: jest.fn(async (fn: (client: typeof tx) => Promise<unknown>) =>
      fn(tx),
    ),
  };

  return {
    tx: tx as unknown as Prisma.TransactionClient,
    prisma: prisma as unknown as PrismaService,
    mocks: tx,
    entityRows: entitySettings.rows,
    tenantRow: tenantSettings.rows[0],
    sequenceRows: sequences.rows,
    invoiceRows: invoices.rows,
  };
}

/** Row of a legal entity that has not locked anything and uses the default prefix. */
export const OPEN_ENTITY_SETTINGS = {
  id: 'les-1',
  legal_entity_id: 'le-1',
  invoice_prefix: 'RE-{YYYY}-',
  credit_note_prefix: 'GS-{YYYY}-',
  next_invoice_number: 1,
  lock_date: null,
};

/** Seller without any e-invoicing record: the issuance gate lets the document through. */
export const UNRESTRICTED_SELLER = {
  id: 'le-1',
  country_iso: 'AT',
  eInvoiceSetting: null,
  eInvoiceApprovals: [],
  eInvoiceRecipients: [],
};

/** Table mocks `generateInvoiceNumber` needs on a hand-written transaction client mock. */
export function invoiceNumberTableMocks() {
  return {
    legalEntity: {
      findFirst: jest.fn().mockResolvedValue(UNRESTRICTED_SELLER),
    },
    legalEntityFinanceSettings: {
      findFirst: jest.fn().mockResolvedValue(OPEN_ENTITY_SETTINGS),
      update: jest.fn().mockResolvedValue(OPEN_ENTITY_SETTINGS),
    },
  };
}
