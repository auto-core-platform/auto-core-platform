import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayNotEmpty,
  IsArray,
  IsInt,
  IsNumber,
  IsOptional,
  IsUUID,
  Min,
  ValidateNested,
} from 'class-validator';

export class PartsRequisitionItemDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  workshopTaskLineItemId!: string;

  @ApiProperty({
    example: 1.5,
    minimum: 0.001,
    multipleOf: 0.001,
    type: 'number',
  })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  quantity!: number;
}

export class CreatePartsRequisitionDto {
  @ApiPropertyOptional({
    description:
      'Vehicle-make Brand the sheet is raised for. Omit for vehicles that are not linked to a brand; then every line must belong to such a vehicle.',
    example: 1,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  vehicleMakeBrandId?: number;

  @ApiProperty({ type: [PartsRequisitionItemDto] })
  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => PartsRequisitionItemDto)
  items!: PartsRequisitionItemDto[];
}
