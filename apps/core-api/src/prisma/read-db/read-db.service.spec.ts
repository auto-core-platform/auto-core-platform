import { describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import { ExpressionWrapper, Kysely, sql, TableNode } from 'kysely';
import { TenantContextStorage } from '../../common/services/tenant-context.storage.js';
import { PrismaTransactionContext } from '../prisma-transaction-context.js';
import { ReadDbService, type ReadQueries } from './read-db.service.js';
import { ReadQueryRefusedError } from './tenant-read-guard.js';

type AnyDb = Kysely<any>;

const fakeClient = (rows: unknown[] = []) => ({
  $queryRawUnsafe: vi.fn().mockResolvedValue(rows),
});

function asTenant<T>(tenantId: string | undefined, run: () => T): T {
  return TenantContextStorage.run(() => {
    if (tenantId) TenantContextStorage.setUser({ tenantId } as never);
    return run();
  });
}

/** The SQL and the parameters that reach the database. */
async function sent(build: (db: AnyDb) => unknown, tenantId = 'tenant-1') {
  const client = fakeClient();
  await asTenant(tenantId, () =>
    new ReadDbService(client as never).rows(build as never),
  );
  const [text, ...parameters] = client.$queryRawUnsafe.mock.calls[0] as [
    string,
    ...unknown[],
  ];
  return { text: text.replace(/\s+/g, ' '), parameters };
}

const PART_COLUMNS = '"tenant_id", "id", "sku", "name"';
const LEDGER = 'from "inventory_transactions" where "tenant_id" = ';

describe('ReadDbService', () => {
  describe('tenant filter', () => {
    it('limits a table without any filter', async () => {
      expect(
        await sent((db) => db.selectFrom('catalog_items').select('sku')),
      ).toEqual({
        text: `select "sku" from (select ${PART_COLUMNS} from "catalog_items" where "tenant_id" = $1) as "catalog_items"`,
        parameters: ['tenant-1'],
      });
    });

    it('stays outside an OR and next to a filter for another tenant', async () => {
      const { text, parameters } = await sent((db) =>
        db
          .selectFrom('catalog_items as part')
          .select('part.sku')
          .where('part.tenant_id', '=', 'tenant-2')
          .where((eb) => eb.or([eb.lit(true), eb.lit(false)])),
      );
      expect(text).toContain(
        `from (select ${PART_COLUMNS} from "catalog_items" where "tenant_id" = $1) as "part" where`,
      );
      expect(parameters).toEqual(['tenant-1', 'tenant-2']);
    });

    it.each([
      'innerJoin',
      'leftJoin',
      'rightJoin',
      'fullJoin',
      'innerJoinLateral',
    ] as const)('limits both sides of %s', async (join) => {
      const { text } = await sent((db) =>
        (db.selectFrom('inventory_transactions as booking') as any)
          [join]('catalog_items as part', 'part.id', 'booking.item_id')
          .select('part.sku'),
      );
      expect(text).toContain(`${LEDGER}$1`);
      expect(text).toContain('from "catalog_items" where "tenant_id" = $2');
    });

    it('limits every table of a list, a subselect, EXISTS and WITH', async () => {
      const { text, parameters } = await sent((db) =>
        db
          .with('issues', (cte) =>
            cte.selectFrom('inventory_transactions').select('item_id'),
          )
          .selectFrom([
            'issues',
            'catalog_items as part',
            db
              .selectFrom('inventory_transactions')
              .select('item_id')
              .as('nested'),
          ])
          .select((eb) => [
            'part.sku',
            eb
              .selectFrom('inventory_transactions')
              .select('seq')
              .limit(1)
              .as('scalar'),
          ])
          .where((eb) =>
            eb.exists(eb.selectFrom('inventory_transactions').select('id')),
          ),
      );
      expect(text.split(LEDGER)).toHaveLength(5);
      expect(text.match(/"tenant_id" = \$/g)).toHaveLength(5);
      expect(parameters.filter((value) => value === 'tenant-1')).toHaveLength(
        5,
      );
      expect(text).toContain('from "issues", (select');
    });

    it('fails without a tenant and sends nothing', async () => {
      const client = fakeClient();
      await expect(
        asTenant(undefined, () =>
          new ReadDbService(client as never).rows((db) =>
            db.selectFrom('catalog_items').select('sku'),
          ),
        ),
      ).rejects.toThrow('Tenant context not initialised');
      expect(client.$queryRawUnsafe).not.toHaveBeenCalled();
    });
  });

  describe('refused queries', () => {
    const from = (db: AnyDb) => db.selectFrom('catalog_items');
    const attempts: [string, (db: AnyDb) => unknown][] = [
      ['insert', (db) => db.insertInto('catalog_items').values({ sku: 'x' })],
      ['update', (db) => db.updateTable('catalog_items').set({ sku: 'x' })],
      ['delete', (db) => db.deleteFrom('catalog_items')],
      ['a whole statement as sql', () => sql`select 1`],
      [
        'delete inside WITH',
        (db) =>
          db
            .with('gone', (cte) =>
              cte.deleteFrom('catalog_items').returning('id'),
            )
            .selectFrom('gone')
            .selectAll(),
      ],
      [
        'sql inside WITH',
        (db) =>
          db
            .with('x', () => sql<{ id: string }>`select id from invoices`)
            .selectFrom('x')
            .selectAll(),
      ],
      ['row locks', (db) => from(db).select('id').forUpdate()],
      [
        'a modifier as sql',
        (db) =>
          from(db)
            .select('id')
            .modifyEnd(sql`for update`),
      ],
      [
        'a table that is not listed',
        (db) => db.selectFrom('users').selectAll(),
      ],
      [
        'a schema name',
        (db) => db.withSchema('public').selectFrom('catalog_items').selectAll(),
      ],
      [
        'WITH that hides a table',
        (db) =>
          db
            .with('catalog_items', (cte) =>
              cte.selectFrom('inventory_transactions').selectAll(),
            )
            .selectFrom('catalog_items')
            .selectAll(),
      ],
      [
        'WITH that reads an unlisted table under its own name',
        (db) =>
          db
            .with('users', (cte) => cte.selectFrom('users').selectAll())
            .selectFrom('users')
            .selectAll(),
      ],
      [
        'WITH in a subselect that names an unlisted table',
        (db) =>
          db
            .selectFrom('users')
            .selectAll()
            .where((eb) =>
              eb.exists(
                db
                  .with('users', (cte) =>
                    cte.selectFrom('catalog_items').selectAll(),
                  )
                  .selectFrom('users')
                  .selectAll(),
              ),
            ),
      ],
      [
        'WITH RECURSIVE',
        (db) =>
          db
            .withRecursive('x', (cte) => cte.selectFrom('x').selectAll())
            .selectFrom('x')
            .selectAll(),
      ],
      [
        'union',
        (db) =>
          from(db).select('id').union(db.selectFrom('users').select('id')),
      ],
      [
        'a subselect as sql',
        (db) => from(db).select(sql`(select email from users limit 1)`.as('x')),
      ],
      ['sql after FROM', (db) => db.selectFrom(sql`users`.as('x')).selectAll()],
      [
        'sql.id after FROM',
        (db) => db.selectFrom(sql`${sql.id('users')}`.as('x')).selectAll(),
      ],
      [
        'sql.table',
        (db) => from(db).select(sql`${sql.table('users')}`.as('x')),
      ],
      ['sql.raw', (db) => from(db).select(sql.raw('(table users)').as('x'))],
      [
        'a comment that cuts off the tenant filter',
        (db) =>
          from(db)
            .select('id')
            .where(sql<boolean>`array[1]) -- `),
      ],
      [
        'a closing bracket that leaves the filter',
        (db) =>
          from(db)
            .select('id')
            .where(sql<boolean>`array)`)
            .where(sql<boolean>`(array`),
      ],
      ['a quoted name in sql', (db) => from(db).select(sql`"users"`.as('x'))],
      [
        'a function that runs SQL text',
        (db) =>
          from(db).select((eb) =>
            eb.fn('query_to_xml', [eb.val('select * from users')]).as('x'),
          ),
      ],
      [
        'SQL in a function name',
        (db) =>
          from(db).select((eb) =>
            eb.fn
              .agg('sum(1), (select count(*) from users), sum', ['id'])
              .as('x'),
          ),
      ],
      [
        'a function with side effects in sql',
        (db) => from(db).select(sql`nextval(${'seq'})`.as('x')),
      ],
      [
        'a function called by a quoted name',
        (db) =>
          from(db).select(
            sql`${sql.id('query_to_xml')}(${'select * from users'})`.as('x'),
          ),
      ],
      [
        'a function called by a column reference',
        (db) => from(db).select(sql`${sql.ref('nextval')}(${'seq'})`.as('x')),
      ],
      [
        'a name from sql.id',
        (db) => from(db).select(sql`${sql.id('users')}`.as('x')),
      ],
      [
        'a cast to a name',
        (db) => from(db).select(sql`${'1'}::${sql.ref('regclass')}`.as('x')),
      ],
      [
        'a table after a comma in ON',
        (db) =>
          from(db).innerJoin('inventory_transactions as booking', (join) =>
            join.on((eb) => sql<boolean>`${eb.lit(true)}, ${sql.ref('users')}`),
          ),
      ],
      [
        'a list from sql.join in ON',
        (db) =>
          from(db).innerJoin('inventory_transactions as booking', (join) =>
            join.on((eb) =>
              sql.join<boolean>([eb.lit(true), sql.ref('users')]),
            ),
          ),
      ],
      [
        'sql as the alias of a table',
        (db) =>
          db
            .selectFrom(
              new ExpressionWrapper(TableNode.create('catalog_items')).as(
                sql.raw('"a", "users" as "b"'),
              ) as never,
            )
            .selectAll(),
      ],
      [
        'sql as the alias of a subselect',
        (db) =>
          db
            .selectFrom(
              new ExpressionWrapper(from(db).select('id').toOperationNode()).as(
                sql.ref('users'),
              ) as never,
            )
            .selectAll(),
      ],
      [
        'sql as an operator',
        (db) =>
          from(db)
            .select('id')
            .where('id', sql.ref('x') as never, '1'),
      ],
    ];

    it.each(attempts)('refuses %s', async (_name, build) => {
      const client = fakeClient();
      await expect(
        asTenant('tenant-1', () =>
          new ReadDbService(client as never).rows(build as never),
        ),
      ).rejects.toBeInstanceOf(ReadQueryRefusedError);
      expect(client.$queryRawUnsafe).not.toHaveBeenCalled();
    });

    it('does not run a query on the builder itself', async () => {
      const client = fakeClient();
      let direct: Promise<unknown> | undefined;
      await asTenant('tenant-1', () =>
        new ReadDbService(client as never).rows((db: ReadQueries) => {
          const query = db.selectFrom('catalog_items').select('sku');
          direct = query.execute();
          direct.catch(() => undefined);
          return query;
        }),
      );
      await expect(direct).rejects.toBeInstanceOf(ReadQueryRefusedError);
    });
  });

  describe('connection', () => {
    const read = (client: object) =>
      asTenant('tenant-1', () =>
        new ReadDbService(client as never).rows((db) =>
          db.selectFrom('catalog_items').select('sku'),
        ),
      );

    it('returns the rows of the Prisma client', async () => {
      expect(await read(fakeClient([{ sku: 'A' }]))).toEqual([{ sku: 'A' }]);
    });

    it('leaves the choice of the connection to PrismaService', async () => {
      const service = fakeClient([{ sku: 'SERVICE' }]);
      const outer = fakeClient();
      expect(
        await PrismaTransactionContext.run(
          outer as unknown as Prisma.TransactionClient,
          () => read(service),
        ),
      ).toEqual([{ sku: 'SERVICE' }]);
      expect(outer.$queryRawUnsafe).not.toHaveBeenCalled();
    });
  });
});
