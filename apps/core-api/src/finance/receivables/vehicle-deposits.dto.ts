import { ApiProperty } from '@nestjs/swagger';
import { PaymentMethod, VehicleDepositStatus } from '@prisma/client';
import { IsIn } from 'class-validator';
import {
  PAY_BACK_METHODS,
  type PayBackMethod,
} from '../../vehicle-stock/vehicle-deposit.js';

export class PayBackVehicleDepositDto {
  @ApiProperty({ enum: PAY_BACK_METHODS })
  @IsIn(PAY_BACK_METHODS)
  method!: PayBackMethod;
}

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

  @ApiProperty({
    description:
      'AUT-4688: cash or card money at a site whose register is ACP; it is in no register.',
  })
  outsideRegister!: boolean;
}

export class OpenVehicleDepositsDto {
  @ApiProperty({ type: [OpenVehicleDepositDto] })
  items!: OpenVehicleDepositDto[];
}
