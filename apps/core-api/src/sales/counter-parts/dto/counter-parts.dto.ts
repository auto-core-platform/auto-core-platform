import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { SalesPartCancelDecision } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsNumber,
  IsOptional,
  IsUUID,
  Max,
  Min,
  ValidateNested,
  IsBoolean,
} from 'class-validator';
import { MAX_PURCHASE_ORDER_UNIT_COST } from '../../../purchase/purchase-order-limits.js';
import {
  COUNTER_LINE_STATES,
  type CounterLineState,
} from '../counter-parts.helpers.js';

export class CounterOrderLineDto {
  @ApiProperty()
  @IsUUID()
  salesOrderItemId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  @Max(MAX_PURCHASE_ORDER_UNIT_COST)
  unitCost?: number;
}

export class CreateCounterSupplierOrderDto {
  @ApiProperty()
  @IsUUID()
  vendorId!: string;

  @ApiProperty({ type: [CounterOrderLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ArrayUnique((line: CounterOrderLineDto) => line.salesOrderItemId)
  @ValidateNested({ each: true })
  @Type(() => CounterOrderLineDto)
  lines!: CounterOrderLineDto[];

  @ApiPropertyOptional({
    description:
      'The user confirmed ordering parts of a brand the supplier is not assigned (VENDOR_BRAND_NOT_SUPPORTED).',
  })
  @IsOptional()
  @IsBoolean()
  confirmOtherBrands?: boolean;
}

export class DecideCounterCancellationDto {
  @ApiProperty({ enum: SalesPartCancelDecision })
  @IsEnum(SalesPartCancelDecision)
  decision!: SalesPartCancelDecision;
}

export class CounterDemandLineDto {
  @ApiProperty() salesOrderItemId!: string;
  @ApiProperty() salesOrderId!: string;
  @ApiProperty() orderNumber!: string;
  @ApiProperty() customerName!: string;
  @ApiProperty() catalogItemId!: string;
  @ApiProperty() sku!: string;
  @ApiProperty() name!: string;
  @ApiProperty() unit!: string;
  @ApiProperty({ type: Number, nullable: true })
  brandId!: number | null;
  @ApiProperty() shortageQuantity!: string;
  @ApiProperty({ type: String, nullable: true })
  suggestedUnitCost!: string | null;
}

export class CounterSupplierOrderResultDto {
  @ApiProperty() purchaseOrderId!: string;
  @ApiProperty() orderNumber!: string;
}

export class CounterStatusLineDto {
  @ApiProperty() salesOrderItemId!: string;
  @ApiProperty() description!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    enum: COUNTER_LINE_STATES,
    description:
      'PREPARED: on a supplier order that has not been sent to the supplier yet.',
  })
  state!: CounterLineState | null;
  @ApiProperty() quantity!: string;
  @ApiProperty() readyQuantity!: string;
  @ApiProperty() missingQuantity!: string;
  @ApiProperty({
    description: 'Still expected from the supplier, prepared orders included.',
  })
  onOrderQuantity!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The supplier order that still has to be sent.',
  })
  preparedOrderId!: string | null;
  @ApiProperty({ type: String, nullable: true })
  storagePlace!: string | null;
}

export class CounterCancellationDto {
  @ApiProperty() purchaseOrderItemId!: string;
  @ApiProperty() purchaseOrderId!: string;
  @ApiProperty() purchaseOrderNumber!: string;
  @ApiProperty() partName!: string;
  @ApiProperty() quantity!: string;
  @ApiProperty() receivedQuantity!: string;
  @ApiProperty({ description: 'The supplier already knows of the order.' })
  sent!: boolean;
}

export class CounterOrderStatusDto {
  @ApiProperty({ type: [CounterStatusLineDto] })
  lines!: CounterStatusLineDto[];
  @ApiProperty({ type: [CounterCancellationDto] })
  cancellations!: CounterCancellationDto[];
  @ApiProperty() everythingThere!: boolean;
  @ApiProperty({ description: 'False without a usable e-mail address.' })
  canEmail!: boolean;
  @ApiProperty({ type: String, nullable: true })
  phone!: string | null;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' })
  emailSentAt!: Date | null;
  @ApiProperty({ description: 'The pickup e-mail did not go out.' })
  emailFailed!: boolean;
}

export class CounterPickupDto {
  @ApiProperty() salesOrderId!: string;
  @ApiProperty() orderNumber!: string;
  @ApiProperty() customerName!: string;
  @ApiProperty({ type: String, nullable: true })
  phone!: string | null;
  @ApiProperty({ type: String, nullable: true })
  storagePlace!: string | null;
  @ApiProperty() daysWaiting!: number;
  @ApiProperty() overdue!: boolean;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' })
  emailSentAt!: Date | null;
  @ApiProperty({ description: 'The pickup e-mail did not go out.' })
  emailFailed!: boolean;
}
