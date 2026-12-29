import type { DisplayLanguage } from '@prisma/client';
import type { PdfRenderMode } from '../common/i18n/pdf-render-mode.js';
import type { TypstBlock } from '../pdf-typst/typst-document.js';
import { signedCheckInLanguage } from './workshop-check-in-acknowledgement.js';
import type { CheckInCustomerAbsentEvidence } from './workshop-check-in-evidence-snapshot.js';
import { getWorkshopCheckInPdfCopy } from './workshop-pdf-check-in-copy.js';
import { prepareCheckInPictures } from './workshop-pdf-check-in.pictures.js';
import {
  checklistStatusLabel,
  formatCheckInTimestamp,
  unattachedCheckInPhotoIds,
  workshopOdometerText,
} from './workshop-pdf.content.js';
import type { WorkshopCheckInForPdf } from './workshop-pdf.types.js';

const PHOTOS_PER_ROW = 4;

type Copy = ReturnType<typeof getWorkshopCheckInPdfCopy>;

export function photoRows(names: (string | undefined)[]): TypstBlock[] {
  const present = names.filter((name): name is string => Boolean(name));
  const rows: TypstBlock[] = [];
  for (let start = 0; start < present.length; start += PHOTOS_PER_ROW) {
    const row = present.slice(start, start + PHOTOS_PER_ROW);
    rows.push({
      type: 'columns',
      columns: Array.from({ length: PHOTOS_PER_ROW }, (_, index) =>
        row[index]
          ? [
              {
                type: 'image',
                name: row[index],
                width_mm: 38,
                height_mm: 30,
              },
            ]
          : [],
      ),
    });
  }
  return rows;
}

export function subtitle(text: string): TypstBlock {
  return { type: 'text', text, style: 'strong' };
}

/** The frozen evidence and its pictures, wherever the check-in row comes from. */
type CheckInEvidence = Pick<WorkshopCheckInForPdf, 'snapshot' | 'embedded'>;

function conditionBlocks(
  { snapshot }: WorkshopCheckInForPdf,
  copy: Copy,
): TypstBlock[] {
  const { condition } = snapshot;
  const rows = [
    {
      label: copy.tyreSeasonLabel,
      value: copy.tyreSeasonLabelValue(condition.tyre_season),
    },
    {
      label: copy.odometerLabel,
      value:
        snapshot.odometer === null
          ? copy.notReadable
          : workshopOdometerText(snapshot.odometer),
    },
    {
      label: copy.fuelLevelLabel,
      value:
        snapshot.fuel_level === null
          ? copy.notReadable
          : `${snapshot.fuel_level}%`,
    },
    ...(condition.exterior_notes
      ? [{ label: copy.exteriorNotesLabel, value: condition.exterior_notes }]
      : []),
    ...(condition.interior_notes
      ? [{ label: copy.interiorNotesLabel, value: condition.interior_notes }]
      : []),
  ];
  return [
    subtitle(copy.conditionTitle),
    { type: 'fields', rows, label_width_mm: 55 },
    subtitle(copy.belongingsTitle),
    {
      type: 'fields',
      label_width_mm: 55,
      rows: [
        { label: copy.itemsLeftLabel, value: snapshot.items_left || '—' },
        { label: copy.keyCountLabel, value: String(snapshot.key_count) },
        {
          label: copy.warningLightsLabel,
          value: snapshot.warning_lights.join(', ') || '—',
        },
      ],
    },
  ];
}

export function damageBlocks(
  { snapshot }: CheckInEvidence,
  photos: Record<string, string>,
  copy: Copy,
): TypstBlock[] {
  if (snapshot.damage_markers.length === 0) return [];
  return [
    subtitle(copy.damageMarkersTitle),
    ...snapshot.damage_markers.map((marker): TypstBlock => {
      const heading = `${copy.zoneLabel(marker.zone_id)} · ${copy.damageTypeLabel(marker.type)}`;
      return {
        type: 'box',
        blocks: [
          subtitle(heading),
          ...(marker.note
            ? [{ type: 'text', text: marker.note } as const]
            : []),
          ...photoRows(marker.media_ids.map((id) => photos[id])),
        ],
      };
    }),
  ];
}

function checklistBlocks(
  { snapshot }: WorkshopCheckInForPdf,
  copy: Copy,
): TypstBlock[] {
  if (!snapshot.checklist?.length) return [];
  return [
    subtitle(copy.checklistTitle),
    {
      type: 'table',
      columns: [
        { label: copy.checklistItemHeader, width_mm: null, align: 'left' },
        { label: copy.checklistStatusHeader, width_mm: 25, align: 'left' },
        { label: copy.checklistNotesHeader, width_mm: null, align: 'left' },
      ],
      rows: snapshot.checklist.map((item) => ({
        cells: [
          item.label_snapshot,
          checklistStatusLabel(item.passed, copy),
          item.notes ?? '—',
        ],
      })),
    },
  ];
}

