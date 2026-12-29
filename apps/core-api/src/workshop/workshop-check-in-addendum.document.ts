import type { DisplayLanguage } from '@prisma/client';
import type { TypstBlock } from '../pdf-typst/typst-document.js';
import type { MechanicMediaStorage } from '../mechanic/mechanic-media.storage.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { readAddendumPhotos } from './workshop-check-in-addendum.helpers.js';
import type { WorkshopCheckInProtocolCopy } from './workshop-check-in-protocol-copy.js';
import { sha256Buffer } from './workshop-check-in-request-evidence.js';
import { getWorkshopCheckInPdfCopy } from './workshop-pdf-check-in-copy.js';
import { photoRows, subtitle } from './workshop-pdf-check-in.document.js';
import { prepareCheckInPictures } from './workshop-pdf-check-in.pictures.js';

export type CheckInProtocolAddendum = {
  text: string;
  zoneId: string | null;
  damageType: string | null;
  createdAt: Date;
  createdByName: string;
  photoDataUrls: string[];
  signature: {
    signedByName: string;
    acknowledgementText: string;
    dataUrl: string;
  } | null;
};

export async function loadCheckInProtocolAddenda(deps: {
  prisma: Pick<PrismaService, 'workshopCheckInAddendum'>;
  mediaStorage: Pick<MechanicMediaStorage, 'readObjectBytes'>;
  tenantId: string;
  checkInId: string;
}): Promise<CheckInProtocolAddendum[]> {
  const rows = await deps.prisma.workshopCheckInAddendum.findMany({
    where: { tenant_id: deps.tenantId, check_in_id: deps.checkInId },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const dataUrl = (mimeType: string, bytes: Buffer) =>
    `data:${mimeType};base64,${bytes.toString('base64')}`;
  const addenda: CheckInProtocolAddendum[] = [];
  for (const row of rows) {
    const photoDataUrls: string[] = [];
    for (const photo of readAddendumPhotos(row.photos_json)) {
      const bytes = await deps.mediaStorage.readObjectBytes(
        photo.storage_bucket,
        photo.storage_key,
      );
      photoDataUrls.push(dataUrl(photo.mime_type, bytes));
    }
    let signature: CheckInProtocolAddendum['signature'] = null;
    if (row.signature_bucket && row.signature_key && row.signed_by_name) {
      const bytes = await deps.mediaStorage.readObjectBytes(
        row.signature_bucket,
        row.signature_key,
      );
      if (sha256Buffer(bytes) !== row.signature_sha256) {
        throw new Error('Addendum signature bytes do not match their digest');
      }
      signature = {
        signedByName: row.signed_by_name,
        acknowledgementText: row.acknowledgement_text ?? '',
        dataUrl: dataUrl('image/png', bytes),
      };
    }
    addenda.push({
      text: row.text,
      zoneId: row.zone_id,
      damageType: row.damage_type,
      createdAt: row.createdAt,
      createdByName: row.created_by_name,
      photoDataUrls,
      signature,
    });
  }
  return addenda;
}

async function addendumBlock(
  addendum: CheckInProtocolAddendum,
  index: number,
  context: {
    copy: WorkshopCheckInProtocolCopy;
    documentLocale: DisplayLanguage;
    dateTime: (iso: string) => string;
  },
): Promise<{ block: TypstBlock; images: Record<string, Buffer> }> {
  const { copy, documentLocale, dateTime } = context;
  const checkInCopy = getWorkshopCheckInPdfCopy(documentLocale, 'localized');
  const keys = addendum.photoDataUrls.map((_, photo) => String(photo));
  const pictures = await prepareCheckInPictures(
    Object.fromEntries(
      keys.map((key) => [key, addendum.photoDataUrls[Number(key)]]),
    ),
    addendum.signature?.dataUrl ?? null,
    keys,
  );
  // Image names are per document: keep each addendum's apart from the check-in's.
  const images: Record<string, Buffer> = {};
  const rename = (name: string) => {
    const unique = `addendum-${index + 1}-${name}`;
    images[unique] = pictures.images[name];
    return unique;
  };
  const photos = keys
    .map((key) => pictures.photos[key])
    .filter(Boolean)
    .map(rename);
  const time = dateTime(addendum.createdAt.toISOString());
  const damage =
    addendum.zoneId && addendum.damageType
      ? `${checkInCopy.zoneLabel(addendum.zoneId)} · ${checkInCopy.damageTypeLabel(addendum.damageType)}`
      : null;
  const confirmation: TypstBlock[] =
    addendum.signature && pictures.signature
      ? [
          {
            type: 'text',
            text: addendum.signature.acknowledgementText,
            style: 'small',
          },
          {
            type: 'signature',
            image: rename(pictures.signature),
            caption: `${checkInCopy.signedByLabel}: ${addendum.signature.signedByName}`,
          },
        ]
      : [{ type: 'text', text: copy.addendumUnsigned }];
  return {
    images,
    block: {
      type: 'box',
      blocks: [
        subtitle(
          `${copy.addendumLabel} ${index + 1} · ${time} · ${addendum.createdByName}`,
        ),
        ...(damage ? [{ type: 'text', text: damage } as const] : []),
        { type: 'text', text: addendum.text },
        ...photoRows(photos),
        ...confirmation,
      ],
    },
  };
}

/** The additions made after completion, apart from the signed record above them. */
export async function buildCheckInAddendaBlocks(
  addenda: CheckInProtocolAddendum[],
  context: Parameters<typeof addendumBlock>[2],
): Promise<{ blocks: TypstBlock[]; images: Record<string, Buffer> }> {
  if (addenda.length === 0) return { blocks: [], images: {} };
  const built = await Promise.all(
    addenda.map((addendum, index) => addendumBlock(addendum, index, context)),
  );
  return {
    blocks: [
      { type: 'section', text: context.copy.addendaTitle },
      ...built.map((entry) => entry.block),
    ],
    images: Object.fromEntries(
      built.flatMap((entry) => Object.entries(entry.images)),
    ),
  };
}
