import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { CustomerBlockOverrideDto } from '../../../common/dto/customer-block-override.dto.js';
import {
  DISPLAY_LANGUAGES,
  type DisplayLanguage,
} from '../../../common/i18n/display-language.js';

export class ConvertSalesQuoteDto extends CustomerBlockOverrideDto {
  @ApiPropertyOptional({
    description: 'Required to convert a quote whose validity has passed.',
  })
  @IsBoolean()
  @IsOptional()
  acceptExpired?: boolean;
}

export class SendSalesQuoteDto {
  @ApiPropertyOptional({
    description: 'Defaults to the e-mail address of the customer.',
  })
  @IsString()
  @MaxLength(254)
  @IsOptional()
  recipientEmail?: string;

  @ApiPropertyOptional({ enum: DISPLAY_LANGUAGES })
  @IsIn(DISPLAY_LANGUAGES)
  @IsOptional()
  language?: DisplayLanguage;
}
