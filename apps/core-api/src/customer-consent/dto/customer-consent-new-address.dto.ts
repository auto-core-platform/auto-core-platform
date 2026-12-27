import { ApiProperty } from '@nestjs/swagger';
import { CustomerConsentChannel, CustomerConsentPurpose } from '@prisma/client';
import { IsIn, IsNotEmpty, IsString, MaxLength } from 'class-validator';

export const NEW_ADDRESS_FIELDS = ['email', 'phone'] as const;
export type NewAddressField = (typeof NEW_ADDRESS_FIELDS)[number];

export class NewAddressConsentPendingDto {
  @ApiProperty({ enum: CustomerConsentPurpose })
  purpose!: CustomerConsentPurpose;

  @ApiProperty({ enum: CustomerConsentChannel })
  channel!: CustomerConsentChannel;

  @ApiProperty()
  company_name!: string;
}

export class NewAddressConsentResponseDto {
  @ApiProperty({
    type: [NewAddressConsentPendingDto],
    description:
      'Consents given for an earlier address that do not count for the present one.',
  })
  pending!: NewAddressConsentPendingDto[];
}

export class ConfirmNewAddressConsentDto {
  @ApiProperty({ enum: NEW_ADDRESS_FIELDS })
  @IsIn(NEW_ADDRESS_FIELDS)
  field!: NewAddressField;

  @ApiProperty({
    description: 'The address or number the customer agreed for.',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(320)
  address!: string;
}

export class ConfirmNewAddressConsentResponseDto {
  @ApiProperty()
  recorded!: number;
}
