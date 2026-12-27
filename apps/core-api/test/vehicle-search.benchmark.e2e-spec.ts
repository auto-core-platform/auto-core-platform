import {
  VEHICLES,
  startVehicleSearchBenchmark,
} from './support/vehicle-search-benchmark.js';

const MAX_ANSWER_MS = 300;

/** AUT-3640: the vehicle list and Strg+K answer within 300 ms at 20,000 vehicles. */
describe('Vehicle search benchmark (AUT-3640)', () => {
  let bench: Awaited<ReturnType<typeof startVehicleSearchBenchmark>>;

  beforeAll(async () => {
    bench = await startVehicleSearchBenchmark();
  }, 600_000);

  afterAll(async () => {
    await bench?.stop();
  }, 600_000);

  /** One warm-up call, then the measured one; both are logged. */
  async function answersInTime(name: string, path: string) {
    const first = await bench.timed(path);
    const second = await bench.timed(path);
    console.log(`AUT-3640 ${name}: first ${first.ms} ms, then ${second.ms} ms`);
    expect(second.ms).toBeLessThan(MAX_ANSWER_MS);
  }

  it.each([
    'GUE-4711AB',
    'Golv',
    'skoda',
    '0660 0000042',
    '2021 Golf',
    'Huber Golf',
  ])(
    `WHEN "%s" is searched among ${VEHICLES} vehicles THEN the list and Strg+K answer in time`,
    async (term) => {
      const q = encodeURIComponent(term);
      await answersInTime(
        `list ${term}`,
        `/vehicles?pagination=cursor&search=${q}`,
      );
      await answersInTime(`Strg+K ${term}`, `/search?types=vehicle&q=${q}`);
    },
  );
});
