import { ApiProperty } from '@nestjs/swagger';
import {
  ShortageVendorCostDto,
  ShortageVendorUseDto,
} from '../../../parts-requisition/dto/parts-shortage-response.dto.js';

export class ReplenishmentLineDto {
  @ApiProperty({ format: 'uuid' })
  catalogItemId!: string;

  @ApiProperty()
  sku!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  unit!: string;

  @ApiProperty({ type: 'integer', nullable: true })
  brandId!: number | null;

  @ApiProperty({ type: String, nullable: true })
  brandName!: string | null;

  @ApiProperty({ description: 'Available stock at the active site.' })
  available!: number;

  @ApiProperty({
    description:
      'Ordered (drafts included) or in transit and not claimed by a counter order or workshop job.',
  })
  onOrder!: number;

  @ApiProperty()
  minStock!: number;

  @ApiProperty({ type: Number, nullable: true })
  refillTo!: number | null;

  @ApiProperty({ description: 'Proposed order quantity.' })
  quantity!: number;

  @ApiProperty({ type: String, nullable: true })
  suggestedUnitCost!: string | null;

  @ApiProperty({ type: [ShortageVendorCostDto] })
  vendorCosts!: ShortageVendorCostDto[];

  @ApiProperty({ type: [ShortageVendorUseDto] })
  vendorHistory!: ShortageVendorUseDto[];

  @ApiProperty({ description: 'An active vendor carries the article brand.' })
  brandHasVendor!: boolean;
}
