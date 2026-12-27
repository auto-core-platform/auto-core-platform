import { ApiProperty } from '@nestjs/swagger';
import { TENANT_SETUP_STEP_IDS } from './tenant-setup-status.js';

export class TenantSetupStepsDto {
  @ApiProperty()
  company!: boolean;

  @ApiProperty()
  site!: boolean;

  @ApiProperty()
  team!: boolean;

  @ApiProperty()
  workstations!: boolean;

  @ApiProperty()
  accounting!: boolean;

  @ApiProperty()
  firstOrder!: boolean;

  @ApiProperty()
  firstInvoice!: boolean;
}

export class TenantSetupProgressDto {
  @ApiProperty({ type: TenantSetupStepsDto })
  steps!: TenantSetupStepsDto;

  @ApiProperty()
  doneCount!: number;

  @ApiProperty()
  totalCount!: number;

  @ApiProperty({
    enum: TENANT_SETUP_STEP_IDS,
    nullable: true,
    description: 'First open setup step, null when setup is complete',
  })
  nextStep!: (typeof TENANT_SETUP_STEP_IDS)[number] | null;
}

export class TenantSetupStatusDto extends TenantSetupProgressDto {
  @ApiProperty({ type: [String] })
  incompleteLegalEntityIds!: string[];

  @ApiProperty({ type: [String] })
  unmappedLegalEntityIds!: string[];

  @ApiProperty({ type: [String], description: 'Tax rates without an account' })
  unmappedTaxRates!: string[];

  @ApiProperty()
  sitesWithoutMembers!: number;
}
