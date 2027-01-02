import { withdrawalEndsAt } from './withdrawal-period.js';

const VIENNA = 'Europe/Vienna';

describe('withdrawalEndsAt (AUT-4239)', () => {
  it.each([
    [
      'ends at local midnight after the 14th day, not counting the day of the contract',
      '2027-01-04T10:00:00.000Z', // Monday, day 14 is Monday 18 January
      '2027-01-18T23:00:00.000Z',
    ],
    [
      'moves a Saturday end to the Monday',
      '2027-01-02T10:00:00.000Z', // day 14 is Saturday 16 January
      '2027-01-18T23:00:00.000Z',
    ],
    [
      'moves a Sunday end to the Monday',
      '2027-01-03T10:00:00.000Z', // day 14 is Sunday 17 January
      '2027-01-18T23:00:00.000Z',
    ],
    [
      'keeps a Friday end',
      '2027-01-01T10:00:00.000Z', // day 14 is Friday 15 January
      '2027-01-15T23:00:00.000Z',
    ],
    [
      'crosses the end of a month',
      '2027-01-27T10:00:00.000Z', // day 14 is Wednesday 10 February
      '2027-02-10T23:00:00.000Z',
    ],
    [
      'crosses the end of a year',
      '2026-12-22T10:00:00.000Z', // day 14 is Tuesday 5 January
      '2027-01-05T23:00:00.000Z',
    ],
    [
      'ends in summer time after the March switch',
      '2027-03-19T10:00:00.000Z', // day 14 is Friday 2 April
      '2027-04-02T22:00:00.000Z',
    ],
    [
      'ends in winter time after the October switch',
      '2026-10-19T10:00:00.000Z', // day 14 is Monday 2 November
      '2026-11-02T23:00:00.000Z',
    ],
    [
      'counts the local day just before UTC midnight',
      '2027-01-04T22:59:59.999Z', // still 4 January in Vienna
      '2027-01-18T23:00:00.000Z',
    ],
    [
      'counts the next local day from local midnight, although UTC is still the day before',
      '2027-01-04T23:00:00.000Z', // 5 January in Vienna
      '2027-01-19T23:00:00.000Z',
    ],
  ])('%s', (_name, concluded, ends) => {
    expect(withdrawalEndsAt(new Date(concluded), VIENNA).toISOString()).toBe(
      ends,
    );
  });
});
