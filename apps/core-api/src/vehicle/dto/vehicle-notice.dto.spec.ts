import { describe, expect, it } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ResolveVehicleNoticeDto } from './vehicle-notice.dto.js';

describe('ResolveVehicleNoticeDto', () => {
  it('trims the resolution note so a blank note becomes empty', async () => {
    const dto = plainToInstance(ResolveVehicleNoticeDto, {
      status: 'DISMISSED',
      resolution_reason: 'OTHER',
      resolution_note: '   ',
    });

    await expect(validate(dto)).resolves.toEqual([]);
    expect(dto.resolution_note).toBe('');
  });

  it('rejects an unknown reason and a note over 500 characters', async () => {
    const dto = plainToInstance(ResolveVehicleNoticeDto, {
      resolution_reason: 'BECAUSE',
      resolution_note: 'x'.repeat(501),
    });

    const errors = await validate(dto);

    expect(errors.map((error) => error.property).sort()).toEqual([
      'resolution_note',
      'resolution_reason',
    ]);
  });
});
