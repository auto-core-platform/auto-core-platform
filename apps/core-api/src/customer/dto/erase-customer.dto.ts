import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional } from 'class-validator';

export class EraseCustomerDto {
  @ApiPropertyOptional({
    description:
      'Cancel the open loaner reservations of the customer and erase (AUT-3987).',
  })
  @IsOptional()
  @IsBoolean()
  confirmOpenReservations?: boolean;
}
