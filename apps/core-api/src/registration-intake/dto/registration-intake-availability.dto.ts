import { ApiProperty } from '@nestjs/swagger';

export class RegistrationIntakeAvailabilityDto {
  @ApiProperty()
  available!: boolean;
}
