import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { VehiclePurchaseBillDecision } from '@prisma/client';
import { PaginationMetaDto } from '../../../common/dto/paginated-response.dto.js';

/** Multipart fields arrive as text. */
export class ReconcileVehiclePurchaseBillDto {
  @ApiProperty()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  invoiceNumber!: string;

  @ApiProperty({ description: 'Calendar day YYYY-MM-DD' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  invoiceDate!: string;

  @ApiProperty()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(99999999.99)
  net!: number;

  @ApiProperty()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(99999999.99)
  vat!: number;

  @ApiProperty({
    enum: VehiclePurchaseBillDecision,
    description: 'Ignored when the bill equals the received price',
  })
  @IsIn(Object.values(VehiclePurchaseBillDecision))
  decision!: VehiclePurchaseBillDecision;
}

export class MissingVehicleBillQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(100000)
  page?: number;
}

export class MissingVehicleBillRowDto {
  @ApiProperty() id!: string;
  @ApiProperty() purchase_number!: string;
  @ApiProperty() seller_name!: string;
  @ApiProperty() vehicle!: string;
  @ApiProperty({ description: 'Decimal string' }) amount!: string;
  @ApiProperty({ type: String, format: 'date-time' }) received_at!: string;
  @ApiProperty() age_days!: number;
}

export class MissingVehicleBillPageDto {
  @ApiProperty({ type: [MissingVehicleBillRowDto] })
  data!: MissingVehicleBillRowDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}
