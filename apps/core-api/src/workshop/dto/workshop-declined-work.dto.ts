import { ApiProperty } from '@nestjs/swagger';

/** AUT-3886: one task the customer declined on an estimate of this vehicle. */
export class WorkshopDeclinedWorkDto {
  @ApiProperty()
  title!: string;

  @ApiProperty({ format: 'date-time' })
  declined_at!: string;

  @ApiProperty({ example: '240.00', description: 'Gross as recommended.' })
  gross!: string;

  @ApiProperty()
  estimate_number!: string;

  @ApiProperty()
  workshop_order_id!: string;

  @ApiProperty()
  order_number!: string;
}
