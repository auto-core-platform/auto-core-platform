import { ApiProperty } from '@nestjs/swagger';
import { IsUUID, MaxLength } from 'class-validator';

export class ChangeCollectiveRecipientDto {
  @ApiProperty({
    format: 'uuid',
    description: 'The billing-error credit note that released the deliveries.',
  })
  @IsUUID()
  @MaxLength(36)
  creditNoteId!: string;

  @ApiProperty({
    format: 'uuid',
    description: 'The customer who gets the new invoice.',
  })
  @IsUUID()
  @MaxLength(36)
  recipientCustomerId!: string;
}
