import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsUUID,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

/** Most orders one handover takes. */
const MAX_BULK_SERVICE_ADVISOR_ORDERS = 100;

export class BulkServiceAdvisorOrderDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all')
  id!: string;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'Service advisor the caller saw; null when it saw none.',
  })
  @ValidateIf((_dto, value: unknown) => value !== null)
  @IsUUID('all')
  expectedServiceAdvisorId!: string | null;
}

export class BulkServiceAdvisorDto {
  @ApiProperty({
    type: [BulkServiceAdvisorOrderDto],
    minItems: 1,
    maxItems: MAX_BULK_SERVICE_ADVISOR_ORDERS,
    description: 'Orders of the active site, each id once',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_BULK_SERVICE_ADVISOR_ORDERS)
  @ArrayUnique((order: BulkServiceAdvisorOrderDto | null) => order?.id)
  @ValidateNested({ each: true })
  @Type(() => BulkServiceAdvisorOrderDto)
  orders!: BulkServiceAdvisorOrderDto[];

  @ApiProperty({
    format: 'uuid',
    description: 'The new service advisor, an active employee',
  })
  @IsUUID('all')
  serviceAdvisorId!: string;
}

export class BulkServiceAdvisorFailureDto {
  @ApiProperty({ format: 'uuid' })
  orderId!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'null when the order is not at this site',
  })
  orderNumber!: string | null;

  @ApiProperty({
    description:
      'WORKSHOP_ORDER_NOT_FOUND, WORKSHOP_ORDER_FIELD_STALE, WORKSHOP_ORDER_ALREADY_INVOICED, WORKSHOP_ORDER_CANCELLED or WORKSHOP_STOCK_PREP_COMPLETED',
  })
  code!: string;
}

export class BulkServiceAdvisorResponseDto {
  @ApiProperty()
  changed!: number;

  @ApiProperty({ description: 'Orders that already had this advisor' })
  unchanged!: number;

  @ApiProperty({
    type: [BulkServiceAdvisorFailureDto],
    description: 'Orders that were left as they are; the others are changed',
  })
  failed!: BulkServiceAdvisorFailureDto[];
}
