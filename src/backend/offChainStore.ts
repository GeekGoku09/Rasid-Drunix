import { PaymentReceipt } from './adapters/paymentAdapter.ts';

export interface OffChainEInvoiceRecord {
  docHash: string;
  irn: string;
  irnHash: string;
  tokenId: string;
  invoiceNumber: string;
  sellerGstin: string;
  sellerName: string;
  buyerGstin: string;
  buyerName: string;
  faceValuePaise: number;
  dueDate: string;
  nicAckNo: string;
  nicAckDate: string;
  canonicalDocumentJson: string;
  storedAt: string;
}

/**
 * Off-Chain Document & Payment Audit Repository.
 * Mirrors the PostgreSQL tables in `network/postgres/init.sql` (`offchain_einvoices`,
 * `payment_idempotency_keys`, `payment_settlements`).
 */
export class OffChainStore {
  private einvoicesByDocHash = new Map<string, OffChainEInvoiceRecord>();
  private einvoicesByTokenId = new Map<string, OffChainEInvoiceRecord>();
  private settlements: PaymentReceipt[] = [];

  public saveEInvoice(record: OffChainEInvoiceRecord): void {
    this.einvoicesByDocHash.set(record.docHash, record);
    this.einvoicesByTokenId.set(record.tokenId, record);
  }

  public getEInvoiceByTokenId(tokenId: string): OffChainEInvoiceRecord | undefined {
    return this.einvoicesByTokenId.get(tokenId);
  }

  public getEInvoiceByDocHash(docHash: string): OffChainEInvoiceRecord | undefined {
    return this.einvoicesByDocHash.get(docHash);
  }

  public recordSettlement(receipt: PaymentReceipt): void {
    const existingIdx = this.settlements.findIndex((s) => s.utr === receipt.utr);
    if (existingIdx >= 0) {
      this.settlements[existingIdx] = receipt;
    } else {
      this.settlements.unshift(receipt);
    }
  }

  public getSettlements(tokenId?: string): PaymentReceipt[] {
    if (!tokenId) return [...this.settlements];
    return this.settlements.filter((s) => s.tokenId === tokenId);
  }

  public clear(): void {
    this.einvoicesByDocHash.clear();
    this.einvoicesByTokenId.clear();
    this.settlements = [];
  }

  public exportSnapshot(): {
    einvoices: OffChainEInvoiceRecord[];
    settlements: PaymentReceipt[];
  } {
    return {
      einvoices: Array.from(this.einvoicesByDocHash.values()),
      settlements: [...this.settlements],
    };
  }

  public importSnapshot(snapshot: {
    einvoices: OffChainEInvoiceRecord[];
    settlements: PaymentReceipt[];
  }): void {
    this.clear();
    for (const record of snapshot.einvoices) {
      this.saveEInvoice(record);
    }
    this.settlements = [...snapshot.settlements];
  }
}
