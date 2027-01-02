import { describe, expect, it } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CalendarDate } from './calendar-date.decorator.js';
import { IsInt32 } from './is-int32.decorator.js';
import { MoneyAmount } from './money-amount.decorator.js';
import { PhoneNumber } from './phone-number.decorator.js';

class Sample {
  @IsInt32(0, 9999) int!: number;
  @MoneyAmount(10, 2, 100000) money!: number;
  @MoneyAmount(6, 2) columnMax!: number;
  @PhoneNumber() phone!: string;
  @CalendarDate() day!: string;
}

const valid = {
  int: 5,
  money: 12.5,
  columnMax: 100,
  phone: '+43 1 234 5678',
  day: '2026-02-28',
};
const failing = async (patch: Record<string, unknown>) =>
  (await validate(plainToInstance(Sample, { ...valid, ...patch }))).map(
    (e) => e.property,
  );

describe('shared input decorators', () => {
  it('accepts valid input', async () => {
    expect(await failing({})).toEqual([]);
  });

  it.each([-1, 10000, 1.5, 99999999999])(
    'IsInt32(0, 9999) rejects %s',
    async (int) => {
      expect(await failing({ int })).toEqual(['int']);
    },
  );

  it('IsInt32 defaults to the Int32 range', async () => {
    class Default {
      @IsInt32() n!: number;
    }
    const check = async (n: number) =>
      (await validate(plainToInstance(Default, { n }))).length;
    expect(await check(2147483647)).toBe(0);
    expect(await check(2147483648)).toBe(1);
  });

  it.each([100000.01, 1e15, -1, 1.005, Infinity, NaN])(
    'MoneyAmount rejects %s',
    async (money) => {
      expect(await failing({ money })).toEqual(['money']);
    },
  );

  it('MoneyAmount accepts the cap and defaults the cap to the column limit', async () => {
    expect(await failing({ money: 100000 })).toEqual([]);
    expect(await failing({ columnMax: 9999.99 })).toEqual([]);
    expect(await failing({ columnMax: 10000 })).toEqual(['columnMax']);
  });

  it.each(['abc', '12345', '1234.56789', '1'.repeat(41), '+43 <script>'])(
    'PhoneNumber rejects %s',
    async (phone) => {
      expect(await failing({ phone })).toEqual(['phone']);
    },
  );

  it('PhoneNumber trims and accepts common formats', async () => {
    const dto = plainToInstance(Sample, {
      ...valid,
      phone: '  0664/123 45 67  ',
    });
    expect(await validate(dto)).toEqual([]);
    expect(dto.phone).toBe('0664/123 45 67');
  });

  it.each(['2026-02-30', '2026-13-01', '28.02.2026', 'tomorrow', '2026-2-3'])(
    'CalendarDate rejects %s',
    async (day) => {
      expect(await failing({ day })).toEqual(['day']);
    },
  );

  it('CalendarDate accepts a leap day', async () => {
    expect(await failing({ day: '2028-02-29' })).toEqual([]);
  });
});
