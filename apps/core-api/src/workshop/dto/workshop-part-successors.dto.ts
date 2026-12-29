import { ApiProperty } from '@nestjs/swagger';
import { CatalogPartSearchItemDto } from '../../catalog/dto/catalog-search.dto.js';

export class WorkshopPartSuccessorDto {
  @ApiProperty({
    format: 'uuid',
    description: 'The superseded stock item on the order',
  })
  catalogItemId!: string;

  @ApiProperty({ type: () => CatalogPartSearchItemDto })
  successor!: CatalogPartSearchItemDto;
}

export class WorkshopPartSuccessorsResponseDto {
  @ApiProperty({ type: () => [WorkshopPartSuccessorDto] })
  data!: WorkshopPartSuccessorDto[];
}
