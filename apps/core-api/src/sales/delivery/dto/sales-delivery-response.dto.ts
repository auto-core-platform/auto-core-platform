import { ApiProperty } from '@nestjs/swagger';

export class SalesDeliveryResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  sales_order_id!: string;

  @ApiProperty({ example: 'LS-2026-000123' })
  delivery_number!: string;

  @ApiProperty({
    type: String,
    format: 'date',
    description: 'Calendar day of the site.',
  })
  delivery_date!: string;

  @ApiProperty({ type: String, nullable: true })
  picked_up_by!: string | null;
}
