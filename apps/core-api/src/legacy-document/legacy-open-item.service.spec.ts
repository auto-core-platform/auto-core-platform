import { legacyOpenItemSearchWhere } from './legacy-open-item.service.js';

describe('legacyOpenItemSearchWhere', () => {
  it('adds no condition for an empty or blank search', () => {
    expect(legacyOpenItemSearchWhere('t1', undefined)).toEqual({});
    expect(legacyOpenItemSearchWhere('t1', '   ')).toEqual({});
  });

  it('matches the document number as prefix or every term in the tenant customer names', () => {
    expect(legacyOpenItemSearchWhere('t1', 'Franz Hub')).toEqual({
      OR: [
        { doc_no: { startsWith: 'Franz Hub', mode: 'insensitive' } },
        {
          customer: {
            tenant_id: 't1',
            AND: ['Franz', 'Hub'].map((term) => ({
              OR: [
                { company_name: { contains: term, mode: 'insensitive' } },
                { first_name: { contains: term, mode: 'insensitive' } },
                { last_name: { contains: term, mode: 'insensitive' } },
              ],
            })),
          },
        },
      ],
    });
  });
});
