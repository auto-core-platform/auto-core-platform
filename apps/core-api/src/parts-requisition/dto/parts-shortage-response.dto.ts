import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class ShortageOpenOrderDto {
  @ApiProperty({ format: 'uuid' })
  purchaseOrderId!: string;

  @ApiProperty({ example: 'PO-2026-0006' })
  orderNumber!: string;

  @ApiProperty({ type: String, example: '10.000' })
  quantity!: string;
}

export class ShortageOtherSiteStockDto {
  @ApiProperty({ format: 'uuid' })
  siteId!: string;

  @ApiProperty({ example: 'Wien' })
  siteName!: string;

  @ApiProperty({ type: String, example: '5' })
  freeQuantity!: string;
}

export class ShortageOpenTransferDto {
  @ApiProperty({ format: 'uuid' })
  transferId!: string;

  @ApiProperty({ example: 'TR-2026-0018' })
  transferNumber!: string;

  @ApiProperty({ example: 'Wien' })
  fromSiteName!: string;

  @ApiProperty({ enum: ['REQUESTED', 'APPROVED', 'SHIPPED'] })
  status!: 'REQUESTED' | 'APPROVED' | 'SHIPPED';

  @ApiProperty({ type: String, example: '2' })
  quantity!: string;
}

export class ShortageVendorCostDto {
  @ApiProperty({ format: 'uuid' })
  vendorId!: string;

  @ApiProperty({ type: String, example: '11.90' })
  unitCost!: string;
}

export class ShortageVendorUseDto {
  @ApiProperty({ format: 'uuid' })
  vendorId!: string;

  @ApiProperty({ example: 'Teile Nord' })
  vendorName!: string;

  @ApiProperty({ type: [Number], description: 'Brands the vendor carries.' })
  brandIds!: number[];

  @ApiProperty({ type: Date })
  lastOrderedAt!: Date;
}

export class PartsShortageResponseDto {
  @ApiProperty({ format: 'uuid' })
  workshopOrderId!: string;

  @ApiProperty()
  workshopOrderNumber!: string;

  @ApiProperty({ format: 'uuid' })
  workshopTaskId!: string;

  @ApiProperty({ format: 'uuid' })
  workshopTaskLineItemId!: string;

  @ApiProperty()
  itemNo!: string;

  @ApiProperty()
  description!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'Fach 05',
    description: 'Bin where the picker did not find the part (AUT-4108).',
  })
  notFoundBin!: string | null;

  @ApiProperty({ type: String, example: '4.000' })
  lineQuantity!: string;

  @ApiProperty({ type: String, example: '1.500' })
  consumedQuantity!: string;

  @ApiProperty({ type: String, example: '1.000' })
  activeCommitment!: string;

  @ApiProperty({ type: String, example: '1.500' })
  shortageQuantity!: string;

  @ApiProperty({ format: 'uuid' })
  siteId!: string;

  @ApiProperty({
    description: 'Vehicle make label from the workshop order vehicle.',
  })
  vehicleMake!: string;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description: 'Vehicle-make Brand id used to group the requisition sheet.',
  })
  vehicleMakeBrandId!: number | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Licence plate of the workshop order vehicle.',
  })
  plate!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Customer of the workshop order, for display and search.',
  })
  customerName!: string | null;

  @ApiProperty({
    type: Date,
    nullable: true,
    description: 'Scheduled start of the workshop order.',
  })
  scheduledStartAt!: Date | null;

  @ApiProperty({
    type: String,
    nullable: true,
    format: 'uuid',
    description:
      'Catalog item of the line; a line without one cannot be ordered.',
  })
  catalogItemId!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '12.50',
    description: 'Catalog cost price, offered as a default unit cost.',
  })
  suggestedUnitCost!: string | null;

  @ApiProperty({
    type: [String],
    description:
      'Vendors to propose for the catalog item, best first: last ordered from at the active site, then vendor article listings.',
  })
  suggestedVendorIds!: string[];

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Brand of the catalog article (AUT-2757); the vendor must carry it, not the vehicle make.',
  })
  catalogItemBrandId!: number | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Name of the article brand, for messages.',
  })
  catalogItemBrandName!: string | null;

  @ApiProperty({
    type: [ShortageVendorCostDto],
    description:
      'Last purchase price of the article per vendor (vendor articles).',
  })
  vendorCosts!: ShortageVendorCostDto[];

  @ApiProperty({
    type: [ShortageVendorUseDto],
    description:
      'Active vendors the article was ordered from at the active site (cancelled orders excluded), newest first.',
  })
  vendorHistory!: ShortageVendorUseDto[];

  @ApiProperty({
    description:
      'False when the article has a brand that no active vendor carries.',
  })
  brandHasVendor!: boolean;

  @ApiProperty({
    type: String,
    example: '20.000',
    description:
      'Sellable stock of the active site for the catalog item (staging totes and in-transit excluded); 0 without a catalog item.',
  })
  freeQuantity!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    format: 'uuid',
    description:
      'Bin of the active site whose free stock alone covers the whole shortage; null when no single bin does.',
  })
  reserveLocationId!: string | null;

  @ApiProperty({
    type: String,
    example: '10.000',
    description:
      'Quantity of the item still to arrive on sent, not job-bound purchase orders of the active site.',
  })
  openOrderQuantity!: string;

  @ApiProperty({ type: [ShortageOpenOrderDto] })
  openOrders!: ShortageOpenOrderDto[];

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Stock unit of the catalog article.',
  })
  catalogItemUnit!: string | null;

  @ApiProperty({
    type: [ShortageOtherSiteStockDto],
    description:
      'Free stock of the item at the other sites of the same legal entity (stock above zero only).',
  })
  otherSiteStock!: ShortageOtherSiteStockDto[];

  @ApiProperty({
    type: [ShortageOpenTransferDto],
    description:
      'Requested, approved or shipped stock transfers of the item to the active site for this workshop order.',
  })
  openTransfers!: ShortageOpenTransferDto[];
}
