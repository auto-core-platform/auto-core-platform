import { ApiProperty } from '@nestjs/swagger';
import { CustomerBlockLevel } from '@prisma/client';

export class CustomerContactHintDto {
  @ApiProperty({ enum: CustomerBlockLevel, enumName: 'CustomerBlockLevel' })
  block_level!: CustomerBlockLevel;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Only filled for callers with customer.read.',
  })
  block_reason!: string | null;

  @ApiProperty({
    description:
      'Processing restricted, privacy objection or advertising block: no advertising contact on any channel.',
  })
  do_not_contact!: boolean;
}
