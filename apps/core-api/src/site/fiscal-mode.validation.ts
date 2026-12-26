import { UnprocessableEntityException } from '@nestjs/common';
import {
  LegalEntityCountry,
  RksvMode,
  VatTaxation,
  type LegalEntity,
} from '@prisma/client';
import type { UpdateLegalEntityDto } from './dto/site.dto.js';

export const FISCAL_MODE_ERROR_CODES = {
  NOT_AVAILABLE_FOR_COUNTRY: 'FISCAL_MODE_NOT_AVAILABLE_FOR_COUNTRY',
  TAXATION_REQUIRED: 'FISCAL_MODE_TAXATION_REQUIRED',
  NOT_AVAILABLE_FOR_TAXATION: 'FISCAL_MODE_NOT_AVAILABLE_FOR_TAXATION',
} as const;

/** ACP's own register modes exist for one country each (AUT-4488). */
const MODE_COUNTRY: Partial<Record<RksvMode, LegalEntityCountry>> = {
  [RksvMode.REQUIRED_ACP_RKSV]: LegalEntityCountry.AT,
  [RksvMode.REQUIRED_ACP_TSE]: LegalEntityCountry.DE,
};

function refused(code: string, message: string) {
  return new UnprocessableEntityException({ code, message });
}

/** Refuses a fiscal mode or tax answer that the legal entity cannot use. */
export function assertFiscalModeSavable(
  existing: Pick<LegalEntity, 'country_iso' | 'rksv_mode' | 'vat_taxation'>,
  dto: Pick<UpdateLegalEntityDto, 'rksvMode' | 'vatTaxation'>,
): void {
  if (dto.rksvMode === undefined && dto.vatTaxation === undefined) return;

  const requiredCountry = dto.rksvMode && MODE_COUNTRY[dto.rksvMode];
  if (requiredCountry && requiredCountry !== existing.country_iso) {
    throw refused(
      FISCAL_MODE_ERROR_CODES.NOT_AVAILABLE_FOR_COUNTRY,
      'This fiscal mode is not available for the country of the legal entity.',
    );
  }

  const mode = dto.rksvMode ?? existing.rksv_mode;
  if (mode !== RksvMode.REQUIRED_ACP_TSE) return;

  const taxation =
    dto.vatTaxation === undefined ? existing.vat_taxation : dto.vatTaxation;
  if (!taxation) {
    throw refused(
      FISCAL_MODE_ERROR_CODES.TAXATION_REQUIRED,
      'State how the company is taxed before ACP becomes its cash register.',
    );
  }
  if (taxation === VatTaxation.RECEIVED) {
    throw refused(
      FISCAL_MODE_ERROR_CODES.NOT_AVAILABLE_FOR_TAXATION,
      'ACP cannot be the cash register of a company taxed on payments received.',
    );
  }
}

/** ADR-0057: in these modes ACP itself is the cash register of the site. */
export function usesAcpRegister(mode: RksvMode | null | undefined): boolean {
  return (
    mode === RksvMode.REQUIRED_ACP_RKSV || mode === RksvMode.REQUIRED_ACP_TSE
  );
}
