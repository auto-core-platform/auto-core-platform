import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsNotEmpty,
  IsNumber,
  IsPositive,
  Min,
  IsOptional,
  IsString,
  IsUUID,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateSalesOrderItemDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsUUID()
  @IsOptional()
  catalog_item_id?: string;

  @ApiProperty({ description: 'Line description; trimmed, must not be blank.' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty({ message: 'description must not be blank' })
  description!: string;

  @ApiProperty({ description: 'Quantity, must be greater than 0.' })
  @IsNumber({ maxDecimalPlaces: 3 })
  @IsPositive({ message: 'quantity must be greater than 0' })
  quantity!: number;

  @ApiProperty({ description: 'Unit price, must not be negative.' })
  @IsNumber()
  @Min(0, { message: 'unit_price must not be negative' })
  unit_price!: number;

  @ApiPropertyOptional()
  @IsNumber()
  @IsOptional()
  tax_rate?: number;
}

export class CreateSalesOrderDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  customer_id!: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsUUID()
  @IsOptional()
  vehicle_id?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  notes?: string;

  @ApiProperty({ type: [CreateSalesOrderItemDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateSalesOrderItemDto)
  items!: CreateSalesOrderItemDto[];
}
