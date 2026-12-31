import { ApiProperty } from '@nestjs/swagger';
import { SalesDeliveryResponseDto } from './sales-delivery-response.dto.js';

export class SalesDeliveryDetailLineDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  sales_order_item_id!: string;

  @ApiProperty()
  description!: string;

  @ApiProperty({ type: String, nullable: true })
  part_number!: string | null;

  @ApiProperty({ type: String, nullable: true })
  unit!: string | null;

  @ApiProperty({ description: 'Delivered quantity.', example: '4' })
  quantity!: string;

  @ApiProperty({
    description: 'Came back before billing.',
    example: '1',
  })
  returned_quantity!: string;

  @ApiProperty({ description: 'Still open for billing.', example: '3' })
  open_quantity!: string;

  @ApiProperty({ example: '37.50' })
  open_net!: string;

  @ApiProperty({
    description:
      'The line has an article: a return needs a storage bin and books the goods back in.',
  })
  books_stock!: boolean;
}

export class SalesDeliveryDetailReturnDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  delivery_line_id!: string;

  @ApiProperty({ example: '1' })
  quantity!: string;

  @ApiProperty({
    type: String,
    format: 'date',
    description: 'Calendar day of the site.',
  })
  return_date!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Null after an erasure of the customer.',
  })
  reason!: string | null;
}

/** AUT-4534: the delivery with its lines, the returns before billing and the open amounts. */
export class SalesDeliveryDetailDto extends SalesDeliveryResponseDto {
  @ApiProperty({ type: () => [SalesDeliveryDetailLineDto] })
  lines!: SalesDeliveryDetailLineDto[];

  @ApiProperty({
    type: () => [SalesDeliveryDetailReturnDto],
    description: 'Newest first.',
  })
  returns!: SalesDeliveryDetailReturnDto[];

  @ApiProperty({ example: '37.50' })
  open_net!: string;

  @ApiProperty({
    description: 'Net plus VAT, worked out once per rate on the sum.',
    example: '45.00',
  })
  open_gross!: string;

  @ApiProperty({
    description: 'Goods of this delivery can still be returned before billing.',
  })
  return_offered!: boolean;
}
