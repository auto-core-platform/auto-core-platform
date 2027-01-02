import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BadRequestException, type Type } from '@nestjs/common';
import { ZodError } from 'zod';
import { CreateEmployeeDto } from '../../employee/dto/employee.dto.js';
import {
  CreateHrAttendanceDto,
  CorrectHrAttendanceDto,
  QueryHrAttendanceDto,
} from '../../hr/dto/hr-attendance.dto.js';
import { PunchClockDto } from '../../hr/dto/hr-clock.dto.js';
import { describeInvalidMcpInput } from '../../mcp/mcp-invalid-input.message.js';
import { getStaffAvailabilityInputSchema } from '../../mcp/mcp-read-wave2-schemas.js';
import { CreateVehicleDto } from '../../vehicle/dto/create-vehicle.dto.js';
import { parseLocalDate } from '../../workshop/workshop-planner.time.js';
import {
  CreateWorkshopHolidayDto,
  UpdateWorkshopHolidayDto,
} from '../../workshop/dto/workshop-holiday.dto.js';
import {
  CreateTyreSetDto,
  UpdateTyreSetDto,
} from '../../tyre-storage/dto/tyre-set.dto.js';
import { TyreOutboundListQueryDto } from '../../tyre-storage/dto/tyre-outbound-assignment.dto.js';
import { TyreSetListQueryDto } from '../../tyre-storage/dto/tyre-set-list-query.dto.js';
import {
  dtoRejection as rejection,
  runDto as run,
} from './dto-pipe.spec.support.js';

const UUID = '550e8400-e29b-41d4-a716-446655440000';
const IMPOSSIBLE = ['2027-02-30', '2027-04-31', '2026-02-29'];

describe('impossible days are a 400 in every date-only DTO (AUT-2574)', () => {
  it.each(IMPOSSIBLE)('employee hiredOn %s', async (day) => {
    expect(
      await rejection(CreateEmployeeDto, {
        name: 'A',
        role: 'MECHANIC',
        hiredOn: day,
      }),
    ).toMatchObject({
      code: 'DATE_INVALID',
    });
  });

  it.each(IMPOSSIBLE)('attendance range from/to %s', async (day) => {
    expect(
      await rejection(
        QueryHrAttendanceDto,
        { from: day, to: '2028-01-01' },
        'query',
      ),
    ).toMatchObject({
      code: 'DATE_INVALID',
    });
  });

  it.each(IMPOSSIBLE)('holiday observedOn %s', async (day) => {
    expect(
      await rejection(CreateWorkshopHolidayDto, { name: 'X', observedOn: day }),
    ).toMatchObject({
      code: 'DATE_INVALID',
    });
  });

  it.each(IMPOSSIBLE)('update holiday observedOn %s', async (day) => {
    expect(
      await rejection(UpdateWorkshopHolidayDto, { observedOn: day }),
    ).toMatchObject({ code: 'DATE_INVALID' });
  });

  it.each(IMPOSSIBLE)('update tyre set plannedSwapOn %s', async (day) => {
    expect(
      JSON.stringify(await rejection(UpdateTyreSetDto, { plannedSwapOn: day })),
    ).toContain('"plannedSwapOn"');
  });

  it('holiday observedOn with a time is refused', async () => {
    expect(
      await rejection(CreateWorkshopHolidayDto, {
        name: 'X',
        observedOn: '2027-01-20T10:00:00Z',
      }),
    ).toMatchObject({ code: 'DATE_INVALID' });
  });

  it.each(IMPOSSIBLE)(
    'tyre plannedSwapOn / outbound date / dueFrom / dueTo %s',
    async (day) => {
      const set = await rejection(CreateTyreSetDto, {
        customerId: UUID,
        vehicleId: UUID,
        plannedSwapOn: day,
      });
      expect(JSON.stringify(set)).toContain('"plannedSwapOn"');
      expect(
        await rejection(TyreOutboundListQueryDto, { date: day }, 'query'),
      ).toMatchObject({
        code: 'DATE_INVALID',
      });
      expect(
        await rejection(TyreSetListQueryDto, { dueFrom: day }, 'query'),
      ).toMatchObject({
        code: 'DATE_INVALID',
      });
      expect(
        await rejection(TyreSetListQueryDto, { dueTo: day }, 'query'),
      ).toMatchObject({
        code: 'DATE_INVALID',
      });
    },
  );

  it('a valid leap day is never refused', async () => {
    await expect(
      run(CreateEmployeeDto, {
        name: 'A',
        role: 'MECHANIC',
        hiredOn: '2028-02-29',
      }),
    ).resolves.toMatchObject({ hiredOn: '2028-02-29' });
    await expect(
      run(CreateWorkshopHolidayDto, { name: 'X', observedOn: '2028-02-29' }),
    ).resolves.toMatchObject({ observedOn: '2028-02-29' });
    await expect(
      run(UpdateWorkshopHolidayDto, { observedOn: '2028-02-29' }),
    ).resolves.toMatchObject({ observedOn: '2028-02-29' });
    await expect(
      run(CreateTyreSetDto, {
        customerId: UUID,
        vehicleId: UUID,
        label: 'Sommer',
        season: 'SUMMER',
        plannedSwapOn: '2028-02-29',
      }),
    ).resolves.toMatchObject({ plannedSwapOn: '2028-02-29' });
    await expect(
      run(UpdateTyreSetDto, { plannedSwapOn: '2028-02-29' }),
    ).resolves.toMatchObject({ plannedSwapOn: '2028-02-29' });
    await expect(
      run(TyreOutboundListQueryDto, { date: '2028-02-29' }, 'query'),
    ).resolves.toMatchObject({ date: '2028-02-29' });
    await expect(
      run(TyreSetListQueryDto, { dueFrom: '2028-02-29' }, 'query'),
    ).resolves.toMatchObject({ dueFrom: '2028-02-29' });
  });

  it('parseLocalDate throws instead of rolling over', () => {
    expect(() => parseLocalDate('2026-02-30')).toThrow(BadRequestException);
    expect(() => parseLocalDate('2026-13-01')).toThrow(BadRequestException);
    expect(parseLocalDate('2028-02-29')).toEqual({
      year: 2028,
      month: 2,
      day: 29,
    });
  });

  it('no DTO under hr/ or employee/ uses a lenient IsDateString', () => {
    const roots = ['../../hr', '../../employee'].map((r) =>
      join(import.meta.dirname, r),
    );
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) walk(path);
        else if (path.endsWith('.dto.ts')) {
          const lenient = /@IsDateString\(\s*\)/.test(
            readFileSync(path, 'utf8'),
          );
          if (lenient) offenders.push(path);
        }
      }
    };
    roots.forEach(walk);
    expect(offenders).toEqual([]);
  });
});

