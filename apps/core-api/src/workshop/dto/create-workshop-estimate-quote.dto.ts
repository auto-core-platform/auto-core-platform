import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsNotEmpty, IsOptional, IsUUID } from 'class-validator';
import { CustomerBlockOverrideDto } from '../../common/dto/customer-block-override.dto.js';

/** AUT-1918: customer and vehicle of a new Kostenvoranschlag. No odometer or fuel level: nothing is measured yet. */
export class CreateWorkshopEstimateQuoteDto extends CustomerBlockOverrideDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  @IsNotEmpty()
  customerId!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  @IsNotEmpty()
  vehicleId!: string;

  /** AUT-2539: the customer asked for this estimate (default true). Without it no follow-up call is possible. */
  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  requested_by_customer?: boolean;
}

export class WorkshopEstimateQuoteResponseDto {
  @ApiProperty({ format: 'uuid' })
  orderId!: string;

  @ApiProperty()
  orderNumber!: string;

  @ApiProperty({ format: 'uuid' })
  estimateId!: string;

  @ApiProperty({ example: 'KV-2026-0011' })
  estimateNumber!: string;

  @ApiProperty({
    format: 'uuid',
    description:
      'Id of the newest estimate version: the id that GET/preview/pdf/approve-advisor endpoints expect (AUT-2658).',
  })
  versionId!: string;

  @ApiProperty({
    description: 'Number of the newest estimate version (anchor target).',
    example: 1,
  })
  version!: number;

  @ApiProperty({
    description:
      'True when the vehicle already had an open order (and estimate) that was reused.',
  })
  reused!: boolean;

  @ApiProperty({
    type: [String],
    enum: ['CUSTOMER_NOT_VEHICLE_HOLDER'],
    description:
      'Non-blocking notes. CUSTOMER_NOT_VEHICLE_HOLDER: the customer is not the holder of the vehicle (AUT-2531).',
    example: [],
  })
  warnings!: 'CUSTOMER_NOT_VEHICLE_HOLDER'[];
}
