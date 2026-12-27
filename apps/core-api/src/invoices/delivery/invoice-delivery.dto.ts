import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { InvoiceDeliveryChannel, InvoiceDeliveryState } from '@prisma/client';
import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';

export class CreateInvoiceDeliveryDto {
  @ApiProperty({ enum: InvoiceDeliveryChannel })
  @IsEnum(InvoiceDeliveryChannel)
  channel!: InvoiceDeliveryChannel;

  @ApiPropertyOptional({
    description: 'E-mail only; defaults to the billed customer.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(320)
  recipientEmail?: string;

  @ApiPropertyOptional({
    description: 'E-mail only; text of the message.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  message?: string;
}

export class InvoiceDeliveryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: InvoiceDeliveryChannel })
  channel!: InvoiceDeliveryChannel;

  @ApiProperty({ enum: InvoiceDeliveryState })
  state!: InvoiceDeliveryState;

  @ApiProperty({ type: String, nullable: true })
  recipientEmail!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: String, nullable: true })
  createdByName!: string | null;
}

export class InvoiceDeliveryDraftDto {
  @ApiProperty({ type: String, nullable: true })
  recipientEmail!: string | null;

  @ApiProperty()
  message!: string;

  @ApiProperty()
  attachmentName!: string;

  @ApiProperty({
    description:
      'The invoice has a structured e-invoice; e-mail goes through that.',
  })
  eInvoice!: boolean;
}

export class InvoiceDeliveriesDto {
  @ApiProperty({ type: () => [InvoiceDeliveryDto] })
  deliveries!: InvoiceDeliveryDto[];

  @ApiProperty({ type: () => InvoiceDeliveryDraftDto, nullable: true })
  draft!: InvoiceDeliveryDraftDto | null;
}
