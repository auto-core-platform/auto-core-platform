import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { VehiclePurchasePaymentWay } from '@prisma/client';
import { MaxVehiclePrice } from '../../dto/vehicle-price-limit.js';
import { VehiclePayableContractDto } from '../../payables/dto/vehicle-payable.dto.js';

const trimToNull = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || null : value;

/** Every answer may still be missing: the card saves while it is filled in. */
export class SavePurchaseContractDetailsDto {
  @ApiPropertyOptional({ enum: VehiclePurchasePaymentWay, nullable: true })
  @IsOptional()
  @IsEnum(VehiclePurchasePaymentWay)
  payment_way?: VehiclePurchasePaymentWay | null;

  @ApiPropertyOptional({ type: Boolean, nullable: true })
  @IsOptional()
  @IsBoolean()
  loan_open?: boolean | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 100 })
  @ValidateIf((dto: SavePurchaseContractDetailsDto) => !!dto.loan_open)
  @IsOptional()
  @Transform(trimToNull)
  @IsString()
  @MaxLength(100)
  loan_bank?: string | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  @ValidateIf((dto: SavePurchaseContractDetailsDto) => !!dto.loan_open)
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @MaxVehiclePrice()
  loan_amount?: number | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 2000 })
  @IsOptional()
  @Transform(trimToNull)
  @IsString()
  @MaxLength(2000)
  known_accidents?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 2000 })
  @IsOptional()
  @Transform(trimToNull)
  @IsString()
  @MaxLength(2000)
  known_defects?: string | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 0,
    maximum: 20,
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(20)
  key_count?: number | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 500 })
  @IsOptional()
  @Transform(trimToNull)
  @IsString()
  @MaxLength(500)
  handed_over_documents?: string | null;
}

export class PurchaseContractTextDto {
  @ApiProperty()
  version!: string;

  @ApiProperty()
  lawyer_confirmed!: boolean;
}

export class PurchaseContractDetailsDto {
  @ApiProperty({
    type: String,
    enum: VehiclePurchasePaymentWay,
    nullable: true,
  })
  payment_way!: VehiclePurchasePaymentWay | null;

  @ApiProperty({ type: Boolean, nullable: true })
  loan_open!: boolean | null;

  @ApiProperty({ type: String, nullable: true })
  loan_bank!: string | null;

  @ApiProperty({ type: String, nullable: true })
  loan_amount!: string | null;

  @ApiProperty({ type: String, nullable: true })
  known_accidents!: string | null;

  @ApiProperty({ type: String, nullable: true })
  known_defects!: string | null;

  @ApiProperty({ type: Number, nullable: true })
  key_count!: number | null;

  @ApiProperty({ type: String, nullable: true })
  handed_over_documents!: string | null;
}

export class PurchaseContractVersionDto {
  @ApiProperty()
  version!: number;

  @ApiProperty()
  text_version!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  created_at!: Date;
}

export class PurchaseContractStateDto {
  @ApiProperty({ type: PurchaseContractDetailsDto })
  details!: PurchaseContractDetailsDto;

  @ApiProperty({
    type: [PurchaseContractVersionDto],
    description: 'Newest first.',
  })
  versions!: PurchaseContractVersionDto[];

  @ApiProperty({
    description: 'The newest version shows the purchase as it is now.',
  })
  up_to_date!: boolean;

  @ApiProperty({ type: VehiclePayableContractDto, nullable: true })
  signed_copy!: VehiclePayableContractDto | null;
}
