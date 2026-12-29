import { ApiProperty } from '@nestjs/swagger';

/** An open purchase order that brings a part of this line. No prices. */
export class PartSupplyOrderDto {
  @ApiProperty()
  purchaseOrderId!: string;

  @ApiProperty()
  orderNumber!: string;

  @ApiProperty()
  vendorName!: string;

  @ApiProperty({
    type: String,
    format: 'date',
    nullable: true,
    description: 'Expected delivery day of the purchase order.',
  })
  expectedDate!: string | null;

  @ApiProperty({ description: 'The expected delivery day has passed.' })
  overdue!: boolean;
}

/** A shipped stock transfer of the work order that still brings this article. */
export class PartSupplyTransferDto {
  @ApiProperty()
  transferId!: string;

  @ApiProperty()
  transferNumber!: string;

  @ApiProperty()
  fromSiteName!: string;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  neededBy!: string | null;
}

export class PartSupplyLineDto {
  @ApiProperty({ description: 'Work order line or sales order item.' })
  lineId!: string;

  @ApiProperty({ type: [PartSupplyOrderDto] })
  orders!: PartSupplyOrderDto[];

  @ApiProperty({ type: [PartSupplyTransferDto] })
  transfers!: PartSupplyTransferDto[];
}

/** A stock transfer to the active site that still brings the article of a line. */
export class PartSupplyOpenTransferDto {
  @ApiProperty()
  transferId!: string;

  @ApiProperty()
  transferNumber!: string;

  @ApiProperty()
  fromSiteName!: string;

  @ApiProperty({ enum: ['REQUESTED', 'APPROVED', 'SHIPPED'] })
  status!: 'REQUESTED' | 'APPROVED' | 'SHIPPED';
}

export class PartLineStockDto {
  @ApiProperty()
  lineId!: string;

  @ApiProperty({
    enum: ['RESERVED', 'PARTIAL', 'MISSING'],
    description:
      'RESERVED: held for the line. PARTIAL: only part is covered. MISSING: nothing is.',
  })
  state!: 'RESERVED' | 'PARTIAL' | 'MISSING';

  @ApiProperty({
    description:
      'Quantity neither reservation nor free stock of the site covers.',
  })
  missingQty!: number;

  @ApiProperty({
    type: [PartSupplyOpenTransferDto],
    description:
      'Open transfers of this work order for the article; empty for a covered line.',
  })
  openTransfers!: PartSupplyOpenTransferDto[];
}

export class PartSupplyDto {
  @ApiProperty({
    type: [PartSupplyLineDto],
    description: 'Only lines with something on the way.',
  })
  lines!: PartSupplyLineDto[];

  @ApiProperty({
    type: [String],
    description:
      'Open part lines that free stock of the site cannot cover (requested or on order); empty for sales orders.',
  })
  missingLineIds!: string[];

  @ApiProperty({
    type: [PartLineStockDto],
    description:
      'Where open part lines of a work order stand (AUT-4057); empty for sales orders.',
  })
  stock!: PartLineStockDto[];
}
