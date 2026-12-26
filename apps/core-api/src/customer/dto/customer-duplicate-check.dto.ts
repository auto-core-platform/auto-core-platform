import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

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

  @ApiPropertyOptional({ description: 'E-mail, case is ignored' })
  @IsOptional()
  @IsString()
  @MaxLength(254)
  email?: string;

  @ApiPropertyOptional({
    description: 'Customer to leave out (the edited one)',
  })
  @IsOptional()
  @IsUUID()
  exclude_id?: string;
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

  @ApiProperty({ enum: ['email', 'phone', 'vat_id'], isArray: true })
  match_reasons!: Array<'email' | 'phone' | 'vat_id'>;
}

export class CustomerDuplicateCheckResponseDto {
  @ApiProperty({ type: () => [CustomerDuplicateDto] })
  data!: CustomerDuplicateDto[];
}
