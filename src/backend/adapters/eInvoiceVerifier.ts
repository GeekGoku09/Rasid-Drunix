import crypto from 'node:crypto';

export interface EInvoiceDocumentInput {
  irn: string;
  invoiceNumber: string;
  sellerGstin: string;
  sellerName: string;
  sellerVpa: string;
  buyerGstin: string;
  buyerName: string;
  buyerVpa: string;
  lineItemsSummary: string;
  faceValuePaise: number;
  advanceRatioBps?: number;
  maxDiscountBps?: number;
  dueDate: string;
}

export interface VerifiedEInvoiceResult {
  verified: boolean;
  irn: string;
  irnHash: string;
  docHash: string;
  nicAckNo: string;
  nicAckDate: string;
  verifierName: string;
  isMockVerifier: boolean;
  canonicalDocumentJson: string;
}

export interface EInvoiceVerifier {
  readonly name: string;
  readonly isMock: boolean;
  verifyAndHash(input: EInvoiceDocumentInput): Promise<VerifiedEInvoiceResult>;
}

/**
 * Guardrail helper: Rejects anything that looks like a real Indian PAN or 12-digit Aadhaar.
 * Requires GSTINs in the prototype to include 'MOCK' or 'DEMO' (e.g., 27MOCKS1001F1Z5)
 * so real personal/tax identifiers can never be submitted.
 */
export function assertMockDataGuardrails(input: EInvoiceDocumentInput): void {
  const combinedText = `${input.sellerGstin} ${input.buyerGstin} ${input.sellerName} ${input.buyerName} ${input.lineItemsSummary}`;

  // Block 12-digit Aadhaar-like numbers
  if (/\b\d{4}\s?\d{4}\s?\d{4}\b/.test(combinedText)) {
    throw new Error(
      'PII_GUARDRAIL_VIOLATION: Detected 12-digit Aadhaar-like pattern. Only synthetic mock identifiers are permitted.'
    );
  }

  // Enforce synthetic MOCK/DEMO marker inside GSTINs so real PANs embedded in GSTINs are rejected
  const gstins = [input.sellerGstin.trim().toUpperCase(), input.buyerGstin.trim().toUpperCase()];
  for (const gstin of gstins) {
    if (!gstin.includes('MOCK') && !gstin.includes('DEMO')) {
      throw new Error(
        `PII_GUARDRAIL_VIOLATION: GSTIN '${gstin}' must use a synthetic MOCK/DEMO prefix (e.g., 27MOCKS1001F1Z5). Real PAN/GSTIN values are blocked.`
      );
    }
  }
}

export class MockEInvoiceVerifier implements EInvoiceVerifier {
  public readonly name = 'MockEInvoiceVerifier (Simulated GSTN NIC IRP Signature Verifier)';
  public readonly isMock = true;

  public async verifyAndHash(input: EInvoiceDocumentInput): Promise<VerifiedEInvoiceResult> {
    assertMockDataGuardrails(input);

    if (!input.irn || input.irn.trim().length < 8) {
      throw new Error('EINVOICE_VERIFICATION_FAILED: IRN must be at least 8 characters');
    }
    if (!Number.isInteger(input.faceValuePaise) || input.faceValuePaise <= 0) {
      throw new Error('EINVOICE_VERIFICATION_FAILED: faceValuePaise must be a positive integer');
    }

    const normalizedIrn = input.irn.trim().toLowerCase();
    const irnHash = crypto.createHash('sha256').update(normalizedIrn).digest('hex');

    const canonicalPayload = {
      Version: '1.1-MOCK-NIC',
      Irn: normalizedIrn,
      TranDtls: { TaxSch: 'GST', SupTyp: 'B2B' },
      DocDtls: {
        Typ: 'INV',
        No: input.invoiceNumber.trim(),
        Dt: new Date().toISOString().slice(0, 10),
        DueDt: input.dueDate,
      },
      SellerDtls: {
        Gstin: input.sellerGstin.trim().toUpperCase(),
        LglNm: input.sellerName.trim(),
      },
      BuyerDtls: {
        Gstin: input.buyerGstin.trim().toUpperCase(),
        LglNm: input.buyerName.trim(),
      },
      ValDtls: {
        TotInvValPaise: input.faceValuePaise,
      },
      ItemListSummary: input.lineItemsSummary.trim(),
    };

    const canonicalDocumentJson = JSON.stringify(canonicalPayload);
    const docHash = crypto.createHash('sha256').update(canonicalDocumentJson).digest('hex');
    const nicAckNo = `1126${BigInt(`0x${irnHash.slice(0, 10)}`).toString().slice(0, 11)}`;

    return {
      verified: true,
      irn: normalizedIrn,
      irnHash,
      docHash,
      nicAckNo,
      nicAckDate: new Date().toISOString(),
      verifierName: this.name,
      isMockVerifier: true,
      canonicalDocumentJson,
    };
  }
}
