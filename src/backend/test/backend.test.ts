import assert from 'node:assert/strict';
import { describe, it, beforeEach } from 'node:test';
import { TokenStatus } from '../../../chaincode/src/types.ts';
import { RasidOrchestrator } from '../orchestrator.ts';

describe('Rasid Backend, Payment Adapter & Orchestrator — Step 3 Tests', () => {
  let orchestrator: RasidOrchestrator;

  beforeEach(() => {
    orchestrator = new RasidOrchestrator();
  });

  it('1. Guardrails & Off-Chain Verifier: blocks real PAN/Aadhaar patterns and keeps full document off-chain', async () => {
    // Reject non-mock GSTIN (prevents real PAN embedded in GSTIN)
    await assert.rejects(
      async () =>
        orchestrator.createInvoice({
          irn: '1111222233334444555566667777888899990000aaaabbbbccccddddeeeeffff',
          invoiceNumber: 'INV-REAL-01',
          sellerGstin: '27AABCU9603R1ZM', // Does not contain MOCK/DEMO
          sellerName: 'Test Seller',
          sellerVpa: 'seller@mockupi',
          buyerGstin: '27MOCKB2002C1Z9',
          buyerName: 'Test Buyer',
          buyerVpa: 'buyer@mockupi',
          lineItemsSummary: 'Steel Coils',
          faceValuePaise: 50_000_000,
          dueDate: '2026-12-01',
        }),
      /PII_GUARDRAIL_VIOLATION/
    );

    // Reject 12-digit Aadhaar-like number in summary
    await assert.rejects(
      async () =>
        orchestrator.createInvoice({
          irn: '1111222233334444555566667777888899990000aaaabbbbccccddddeeeeffff',
          invoiceNumber: 'INV-REAL-02',
          sellerGstin: '27MOCKS1001F1Z5',
          sellerName: 'Test Seller 4589 2310 9981', // Aadhaar pattern
          sellerVpa: 'seller@mockupi',
          buyerGstin: '27MOCKB2002C1Z9',
          buyerName: 'Test Buyer',
          buyerVpa: 'buyer@mockupi',
          lineItemsSummary: 'Steel Coils',
          faceValuePaise: 50_000_000,
          dueDate: '2026-12-01',
        }),
      /PII_GUARDRAIL_VIOLATION/
    );
  });

  it('2. PaymentAdapter Idempotency, Exponential Backoff Retry & UTR Reconciliation', async () => {
    // Arm 2 transient failures on MockUpiAdapter; maxRetries=3 should recover on attempt #3
    orchestrator.armTransientFailureForDemo(2);

    const created = await orchestrator.createInvoice({
      irn: 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90',
      invoiceNumber: 'INV-RETRY-101',
      sellerGstin: '27MOCKS1001F1Z5',
      sellerName: 'Bharat Precision Gears MSME (Mock)',
      sellerVpa: 'bharatgears.msme@mockupi',
      buyerGstin: '27MOCKB2002C1Z9',
      buyerName: 'Tata AutoComp Systems Demo (Mock)',
      buyerVpa: 'tataautocomp.corp@mockupi',
      lineItemsSummary: 'Gearbox Housings',
      faceValuePaise: 100_000_000,
      dueDate: '2026-12-15',
    });

    await orchestrator.acceptInvoice(created.publicState.id);

    // Lender 1 funds 60%
    const slice1 = await orchestrator.fundSliceAndOrchestratePayout({
      tokenId: created.publicState.id,
      lenderRole: 'LENDER_1',
      amountPaise: 60_000_000,
      discountBps: 150,
    });
    assert.equal(slice1.autoPayoutReceipt, null);
    assert.equal(slice1.invoice.publicState.status, TokenStatus.OFFERED);

    // Lender 2 funds remaining 40% -> triggers auto-payout with 2 transient timeouts that recover on retry #2!
    const slice2 = await orchestrator.fundSliceAndOrchestratePayout({
      tokenId: created.publicState.id,
      lenderRole: 'LENDER_2',
      amountPaise: 40_000_000,
      discountBps: 180,
    });

    assert.ok(slice2.autoPayoutReceipt);
    assert.equal(slice2.autoPayoutReceipt.retryCount, 2);
    assert.equal(slice2.invoice.publicState.status, TokenStatus.PAID_OUT);
    assert.equal(slice2.invoice.publicState.payoutReferenceUtr, slice2.autoPayoutReceipt.utr);

    // Verify idempotency key deduplication: calling disbursePayout again with same key returns identical UTR
    const duplicateCall = await orchestrator.mockUpiAdapter.disbursePayout({
      idempotencyKey: slice2.autoPayoutReceipt.idempotencyKey,
      tokenId: created.publicState.id,
      legType: 'SELLER_PAYOUT',
      payerVpa: 'rasid.escrow@npci',
      payeeVpa: 'bharatgears.msme@mockupi',
      amountPaise: 90_000_000,
      rail: 'UPI',
      narration: 'Duplicate retry check',
    });
    assert.equal(duplicateCall.utr, slice2.autoPayoutReceipt.utr);
  });

  it('3. End-to-End Orchestrator Waterfall & Exposure Calculation', async () => {
    const inv = await orchestrator.createInvoice({
      irn: 'f9e8d7c6b5a4938271605f4e3d2c1b0af9e8d7c6b5a4938271605f4e3d2c1b0a',
      invoiceNumber: 'INV-WATERFALL-99',
      sellerGstin: '27MOCKS1001F1Z5',
      sellerName: 'Bharat Precision Gears MSME (Mock)',
      sellerVpa: 'bharatgears.msme@mockupi',
      buyerGstin: '27MOCKB2002C1Z9',
      buyerName: 'Tata AutoComp Systems Demo (Mock)',
      buyerVpa: 'tataautocomp.corp@mockupi',
      lineItemsSummary: 'Precision Splined Axles',
      faceValuePaise: 100_000_000,
      dueDate: '2026-12-20',
    });

    await orchestrator.acceptInvoice(inv.publicState.id);
    await orchestrator.carveChildToken({
      parentTokenId: inv.publicState.id,
      subSupplierGstin: '27MOCKV3003K1Z1',
      subSupplierName: 'Kaveri Alloy Castings Tier-2 MSME',
      amountPaise: 5_000_000,
    });

    await orchestrator.fundSliceAndOrchestratePayout({
      tokenId: inv.publicState.id,
      lenderRole: 'LENDER_1',
      amountPaise: 60_000_000,
      discountBps: 150,
    });
    await orchestrator.fundSliceAndOrchestratePayout({
      tokenId: inv.publicState.id,
      lenderRole: 'LENDER_2',
      amountPaise: 40_000_000,
      discountBps: 180,
    });

    // Check lender exposure before repayment
    const exposureBefore = await orchestrator.getLenderExposureByBuyer();
    assert.equal(exposureBefore.length, 1);
    assert.equal(exposureBefore[0].lender1PrincipalExposurePaise, 54_000_000);
    assert.equal(exposureBefore[0].lender1DiscountExposurePaise, 810_000);
    assert.equal(exposureBefore[0].lender2PrincipalExposurePaise, 36_000_000);
    assert.equal(exposureBefore[0].lender2DiscountExposurePaise, 648_000);

    // Repay and run waterfall
    const repayResult = await orchestrator.repayAndOrchestrateWaterfall({
      tokenId: inv.publicState.id,
      repaymentAmountPaise: 100_000_000,
      rail: 'UPI',
    });

    assert.equal(repayResult.invoice.publicState.status, TokenStatus.REPAID);
    assert.equal(repayResult.waterfall.reconciledExact, true);
    // 2 lenders + 1 child supplier + 1 seller remainder = 4 outbound payout legs
    assert.equal(repayResult.payoutReceipts.length, 4);

    // Check exposure after repayment (active exposure drops to 0, settled volume increases)
    const exposureAfter = await orchestrator.getLenderExposureByBuyer();
    assert.equal(exposureAfter[0].totalActiveExposurePaise, 0);
    assert.equal(exposureAfter[0].totalSettledVolumePaise, 54_810_000 + 36_648_000);
  });
});