/** Stands where the signature would be when the customer was not there (AUT-3913); no empty signature box. */
export function customerAbsentBlock(
  absent: CheckInCustomerAbsentEvidence,
  copy: Copy,
  recordedAt: string,
): TypstBlock {
  return {
    type: 'keep',
    blocks: [
      subtitle(copy.customerAbsentTitle),
      {
        type: 'fields',
        label_width_mm: 55,
        rows: [
          {
            label: copy.absenceReasonLabel,
            value: copy.absenceReasonLabelValue(absent.reason),
          },
          {
            label: copy.recordedByLabel,
            value: absent.recorded_by_name,
          },
          { label: copy.recordedAtLabel, value: recordedAt },
        ],
      },
      {
        type: 'box',
        blocks: [
          { type: 'text', text: absent.acknowledgement_text, style: 'small' },
        ],
      },
    ],
  };
}

function signatureBlocks(
  { snapshot, time_zone }: WorkshopCheckInForPdf,
  image: string | null,
  copy: Copy,
  documentLocale: DisplayLanguage,
): TypstBlock[] {
  if (snapshot.customer_absent) {
    return [
      customerAbsentBlock(
        snapshot.customer_absent,
        copy,
        formatCheckInTimestamp(
          snapshot.completed_at,
          documentLocale,
          time_zone,
        ),
      ),
    ];
  }
  if (!snapshot.signature || !image) return [];
  const { signed_by_name, signed_at, acknowledgement_text } =
    snapshot.signature;
  return [
    {
      type: 'keep',
      blocks: [
        subtitle(copy.signatureTitle),
        {
          type: 'box',
          blocks: [
            subtitle(copy.acknowledgementLabel),
            { type: 'text', text: acknowledgement_text, style: 'small' },
          ],
        },
        {
          type: 'signature',
          image,
          caption: `${copy.signedByLabel}: ${signed_by_name}\n${copy.signedAtLabel}: ${formatCheckInTimestamp(signed_at, documentLocale, time_zone)}`,
        },
      ],
    },
  ];
}

/** The pictures of the frozen check-in, and which of them no damage marker shows. */
export async function loadCheckInPictures({
  snapshot,
  embedded,
}: CheckInEvidence) {
  const unattached = unattachedCheckInPhotoIds(snapshot);
  const photoIds = [
    ...new Set([
      ...snapshot.damage_markers.flatMap((marker) => marker.media_ids),
      ...unattached,
    ]),
  ];
  const pictures = await prepareCheckInPictures(
    embedded.photoDataUrls,
    embedded.signatureDataUrl,
    photoIds,
  );
  return { ...pictures, unattached };
}

/** The frozen check-in evidence as a section of the job card, with its pictures. */
export async function buildWorkshopCheckInBlocks(
  checkIn: WorkshopCheckInForPdf,
  documentLocale: DisplayLanguage,
  renderMode: PdfRenderMode,
): Promise<{ blocks: TypstBlock[]; images: Record<string, Buffer> }> {
  // The section follows the language the statement was signed in (AUT-3927).
  const signed = signedCheckInLanguage(checkIn.snapshot);
  const locale = signed ?? documentLocale;
  const copy = getWorkshopCheckInPdfCopy(
    locale,
    signed ? 'localized' : renderMode,
  );
  const { images, photos, signature, unattached } =
    await loadCheckInPictures(checkIn);
  const loosePhotos = photoRows(unattached.map((id) => photos[id]));
  return {
    images,
    blocks: [
      { type: 'section', text: copy.sectionTitle },
      ...conditionBlocks(checkIn, copy),
      // The job card states that none were recorded, as step 3 did before signing (AUT-3918).
      // The customer protocol leaves the section out.
      ...(checkIn.snapshot.damage_markers.length
        ? damageBlocks(checkIn, photos, copy)
        : [
            subtitle(copy.damageMarkersTitle),
            { type: 'text', text: copy.noDamageLabel } as const,
          ]),
      ...(loosePhotos.length
        ? [subtitle(copy.photosTitle), ...loosePhotos]
        : []),
      ...checklistBlocks(checkIn, copy),
      ...signatureBlocks(checkIn, signature, copy, locale),
    ],
  };
}
