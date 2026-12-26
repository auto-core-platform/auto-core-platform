import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { WorkshopCarAwayReason } from '@prisma/client';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

const MAX_ODOMETER = 9_999_999;

/** AUT-4621: the customer takes the car along while the order stays open. */
export class TakeCarAwayDto {
  @ApiProperty({ enum: WorkshopCarAwayReason })
  @IsEnum(WorkshopCarAwayReason)
  reason!: WorkshopCarAwayReason;

  @ApiPropertyOptional({ description: 'Required for reason OTHER.' })
  @Transform(trim)
  @ValidateIf(
    (dto: TakeCarAwayDto) =>
      dto.reason === WorkshopCarAwayReason.OTHER ||
      dto.reasonNote !== undefined,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reasonNote?: string;

  @ApiProperty({ minimum: 0 })
  @IsInt()
  @Min(0)
  @Max(MAX_ODOMETER)
  odometer!: number;

  @ApiProperty({ description: 'Who takes the car.' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  takenBy!: string;

  @ApiProperty({
    description:
      'The signed-in workshop person confirms the car may (true) or must not (false) be driven.',
  })
  @IsBoolean()
  drivable!: boolean;

  @ApiPropertyOptional()
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(500)
  safetyNote?: string;

  @ApiPropertyOptional({
    description:
      'Required when drivable is false; only a workshop manager, owner or admin may give it.',
  })
  @Transform(trim)
  @ValidateIf((dto: TakeCarAwayDto) => dto.drivable === false)
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  managerReason?: string;

  @ApiPropertyOptional({
    description:
      'Whether the loaner car comes back now; asked while one is out.',
  })
  @IsOptional()
  @IsBoolean()
  loanerReturns?: boolean;
}

/** AUT-4621: short check-in when the car comes back for the next visit. */
export class CarArrivalDto {
  @ApiProperty({ minimum: 0 })
  @IsInt()
  @Min(0)
  @Max(MAX_ODOMETER)
  odometer!: number;

  @ApiPropertyOptional({
    description: 'Required when the reading is below the one at departure.',
  })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(500)
  odometerLowerReason?: string;

  @ApiPropertyOptional()
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  newDamageNote?: string;
}

/** One ended visit of the order; the current or next visit is on the order itself. */
export class CarAwayVisitDto {
  @ApiProperty() id!: string;
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  plannedStartAt!: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  plannedEndAt!: string | null;
  @ApiProperty({ type: String, nullable: true }) bayName!: string | null;
  @ApiProperty({ type: String, nullable: true }) mechanicName!: string | null;
  @ApiProperty({ type: String, format: 'date-time' }) leftAt!: string;
  @ApiProperty() leftOdometer!: number;
  @ApiProperty({ enum: WorkshopCarAwayReason }) reason!: WorkshopCarAwayReason;
  @ApiProperty({ type: String, nullable: true }) reasonNote!: string | null;
  @ApiProperty() takenBy!: string;
  @ApiProperty() drivable!: boolean;
  @ApiProperty({ type: String, nullable: true }) safetyNote!: string | null;
  @ApiProperty({ type: String, nullable: true }) managerReason!: string | null;
  @ApiProperty({ type: Boolean, nullable: true })
  loanerReturns!: boolean | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  returnedAt!: string | null;
  @ApiProperty({ type: Number, nullable: true })
  returnedOdometer!: number | null;
  @ApiProperty({ type: String, nullable: true })
  odometerLowerReason!: string | null;
  @ApiProperty({ type: String, nullable: true })
  newDamageNote!: string | null;
}

export class CarAwayStateDto {
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  carWithCustomerSince!: string | null;

  @ApiProperty({ description: 'A loaner car of this order is out right now.' })
  loanerOut!: boolean;

  @ApiProperty({
    description:
      'No next visit is planned and no part is missing: call the customer.',
  })
  callCustomer!: boolean;

  @ApiProperty({ type: [CarAwayVisitDto] }) visits!: CarAwayVisitDto[];
}

export class CarAwayUndoDto {
  @ApiProperty({
    description: 'False when the previous bay was taken in the meantime.',
  })
  bayRestored!: boolean;
}
