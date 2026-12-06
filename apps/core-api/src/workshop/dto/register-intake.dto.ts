import {
  IsString,
  IsNotEmpty,
  IsInt,
  IsOptional,
  ValidateIf,
  Min,
  IsEmail,
  IsBoolean,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

type RegisterIntakeContext = {
  customerId?: string;
};

export class RegisterIntakeDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  vin!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  plate!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  make!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  model!: string;

  @ApiProperty()
  @IsInt()
  @Min(1900)
  year!: number;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  customerId?: string;

  /** Skip the email match and create a new customer even if the email exists (AUT-1943). */
  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  createNewCustomer?: boolean;

  @ApiPropertyOptional()
  @ValidateIf((o: RegisterIntakeContext) => !o.customerId)
  @IsString()
  @IsNotEmpty()
  firstName?: string;

  @ApiPropertyOptional()
  @ValidateIf((o: RegisterIntakeContext) => !o.customerId)
  @IsString()
  @IsNotEmpty()
  lastName?: string;

  // A form sends an empty field as ""; blank text means "not provided".
  @ApiPropertyOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || undefined : value,
  )
  @IsEmail()
  @IsOptional()
  email?: string;

  @ApiPropertyOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || undefined : value,
  )
  @IsString()
  @IsOptional()
  phone?: string;

  // Explicit confirmation to hand an existing vehicle (same VIN) over to the given customer and plate.
  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  confirmOwnerChange?: boolean;
}
