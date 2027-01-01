import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

export class BookingLockQueryDto {
  @ApiPropertyOptional({
    description: 'Invoice the booking belongs to; its company applies.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  invoiceId?: string;

  @ApiPropertyOptional({
    description: 'Vehicle purchase the payment belongs to.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  vehiclePurchaseId?: string;
}

export class BookingLockResponseDto {
  @ApiProperty({
    type: String,
    nullable: true,
    example: '2026-01-31',
    description:
      'Last day closed for the caller (yyyy-MM-dd), or null when every day is open.',
  })
  lockDay!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '2025-12-31',
    description: 'Lock date: last day closed for everyone.',
  })
  lockedUntil!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '2026-01-31',
    description:
      'Last day of the month in closing. Days up to it are open only to members who may book there.',
  })
  closingUntil!: string | null;
}
