import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { InventoryCountScope, InventoryCountStatus } from '@prisma/client';

export class InventoryCountEntryResponseDto {
  @ApiProperty() id!: string;
  @ApiProperty() quantity!: string;
  @ApiProperty() countedAt!: string;
  @ApiPropertyOptional({ nullable: true }) countedByUserId!: string | null;
  @ApiPropertyOptional({ nullable: true }) installationId!: string | null;
  @ApiProperty() ledgerSeqAtCount!: string;
}

export class InventoryCountLineResponseDto {
  @ApiProperty() id!: string;
  @ApiProperty() catalogItemId!: string;
  @ApiProperty() sku!: string;
  @ApiProperty() itemName!: string;
  @ApiProperty() locationId!: string;
  @ApiProperty() locationCode!: string;
  @ApiPropertyOptional({
    nullable: true,
    description: 'Hidden (null) while a blind count is in progress.',
  })
  expectedQtySnapshot!: string | null;
  @ApiProperty() addedOnScanner!: boolean;
  @ApiPropertyOptional({ nullable: true }) countedQty!: string | null;
  @ApiProperty({ type: [InventoryCountEntryResponseDto] })
  entries!: InventoryCountEntryResponseDto[];
}

export class InventoryCountResponseDto {
  @ApiProperty() id!: string;
  @ApiProperty() countNumber!: string;
  @ApiProperty() siteId!: string;
  @ApiPropertyOptional({ nullable: true }) description!: string | null;
  @ApiProperty({ enum: InventoryCountScope }) scope!: InventoryCountScope;
  @ApiPropertyOptional({ nullable: true }) rootLocationId!: string | null;
  @ApiProperty({ type: [String] }) itemIds!: string[];
  @ApiProperty() effectiveDate!: string;
  @ApiProperty() blindCount!: boolean;
  @ApiProperty({ enum: InventoryCountStatus }) status!: InventoryCountStatus;
  @ApiProperty() version!: number;
  @ApiProperty({ type: [String] }) finishedCounterIds!: string[];
  @ApiPropertyOptional({ nullable: true }) openedAt!: string | null;
  @ApiPropertyOptional({ nullable: true }) completedAt!: string | null;
  @ApiPropertyOptional({ nullable: true }) postedAt!: string | null;
  @ApiPropertyOptional({ nullable: true }) cancelledAt!: string | null;
  @ApiProperty() createdAt!: string;
  @ApiProperty({ type: [InventoryCountLineResponseDto] })
  lines!: InventoryCountLineResponseDto[];
}
