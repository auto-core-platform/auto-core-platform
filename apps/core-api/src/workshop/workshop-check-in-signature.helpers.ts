import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { WorkshopCheckIn, WorkshopMediaPurpose } from '@prisma/client';
import type { MechanicMediaStorage } from '../mechanic/mechanic-media.storage.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type {
  CompleteWorkshopCheckInDto,
  WorkshopCheckInResponseDto,
} from './dto/workshop-check-in.dto.js';
import { toWorkshopCheckInResponse } from './workshop-check-in.mapper.js';
import { CHECK_IN_ERROR_CODES } from './workshop-check-in.rules.js';
import { sha256Buffer } from './workshop-check-in-request-evidence.js';

export function signatureRequiredException(): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: CHECK_IN_ERROR_CODES.CHECK_IN_SIGNATURE_REQUIRED,
    message: 'Customer signature evidence is required to complete check-in.',
  });
}

export async function findSignatureMediaId(
  prisma: PrismaService,
  tenantId: string,
  checkInId: string,
): Promise<string | null> {
  const row = await prisma.workshopMedia.findFirst({
    where: {
      tenant_id: tenantId,
      check_in_id: checkInId,
      purpose: WorkshopMediaPurpose.CHECK_IN_SIGNATURE,
    },
    select: { id: true },
  });
  return row?.id ?? null;
}

export async function assertCompletedSignatureMatches(
  prisma: PrismaService,
  tenantId: string,
  checkInId: string,
  existing: WorkshopCheckIn,
  dto: CompleteWorkshopCheckInDto,
): Promise<WorkshopCheckInResponseDto> {
  const storedMediaId = await findSignatureMediaId(prisma, tenantId, checkInId);
  const nameMatches =
    (existing.signed_by_name?.trim() ?? '') === dto.signed_by_name.trim();
  const mediaMatches = storedMediaId === dto.signature_media_id;
  if (!nameMatches || !mediaMatches) {
    throw new ConflictException({
      code: CHECK_IN_ERROR_CODES.CHECK_IN_CONFLICT,
      message:
        'Check-in was already completed with different signature evidence.',
    });
  }
  return toWorkshopCheckInResponse(existing, storedMediaId);
}

export async function loadSignatureEvidence(
  prisma: PrismaService,
  mediaStorage: MechanicMediaStorage,
  params: {
    tenantId: string;
    orderId: string;
    checkInId: string;
    signatureMediaId: string;
  },
): Promise<{ mediaId: string; contentSha256: string }> {
  const signatureMedia = await prisma.workshopMedia.findFirst({
    where: {
      tenant_id: params.tenantId,
      id: params.signatureMediaId,
      check_in_id: params.checkInId,
      workshop_order_id: params.orderId,
      purpose: WorkshopMediaPurpose.CHECK_IN_SIGNATURE,
    },
    select: {
      id: true,
      storage_bucket: true,
      storage_key: true,
      mime_type: true,
    },
  });
  if (!signatureMedia || signatureMedia.mime_type !== 'image/png') {
    throw signatureRequiredException();
  }

  try {
    const bytes = await mediaStorage.readObjectBytes(
      signatureMedia.storage_bucket,
      signatureMedia.storage_key,
    );
    return { mediaId: signatureMedia.id, contentSha256: sha256Buffer(bytes) };
  } catch {
    throw signatureRequiredException();
  }
}
