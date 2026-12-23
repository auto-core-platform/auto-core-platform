import { ApiProperty } from '@nestjs/swagger';

export class SupplementaryBillingResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: ['COMPLETED'] })
  status!: 'COMPLETED';
}
