import { createHash } from 'node:crypto';
import {
  ALTCHA_MAX_NUMBER,
  checkAltchaSolution,
  createAltchaChallenge,
  parseAltchaPayload,
  type AltchaSolution,
} from './online-booking-altcha.js';

const NOW = new Date('2026-12-05T10:00:00.000Z');

function solve(): AltchaSolution {
  const challenge = createAltchaChallenge(NOW);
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
    const check = checkAltchaSolution(solve(), NOW);
    expect(check.ok).toBe(true);
  });

  it('gives the same hash for the same solution, so single use can be enforced', () => {
    const solution = solve();
    const first = checkAltchaSolution(solution, NOW);
    const second = checkAltchaSolution(solution, NOW);
    expect(first).toEqual(second);
  });

  it('rejects a tampered signature, a wrong number and an expired challenge', () => {
    const solution = solve();
    expect(
      checkAltchaSolution({ ...solution, signature: 'deadbeef' }, NOW).ok,
    ).toBe(false);
    expect(
      checkAltchaSolution({ ...solution, number: solution.number + 1 }, NOW).ok,
    ).toBe(false);
    expect(
      checkAltchaSolution(solution, new Date(NOW.getTime() + 6 * 60_000)).ok,
    ).toBe(false);
    expect(
      checkAltchaSolution({ ...solution, algorithm: 'SHA-1' }, NOW).ok,
    ).toBe(false);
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
