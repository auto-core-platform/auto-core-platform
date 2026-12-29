import { ApiProperty } from '@nestjs/swagger';

export class WorkshopOrderPartyChangeStatusDto {
  @ApiProperty({
    description:
      'False for an invoiced, cancelled or stock preparation order: nothing to offer.',
  })
  available!: boolean;

  @ApiProperty({
    enum: ['SIGNED', 'ESTIMATE_SENT', 'INVOICE'],
    nullable: true,
    type: String,
    description: 'Why customer and vehicle are fixed; null while changeable.',
  })
  block!: 'SIGNED' | 'ESTIMATE_SENT' | 'INVOICE' | null;

  @ApiProperty({
    description:
      'Only the vehicle is fixed: the order holds records of that car.',
  })
  vehicleBlocked!: boolean;
}
