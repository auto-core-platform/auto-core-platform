import { Prisma, TransactionType } from '@prisma/client';
import { sql, type ExpressionBuilder } from 'kysely';
import type { PartMovementGroup } from '../inventory/part-last-movement.js';
import type { ReadQueries } from '../prisma/read-db/read-db.service.js';
import type { ReadTables } from '../prisma/read-db/read-db.types.js';

/**
 * Queries of the parts turnover report (ADR-0060). `ReadDbService` limits every table to the tenant; the site
 * filter is written here.
 */
export type LedgerScope = {
  siteId: string;
  /** End of the last report day: later bookings are ignored. */
  end: Date;
};

type Ledger = ExpressionBuilder<ReadTables, 'inventory_transactions'>;

const ZERO = new Prisma.Decimal(0);

const quantity = (eb: Ledger) => eb.fn.agg<Prisma.Decimal>('sum', ['quantity']);

/** Value at the cost of each booking; null when no booking has a cost. */
const value = (eb: Ledger) =>
  eb.fn.agg<Prisma.Decimal | null>('sum', [
    eb('quantity', '*', eb.ref('cost_basis')),
  ]);

/** Above zero: part of the stock has no known value. Null when every booking has a cost. */
const unvaluedQuantity = (eb: Ledger) =>
  eb.fn
    .agg<Prisma.Decimal | null>('sum', ['quantity'])
    .filterWhere('cost_basis', 'is', null);

function siteLedger(db: Pick<ReadQueries, 'selectFrom'>, scope: LedgerScope) {
  return db
    .selectFrom('inventory_transactions')
    .where('site_id', '=', scope.siteId)
    .where('createdAt', '<', scope.end);
}

/** A `timestamp` column holds UTC, so the values go in without a zone. */
function timestamps(values: Date[]) {
  const texts = values.map((instant) => instant.toISOString().slice(0, -1));
  return sql<Date[]>`${texts}::timestamp[]`;
}

/**
 * Stock value at the end of each report day, added up over all days, and whether stock without a value was there
 * on any day. Only bins with stock count. The starts of the site days come as values, so the time zone rule
 * stays in `localDateStartUtc`.
 */
export function dailyStockTotals(
  db: ReadQueries,
  scope: LedgerScope & { dayStarts: Date[] },
) {
  // Day 0 is the first report day and includes everything booked before it.
  const laterDayStarts = timestamps(scope.dayStarts.slice(1));
  return db
    .with('changes', (cte) =>
      siteLedger(cte, scope)
        .select((eb) => [
          'item_id',
          'location_id',
          eb
            .fn<number>('width_bucket', ['createdAt', laterDayStarts])
            .as('day'),
          quantity(eb).as('quantity'),
          value(eb).as('value'),
          unvaluedQuantity(eb).as('unvalued'),
        ])
        .groupBy(['item_id', 'location_id', 'day']),
    )
    .with('balances', (cte) =>
      cte.selectFrom('changes').select((eb) => {
        const running = (column: 'quantity' | 'value' | 'unvalued') =>
          eb.fn
            .agg<Prisma.Decimal | null>('sum', [column])
            .over((over) =>
              over.partitionBy(['item_id', 'location_id']).orderBy('day'),
            );
        const nextDay = eb.fn
          .agg<number>('lead', [
            'day',
            eb.lit(1),
            eb.lit(scope.dayStarts.length),
          ])
          .over((over) =>
            over.partitionBy(['item_id', 'location_id']).orderBy('day'),
          );
        return [
          running('quantity').as('quantity'),
          running('value').as('value'),
          running('unvalued').as('unvalued'),
          // The balance stays the same until the next booking of the bin.
          eb(nextDay, '-', eb.ref('day')).as('days'),
        ];
      }),
    )
    .selectFrom('balances')
    .where('quantity', '>', ZERO)
    .select((eb) => [
      eb.fn
        .agg<Prisma.Decimal | null>('sum', [
          sql`${eb.ref('value')} * ${eb.ref('days')}`,
        ])
        .as('value_days'),
      eb.fn
        .agg<boolean | null>('bool_or', [eb('unvalued', '>', ZERO)])
        .as('has_unvalued'),
    ]);
}

