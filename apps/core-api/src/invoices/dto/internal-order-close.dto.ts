import { ApiProperty } from '@nestjs/swagger';

export class InternalOrderCloseDto {
  @ApiProperty({ format: 'uuid' })
  orderId!: string;

  @ApiProperty({ enum: ['INVOICED'] })
  status!: 'INVOICED';
}
