import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { SignatureRequestChannel } from '@prisma/client';
import {
  IsEmail,
  IsEnum,
  IsOptional,
  IsUUID,
  MaxLength,
} from 'class-validator';

/**
 * How the customer signs an estimate with autosign (ADR-0049 §3.2): at the counter tablet, through a link that ACP
 * emails, or through a link the advisor hands over.
 */
export class EstimateSignatureInputDto {
  @ApiProperty({ enum: SignatureRequestChannel })
  @IsEnum(SignatureRequestChannel)
  channel!: SignatureRequestChannel;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Tablet or tablet group for `TABLET`. Without it the default tablet of the site is used.',
  })
  @IsOptional()
  @IsUUID()
  clientId?: string;

  @ApiPropertyOptional({
    description:
      'Address for `LINK_EMAIL`. Without it the confirmed email address of the customer is used.',
  })
  @IsOptional()
  @IsEmail()
  @MaxLength(254)
  recipientEmail?: string;
}
