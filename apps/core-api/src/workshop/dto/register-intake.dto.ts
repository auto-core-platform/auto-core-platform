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
  vin?: unknown;
  plate?: unknown;
};

const isBlank = (value: unknown): boolean =>
  typeof value !== 'string' || value.trim() === '';

// A walk-in without registration papers gives the plate only: plate OR VIN is enough (AUT-1948).
// A present non-string (e.g. a number) must still reach @IsString.
const isPresent = (value: unknown): boolean =>
  value !== undefined && value !== null && value !== '';
const vinNeedsCheck = (o: RegisterIntakeContext) =>
  isPresent(o.vin) || isBlank(o.plate);
const plateNeedsCheck = (o: RegisterIntakeContext) =>
  isPresent(o.plate) || isBlank(o.vin);

export class RegisterIntakeDto {
  @ApiPropertyOptional({ description: 'Required when plate is missing' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @ValidateIf(vinNeedsCheck)
  @IsString()
  @IsNotEmpty({ message: 'vin or plate must be provided' })
  vin?: string;

  @ApiPropertyOptional({ description: 'Required when vin is missing' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @ValidateIf(plateNeedsCheck)
  @IsString()
  @IsNotEmpty({ message: 'plate or vin must be provided' })
  plate?: string;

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
