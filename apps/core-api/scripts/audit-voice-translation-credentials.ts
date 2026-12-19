/**
 * AUT-2745: one-off audit of stored Google credentials in VoiceTranslationSettings. Prints only counts
 * (no tenant ids, no credential content). Read-only.
 *
 * Usage (from repository root):
 *   npx -w core-api tsx scripts/audit-voice-translation-credentials.ts
 */
import 'dotenv/config';
import { createDecipheriv } from 'node:crypto';
import { SystemPrismaService } from '../src/prisma/system-prisma.service.js';
import { isDirectRun } from './is-direct-run.mjs';

type AuditCounts = {
  total: number;
  serviceAccount: number;
  otherType: number;
  unreadable: number;
};

function readType(encrypted: string, key: Buffer): string | null {
  try {
    const [version, ivB64, tagB64, dataB64] = encrypted.split(':');
    if (version !== 'v1' || !ivB64 || !tagB64 || !dataB64) return null;
    const decipher = createDecipheriv(
      'aes-256-gcm',
      key,
      Buffer.from(ivB64, 'base64'),
    );
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    const clear = Buffer.concat([
      decipher.update(Buffer.from(dataB64, 'base64')),
      decipher.final(),
    ]).toString('utf8');
    const parsed = JSON.parse(clear) as { type?: unknown };
    return typeof parsed.type === 'string' ? parsed.type : '';
  } catch {
    return null;
  }
}

async function main(): Promise<void> {
  const key = Buffer.from(process.env.SECRET_ENCRYPTION_KEY ?? '', 'base64');
  if (key.length !== 32) {
    throw new Error('SECRET_ENCRYPTION_KEY must be a base64 32-byte key.');
  }
  const db = new SystemPrismaService();
  await db.onModuleInit();
  try {
    const rows = await db.voiceTranslationSettings.findMany({
      where: { google_service_account_encrypted: { not: null } },
      select: { google_service_account_encrypted: true },
    });
    const counts: AuditCounts = {
      total: rows.length,
      serviceAccount: 0,
      otherType: 0,
      unreadable: 0,
    };
    for (const row of rows) {
      const type = readType(row.google_service_account_encrypted ?? '', key);
      if (type === null) counts.unreadable += 1;
      else if (type === 'service_account') counts.serviceAccount += 1;
      else counts.otherType += 1;
    }
    console.log(JSON.stringify(counts));
  } finally {
    await db.onModuleDestroy();
  }
}

if (isDirectRun(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
