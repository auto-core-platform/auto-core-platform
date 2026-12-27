import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsOptional,
  MaxLength,
} from 'class-validator';

export class SendPurchaseOrderDto {
  @ApiPropertyOptional({
    description:
      'Recipient address. Defaults to the vendor e-mail on the purchase order.',
  })
  @IsOptional()
  @IsEmail()
  @MaxLength(254)
  recipientEmail?: string;

  @ApiPropertyOptional({ enum: ['de', 'en'], default: 'de' })
  @IsOptional()
  @IsIn(['de', 'en'])
  language?: 'de' | 'en';

  @ApiPropertyOptional({
    description:
      'Send a sent or cancelled order again. Without it only a draft can be sent.',
  })
  @IsOptional()
  @IsBoolean()
  resend?: boolean;
}
