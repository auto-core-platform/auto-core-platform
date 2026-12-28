import {
  addPerson,
  enoughPeople,
  type PeopleBySlice,
  type PersonBasis,
} from './workshop-kpi-person-figures.js';

function people(
  entries: Array<[PersonBasis, string, string[]]>,
): PeopleBySlice {
  const result: PeopleBySlice = new Map();
  for (const [basis, date, ids] of entries) {
    for (const id of ids) addPerson(result, basis, date, id);
  }
  return result;
}

describe('enoughPeople (AUT-3975)', () => {
  const week1 = '2026-11-02';
  const week2 = '2026-11-09';

  it('hides one and two people and shows three', () => {
    const one = people([['worked', week1, ['a']]]);
    const two = people([['worked', week1, ['a', 'b']]]);
    const three = people([['worked', week1, ['a', 'b', 'c']]]);
    expect(enoughPeople(one, [week1])).toBe(false);
    expect(enoughPeople(two, [week1])).toBe(false);
    expect(enoughPeople(three, [week1])).toBe(true);
  });

  it('hides a range without anyone behind it', () => {
    expect(enoughPeople(new Map(), [week1])).toBe(false);
  });

  it('hides the whole range when one week in it has a single worker', () => {
    const data = people([
      ['worked', week1, ['a', 'b', 'c']],
      ['worked', week2, ['a']],
    ]);
    expect(enoughPeople(data, [week1])).toBe(true);
    expect(enoughPeople(data, [week2])).toBe(false);
    expect(enoughPeople(data, [week1, week2])).toBe(false);
  });

  it('checks a week cut by a month boundary per month', () => {
    const data = people([
      ['worked', '2026-11-30', ['a']],
      ['worked', '2026-12-01', ['a', 'b', 'c']],
    ]);
    expect(enoughPeople(data, ['2026-12-01'])).toBe(true);
    expect(enoughPeople(data, ['2026-11-30', '2026-12-01'])).toBe(false);
  });

  it('hides sold figures of one person even when three clocked', () => {
    const data = people([
      ['worked', week1, ['a', 'b', 'c']],
      ['sold', week1, ['a']],
    ]);
    expect(enoughPeople(data, [week1])).toBe(false);
  });
});
