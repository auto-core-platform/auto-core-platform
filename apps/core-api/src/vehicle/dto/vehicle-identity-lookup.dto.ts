import { ApiProperty } from '@nestjs/swagger';

export class VehicleIdentitySuggestionDto {
  @ApiProperty()
  make!: string;

  @ApiProperty({ type: Number, nullable: true })
  year!: number | null;
}

export class VehicleIdentityLookupResponseDto {
  @ApiProperty()
  available!: boolean;

  @ApiProperty({ type: VehicleIdentitySuggestionDto, nullable: true })
  suggestion!: VehicleIdentitySuggestionDto | null;
}
