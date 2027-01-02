import { fakeSeller } from './distance-contract/distance-contract.spec.support.js';
import {
  FakeWithdrawalTextSource,
  FAKE_BUNDLE,
} from './distance-contract/distance-contract.spec.support.js';
import {
  CodeWithdrawalTextSource,
  type WithdrawalCountry,
  type WithdrawalTextSource,
} from './distance-contract/withdrawal-text.source.js';
import {
  buildWorkshopEstimateServiceHarness,
  HARNESS_ESTIMATE_ID,
  HARNESS_ORDER_ID,
  laborLineOrder,
} from './workshop-estimate.service.spec.support.js';

/** Texts for Austria only. */
class AustrianTexts extends FakeWithdrawalTextSource {
  override find(country: WithdrawalCountry) {
    return country === 'AT' ? FAKE_BUNDLE : null;
  }
}

async function readFor(
  country: WithdrawalCountry,
  texts: WithdrawalTextSource,
  seller: { phone?: string | null } = {},
) {
  const { service, tx } = buildWorkshopEstimateServiceHarness('ADMIN', texts);
  tx.workshopOrder.findFirst.mockResolvedValue(laborLineOrder());
  tx.workshopEstimate.findFirst.mockResolvedValue({
    id: HARNESS_ESTIMATE_ID,
    workshop_order_id: HARNESS_ORDER_ID,
    estimate_number: 'KV-2026-0001',
    year: 2026,
    createdAt: new Date('2026-10-10T08:00:00.000Z'),
    site: {
      legal_entity: { ...fakeSeller({ country_iso: country }), ...seller },
    },
    versions: [],
  });
  const { data } = await service.listForOrder(HARNESS_ORDER_ID);
  return data[0];
}

describe('staff estimate read: online order by link (AUT-4239)', () => {
  it.each([
    ['AT', true],
    ['DE', false],
  ] as const)(
    'WHEN texts exist for Austria only THEN a site in %s answers %p',
    async (country, possible) => {
      const estimate = await readFor(country, new AustrianTexts());

      expect(estimate.remote_link_order_possible).toBe(possible);
    },
  );

  it('WHEN the company has no phone number THEN no online order is announced', async () => {
    process.env.DISTANCE_CONTRACT_COUNTRIES = 'AT';

    const estimate = await readFor('AT', new CodeWithdrawalTextSource(), {
      phone: null,
    });
    delete process.env.DISTANCE_CONTRACT_COUNTRIES;

    expect(estimate.remote_link_order_possible).toBe(false);
  });

  it.each(['AT', 'DE'] as const)(
    'WHEN nothing is switched on THEN a site in %s offers no online order',
    async (country) => {
      delete process.env.DISTANCE_CONTRACT_COUNTRIES;

      const estimate = await readFor(country, new CodeWithdrawalTextSource());

      expect(estimate.remote_link_order_possible).toBe(false);
    },
  );
});
