import { ApiProperty } from '@nestjs/swagger';

export class PriceImportIssueDto {
  @ApiProperty({ description: 'File name without .csv.' })
  file!: string;

  @ApiProperty({ description: 'Line in the file, the header being line 1.' })
  row!: number;

  @ApiProperty()
  reason!: string;

  @ApiProperty()
  value!: string;
}

export class PriceImportCountsDto {
  @ApiProperty()
  part_groups!: number;

  @ApiProperty()
  price_lists!: number;

  @ApiProperty()
  list_prices!: number;

  @ApiProperty()
  groups!: number;

  @ApiProperty()
  rules!: number;

  @ApiProperty()
  parts!: number;

  @ApiProperty()
  customers!: number;
}

export class PriceImportGroupCustomersDto {
  @ApiProperty()
  group_code!: string;

  @ApiProperty()
  customer_count!: number;
}

export class PriceImportOverlapDto {
  @ApiProperty()
  group_code!: string;

  @ApiProperty()
  first_sequence!: number;

  @ApiProperty()
  second_sequence!: number;
}

export class PriceImportResultDto {
  @ApiProperty({ description: 'False for a preview or when a row failed.' })
  applied!: boolean;

  @ApiProperty({ type: PriceImportCountsDto })
  counts!: PriceImportCountsDto;

  @ApiProperty({ type: [PriceImportIssueDto] })
  errors!: PriceImportIssueDto[];

  @ApiProperty({ type: [PriceImportIssueDto] })
  expired_rules!: PriceImportIssueDto[];

  @ApiProperty({ type: [PriceImportOverlapDto] })
  overlaps!: PriceImportOverlapDto[];

  @ApiProperty({ type: [PriceImportGroupCustomersDto] })
  customers_per_group!: PriceImportGroupCustomersDto[];
}
