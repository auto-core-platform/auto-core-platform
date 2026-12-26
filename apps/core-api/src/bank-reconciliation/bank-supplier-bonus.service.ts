import { Injectable } from '@nestjs/common';
import { VendorCreditNoteService } from '../purchase/vendor-credit-note.service.js';
import { BankAllocationService } from './bank-allocation.service.js';
import {
  bankVersionOf,
  type BankTransactionActionDto,
  type FileBankSupplierBonusDocumentDto,
} from './bank-matching.dto.js';

/**
 * AUT-2925: a supplier bonus from its document. One credit note per tax rate is recorded and the transfer filed in
 * one transaction, so a refused line leaves no credit note behind.
 */
@Injectable()
export class BankSupplierBonusService {
  constructor(
    private readonly creditNotes: VendorCreditNoteService,
    private readonly allocations: BankAllocationService,
  ) {}

  async fileFromDocument(
    id: string,
    dto: FileBankSupplierBonusDocumentDto,
    file: Express.Multer.File | undefined,
  ): Promise<BankTransactionActionDto> {
    const number = dto.creditNumber.trim();
    const prepared: Awaited<ReturnType<VendorCreditNoteService['prepare']>>[] =
      [];
    for (const line of dto.lines) {
      prepared.push(
        await this.creditNotes.prepare(
          {
            vendorId: dto.vendorId,
            // One note per tax rate; the supplier's number must stay unique.
            creditNumber:
              dto.lines.length > 1 ? `${number} (${line.taxRate} %)` : number,
            creditDate: dto.creditDate,
            amount: line.amount,
            taxRate: line.taxRate,
            taxCode: 'DOMESTIC',
          },
          file,
        ),
      );
    }
    return this.allocations.fileSupplierBonus(
      id,
      {
        expectedVersion: bankVersionOf(dto),
        creditNoteIds: dto.creditNoteIds ?? [],
      },
      async (tx) => {
        const ids: string[] = [];
        for (const note of prepared) {
          ids.push((await this.creditNotes.insert(tx, note)).id);
        }
        return ids;
      },
    );
  }
}
