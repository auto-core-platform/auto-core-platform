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

/** AUT-4530: handed over orders of one invoice recipient, site and month, not billed yet. */
export class UnbilledDeliveryGroupDto {
  @ApiProperty()
  recipient_customer_id!: string;

  @ApiProperty()
  customer_name!: string;

  @ApiProperty()
  site_id!: string;

  @ApiProperty()
  site_name!: string;

  @ApiProperty({
    description: 'Calendar month of the site.',
    example: '2026-07',
  })
  month!: string;

  @ApiProperty()
  delivery_count!: number;

  @ApiProperty({
    description:
      'Open amount: sum of the frozen line nets without returned goods.',
    example: '0.99',
  })
  net!: string;

  @ApiProperty({
    description: 'Net plus VAT, worked out once per rate on the sum.',
    example: '1.19',
  })
  gross!: string;

  @ApiProperty({ type: String, format: 'date' })
  oldest_delivery_date!: string;

  @ApiProperty({ description: 'Days since the oldest delivery.' })
  age_days!: number;

  @ApiProperty({ description: 'The month is over at the site.' })
  month_finished!: boolean;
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

  @ApiProperty({ description: 'Number of unbilled deliveries.' })
  unbilled_delivery_total!: number;
}

/** AUT-4540: one page of the deliveries that wait for the collective invoice. */
export class UnbilledDeliveriesResponseDto {
  @ApiProperty({
    type: [UnbilledDeliveryGroupDto],
    description: 'Of all authorized sites, oldest month first.',
  })
  groups!: UnbilledDeliveryGroupDto[];

  @ApiProperty({
    description: 'The last page when a later one was asked for.',
  })
  page!: number;

  @ApiProperty({ description: 'At least 1.' })
  page_count!: number;

  @ApiProperty({ description: 'Groups of all pages.' })
  group_count!: number;
}
