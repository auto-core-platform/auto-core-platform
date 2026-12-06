import { Pool } from 'pg';

/**
 * Full-stack Playwright seam (AUT-1876): prints the confirmation code that the outbox holds for one customer email.
 * The real flow reads the code from the mail; no mail leaves the system in the harness (fake sender mode).
 */
async function main(): Promise<void> {
  const email = process.argv[2];
  if (!email || !process.env.DATABASE_URL) {
    throw new Error('usage: DATABASE_URL=... tsx <script> <recipient email>');
  }
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  try {
    const result = await pool.query<{ body: string }>(
      `SELECT body FROM notification_outbox
       WHERE event_type = 'ONLINE_BOOKING_OTP' AND recipient_email = $1
       ORDER BY "createdAt" DESC LIMIT 1`,
      [email],
    );
    const code = /\b(\d{6})\b/.exec(result.rows[0]?.body ?? '')?.[1];
    if (!code) {
      throw new Error('No confirmation code mail found');
    }
    process.stdout.write(code);
  } finally {
    await pool.end();
  }
}

void main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
