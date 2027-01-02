import { ApiProperty } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

/** Rows of one preview and of one conversion; more are converted in further runs. */
export const HU_AU_CONVERSION_LIMIT = 500;

export class ListHuAuServiceDatesQueryDto {
  @ApiProperty({
    required: false,
    maxLength: 100,
    description: 'Plate, VIN, vehicle, customer, reference or note.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}

export class HuAuServiceDateDto {
  @ApiProperty({ format: 'uuid' })
  notice_id!: string;

  @ApiProperty({ format: 'uuid' })
  vehicle_id!: string;

  @ApiProperty({ type: String, nullable: true })
  plate!: string | null;

  @ApiProperty()
  vehicle!: string;

  @ApiProperty({ type: String, nullable: true })
  customer_name!: string | null;

  @ApiProperty()
  title!: string;

  @ApiProperty({ format: 'date' })
  due_date!: string;

  @ApiProperty({ type: Number, nullable: true })
  due_mileage!: number | null;

  @ApiProperty({ type: String, nullable: true })
  external_ref!: string | null;

  @ApiProperty({ type: String, nullable: true })
  note!: string | null;
}

export class HuAuServiceDatesResponseDto {
  @ApiProperty({ type: [HuAuServiceDateDto] })
  data!: HuAuServiceDateDto[];

  @ApiProperty({
    description: 'All convertible dates that match, not only the listed ones.',
  })
  total!: number;
}

export class ConvertHuAuServiceDatesDto {
  @ApiProperty({ type: [String], maxItems: HU_AU_CONVERSION_LIMIT })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(HU_AU_CONVERSION_LIMIT)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  notice_ids!: string[];
}

export class ConvertHuAuServiceDatesResponseDto {
  @ApiProperty()
  converted!: number;

  @ApiProperty({
    description: 'Selected dates that were no longer convertible.',
  })
  skipped!: number;
}
