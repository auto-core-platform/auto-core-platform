import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { Transform } from 'class-transformer';

/** So that a blank value fails `IsNotEmpty` instead of being stored empty. */
const Trimmed = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  );

export class CreateVehicleTestDriveDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  customerId!: string;

  @ApiProperty({ description: 'The person at the wheel' })
  @Trimmed()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  driverName!: string;

  @ApiProperty({ format: 'date-time' })
  @IsISO8601()
  startsAt!: string;

  @ApiProperty({ format: 'date-time', description: 'Planned return' })
  @IsISO8601()
  endsAt!: string;

  @ApiProperty({ description: 'Plate on the car, e.g. the dealer test plate' })
  @Trimmed()
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  plate!: string;

  @ApiProperty({ description: 'The driving licence was shown' })
  @IsBoolean()
  licenceChecked!: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  knownDamages?: string;
}

export class VehicleTestDriveDto {
  @ApiProperty() id!: string;
  @ApiProperty() vehicleId!: string;
  @ApiProperty() startsAt!: Date;
  @ApiProperty() endsAt!: Date;
  @ApiProperty() plate!: string;
  @ApiProperty({ type: Number, nullable: true }) mileageOut!: number | null;
  @ApiProperty({ type: String, nullable: true }) knownDamages!: string | null;
  @ApiProperty({ type: String, nullable: true }) driverName!: string | null;
  @ApiProperty({ type: String, nullable: true })
  driverCompanyName!: string | null;
  @ApiProperty({ type: String, nullable: true }) driverAddress!: string | null;
  @ApiProperty({ type: String, nullable: true }) driverPhone!: string | null;
  @ApiProperty() licenceChecked!: boolean;
  @ApiProperty({ type: String, nullable: true })
  licenceCheckedName!: string | null;
}

export class VehicleTestDriveListDto {
  @ApiProperty({ type: [VehicleTestDriveDto] })
  data!: VehicleTestDriveDto[];
}

export class VehicleTestDriveDriverRecordDto extends VehicleTestDriveDto {
  @ApiProperty({ description: 'The driver data is removed after this moment' })
  retainUntil!: Date;
}

export class VehicleTestDriveDriverRecordListDto {
  @ApiProperty({ type: [VehicleTestDriveDriverRecordDto] })
  data!: VehicleTestDriveDriverRecordDto[];
}

export class VehicleTestDriveOperatorDto {
  @ApiProperty() name!: string;
  @ApiProperty({ type: String, nullable: true }) addressStreet!: string | null;
  @ApiProperty({ type: String, nullable: true }) addressZip!: string | null;
  @ApiProperty({ type: String, nullable: true }) addressCity!: string | null;
  @ApiProperty({ type: String, nullable: true }) phone!: string | null;
  @ApiProperty({ type: String, nullable: true }) email!: string | null;
}

export class VehicleTestDriveProtocolDto extends VehicleTestDriveDto {
  @ApiProperty() make!: string;
  @ApiProperty() model!: string;
  @ApiProperty({ type: String, nullable: true }) vin!: string | null;
  @ApiProperty({ type: VehicleTestDriveOperatorDto })
  operator!: VehicleTestDriveOperatorDto;
}
