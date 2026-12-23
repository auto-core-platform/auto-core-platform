import { ApiProperty } from '@nestjs/swagger';
import { IsDateString, Matches } from 'class-validator';

export class AdvanceLockDateDto {
  @ApiProperty({
    description:
      'New lock date (yyyy-MM-dd): before today and not before the stored one.',
  })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  lock_date!: string;
}

export class LockDateResponseDto {
  @ApiProperty({ type: String })
  legal_entity_id!: string;

  @ApiProperty({ type: String, description: 'Lock date as yyyy-MM-dd.' })
  lock_date!: string;
}
