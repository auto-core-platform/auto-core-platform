import { toMatchResponse } from './online-booking-match.js';

const row = {
  id: 'c-1',
  first_name: 'Karin',
  last_name: 'Leitner',
  email: null,
  phone: null,
  block_level: 'NONE',
};

describe('toMatchResponse company name (AUT-3687)', () => {
  it('names the company of a business customer with a contact person', () => {
    const company = {
      ...row,
      type: 'COMPANY',
      company_name: 'Leitner Bau GmbH',
    };

    const response = toMatchResponse(company, [company], null);

    expect(response.customer).toMatchObject({
      firstName: 'Karin',
      lastName: 'Leitner',
      companyName: 'Leitner Bau GmbH',
    });
    expect(response.candidates[0].companyName).toBe('Leitner Bau GmbH');
  });

  it('sends no company name for a private customer', () => {
    const person = { ...row, type: 'PRIVATE', company_name: 'Old entry' };

    expect(toMatchResponse(person, [], null).customer?.companyName).toBeNull();
  });
});
