import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

export class CreateFreeInvoiceDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  customerId!: string;
}

export class FreeInvoiceDraftResponseDto {
  @ApiProperty({ format: 'uuid', description: 'The new invoice draft.' })
  id!: string;
}
