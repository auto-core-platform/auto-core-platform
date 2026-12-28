import {
  isSameRequesterName,
  requesterNameWhere,
} from './online-booking-name-match.js';

const max = { first_name: 'Max', last_name: 'Mustermann', company_name: null };

describe('requester name comparison (AUT-3780)', () => {
  it.each([
    'Max Mustermann',
    'Mustermann Max',
    'Mustermann, Max',
    'Herr Max Mustermann',
    'Dipl.-Ing. MAX MUSTERMANN',
  ])('takes "%s" as the same person', (name) => {
    expect(isSameRequesterName(name, max)).toBe(true);
  });

  it('ignores the umlaut spelling', () => {
    const karin = { first_name: 'Karin', last_name: 'Größmann' };

    expect(isSameRequesterName('Karin Groessmann', karin)).toBe(true);
  });

  it('compares a company by its company name', () => {
    const company = {
      first_name: '',
      last_name: '',
      company_name: 'Elektro Huber GmbH',
    };

    expect(isSameRequesterName('Firma elektro huber gmbh', company)).toBe(true);
    expect(isSameRequesterName('Elektro Maier GmbH', company)).toBe(false);
  });

  it('keeps different people apart', () => {
    expect(isSameRequesterName('Maxi Mustermann', max)).toBe(false);
    expect(isSameRequesterName('Max', max)).toBe(false);
    expect(isSameRequesterName('  ', max)).toBe(false);
  });

  it('prefilters on every folded word and never on an empty name', () => {
    expect(requesterNameWhere('Frau Größmann, Karin')).toEqual({
      AND: [
        { search_key: { contains: 'grossmann' } },
        { search_key: { contains: 'karin' } },
      ],
    });
    expect(requesterNameWhere(' - ')).toBeNull();
  });
});
