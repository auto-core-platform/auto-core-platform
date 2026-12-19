import { ApiProperty } from '@nestjs/swagger';
import { AutosignClientDto } from '../../settings/autosign/autosign-connection.dto.js';

export const ESTIMATE_SIGNATURE_CONNECTION_STATES = [
  'READY',
  'PAUSED',
  'NONE',
] as const;
export type EstimateSignatureConnectionState =
  (typeof ESTIMATE_SIGNATURE_CONNECTION_STATES)[number];

/** What the send dialog and the KVA card need to offer autosign for one estimate version (AUT-2735). */
export class EstimateSignatureOptionsDto {
  @ApiProperty({
    enum: ESTIMATE_SIGNATURE_CONNECTION_STATES,
    description:
      '`NONE`: no enabled autosign connection for the seller and site. `PAUSED`: the connection is paused.',
  })
  connection!: EstimateSignatureConnectionState;

  @ApiProperty({
    type: [AutosignClientDto],
    description: 'Tablets and groups; empty unless `connection` is `READY`.',
  })
  tablets!: AutosignClientDto[];

  @ApiProperty({
    description: 'autosign could not be asked for the tablets just now.',
  })
  tabletsUnavailable!: boolean;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'The default tablet of the site, preselected in the dialog.',
  })
  defaultClientId!: string | null;

  @ApiProperty({
    description:
      'The customer has a confirmed email address the signing link can go to.',
  })
  customerHasEmail!: boolean;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    required: false,
    description:
      'The seller (controller) of the estimate version; the privacy declaration sent along belongs to it.',
  })
  legalEntityId?: string | null;
}
