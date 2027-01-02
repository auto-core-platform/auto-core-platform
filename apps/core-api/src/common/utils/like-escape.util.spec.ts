import { describe, expect, it } from 'vitest';
import { escapeLike } from './like-escape.util.js';

describe('escapeLike', () => {
  it('escapes percent and underscore so they match literally', () => {
    expect(escapeLike('%')).toBe('\\%');
    expect(escapeLike('_')).toBe('\\_');
    expect(escapeLike('UIA_RC%')).toBe('UIA\\_RC\\%');
  });

  it('escapes the backslash itself', () => {
    expect(escapeLike('a\\b')).toBe('a\\\\b');
  });

  it('leaves ordinary text untouched', () => {
    expect(escapeLike('UIA-RC-48/77')).toBe('UIA-RC-48/77');
    expect(escapeLike('')).toBe('');
  });
});
