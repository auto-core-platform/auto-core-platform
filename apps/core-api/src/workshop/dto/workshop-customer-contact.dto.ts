import { ApiProperty } from '@nestjs/swagger';
import { IsIn } from 'class-validator';
import {
  ApiFurtherPhones,
  type CustomerPhoneNumberDto,
} from '../../customer/dto/customer-phone-number.dto.js';

export const CUSTOMER_CONTACT_OUTCOMES = ['REACHED', 'NOT_REACHED'] as const;
export type CustomerContactOutcome = (typeof CUSTOMER_CONTACT_OUTCOMES)[number];

export const CUSTOMER_CONTACT_EMAIL_KINDS = ['READY', 'PICKUP_DELAY'] as const;
export type CustomerContactEmailKind =
  (typeof CUSTOMER_CONTACT_EMAIL_KINDS)[number];

export class RecordCustomerContactDto {
  @ApiProperty({ enum: CUSTOMER_CONTACT_OUTCOMES })
  @IsIn(CUSTOMER_CONTACT_OUTCOMES)
  outcome!: CustomerContactOutcome;
}

export class WorkshopCustomerContactDto {
  @ApiProperty({ type: String, nullable: true })
  phone!: string | null;

  @ApiFurtherPhones()
  further_phones?: CustomerPhoneNumberDto[];

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'The confirmed address, only when an email may be sent right now.',
  })
  email!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    enum: CUSTOMER_CONTACT_EMAIL_KINDS,
    description: 'Which email would be sent; null when none is offered.',
  })
  emailKind!: CustomerContactEmailKind | null;
}
