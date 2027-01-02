import { describe, expect, it } from 'vitest';
import { parseDryRunFlag } from './dry-run-flag.js';

describe('parseDryRunFlag', () => {
  it.each([
    [undefined, 'off'],
    [true, 'on'],
    [false, 'off'],
    ['true', 'on'],
    ['True', 'on'],
    ['TRUE', 'on'],
    ['1', 'on'],
    [' true ', 'on'],
    ['false', 'off'],
    ['FALSE', 'off'],
    ['0', 'off'],
    ['', 'off'],
    ['   ', 'off'],
    ['yes', 'invalid'],
    ['2', 'invalid'],
    ['true, true', 'invalid'],
    [1, 'invalid'],
    [null, 'invalid'],
    [{ a: 1 }, 'invalid'],
    [['true', 'true'], 'on'],
    [['1', 'TRUE'], 'on'],
    [['false', '0'], 'off'],
    [['true', 'false'], 'invalid'],
    [['true', 'yes'], 'invalid'],
    [[], 'invalid'],
  ])('parses %j as %s', (input, expected) => {
    expect(parseDryRunFlag(input)).toBe(expected);
  });
});
