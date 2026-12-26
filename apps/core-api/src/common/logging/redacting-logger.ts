import { ConsoleLogger, type LogLevel } from '@nestjs/common';
import { redactPersonalData } from './redact-personal-data.js';

/** Nest console logger that masks personal data in every message and stack trace. */
export class RedactingLogger extends ConsoleLogger {
  protected override stringifyMessage(
    message: unknown,
    logLevel: LogLevel,
  ): string {
    return redactPersonalData(
      String(super.stringifyMessage(message, logLevel)),
    );
  }

  protected override printStackTrace(stack: string): void {
    super.printStackTrace(stack && redactPersonalData(stack));
  }
}
