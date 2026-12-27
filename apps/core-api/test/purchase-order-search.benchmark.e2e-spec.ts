import {
  MAX_ANSWER_MS,
  ORDERS,
  startPurchaseOrderSearchBenchmark,
} from './support/purchase-order-search-benchmark.js';

/**
 * AUT-3296: the order list and Strg+K answer within 500 ms at 5,000 orders, asked over HTTP from the built API
 * (Jest's VM context slows Prisma row decoding many times over). Keep this file the smallest benchmark: without
 * a cache Jest runs big files first, and the inventory posting benchmark misses its limit after this seed.
 */
describe('Purchase order search benchmark (AUT-3296)', () => {
  let bench: Awaited<ReturnType<typeof startPurchaseOrderSearchBenchmark>>;

  beforeAll(async () => {
    bench = await startPurchaseOrderSearchBenchmark();
  }, 600_000);

  afterAll(async () => {
    await bench?.stop();
  }, 600_000);

  /** One warm-up call, then the measured one; both are logged. */
  async function answersInTime(name: string, path: string) {
    const first = await bench.timed(path);
    const second = await bench.timed(path);
    console.log(`AUT-3296 ${name}: first ${first.ms} ms, then ${second.ms} ms`);
    expect(second.ms).toBeLessThan(MAX_ANSWER_MS);
    return second.body;
  }

  const list = (search: string) =>
    `/purchase-orders?pagination=cursor&search=${search}`;

  it(`WHEN there are ${ORDERS} orders THEN the list finds one delivery note in time`, async () => {
    expect(await answersInTime('list', list('DN-4711'))).toContain('PO-BENCH-');
  });

  it(`WHEN there are ${ORDERS} orders THEN the capped count answers in time`, async () => {
    const body = await answersInTime(
      'count',
      '/purchase-orders/capped-count?search=DN-4711',
    );
    expect(body).toContain('"count":1');
  });

  it(`WHEN every one of ${ORDERS} orders matches THEN the list answers in time`, async () => {
    const body = await answersInTime('list, all match', list('Mahle'));
    expect(body).toContain('PO-BENCH-');
  });

  it(`WHEN only similar hits exist among ${ORDERS} orders THEN the list answers in time`, async () => {
    const body = await answersInTime('list, similar hits', list('Mahel'));
    expect(body).toContain('PO-BENCH-');
  });

  it(`WHEN there are ${ORDERS} orders THEN Strg+K answers in time`, async () => {
    const body = await answersInTime('Strg+K', '/search?q=DN-4711');
    expect(body).toContain('PO-BENCH-');
  });
});
