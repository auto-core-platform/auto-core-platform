import { Prisma, WorkshopMediaPurpose } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { WorkshopOrderPhotoDto } from './vehicle-document.dto.js';
import type { VehicleDocumentStorage } from './vehicle-document.storage.js';
import { documentNotFound } from './vehicle-document.errors.js';

/** Pictures of intake and tasks; the customer's signature is not one. */
const PHOTO_WHERE = {
  purpose: {
    in: [WorkshopMediaPurpose.GENERAL, WorkshopMediaPurpose.CHECK_IN],
  },
  mime_type: { startsWith: 'image/' },
};

/** The intake and task photos of the orders `where` selects, newest first. The caller has checked the scope. */
export async function listWorkshopPhotos(
  prisma: PrismaService,
  where: Prisma.WorkshopMediaWhereInput,
): Promise<WorkshopOrderPhotoDto[]> {
  const rows = await prisma.workshopMedia.findMany({
    where: { ...PHOTO_WHERE, ...where },
    select: {
      id: true,
      purpose: true,
      mime_type: true,
      createdAt: true,
      workshop_order_id: true,
      workshop_order: { select: { order_number: true } },
      workshop_task: { select: { title: true } },
      uploaded_by_employee: { select: { name: true } },
    },
    orderBy: { createdAt: 'desc' },
  });
  return rows.map((row) => ({
    id: row.id,
    source: row.purpose === WorkshopMediaPurpose.CHECK_IN ? 'CHECK_IN' : 'TASK',
    taskTitle: row.workshop_task?.title ?? null,
    workshopOrderId: row.workshop_order_id,
    workshopOrderNumber: row.workshop_order.order_number,
    mimeType: row.mime_type,
    uploadedAt: row.createdAt,
    uploadedBy: row.uploaded_by_employee.name,
  }));
}

export async function readWorkshopPhoto(
  prisma: PrismaService,
  storage: VehicleDocumentStorage,
  where: Prisma.WorkshopMediaWhereInput,
): Promise<{ bytes: Buffer; mimeType: string }> {
  const media = await prisma.workshopMedia.findFirst({
    where: { ...PHOTO_WHERE, ...where },
    select: { storage_bucket: true, storage_key: true, mime_type: true },
  });
  if (!media) throw documentNotFound();
  const bytes = await storage.read({
    bucket: media.storage_bucket,
    key: media.storage_key,
  });
  return { bytes, mimeType: media.mime_type };
}
