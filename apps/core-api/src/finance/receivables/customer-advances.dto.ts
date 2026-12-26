import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class CustomerAdvanceDto {
  @ApiProperty() id!: string;
  @ApiProperty() customerId!: string;
  @ApiProperty() customerName!: string;
  @ApiProperty({ description: 'Not yet offset or paid back.' })
  remainingAmount!: string;
  @ApiProperty({ format: 'date' }) receivedOn!: string;
  @ApiProperty({ type: String, nullable: true })
  referenceText!: string | null;
  @ApiProperty({ description: 'Days since the money came in.' })
  ageDays!: number;
  @ApiProperty({
    description: 'Older than the configured days: assign or pay back.',
  })
  due!: boolean;
}

export class CustomerAdvancesDto {
  @ApiProperty({ type: [CustomerAdvanceDto] })
  items!: CustomerAdvanceDto[];
}

export class PayBackCustomerAdvanceDto {
  @ApiProperty({ maxLength: 140, description: 'Short bank reference.' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(140)
  reference!: string;
}
