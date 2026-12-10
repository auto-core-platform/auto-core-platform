import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, Matches } from 'class-validator';

export class BoardActiveQueryDto {
  @ApiPropertyOptional({
    type: String,
    format: 'date',
    example: '2026-12-07',
    description:
      'Board day (YYYY-MM-DD, Europe/Vienna). Shows orders starting on or before that day, orders already on the floor and unplanned orders; later appointments are left out. Defaults to today.',
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'date must be YYYY-MM-DD' })
  date?: string;

  @ApiPropertyOptional({
    enum: ['true', 'false'],
    description:
      'Also return orders completed or invoiced on the board day, for the status view.',
  })
  @IsOptional()
  @IsIn(['true', 'false'])
  includeDone?: string;
}
