import { ApiProperty } from '@nestjs/swagger';

/** Ids of existing tenant records the demo agent can open. Null when the tenant has none. */
export class DemoAgentDemoIdsDto {
  @ApiProperty({ type: String, nullable: true, format: 'uuid' })
  workshopOrderId!: string | null;

  @ApiProperty({ type: String, nullable: true, format: 'uuid' })
  invoiceId!: string | null;

  @ApiProperty({ type: String, nullable: true, format: 'uuid' })
  purchaseOrderId!: string | null;

  @ApiProperty({ type: String, nullable: true, format: 'uuid' })
  vehicleStockId!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Plate of the demo workshop order vehicle (or another tenant customer vehicle) for the intake search.',
  })
  demoLicensePlate!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Public online booking slug of the tenant (/book/<slug>), null when online booking is off.',
  })
  bookingSlug!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    format: 'uuid',
    description:
      'Newest workshop order created from an accepted online booking request.',
  })
  latestBookingOrderId!: string | null;
}

export class DemoAgentSessionResponseDto {
  @ApiProperty({
    description: 'Short-lived ElevenLabs WebRTC conversation token.',
  })
  conversationToken!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Conversation id when ElevenLabs returns one with the token, otherwise null.',
  })
  conversationId!: string | null;

  @ApiProperty({ type: DemoAgentDemoIdsDto })
  demoIds!: DemoAgentDemoIdsDto;
}
