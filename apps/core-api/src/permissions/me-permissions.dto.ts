import { ApiProperty } from '@nestjs/swagger';

export const UI_PROFILES = ['STANDARD', 'MECHANIC', 'NONE'] as const;
export type UiProfile = (typeof UI_PROFILES)[number];

/** The caller's effective permissions in the active tenant (ADR-0034 section 6). */
export class MePermissionsResponseDto {
  @ApiProperty({ description: 'Active tenant of the session.' })
  tenantId!: string;

  @ApiProperty({ description: 'Identity of the signed-in member (user id).' })
  memberId!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Active site the answer holds for; null without one. Ask again after a site change.',
  })
  siteId!: string | null;

  @ApiProperty({
    type: [String],
    description: 'Effective permission identifiers, sorted.',
  })
  permissions!: string[];

  @ApiProperty({
    enum: UI_PROFILES,
    enumName: 'UiProfile',
    description:
      'Presentation profile only. MECHANIC when every role is a mechanic profile, NONE without any role.',
  })
  uiProfile!: UiProfile;

  @ApiProperty({
    description:
      'Opaque token that changes whenever the member authorization or the permission catalogue changes.',
  })
  permissionsVersion!: string;
}
