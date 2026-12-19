import { ApiProperty } from '@nestjs/swagger';

/** Result of recording the vehicle handover of a completed order (AUT-2650). */
export class WorkshopOrderHandoverDto {
  @ApiProperty()
  orderId!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  vehicleHandedOverAt!: string;

  @ApiProperty({ type: String, nullable: true })
  vehicleHandedOverBy!: string | null;
}
