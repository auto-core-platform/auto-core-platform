import { describe, expect, it } from 'vitest';
import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { QueryMyLeaveDto } from './hr-leave.dto.js';

async function errorsFor(year?: string) {
  const dto = plainToInstance(
    QueryMyLeaveDto,
    year === undefined ? {} : { year },
  );
  return validate(dto);
}

describe('QueryMyLeaveDto year range', () => {
  it.each(['1900', '1999', '2101', '2099999'])('rejects %s', async (year) => {
    const errors = await errorsFor(year);
    expect(errors).toHaveLength(1);
    expect(errors[0].property).toBe('year');
  });

  it.each(['2000', '2026', '2100'])('accepts %s', async (year) => {
    expect(await errorsFor(year)).toHaveLength(0);
  });

  it('accepts a missing year', async () => {
    expect(await errorsFor()).toHaveLength(0);
  });
});
