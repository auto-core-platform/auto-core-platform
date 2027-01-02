import { describe, expect, it, vi } from 'vitest';
import {
  CHECK_IN_ABSENT_ACKNOWLEDGEMENT_TEXT_DE,
  CHECK_IN_ABSENT_ACKNOWLEDGEMENT_TEXT_EN,
  CHECK_IN_ABSENT_ACKNOWLEDGEMENT_VERSION,
} from './workshop-check-in-acknowledgement.js';
import { requireCheckInRecorderName } from './workshop-check-in-absent.helpers.js';
import { buildWorkshopCheckInBlocks } from './workshop-pdf-check-in.document.js';
import { buildWorkshopPdfFixtureOrderWithCheckIn } from './workshop-pdf.fixture.js';
import deWorkshop from '../../../../locales/de/workshop.json' with { type: 'json' };
import enWorkshop from '../../../../locales/en/workshop.json' with { type: 'json' };

describe('completion without the customer (AUT-3913)', () => {
  it('stores the note that the web app shows, in both languages', () => {
    expect(deWorkshop.checkIn.absent.notice).toBe(
      CHECK_IN_ABSENT_ACKNOWLEDGEMENT_TEXT_DE,
    );
    expect(enWorkshop.checkIn.absent.notice).toBe(
      CHECK_IN_ABSENT_ACKNOWLEDGEMENT_TEXT_EN,
    );
  });

  describe('recorder name', () => {
    const prisma = (employee: unknown, user: unknown) =>
      ({
        employee: { findFirst: vi.fn().mockResolvedValue(employee) },
        user: { findFirst: vi.fn().mockResolvedValue(user) },
      }) as unknown as Parameters<typeof requireCheckInRecorderName>[0];
    const auth = { userId: 'uid', email: 'sam@example.com' };

    it('is the employee of the tenant', async () => {
      await expect(
        requireCheckInRecorderName(
          prisma({ name: 'Sam Berater' }, null),
          't',
          auth,
        ),
      ).resolves.toBe('Sam Berater');
    });

    it('falls back to the user name, never to the e-mail address', async () => {
      await expect(
        requireCheckInRecorderName(
          prisma(null, { firstName: 'Sam', lastName: null }),
          't',
          auth,
        ),
      ).resolves.toBe('Sam');
    });

    it.each([
      ['no employee and no name', auth],
      ['no signed-in user', null],
    ])('refuses with %s', async (_case, user) => {
      await expect(
        requireCheckInRecorderName(prisma(null, null), 't', user),
      ).rejects.toMatchObject({
        response: { code: 'CHECK_IN_MEDIA_UPLOADER_REQUIRED' },
      });
    });
  });

  it('prints reason and person on the job card instead of a signature block', async () => {
    const checkIn = buildWorkshopPdfFixtureOrderWithCheckIn().check_in!;
    const { blocks, images } = await buildWorkshopCheckInBlocks(
      {
        ...checkIn,
        snapshot: {
          ...checkIn.snapshot,
          signature: null,
          customer_absent: {
            reason: 'TOWING',
            recorded_by_name: 'Sam Berater',
            acknowledgement_version: CHECK_IN_ABSENT_ACKNOWLEDGEMENT_VERSION,
            acknowledgement_text: CHECK_IN_ABSENT_ACKNOWLEDGEMENT_TEXT_DE,
          },
        },
        embedded: { ...checkIn.embedded, signatureDataUrl: null },
        time_zone: 'Europe/Vienna',
      },
      'de',
      'localized',
    );

    const printed = JSON.stringify(blocks);
    expect(printed).toContain('Kunde nicht anwesend');
    expect(printed).toContain('Abschleppdienst');
    expect(printed).toContain('Sam Berater');
    expect(printed).not.toContain('"signature"');
    expect(Object.keys(images)).not.toContain('signature.png');
  });
});
