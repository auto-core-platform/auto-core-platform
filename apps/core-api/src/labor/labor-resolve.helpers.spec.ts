import { resolveLaborValues } from './labor-resolve.helpers.js';

describe('resolveLaborValues (fitment overrides time only)', () => {
  const operation = { standard_aw: 1.5, hourly_rate: 100 };
  const auditFitment = {
    id: 'f1',
    make: 'Audi',
    model: 'A4 B9',
    year_from: 2015,
    year_to: 2023,
    engine_code: null,
    standard_aw: 2.2,
  };

  it('uses the fitment time for the matching vehicle (Audi A4 B9 2018)', () => {
    const result = resolveLaborValues(operation, [auditFitment], {
      vehicle: { make: 'Audi', model: 'A4 B9', year: 2018, engine_code: null },
      priceGroupRate: null,
    });
    expect(result).toMatchObject({ standardAw: 2.2, timeSource: 'FITMENT' });
  });

  it('falls back to the standard time for other vehicles (Golf VII 2018)', () => {
    const result = resolveLaborValues(operation, [auditFitment], {
      vehicle: {
        make: 'Volkswagen',
        model: 'Golf VII',
        year: 2018,
        engine_code: null,
      },
      priceGroupRate: null,
    });
    expect(result).toMatchObject({ standardAw: 1.5, timeSource: 'OPERATION' });
  });

  it('compares makes alias-normalized (case, spaces, hyphens, diacritics)', () => {
    const result = resolveLaborValues(
      operation,
      [{ ...auditFitment, make: 'Mercedes-Benz', model: 'C 220' }],
      {
        vehicle: {
          make: 'MERCEDES BENZ',
          model: 'c 220',
          year: 2018,
          engine_code: null,
        },
        priceGroupRate: null,
      },
    );
    expect(result.timeSource).toBe('FITMENT');
  });
});
