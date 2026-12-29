import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CostBearer } from '@prisma/client';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

/** AUT-4749: the user's answer to the price question of a payer change. */
export class WorkshopPriceDecisionDto {
  @ApiProperty({ enum: ['NEW', 'KEEP'] })
  @IsIn(['NEW', 'KEEP'])
  choice!: 'NEW' | 'KEEP';

  @ApiPropertyOptional({
    description: 'With NEW: also recalculate the prices entered by hand.',
  })
  @IsBoolean()
  @IsOptional()
  recalculateManual?: boolean;

  @ApiProperty({
    description:
      'State returned by the preview. When the task or a new price changed since, nothing is saved: 409 WORKSHOP_PAYER_CHANGE_STALE.',
  })
  @IsString()
  @MaxLength(64)
  state!: string;

  @ApiProperty({
    format: 'uuid',
    description: 'Id chosen by the client, to undo this change.',
  })
  @IsUUID()
  changeId!: string;
}

export class PreviewWorkshopPayerChangeDto {
  @ApiPropertyOptional({ enum: CostBearer })
  @IsEnum(CostBearer)
  @IsOptional()
  costBearer?: CostBearer;

  @ApiPropertyOptional({ format: 'uuid', nullable: true, type: String })
  @IsUUID()
  @IsOptional()
  payerCustomerId?: string | null;
}

export class UndoWorkshopPayerChangeDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  changeId!: string;
}

export class WorkshopPayerPriceLineDto {
  @ApiProperty() lineId!: string;
  @ApiProperty() itemNo!: string;
  @ApiProperty() description!: string;
  @ApiProperty({ description: 'Entered by hand: stays unless asked.' })
  manual!: boolean;
  @ApiProperty() oldUnitPrice!: string;
  @ApiProperty() newUnitPrice!: string;
  @ApiProperty({ type: String, nullable: true })
  oldDiscountPercent!: string | null;
  @ApiProperty({ type: String, nullable: true })
  newDiscountPercent!: string | null;
}

export class WorkshopUnresolvedPriceLineDto {
  @ApiProperty() lineId!: string;
  @ApiProperty() description!: string;
  @ApiProperty() unitPrice!: string;
}

export class WorkshopPayerChangePreviewDto {
  @ApiProperty({
    type: () => WorkshopUnresolvedPriceLineDto,
    isArray: true,
    description:
      'Labor at a payer rate with no customer price to go back to: it keeps its rate.',
  })
  unresolved!: WorkshopUnresolvedPriceLineDto[];
  @ApiProperty() state!: string;
  @ApiProperty({ type: () => WorkshopPayerPriceLineDto, isArray: true })
  lines!: WorkshopPayerPriceLineDto[];
  @ApiProperty({ description: 'Net of the task now.' }) oldTotal!: string;
  @ApiProperty({ description: 'Net of the task with the new prices.' })
  newTotal!: string;
  @ApiProperty({
    description: 'Net when hand-entered prices are recalculated.',
  })
  newTotalWithManual!: string;
}
