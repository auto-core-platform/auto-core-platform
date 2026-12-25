import { ApiProperty } from '@nestjs/swagger';
import { PaymentMethod, VehicleDepositStatus } from '@prisma/client';

export class OpenVehicleDepositDto {
  @ApiProperty() id!: string;
  @ApiProperty() vehicleId!: string;
  @ApiProperty() vehicleLabel!: string;
  @ApiProperty() customerId!: string;
  @ApiProperty() customerName!: string;
  @ApiProperty() amount!: string;

  @ApiProperty({ enum: PaymentMethod, nullable: true })
  method!: PaymentMethod | null;

  @ApiProperty({ format: 'date' }) receivedOn!: string;

  @ApiProperty({ type: String, nullable: true })
  receivedByName!: string | null;

  @ApiProperty({ enum: VehicleDepositStatus })
  status!: VehicleDepositStatus;
}

export class OpenVehicleDepositsDto {
  @ApiProperty({ type: [OpenVehicleDepositDto] })
  items!: OpenVehicleDepositDto[];
}
