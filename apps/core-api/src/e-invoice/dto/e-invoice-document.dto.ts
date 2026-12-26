import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsString, IsNotEmpty, MaxLength } from 'class-validator';

export class CreateEInvoiceDeliveryDto {
  @ApiProperty({ enum: ['EMAIL'] })
  @IsIn(['EMAIL'])
  channel!: 'EMAIL';

  /** Reference to the billed customer; an address is never accepted from the client. */
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  recipient_customer_id!: string;
}

export class EInvoiceDeliveryAcceptedDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  state!: string;
}

export class EInvoiceDeliveryDto extends EInvoiceDeliveryAcceptedDto {
  @ApiProperty({ type: String, nullable: true })
  rule_id!: string | null;

  @ApiProperty()
  created_at!: string;
}

export class EInvoiceStatusDto {
  /** False for an ordinary document; every other field is then absent. */
  @ApiProperty()
  structured!: boolean;

  @ApiPropertyOptional()
  profile_code?: string;

  @ApiPropertyOptional()
  publication?: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  rule_id?: string | null;

  /** Kinds that are archived and verified; empty until the publication is complete. */
  @ApiPropertyOptional({ type: [String] })
  kinds?: string[];

  @ApiPropertyOptional({ type: String, nullable: true })
  verified_at?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  delivery_blocker?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  recipient_customer_id?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  recipient_email?: string | null;

  @ApiPropertyOptional({ type: [EInvoiceDeliveryDto] })
  deliveries?: EInvoiceDeliveryDto[];
}
