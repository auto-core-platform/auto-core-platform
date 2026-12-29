import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

const trimmed = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  );

/** One driver of a hand-over (AUT-3990). There is deliberately no licence number and no copy. */
export class LoanerHandOverDriverDto {
  @ApiPropertyOptional({
    description:
      'The booking customer takes the car; only allowed for the first entry, name and address are then known.',
  })
  @IsOptional()
  @IsBoolean()
  isCustomer?: boolean;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @trimmed()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  name?: string;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @trimmed()
  @IsString()
  @MaxLength(200)
  addressStreet?: string;

  @ApiPropertyOptional({ maxLength: 20 })
  @IsOptional()
  @trimmed()
  @IsString()
  @MaxLength(20)
  addressZip?: string;

  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional()
  @trimmed()
  @IsString()
  @MaxLength(100)
  addressCity?: string;

  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional()
  @trimmed()
  @IsString()
  @MaxLength(100)
  addressCountry?: string;

  @ApiPropertyOptional({ maxLength: 20 })
  @IsOptional()
  @trimmed()
  @IsString()
  @MaxLength(20)
  licenceClass?: string;

  @ApiPropertyOptional({ format: 'date' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsISO8601({ strict: true })
  licenceValidUntil?: string;

  @ApiPropertyOptional({ description: 'Old licences without an expiry date.' })
  @IsOptional()
  @IsBoolean()
  licenceNoExpiry?: boolean;
}

export class LoanerDriverResponseDto {
  @ApiProperty() isCustomer!: boolean;
  @ApiProperty({ type: String, nullable: true }) name!: string | null;
  @ApiProperty({ type: String, nullable: true }) addressStreet!: string | null;
  @ApiProperty({ type: String, nullable: true }) addressZip!: string | null;
  @ApiProperty({ type: String, nullable: true }) addressCity!: string | null;
  @ApiProperty({ type: String, nullable: true }) addressCountry!: string | null;
  @ApiProperty({ type: String, nullable: true }) licenceClass!: string | null;
  @ApiProperty({ type: String, nullable: true, format: 'date' })
  licenceValidUntil!: string | null;
  @ApiProperty() licenceNoExpiry!: boolean;
}
