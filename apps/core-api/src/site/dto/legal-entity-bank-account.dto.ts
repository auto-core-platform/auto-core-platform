import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

export class CreateLegalEntityBankAccountDto {
  @ApiProperty({ maxLength: 42, description: 'IBAN, spaces allowed' })
  @IsString()
  @MaxLength(42)
  iban!: string;

  @ApiPropertyOptional({ maxLength: 80, description: 'e.g. bank name' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  label?: string;
}

export class LegalEntityBankAccountDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  iban!: string;

  @ApiProperty({ type: String, nullable: true })
  label!: string | null;
}
