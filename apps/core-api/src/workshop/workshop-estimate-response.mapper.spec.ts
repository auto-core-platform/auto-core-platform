import { describe, expect, it } from 'vitest';
import { toWorkshopEstimateDto } from './workshop-estimate-response.mapper.js';

const estimate = {
  id: 'e1',
  workshop_order_id: 'o1',
  estimate_number: 'KV-2026-0001',
  year: 2026,
  createdAt: new Date('2026-12-01T08:00:00.000Z'),
  versions: [],
};

const base = {
  estimate,
  overrun: null,
  sendEnabled: false,
  intakeQuestionRequired: false,
    remoteLinkBlocked: false,
  thresholdPct: '15.00',
  liveTotalGross: '192.00',
  customerSendBlockers: [],
};

describe('toWorkshopEstimateDto deviation (AUT-2719)', () => {
  it('carries the current total and deviation without an overrun warning', () => {
    const dto = toWorkshopEstimateDto({
      ...base,
      deviation: {
        current_total_gross: '200.00',
        deviation_pct: '4.2',
        deviates: false,
      },
    });
    expect(dto).toMatchObject({
      overrun_warning: null,
      current_total_gross: '200.00',
      deviation_pct: '4.2',
      deviates: false,
    });
  });

  it('has no numbers while no version is approved', () => {
    expect(toWorkshopEstimateDto(base)).toMatchObject({
      live_total_gross: '192.00',
      current_total_gross: null,
      deviation_pct: null,
      deviates: false,
    });
  });
});
