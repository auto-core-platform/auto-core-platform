/**
 * Manual verification of the autosign adapter against the demo installation (AUT-2737, ADR-0049 section 13 slice 0).
 * Not part of CI. Needs a QA API user for `https://demo.autosign.app`:
 *
 *   AUTOSIGN_DEMO_USER_ID=... AUTOSIGN_DEMO_API_KEY=... npx tsx scripts/autosign-demo-verify.ts
 *     [--tablet-client-id <uuid>]   also push one test form to that tablet
 *     [--signed <folderId>]         second phase: read a folder a human signed in the demo, acknowledge it, PUT on it
 *
 * Only a handful of calls, test data only. Folders the script did not create are never acknowledged.
 */
import { pathToFileURL } from 'node:url';
import {
  checkEditableFields,
  checkErrorBodies,
  checkFolderId,
  checkPendingBehaviour,
  checkSignedFolder,
  checkTabletPush,
  type VerifyContext,
} from './autosign-demo-verify/checks.js';
import {
  renderReport,
  type CheckResult,
} from './autosign-demo-verify/report.js';
import { AutosignAdapter } from '../src/integrations/autosign/autosign.adapter.js';
import {
  defaultOutboundNetwork,
  type OutboundHttpNetwork,
} from '../src/common/net/outbound-network.js';

export const DEMO_HOST = 'demo.autosign.app';

export type VerifyConfig = {
  userId: string;
  apiKey: string;
  baseUrl: string;
  tabletClientId?: string;
  signedFolderId?: string;
};

export type ConfigResult =
  { ok: true; config: VerifyConfig } | { ok: false; message: string };

function option(argv: string[], name: string): string | undefined {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : undefined;
}

/** Pure: decides from env and argv alone, so a missing secret stops the run before any network call. */
export function readConfig(
  env: NodeJS.ProcessEnv,
  argv: string[],
): ConfigResult {
  const userId = env['AUTOSIGN_DEMO_USER_ID']?.trim();
  const apiKey = env['AUTOSIGN_DEMO_API_KEY']?.trim();
  if (!userId || !apiKey) {
    return {
      ok: false,
      message:
        'AUTOSIGN_DEMO_USER_ID and AUTOSIGN_DEMO_API_KEY are required (QA secret from AUT-2725). Nothing was sent.',
    };
  }
  const baseUrl =
    env['AUTOSIGN_DEMO_BASE_URL']?.trim() || `https://${DEMO_HOST}`;
  let host: string;
  try {
    host = new URL(baseUrl).hostname;
  } catch {
    host = '';
  }
  if (host !== DEMO_HOST) {
    return {
      ok: false,
      message: `AUTOSIGN_DEMO_BASE_URL must point to ${DEMO_HOST}. Nothing was sent.`,
    };
  }
  const tabletClientId = option(argv, '--tablet-client-id');
  const signedFolderId = option(argv, '--signed');
  return {
    ok: true,
    config: {
      userId,
      apiKey,
      baseUrl,
      ...(tabletClientId ? { tabletClientId } : {}),
      ...(signedFolderId ? { signedFolderId } : {}),
    },
  };
}

export async function runVerification(
  config: VerifyConfig,
  adapter: AutosignAdapter,
): Promise<string> {
  const context: VerifyContext = {
    adapter,
    connection: {
      baseUrl: config.baseUrl,
      userId: config.userId,
      apiKey: config.apiKey,
    },
    ...(config.tabletClientId ? { tabletClientId: config.tabletClientId } : {}),
  };
  const results: CheckResult[] = [];
  if (config.signedFolderId) {
    results.push(await checkSignedFolder(context, config.signedFolderId));
  } else {
    results.push(await checkFolderId(context));
    const form = await checkEditableFields(context);
    results.push(form.result);
    results.push(await checkTabletPush(context));
    results.push(await checkErrorBodies(context));
    results.push(await checkPendingBehaviour(context, form.pendingFolderId));
    if (form.pendingFolderId !== null) {
      results.push({
        id: 'next-step',
        question: 'O10',
        state: 'observed',
        facts: {
          signFolderId: form.pendingFolderId,
          then: 'sign it in the demo UI, then rerun with --signed <folderId>',
        },
      });
    }
  }
  return renderReport(results, [config.apiKey, config.userId]);
}

export type CliIo = {
  env: NodeJS.ProcessEnv;
  argv: string[];
  network: OutboundHttpNetwork;
  stdout: (text: string) => void;
  stderr: (text: string) => void;
};

/** Returns the exit code: 2 for a missing or unsafe configuration, in which case no network call was made. */
export async function runCli(io: CliIo): Promise<number> {
  const configured = readConfig(io.env, io.argv);
  if (!configured.ok) {
    io.stderr(`${configured.message}\n`);
    return 2;
  }
  io.stdout(
    `${await runVerification(configured.config, new AutosignAdapter(io.network))}\n`,
  );
  return 0;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  void runCli({
    env: process.env,
    argv: process.argv.slice(2),
    network: defaultOutboundNetwork,
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
  }).then((code) => {
    process.exitCode = code;
  });
}
