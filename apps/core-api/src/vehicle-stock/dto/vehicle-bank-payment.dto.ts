import { ApiProperty } from '@nestjs/swagger';

/** The payment to the bank that blocks taking a purchase back (AUT-4601). */
export class VehicleBankPaymentDto {
  @ApiProperty() bank!: string;
  @ApiProperty({ description: 'Decimal string' }) amount!: string;
  @ApiProperty({ type: String, format: 'date' }) paidOn!: string;
}
