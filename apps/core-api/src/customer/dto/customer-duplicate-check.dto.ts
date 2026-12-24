import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

export class CustomerDuplicateCheckQueryDto {
  @ApiPropertyOptional({ description: 'Phone number in any spelling' })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  phone?: string;

  @ApiPropertyOptional({ description: 'UID, spaces and case are ignored' })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  vat_id?: string;
}

export class CustomerDuplicateDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  display_name!: string;

  @ApiProperty({ type: String, nullable: true })
  phone!: string | null;

  @ApiProperty({ type: String, nullable: true })
  vat_id!: string | null;

  @ApiProperty({ enum: ['phone', 'vat_id'], isArray: true })
  match_reasons!: Array<'phone' | 'vat_id'>;
}

export class CustomerDuplicateCheckResponseDto {
  @ApiProperty({ type: () => [CustomerDuplicateDto] })
  data!: CustomerDuplicateDto[];
}
