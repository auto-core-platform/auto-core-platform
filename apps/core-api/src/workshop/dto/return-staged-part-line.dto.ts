import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNumber, IsOptional, IsUUID, Min } from 'class-validator';

export class ReturnStagedPartLineDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  returnLocationId!: string;

  @ApiPropertyOptional({
    description:
      'Quantity to return to stock. Omit to return all staged parts on this line.',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  quantity?: number;
}
