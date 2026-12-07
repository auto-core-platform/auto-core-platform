import { applyDecorators } from '@nestjs/common';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional } from 'class-validator';

/** Optional opt-in for a retroactive scheduled start (AUT-2062). */
export function AllowPastStartField(): PropertyDecorator {
  return applyDecorators(
    ApiPropertyOptional({
      description:
        'Explicitly allow a scheduled start in the past (retroactive entry). Without it the API rejects starts before now minus tolerance.',
    }),
    IsOptional(),
    IsBoolean(),
  );
}
