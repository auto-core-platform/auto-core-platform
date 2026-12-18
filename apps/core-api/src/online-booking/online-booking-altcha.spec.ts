import { createHash } from 'node:crypto';
import {
  ALTCHA_MAX_NUMBER,
  checkAltchaSolution,
  createAltchaChallenge,
  parseAltchaPayload,
  type AltchaSolution,
} from './online-booking-altcha.js';

const NOW = new Date('2026-12-05T10:00:00.000Z');

const TENANT = 'tenant-a';

function solve(): AltchaSolution {
  const challenge = createAltchaChallenge(TENANT, NOW);
  for (let number = 0; number <= ALTCHA_MAX_NUMBER; number += 1) {
    if (
      createHash('sha256')
        .update(`${challenge.salt}${number}`)
        .digest('hex') === challenge.challenge
    ) {
      return {
        algorithm: challenge.algorithm,
        challenge: challenge.challenge,
        number,
        salt: challenge.salt,
        signature: challenge.signature,
      };
    }
  }
  throw new Error('unsolvable');
}

describe('ALTCHA challenge', () => {
  it('accepts a solved challenge once it is signed and fresh', () => {
    const check = checkAltchaSolution(TENANT, solve(), NOW);
    expect(check.ok).toBe(true);
  });

  it('gives the same hash for the same solution, so single use can be enforced', () => {
    const solution = solve();
    const first = checkAltchaSolution(TENANT, solution, NOW);
    const second = checkAltchaSolution(TENANT, solution, NOW);
    expect(first).toEqual(second);
  });

  it('rejects a tampered signature, a wrong number and an expired challenge', () => {
    const solution = solve();
    expect(
      checkAltchaSolution(TENANT, { ...solution, signature: 'deadbeef' }, NOW)
        .ok,
    ).toBe(false);
    expect(
      checkAltchaSolution(
        TENANT,
        { ...solution, number: solution.number + 1 },
        NOW,
      ).ok,
    ).toBe(false);
    expect(
      checkAltchaSolution(
        TENANT,
        solution,
        new Date(NOW.getTime() + 6 * 60_000),
      ).ok,
    ).toBe(false);
    expect(
      checkAltchaSolution(TENANT, { ...solution, algorithm: 'SHA-1' }, NOW).ok,
    ).toBe(false);
  });

  it('rejects shifted digits: salt gains a digit, number loses one', () => {
    // Find a solution whose number has >= 2 digits, then move its first digit to the salt.
    let solution = solve();
    while (solution.number < 10) {
      solution = solve();
    }
    const digits = String(solution.number);
    const shifted = {
      ...solution,
      salt: `${solution.salt}${digits[0]}`,
      number: Number(digits.slice(1)),
    };
    expect(
      createHash('sha256')
        .update(`${shifted.salt}${shifted.number}`)
        .digest('hex'),
    ).toBe(solution.challenge);
    expect(checkAltchaSolution(TENANT, shifted, NOW).ok).toBe(false);
    const stretched = {
      ...shifted,
      salt: solution.salt
        .replace(/&$/, `${digits[0]}&`)
        ,
    };
    expect(checkAltchaSolution(TENANT, stretched, NOW).ok).toBe(false);
  });

  it('rejects a challenge solved for another tenant', () => {
    expect(checkAltchaSolution('tenant-b', solve(), NOW).ok).toBe(false);
  });

  it('rejects an expiry beyond validity plus clock skew', () => {
    const solution = solve();
    const far = Math.floor(NOW.getTime() / 1000) + 3600;
    const salt = `${solution.salt.split('?')[0]}?expires=${far}&`;
    expect(checkAltchaSolution(TENANT, { ...solution, salt }, NOW).ok).toBe(
      false,
    );
  });

  it('parses the widget payload and refuses malformed ones', () => {
    const solution = solve();
    const payload = Buffer.from(JSON.stringify(solution)).toString('base64');
    expect(parseAltchaPayload(payload)).toEqual(solution);
    expect(parseAltchaPayload('not base64 json')).toBeNull();
    expect(
      parseAltchaPayload(Buffer.from('{"number":"1"}').toString('base64')),
    ).toBeNull();
  });
});
