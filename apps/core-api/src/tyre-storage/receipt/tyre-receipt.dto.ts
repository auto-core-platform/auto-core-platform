import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';
import { CHECK_IN_SIGNATURE_MAX_BYTES } from '../../workshop/workshop-check-in-signature-limits.js';

/** Base64 expands bytes by 4/3; allow the stripped `data:image/png;base64,` prefix. */
const SIGNATURE_BASE64_MAX_LENGTH =
  Math.ceil((CHECK_IN_SIGNATURE_MAX_BYTES * 4) / 3) + 4 + 22;

export class TyreReceiptSignatureDto {
  @ApiProperty({ maxLength: 200 })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  signerName!: string;

  @ApiProperty({
    description: 'PNG image of the signature, base64 encoded (no stroke data)',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(SIGNATURE_BASE64_MAX_LENGTH)
  signaturePngBase64!: string;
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
