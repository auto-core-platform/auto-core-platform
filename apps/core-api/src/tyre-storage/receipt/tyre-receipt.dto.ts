import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsString, MaxLength, MinLength } from 'class-validator';

export class TyreReceiptSignatureDto {
  @ApiProperty({ maxLength: 200 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  signerName!: string;
}

export class TyreReceiptResponseDto {
  @ApiProperty() eventId!: string;
  @ApiProperty() receiptNo!: string;
  @ApiProperty({
    enum: ['READY', 'PENDING'],
    description: 'PENDING: queued for the PDF worker; repeat the request later',
  })
  status!: 'READY' | 'PENDING';
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'sha256 of the frozen PDF bytes',
  })
  sha256!: string | null;
  @ApiProperty({ format: 'date-time', nullable: true, type: String })
  generatedAt!: string | null;
  @ApiProperty({
    example: 'tyre-storage-receipt-v1.0',
    nullable: true,
    type: String,
  })
  legalVersion!: string | null;
  @ApiProperty() signed!: boolean;
}

export class TyreReceiptSignatureResponseDto {
  @ApiProperty() eventId!: string;
  @ApiProperty() signed!: boolean;
  @ApiProperty({ format: 'date-time' }) signedAt!: string;
  @ApiProperty({ example: 'tyre-storage-receipt-ack-v1.0' })
  acknowledgementVersion!: string;
}
