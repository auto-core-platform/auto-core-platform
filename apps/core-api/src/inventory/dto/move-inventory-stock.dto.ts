import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsNumber, IsOptional, IsUUID, Min } from 'class-validator';

export class MoveInventoryStockDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  fromLocationId!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  toLocationId!: string;

  @ApiProperty({ minimum: 0.001 })
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  quantity!: number;

  @ApiPropertyOptional({ description: 'Make the target bin the default bin.' })
  @IsOptional()
  @IsBoolean()
  setAsDefault?: boolean;
}

export class MoveInventoryStockResponseDto {
  @ApiProperty({ format: 'uuid' })
  movementGroupId!: string;

  @ApiProperty({ format: 'uuid' })
  fromLocationId!: string;

  @ApiProperty({ format: 'uuid' })
  toLocationId!: string;

  @ApiProperty()
  quantity!: string;
}
