import {
  ORDERS,
  startWorkshopOrderSearchBenchmark,
} from './support/workshop-order-search-benchmark.js';

const MAX_ANSWER_MS = 300;

/** AUT-4024: the order list search answers within 300 ms at 6,000 orders. */
describe('Workshop order search benchmark (AUT-4024)', () => {
  let bench: Awaited<ReturnType<typeof startWorkshopOrderSearchBenchmark>>;

  beforeAll(async () => {
    bench = await startWorkshopOrderSearchBenchmark();
  }, 600_000);

  afterAll(async () => {
    await bench?.stop();
  }, 600_000);

  it.each([
    'Wagner Audi',
    'Bremsen',
    'wo20260072',
    'Wagner Bremsen Golf',
    'Wagnr',
  ])(
    `WHEN "%s" is searched among ${ORDERS} orders THEN the list and its count answer in time`,
    async (term) => {
      const q = encodeURIComponent(term);
      for (const [name, path] of [
        ['list', `/workshop/orders?pagination=cursor&search=${q}`],
        ['count', `/workshop/orders/capped-count?search=${q}`],
      ]) {
        const first = await bench.timed(path);
        const second = await bench.timed(path);
        console.log(
          `AUT-4024 ${name} ${term}: first ${first.ms} ms, then ${second.ms} ms`,
        );
        expect(second.ms).toBeLessThan(MAX_ANSWER_MS);
      }
    },
  );
});
