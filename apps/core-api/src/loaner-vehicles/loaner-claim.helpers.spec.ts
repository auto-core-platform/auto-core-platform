import { LoanerClaimRule } from '@prisma/client';
import {
  loanerClaimDueOn,
  loanerClaimReminderOn,
  loanerClaimRule,
  loanerClaimTaskText,
} from './loaner-claim.helpers.js';

const day = (value: Date) => value.toISOString().slice(0, 10);

describe('loaner damage claim deadline (AUT-3992)', () => {
  it.each([
    ['AT', null, LoanerClaimRule.AT_NOTIFY_30_DAYS],
    ['AT', 0, LoanerClaimRule.AT_NOTIFY_30_DAYS],
    ['AT', 3900, LoanerClaimRule.AT_COURT_1_YEAR],
    ['DE', null, LoanerClaimRule.DE_6_MONTHS],
    ['DE', 3900, LoanerClaimRule.DE_6_MONTHS],
  ] as const)('picks the rule for %s with rate %s', (country, rate, rule) => {
    expect(loanerClaimRule(country, rate)).toBe(rule);
  });

  it('counts 30 days, one year and six months from the return day', () => {
    expect(
      day(loanerClaimDueOn(LoanerClaimRule.AT_NOTIFY_30_DAYS, '2027-01-15')),
    ).toBe('2027-02-14');
    expect(
      day(loanerClaimDueOn(LoanerClaimRule.AT_COURT_1_YEAR, '2028-02-29')),
    ).toBe('2029-02-28');
    expect(
      day(loanerClaimDueOn(LoanerClaimRule.DE_6_MONTHS, '2027-08-31')),
    ).toBe('2028-02-29');
  });

  it('reminds a week before 30 days and a month before the long ones', () => {
    const due = new Date('2027-06-30T00:00:00.000Z');
    expect(
      day(loanerClaimReminderOn(LoanerClaimRule.AT_NOTIFY_30_DAYS, due)),
    ).toBe('2027-06-23');
    expect(day(loanerClaimReminderOn(LoanerClaimRule.DE_6_MONTHS, due))).toBe(
      '2027-05-31',
    );
  });

  it('writes the task in the tenant language', () => {
    const due = new Date('2027-02-14T00:00:00.000Z');
    expect(loanerClaimTaskText('de', 'AT_NOTIFY_30_DAYS', 'W-1', due)).toBe(
      'Schaden am Ersatzwagen W-1: dem Kunden schriftlich melden bis 14.02.2027',
    );
    expect(loanerClaimTaskText('en', 'AT_COURT_1_YEAR', 'W-1', due)).toBe(
      'Loaner damage W-1: file the claim in court by 2027-02-14',
    );
  });
});
