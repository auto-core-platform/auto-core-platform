import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CustomerBlockLevel, DiscountType } from '@prisma/client';

export class CollectivePreviewNamedDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;
}

export class CollectivePreviewVatDto {
  @ApiProperty({ example: '20.00' })
  rate!: string;

  @ApiProperty({ example: '314.00' })
  net!: string;

  @ApiProperty({
    description: 'Worked out once on the net of this rate.',
    example: '62.80',
  })
  tax!: string;
}

export class CollectivePreviewBlockedCustomerDto extends CollectivePreviewNamedDto {
  @ApiProperty({ enum: CustomerBlockLevel, enumName: 'CustomerBlockLevel' })
  block_level!: CustomerBlockLevel;

  @ApiProperty({ type: String, nullable: true })
  block_reason!: string | null;
}

export class CollectivePreviewProblemDto {
  @ApiProperty({
    description: 'Error code that issuing would answer with.',
    example: 'CUSTOMER_IDENTITY_INCOMPLETE',
  })
  code!: string;

  @ApiPropertyOptional({ type: [String], example: ['address_street'] })
  missing_fields?: string[];

  @ApiPropertyOptional({
    description: 'Line of this invoice, counted from 1.',
    example: '2',
  })
  line_number?: string;

  @ApiPropertyOptional({ example: '20.00' })
  tax_rate?: string;
}

export class CollectivePreviewLineDto {
  @ApiProperty({ description: 'Id of the delivery line.' })
  id!: string;

  @ApiProperty({ type: String, nullable: true })
  part_number!: string | null;

  @ApiProperty()
  description!: string;

  @ApiProperty({
    description: 'Open quantity, without returned goods.',
    example: '4.000',
  })
  quantity!: string;

  @ApiProperty({ type: String, nullable: true })
  unit!: string | null;

  @ApiProperty({ example: '12.50' })
  unit_price!: string;

  @ApiProperty({
    enum: DiscountType,
    enumName: 'DiscountType',
    nullable: true,
  })
  line_discount_type!: DiscountType | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'As the invoice prints it: after a return only the share of a flat discount for the open quantity.',
  })
  line_discount_value!: string | null;

  @ApiProperty({ example: '50.00' })
  net_amount!: string;

  @ApiProperty({ example: '20.00' })
  tax_rate!: string;
}

export class CollectivePreviewDeliveryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ example: 'LS-2026-000123' })
  delivery_number!: string;

  @ApiProperty({
    type: String,
    format: 'date',
    description: 'Calendar day of the site.',
  })
  delivery_date!: string;

  @ApiProperty()
  sales_order_id!: string;

  @ApiProperty()
  order_number!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: "AUT-4910: the customer's order number of that order.",
  })
  customer_order_number!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Only set when somebody else ordered than the recipient.',
  })
  ordering_customer_name!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Who fetched the goods. Not printed on the invoice.',
  })
  picked_up_by!: string | null;

  @ApiProperty({ example: '50.00' })
  net!: string;

  @ApiProperty({ type: () => [CollectivePreviewLineDto] })
  lines!: CollectivePreviewLineDto[];
}

/** One invoice of the preview without its deliveries. */
export class CollectivePreviewSummaryDto {
  @ApiProperty({
    description: 'Send it back to issue exactly this invoice.',
  })
  fingerprint!: string;

  @ApiProperty()
  delivery_count!: number;

  @ApiProperty()
  line_count!: number;

  @ApiProperty({ example: '314.00' })
  total_net!: string;

  @ApiProperty({ example: '62.80' })
  total_tax!: string;

  @ApiProperty({ example: '376.80' })
  total_gross!: string;

  @ApiProperty({ type: () => [CollectivePreviewVatDto] })
  vat!: CollectivePreviewVatDto[];

  @ApiProperty({
    type: () => [CollectivePreviewBlockedCustomerDto],
    description: 'Only an owner with a reason can issue then.',
  })
  blocked_customers!: CollectivePreviewBlockedCustomerDto[];

  @ApiProperty({
    description:
      'AUT-4910: the recipient needs an order number and a delivery has none. Only an owner or admin with a reason can issue then.',
  })
  missing_order_number!: boolean;

  @ApiProperty({
    type: () => [CollectivePreviewProblemDto],
    description: 'Empty when the invoice can be issued.',
  })
  problems!: CollectivePreviewProblemDto[];
}

export class CollectivePreviewPartDto extends CollectivePreviewSummaryDto {
  @ApiProperty({
    type: () => [CollectivePreviewDeliveryDto],
    description: 'By date and number.',
  })
  deliveries!: CollectivePreviewDeliveryDto[];
}

/** AUT-4537: what one recipient, site and month would be billed. */
export class CollectiveInvoicePreviewDto {
  @ApiProperty({ type: () => CollectivePreviewNamedDto })
  recipient!: CollectivePreviewNamedDto;

  @ApiProperty({ type: () => CollectivePreviewNamedDto })
  site!: CollectivePreviewNamedDto;

  @ApiProperty({ example: '2026-12' })
  month!: string;

  @ApiProperty({ description: 'The month is over at the site.' })
  month_finished!: boolean;

  @ApiProperty({
    description:
      'With an invoice of today the VAT may have to be reported for an earlier month.',
  })
  vat_may_belong_to_old_month!: boolean;

  @ApiProperty({
    type: () => [CollectivePreviewPartDto],
    description:
      'One entry per invoice: more than one only above 250 deliveries or 1,000 lines, empty when nothing is open.',
  })
  parts!: CollectivePreviewPartDto[];
}