describe('MCP date schema and short error text (AUT-2574)', () => {
  it.each(['2026-02-30', '2026-13-01', '2026-04-31'])(
    'get_staff_availability rejects %s',
    (date) => {
      expect(getStaffAvailabilityInputSchema.safeParse({ date }).success).toBe(
        false,
      );
    },
  );

  it('accepts a leap day', () => {
    expect(
      getStaffAvailabilityInputSchema.safeParse({ date: '2028-02-29' }).success,
    ).toBe(true);
  });

  it('names the fields, never the entered value or raw issue JSON', () => {
    const error = new ZodError([
      {
        code: 'custom',
        path: ['from'],
        message: 'from must not be after to 2031-01-01',
      },
    ]);
    const text = describeInvalidMcpInput(error);
    expect(text).toContain('Zeitraum');
    expect(text).not.toMatch(/2031|custom|\[\{/);
    const other = describeInvalidMcpInput(
      new ZodError([
        { code: 'custom', path: ['date'], message: 'secret-value' },
      ]),
    );
    expect(other).toBe('Ungültige Eingabe: Feld „date“');
  });
});

describe('HR and vehicle text limits (AUT-2574)', () => {
  it('employee name: 120 pass, 121 are HR_FIELD_TOO_LONG', async () => {
    await expect(
      run(CreateEmployeeDto, { name: 'n'.repeat(120), role: 'MECHANIC' }),
    ).resolves.toMatchObject({ name: 'n'.repeat(120) });
    expect(
      await rejection(CreateEmployeeDto, {
        name: 'n'.repeat(121),
        role: 'MECHANIC',
      }),
    ).toMatchObject({
      code: 'HR_FIELD_TOO_LONG',
    });
  });

  it.each([
    [
      CreateHrAttendanceDto,
      { employeeId: UUID, type: 'CLOCK_IN', note: 'x'.repeat(501) },
    ],
    [CorrectHrAttendanceDto, { reason: 'x'.repeat(501) }],
    [PunchClockDto, { type: 'CLOCK_IN', note: 'x'.repeat(501) }],
  ])(
    '%o note/reason with 501 characters is HR_FIELD_TOO_LONG',
    async (dto, body) => {
      expect(await rejection(dto, body)).toMatchObject({
        code: 'HR_FIELD_TOO_LONG',
      });
    },
  );

  it('every free text of the HR DTOs carries a MaxLength', () => {
    const dir = join(import.meta.dirname, '../../hr/dto');
    for (const file of readdirSync(dir).filter((f) =>
      /^hr-(attendance|clock)\.dto\.ts$/.test(f),
    )) {
      const source = readFileSync(join(dir, file), 'utf8');
      const requestBlocks = source
        .split(/\n(?=export class )/)
        .filter((block) => !/^export class \w*Response/.test(block));
      for (const block of requestBlocks) {
        for (const match of block.matchAll(
          /((?: {2}@[^\n]+\n)+) {2}(note|reason)[?!]?: string/g,
        )) {
          expect(match[1]).toContain('MaxLength');
        }
      }
    }
  });

  const vehicle = { make: 'VW', model: 'Golf', year: 2020 };
  it('vehicle plate: too long and special characters only are 400', async () => {
    expect(
      await rejection(CreateVehicleDto, { ...vehicle, plate: 'W'.repeat(16) }),
    ).toMatchObject({
      code: 'VEHICLE_FIELD_TOO_LONG',
    });
    expect(
      await rejection(CreateVehicleDto, { ...vehicle, plate: '---' }),
    ).toMatchObject({
      code: 'VEHICLE_PLATE_INVALID',
    });
    await expect(
      run(CreateVehicleDto, { ...vehicle, plate: 'W-12345A' }),
    ).resolves.toMatchObject({ plate: 'W-12345A' });
  });

  it('vehicle make/model: 101 characters are VEHICLE_FIELD_TOO_LONG', async () => {
    expect(
      await rejection(CreateVehicleDto, { ...vehicle, make: 'm'.repeat(101) }),
    ).toMatchObject({
      code: 'VEHICLE_FIELD_TOO_LONG',
    });
  });
});
