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
    const one = people([['productive', week1, ['a']]]);
    const two = people([['productive', week1, ['a', 'b']]]);
    const three = people([['productive', week1, ['a', 'b', 'c']]]);
    expect(enoughPeople(one, [week1])).toBe(false);
    expect(enoughPeople(two, [week1])).toBe(false);
    expect(enoughPeople(three, [week1])).toBe(true);
  });

  it('hides a range without anyone behind it', () => {
    expect(enoughPeople(new Map(), [week1])).toBe(false);
  });

  it('hides the whole range when one week in it has a single worker', () => {
    const data = people([
      ['productive', week1, ['a', 'b', 'c']],
      ['productive', week2, ['a']],
    ]);
    expect(enoughPeople(data, [week1])).toBe(true);
    expect(enoughPeople(data, [week2])).toBe(false);
    expect(enoughPeople(data, [week1, week2])).toBe(false);
  });

  it('checks a week cut by a month boundary per month', () => {
    const data = people([
      ['productive', '2026-11-30', ['a']],
      ['productive', '2026-12-01', ['a', 'b', 'c']],
    ]);
    expect(enoughPeople(data, ['2026-12-01'])).toBe(true);
    expect(enoughPeople(data, ['2026-11-30', '2026-12-01'])).toBe(false);
  });

  it('hides sold figures of one person even when three clocked', () => {
    const data = people([
      ['productive', week1, ['a', 'b', 'c']],
      ['sold', week1, ['a']],
    ]);
    expect(enoughPeople(data, [week1])).toBe(false);
  });

  it('hides when one or two of the clocked people have no productive share, or are the only ones', () => {
    const advisor = people([
      ['productive', week1, ['a', 'b', 'c']],
      ['nonProductive', week1, ['d']],
    ]);
    const oneMechanic = people([
      ['productive', week1, ['a']],
      ['nonProductive', week1, ['b', 'c', 'd']],
    ]);
    expect(enoughPeople(advisor, [week1])).toBe(false);
    expect(enoughPeople(oneMechanic, [week1])).toBe(false);
  });
});
