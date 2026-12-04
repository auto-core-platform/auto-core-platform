import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';

export class CustomerBlockOverrideDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  overrideCustomerBlock?: boolean;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  blockOverrideReason?: string;
}
