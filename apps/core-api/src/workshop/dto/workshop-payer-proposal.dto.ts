import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';
import {
  PAYER_SOURCES,
  type PayerSource,
} from '../../invoices/payer/order-payer.js';

export class PayerProposalQueryDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  vehicleId!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  customerId!: string;
}

export class PayerProposalCustomerDto {
  @ApiProperty()
  customer_id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({
    enum: ['address', 'vat_id'],
    isArray: true,
    description: 'What a company payer lacks for a company invoice.',
  })
  missing_fields!: Array<'address' | 'vat_id'>;
}

export class PayerProposalVehiclePayerDto extends PayerProposalCustomerDto {
  @ApiProperty({ enum: ['BILL_TO', 'LEASING'] })
  role!: 'BILL_TO' | 'LEASING';
}

export class PayerProposalExpiredDto {
  @ApiProperty({ enum: ['BILL_TO', 'LEASING'] })
  role!: 'BILL_TO' | 'LEASING';

  @ApiProperty({ format: 'date' })
  valid_to!: string;

  @ApiProperty()
  name!: string;
}

export class PayerProposalResponseDto {
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Payer a new order gets; null: the customer pays.',
  })
  proposed_customer_id!: string | null;

  @ApiProperty({ enum: PAYER_SOURCES })
  source!: PayerSource;

  @ApiProperty({ type: () => PayerProposalVehiclePayerDto, nullable: true })
  vehicle_payer!: PayerProposalVehiclePayerDto | null;

  @ApiProperty({ type: () => PayerProposalCustomerDto, nullable: true })
  customer_default!: PayerProposalCustomerDto | null;

  @ApiProperty({ type: () => PayerProposalExpiredDto, nullable: true })
  expired!: PayerProposalExpiredDto | null;
}