/**
 * Parts with stock at the end of the range. `unvalued` and bins without stock follow the same rule as the daily
 * values. Sorted by the first booking, which decides between parts with the same stock value.
 */
export function closingStock(db: ReadQueries, scope: LedgerScope) {
  return db
    .with('bins', (cte) =>
      siteLedger(cte, scope)
        .select((eb) => [
          'item_id',
          quantity(eb).as('quantity'),
          value(eb).as('value'),
          unvaluedQuantity(eb).as('unvalued'),
          eb.fn
            .agg<number[]>('min', [
              sql`array[${eb.fn('date_part', [sql.lit('epoch'), 'createdAt'])}, ${eb.ref('seq')}::float8]`,
            ])
            .as('first_booking'),
        ])
        .groupBy(['item_id', 'location_id'])
        .having((eb) => eb(quantity(eb), '>', ZERO)),
    )
    .selectFrom('bins')
    .leftJoin('catalog_items', 'catalog_items.id', 'bins.item_id')
    .select((eb) => [
      'bins.item_id',
      'catalog_items.sku',
      'catalog_items.name',
      eb.fn.agg<Prisma.Decimal>('sum', ['bins.quantity']).as('quantity'),
      eb.fn.agg<Prisma.Decimal | null>('sum', ['bins.value']).as('stock_value'),
      eb.fn
        .agg<boolean | null>('bool_or', [eb('bins.unvalued', '>', ZERO)])
        .as('unvalued'),
    ])
    .groupBy(['bins.item_id', 'catalog_items.sku', 'catalog_items.name'])
    .orderBy((eb) => eb.fn.agg('min', ['bins.first_booking']));
}

/**
 * Cost of workshop use and counter sales in the range, as a negative sum because issues leave the stock. The undo
 * of an issue (AUT-4681) and a return before billing (AUT-4534) are positive and take their cost back out.
 * Transfers and adjustments are no issue.
 */
export function issuedValueByType(
  db: ReadQueries,
  scope: LedgerScope & { start: Date },
) {
  return siteLedger(db, scope)
    .where('createdAt', '>=', scope.start)
    .where('type', 'in', [
      TransactionType.WORKSHOP_CONSUMPTION,
      TransactionType.SALE_ISSUE,
    ])
    .select((eb) => ['type', value(eb).as('value')])
    .groupBy('type');
}

/** What `groupPartMovements` does for loaded rows; the rule itself stays in `summarizePartMovements`. */
export function partMovementGroups(db: ReadQueries, scope: LedgerScope) {
  return db
    .with('transfers_out', (cte) =>
      siteLedger(cte, scope)
        .where('type', '=', TransactionType.TRANSFER_OUT)
        .select((eb) => [
          'item_id',
          eb
            .fn<string | null>('unnest', [
              sql`array[${eb.ref('reference_id')}, ${eb.ref('movement_group_id')}]`,
            ])
            .as('key'),
        ])
        .distinct(),
    )
    .selectFrom('inventory_transactions as booking')
    .leftJoin('transfers_out as by_reference', (join) =>
      join
        .onRef('by_reference.item_id', '=', 'booking.item_id')
        .onRef('by_reference.key', '=', 'booking.reference_id'),
    )
    .leftJoin('transfers_out as by_group', (join) =>
      join
        .onRef('by_group.item_id', '=', 'booking.item_id')
        .onRef('by_group.key', '=', 'booking.movement_group_id'),
    )
    .where('booking.site_id', '=', scope.siteId)
    .where('booking.createdAt', '<', scope.end)
    .select((eb) => [
      'booking.item_id',
      'booking.type',
      eb('booking.quantity', '>', ZERO).as('incoming'),
      eb('booking.quantity', '<', ZERO).as('outgoing'),
      eb('booking.reversal_of_transaction_id', 'is not', null).as('reversal'),
      eb
        .or([
          eb('by_reference.key', 'is not', null),
          eb('by_group.key', 'is not', null),
        ])
        .as('has_transfer_out'),
      eb.fn.min('booking.createdAt').as('first_at'),
      eb.fn.max('booking.createdAt').as('last_at'),
    ])
    .groupBy([
      'booking.item_id',
      'booking.type',
      'incoming',
      'outgoing',
      'reversal',
      'has_transfer_out',
    ])
    .$castTo<PartMovementGroup>();
}
