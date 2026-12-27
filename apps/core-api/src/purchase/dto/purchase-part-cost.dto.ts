import { ApiProperty } from '@nestjs/swagger';

export class PurchaseVendorCostDto {
  @ApiProperty({ format: 'uuid' })
  vendor_id!: string;

  @ApiProperty()
  last_cost!: number;
}

export class PurchasePartCostDto {
  @ApiProperty({ format: 'uuid' })
  catalogItemId!: string;

  @ApiProperty({ type: Number, nullable: true })
  cost_price!: number | null;

  @ApiProperty({ type: [PurchaseVendorCostDto] })
  vendor_costs!: PurchaseVendorCostDto[];
}
