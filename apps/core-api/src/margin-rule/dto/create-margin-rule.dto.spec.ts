import { describe, expect, it } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateMarginRuleDto } from './create-margin-rule.dto.js';

describe('CreateMarginRuleDto', () => {
  it('rejects a name that only consists of whitespace', async () => {
    const dto = plainToInstance(CreateMarginRuleDto, {
      name: '   ',
      markup_percent: 10,
    });
    const errors = await validate(dto);
    expect(errors.map((e) => e.property)).toContain('name');
  });

  it('trims the name', async () => {
    const dto = plainToInstance(CreateMarginRuleDto, {
      name: '  Standard ',
      markup_percent: 10,
    });
    expect(await validate(dto)).toHaveLength(0);
    expect(dto.name).toBe('Standard');
  });
});
