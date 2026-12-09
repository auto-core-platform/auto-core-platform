import { ApiProperty } from '@nestjs/swagger';

export class BillableOrderDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  order_number!: string;

  @ApiProperty()
  customer_name!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  completed_at!: string;
}

export class BillableOrdersResponseDto {
  @ApiProperty({ description: 'Completed sales orders without an invoice.' })
  sales_order_total!: number;

  @ApiProperty({ description: 'Completed workshop orders without an invoice.' })
  workshop_order_total!: number;

  @ApiProperty({ description: 'Sum of both order types.' })
  total!: number;

  @ApiProperty({ type: [BillableOrderDto], description: 'Capped preview.' })
  sales_orders!: BillableOrderDto[];

  @ApiProperty({ type: [BillableOrderDto], description: 'Capped preview.' })
  workshop_orders!: BillableOrderDto[];
}
