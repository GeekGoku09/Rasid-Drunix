import assert from 'node:assert/strict';
import { describe, it, beforeEach } from 'node:test';
import { DrunixLedgerState } from '../src/fabricShim.ts';
import { ReceivableTokenContract, calculateWaterfallExact } from '../src/receivableToken.ts';
import { OrgMsp, TokenStatus } from '../src/types.ts';

describe('Rasid ReceivableToken Chaincode — Step 1 Unit Tests', () => {
  let ledger: DrunixLedgerState;
  let contract: ReceivableTokenContract;

  const SAMPLE_IRN = 'a9f4e2c18b7d6045e3109f8c7a6b5d4e3f2a1b0c9d8e7f6a5b4c3d2e1f0a9b8c';
  const SELLER_GSTIN = '27MOCKS1001F1Z5';
  const BUYER_GSTIN = '27MOCKB2002C1Z9';
  const FACE_VALUE_PAISE = 100_000_000; // ₹10,00,000.00 in integer paise
  const DUE_DATE = '2026-11-30';
  const DOC_HASH = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

  beforeEach(() => {
    ledger = new DrunixLedgerState();
    contract = new ReceivableTokenContract();
  });

  it('1. Double-Financing Guard: rejects duplicate IRN mint attempts', async () => {
    const sellerCtx = ledger.createContextForMsp(OrgMsp.SELLER);

    const token = await contract.mintFromEInvoice(
      sellerCtx,
      SAMPLE_IRN,
      SELLER_GSTIN,
      BUYER_GSTIN,
      FACE_VALUE_PAISE,
      DUE_DATE,
      DOC_HASH,
      JSON.stringify({ invoiceNumber: 'INV-2026-0901' })
    );

    assert.equal(token.status, TokenStatus.CREATED);
    assert.equal(token.fundedPercentage, 0);

    // Attempt to mint the same IRN a second time (even with different casing/whitespace)
    await assert.rejects(
      async () => {
        await contract.mintFromEInvoice(
          sellerCtx,
          `  ${SAMPLE_IRN.toUpperCase()} `,
          SELLER_GSTIN,
          BUYER_GSTIN,
          FACE_VALUE_PAISE,
          DUE_DATE,
          DOC_HASH
        );
      },
      (err: Error) => {
        assert.match(err.message, /DOUBLE_FINANCING_GUARD/);
        return true;
      }
    );
  });

  it('2. Role Violations: enforces strict MSP access control on every transition', async () => {
    const sellerCtx = ledger.createContextForMsp(OrgMsp.SELLER);
    const buyerCtx = ledger.createContextForMsp(OrgMsp.BUYER);
    const lender1Ctx = ledger.createContextForMsp(OrgMsp.LENDER_1);
    const operatorCtx = ledger.createContextForMsp(OrgMsp.OPERATOR);

    // Buyer cannot mint an e-invoice
    await assert.rejects(
      async () =>
        contract.mintFromEInvoice(
          buyerCtx,
          SAMPLE_IRN,
          SELLER_GSTIN,
          BUYER_GSTIN,
          FACE_VALUE_PAISE,
          DUE_DATE,
          DOC_HASH
        ),
      /ROLE_VIOLATION.*BuyerOrgMSP.*mintFromEInvoice/
    );

    const minted = await contract.mintFromEInvoice(
      sellerCtx,
      SAMPLE_IRN,
      SELLER_GSTIN,
      BUYER_GSTIN,
      FACE_VALUE_PAISE,
      DUE_DATE,
      DOC_HASH
    );

    // Seller cannot accept their own invoice (BuyerOrgMSP only)
    await assert.rejects(
      async () => contract.acceptInvoice(sellerCtx, minted.id),
      /ROLE_VIOLATION.*SellerOrgMSP.*acceptInvoice/
    );

    // Lender cannot accept invoice
    await assert.rejects(
      async () => contract.acceptInvoice(lender1Ctx, minted.id),
      /ROLE_VIOLATION.*Lender1OrgMSP.*acceptInvoice/
    );

    // Buyer accepts invoice legitimately
    await contract.acceptInvoice(buyerCtx, minted.id);

    // Buyer cannot offer invoice for funding (SellerOrgMSP only)
    await assert.rejects(
      async () => contract.offerForFunding(buyerCtx, minted.id, 200),
      /ROLE_VIOLATION.*BuyerOrgMSP.*offerForFunding/
    );

    await contract.offerForFunding(sellerCtx, minted.id, 200);

    // Seller or Operator cannot fund a slice (LenderOrgs only)
    await assert.rejects(
      async () => contract.fundSlice(sellerCtx, minted.id, 50_000_000, 150),
      /ROLE_VIOLATION.*SellerOrgMSP.*fundSlice/
    );
    await assert.rejects(
      async () => contract.fundSlice(operatorCtx, minted.id, 50_000_000, 150),
      /ROLE_VIOLATION.*OperatorMSP.*fundSlice/
    );

    // Lender 1 funds 100%
    await contract.fundSlice(lender1Ctx, minted.id, FACE_VALUE_PAISE, 150);

    // Lender 1 cannot call markPaidOut (OperatorMSP only)
    await assert.rejects(
      async () => contract.markPaidOut(lender1Ctx, minted.id, 'UTR123456789'),
      /ROLE_VIOLATION.*Lender1OrgMSP.*markPaidOut/
    );
  });

  it('3. Over-Funding Guard: allows partial slices and rejects slices exceeding face value', async () => {
    const sellerCtx = ledger.createContextForMsp(OrgMsp.SELLER);
    const buyerCtx = ledger.createContextForMsp(OrgMsp.BUYER);
    const lender1Ctx = ledger.createContextForMsp(OrgMsp.LENDER_1);
    const lender2Ctx = ledger.createContextForMsp(OrgMsp.LENDER_2);

    const token = await contract.mintFromEInvoice(
      sellerCtx,
      SAMPLE_IRN,
      SELLER_GSTIN,
      BUYER_GSTIN,
      FACE_VALUE_PAISE,
      DUE_DATE,
      DOC_HASH
    );
    await contract.acceptInvoice(buyerCtx, token.id);
    await contract.offerForFunding(sellerCtx, token.id, 250);

    // Lender 1 funds 60% (₹6,00,000 = 60,000,000 paise)
    const afterLender1 = await contract.fundSlice(lender1Ctx, token.id, 60_000_000, 150);
    assert.equal(afterLender1.status, TokenStatus.OFFERED);
    assert.equal(afterLender1.fundedPercentage, 60);

    // Lender 2 attempts to fund 40,000,001 paise (1 paise over remaining 40,000,000 paise)
    await assert.rejects(
      async () => contract.fundSlice(lender2Ctx, token.id, 40_000_001, 180),
      /OVER_FUNDING_GUARD/
    );

    // Lender 2 funds exact remaining 40% (40,000,000 paise) -> reaches 100% FUNDED
    const afterLender2 = await contract.fundSlice(lender2Ctx, token.id, 40_000_000, 180);
    assert.equal(afterLender2.status, TokenStatus.FUNDED);
    assert.equal(afterLender2.fundedPercentage, 100);
  });

  it('4. Waterfall Math & Full Lifecycle: reconciles pro-rata principal + discount to lenders and remainder to seller down to 1 paise', async () => {
    const sellerCtx = ledger.createContextForMsp(OrgMsp.SELLER);
    const buyerCtx = ledger.createContextForMsp(OrgMsp.BUYER);
    const lender1Ctx = ledger.createContextForMsp(OrgMsp.LENDER_1);
    const lender2Ctx = ledger.createContextForMsp(OrgMsp.LENDER_2);
    const operatorCtx = ledger.createContextForMsp(OrgMsp.OPERATOR);

    const token = await contract.mintFromEInvoice(
      sellerCtx,
      SAMPLE_IRN,
      SELLER_GSTIN,
      BUYER_GSTIN,
      FACE_VALUE_PAISE, // 100,000,000 paise (₹10,00,000)
      DUE_DATE,
      DOC_HASH,
      JSON.stringify({ advanceRatioBps: 9000 }) // 90% principal advance, 10% holdback reserve
    );

    await contract.acceptInvoice(buyerCtx, token.id);
    await contract.offerForFunding(sellerCtx, token.id, 250);

    // Lender 1 funds 60% slice (60,000,000 paise) at 150 bps (1.50%)
    // Principal = 54,000,000 paise; Discount = 810,000 paise; Total Claim = 54,810,000 paise
    await contract.fundSlice(lender1Ctx, token.id, 60_000_000, 150);

    // Lender 2 funds 40% slice (40,000,000 paise) at 180 bps (1.80%)
    // Principal = 36,000,000 paise; Discount = 648,000 paise; Total Claim = 36,648,000 paise
    await contract.fundSlice(lender2Ctx, token.id, 40_000_000, 180);

    // Operator marks paid out with UTR
    const paidOut = await contract.markPaidOut(operatorCtx, token.id, 'UPI628099112233');
    assert.equal(paidOut.status, TokenStatus.PAID_OUT);
    assert.equal(paidOut.payoutReferenceUtr, 'UPI628099112233');

    // Buyer repays full 100,000,000 paise
    const waterfall = await contract.recordRepayment(
      operatorCtx,
      token.id,
      FACE_VALUE_PAISE,
      'UPI628099445566'
    );

    assert.equal(waterfall.reconciledExact, true);
    assert.equal(waterfall.totalDistributedPaise, FACE_VALUE_PAISE);
    assert.equal(waterfall.lenderPayouts[0].principalPaidPaise, 54_000_000);
    assert.equal(waterfall.lenderPayouts[0].discountPaidPaise, 810_000);
    assert.equal(waterfall.lenderPayouts[0].totalPaidPaise, 54_810_000);

    assert.equal(waterfall.lenderPayouts[1].principalPaidPaise, 36_000_000);
    assert.equal(waterfall.lenderPayouts[1].discountPaidPaise, 648_000);
    assert.equal(waterfall.lenderPayouts[1].totalPaidPaise, 36_648_000);

    // Remainder to Seller: 100,000,000 - (54,810,000 + 36,648,000) = 8,542,000 paise (₹85,420.00)
    assert.equal(waterfall.sellerRemainderPaise, 8_542_000);

    const closed = await contract.closeToken(operatorCtx, token.id);
    assert.equal(closed.status, TokenStatus.CLOSED);

    // Verify all transition events were emitted
    const events = ledger.getEvents().map((e) => e.eventName);
    assert.ok(events.includes('TokenMinted'));
    assert.ok(events.includes('InvoiceAccepted'));
    assert.ok(events.includes('TokenOffered'));
    assert.ok(events.includes('SliceFunded'));
    assert.ok(events.includes('TokenFullyFunded'));
    assert.ok(events.includes('SellerPaidOut'));
    assert.ok(events.includes('RepaymentRecorded'));
    assert.ok(events.includes('TokenClosed'));
  });

  it('5. Waterfall Odd-Paise Rounding Stress Test: prime-number partial repayment reconciles with 0 paise drift', () => {
    const oddSlices = [
      {
        sliceId: 'S1',
        lenderOrg: OrgMsp.LENDER_1,
        lenderName: 'Lender A',
        lenderVpa: 'a@upi',
        sliceFacePaise: 33_333_333,
        principalPaise: 30_000_000,
        discountBps: 137,
        discountPaise: 411_000,
        fundedAt: '2026-10-07T00:00:00Z',
      },
      {
        sliceId: 'S2',
        lenderOrg: OrgMsp.LENDER_2,
        lenderName: 'Lender B',
        lenderVpa: 'b@upi',
        sliceFacePaise: 33_333_333,
        principalPaise: 30_000_000,
        discountBps: 173,
        discountPaise: 519_000,
        fundedAt: '2026-10-07T00:00:00Z',
      },
      {
        sliceId: 'S3',
        lenderOrg: OrgMsp.LENDER_1,
        lenderName: 'Lender C',
        lenderVpa: 'c@upi',
        sliceFacePaise: 33_333_334,
        principalPaise: 30_000_001,
        discountBps: 199,
        discountPaise: 597_000,
        fundedAt: '2026-10-07T00:00:00Z',
      },
    ];

    const primeRepaymentPaise = 47_900_159; // Prime number of paise < total lender claim
    const result = calculateWaterfallExact(
      primeRepaymentPaise,
      oddSlices,
      [],
      'UPI999999999',
      '2026-10-07T12:00:00Z'
    );

    const sumLenders = result.lenderPayouts.reduce((acc, l) => acc + l.totalPaidPaise, 0);
    assert.equal(result.reconciledExact, true);
    assert.equal(sumLenders + result.sellerRemainderPaise, primeRepaymentPaise);
    assert.equal(result.sellerRemainderPaise, 0);
    for (const lp of result.lenderPayouts) {
      assert.equal(lp.principalPaidPaise + lp.discountPaidPaise, lp.totalPaidPaise);
    }
  });

  it('6. Stretch Goal — Sub-Tier Supplier Child Token: carves child token and settles sub-supplier in the same waterfall', async () => {
    const sellerCtx = ledger.createContextForMsp(OrgMsp.SELLER);
    const buyerCtx = ledger.createContextForMsp(OrgMsp.BUYER);
    const lender1Ctx = ledger.createContextForMsp(OrgMsp.LENDER_1);
    const lender2Ctx = ledger.createContextForMsp(OrgMsp.LENDER_2);
    const operatorCtx = ledger.createContextForMsp(OrgMsp.OPERATOR);

    const parent = await contract.mintFromEInvoice(
      sellerCtx,
      SAMPLE_IRN,
      SELLER_GSTIN,
      BUYER_GSTIN,
      FACE_VALUE_PAISE,
      DUE_DATE,
      DOC_HASH,
      JSON.stringify({ advanceRatioBps: 9000 })
    );
    await contract.acceptInvoice(buyerCtx, parent.id);

    // Carve ₹50,000 (5,000,000 paise) child token for Tier-2 Sub-Supplier out of Seller's retention margin
    const childToken = await contract.carveChildToken(
      sellerCtx,
      parent.id,
      '27MOCKV3003K1Z1',
      'Kaveri Alloy Castings (Tier-2 Sub-Supplier)',
      5_000_000,
      'kaverialloys.tier2@mockupi'
    );
    assert.equal(childToken.isChildToken, true);
    assert.equal(childToken.parentTokenId, parent.id);
    assert.equal(childToken.status, TokenStatus.ACCEPTED);

    await contract.offerForFunding(sellerCtx, parent.id, 250);
    await contract.fundSlice(lender1Ctx, parent.id, 60_000_000, 150);
    await contract.fundSlice(lender2Ctx, parent.id, 40_000_000, 180);
    await contract.markPaidOut(operatorCtx, parent.id, 'UPI777888999000');

    const waterfall = await contract.recordRepayment(
      operatorCtx,
      parent.id,
      FACE_VALUE_PAISE,
      'UPI777888999111'
    );

    assert.equal(waterfall.reconciledExact, true);
    assert.equal(waterfall.childTokenPayouts.length, 1);
    assert.equal(waterfall.childTokenPayouts[0].paidPaise, 5_000_000);
    // Seller gets 8,542,000 - 5,000,000 = 3,542,000 paise
    assert.equal(waterfall.sellerRemainderPaise, 3_542_000);
    assert.equal(
      waterfall.lenderPayouts[0].totalPaidPaise +
        waterfall.lenderPayouts[1].totalPaidPaise +
        waterfall.childTokenPayouts[0].paidPaise +
        waterfall.sellerRemainderPaise,
      FACE_VALUE_PAISE
    );
  });

  it('7. Lender Reputation System: tracks slice funding, timely repayments, dispute penalties, and dynamic risk-premium tiers', async () => {
    const sellerCtx = ledger.createContextForMsp(OrgMsp.SELLER, 'seller', '2026-10-07T10:00:00Z');
    const buyerCtx = ledger.createContextForMsp(OrgMsp.BUYER, 'buyer', '2026-10-07T10:05:00Z');
    const lender1Ctx = ledger.createContextForMsp(OrgMsp.LENDER_1, 'lender1', '2026-10-07T10:10:00Z');
    const lender2Ctx = ledger.createContextForMsp(OrgMsp.LENDER_2, 'lender2', '2026-10-07T10:15:00Z');
    const operatorCtx = ledger.createContextForMsp(OrgMsp.OPERATOR, 'operator', '2026-10-07T10:20:00Z');

    // Baseline reputation before any activity
    const initialRep1 = await contract.getLenderReputation(operatorCtx, OrgMsp.LENDER_1);
    assert.equal(initialRep1.reputationScore, 650);
    assert.equal(initialRep1.tier, 'SILVER_STANDARD');

    // Mint, accept, fund, and timely repay an invoice (due 2026-11-30, repaid 2026-10-07)
    const token = await contract.mintFromEInvoice(
      sellerCtx,
      SAMPLE_IRN,
      SELLER_GSTIN,
      BUYER_GSTIN,
      FACE_VALUE_PAISE,
      DUE_DATE,
      DOC_HASH
    );
    await contract.acceptInvoice(buyerCtx, token.id);
    await contract.offerForFunding(sellerCtx, token.id, 250);

    await contract.fundSlice(lender1Ctx, token.id, 60_000_000, 150);
    const repAfterFund = await contract.getLenderReputation(operatorCtx, OrgMsp.LENDER_1);
    assert.ok(repAfterFund.reputationScore > 650);
    assert.equal(repAfterFund.totalSlicesFunded, 1);

    await contract.fundSlice(lender2Ctx, token.id, 40_000_000, 180);
    await contract.markPaidOut(operatorCtx, token.id, 'UPI888111222333');
    await contract.recordRepayment(operatorCtx, token.id, FACE_VALUE_PAISE, 'UPI888111222444');

    const repAfterTimelyRepay = await contract.getLenderReputation(operatorCtx, OrgMsp.LENDER_1);
    assert.equal(repAfterTimelyRepay.timelyRepaidSlicesCount, 1);
    assert.ok(repAfterTimelyRepay.reputationScore >= 720);
    assert.equal(repAfterTimelyRepay.tier, 'GOLD_PREFERRED');
    assert.equal(repAfterTimelyRepay.riskPremiumSpreadBps, -10);
    assert.equal(repAfterTimelyRepay.maxSingleSliceShareBps, 8500);
  });

  it('8. Formal Dispute Resolution Workflow: ArbitratorOrgMSP investigates, rules (Restore, Partial Split, or Cancel), updates token status, and emits all dispute events', async () => {
    const sellerCtx = ledger.createContextForMsp(OrgMsp.SELLER, 'seller', '2026-10-07T11:00:00Z');
    const buyerCtx = ledger.createContextForMsp(OrgMsp.BUYER, 'buyer', '2026-10-07T11:05:00Z');
    const lender1Ctx = ledger.createContextForMsp(OrgMsp.LENDER_1, 'lender1', '2026-10-07T11:10:00Z');
    const lender2Ctx = ledger.createContextForMsp(OrgMsp.LENDER_2, 'lender2', '2026-10-07T11:15:00Z');
    const operatorCtx = ledger.createContextForMsp(OrgMsp.OPERATOR, 'operator', '2026-10-07T11:20:00Z');
    const arbitratorCtx = ledger.createContextForMsp(OrgMsp.ARBITRATOR, 'arbitrator', '2026-10-07T11:30:00Z');

    // Mint, accept, fund, and pay out a ₹10,00,000 invoice
    const token = await contract.mintFromEInvoice(
      sellerCtx,
      SAMPLE_IRN,
      SELLER_GSTIN,
      BUYER_GSTIN,
      FACE_VALUE_PAISE,
      DUE_DATE,
      DOC_HASH
    );
    await contract.acceptInvoice(buyerCtx, token.id);
    await contract.offerForFunding(sellerCtx, token.id, 250);
    await contract.fundSlice(lender1Ctx, token.id, 60_000_000, 150);
    await contract.fundSlice(lender2Ctx, token.id, 40_000_000, 180);
    await contract.markPaidOut(operatorCtx, token.id, 'UPI999000111222');

    // Step 1: Buyer raises a dispute claiming a ₹50,000 quality defect deduction
    const disputed = await contract.raiseDispute(
      buyerCtx,
      token.id,
      'Batch #09 surface finish variance reported by QC',
      'QUALITY_DEFECT',
      5_000_000
    );
    assert.equal(disputed.status, TokenStatus.DISPUTED);
    assert.ok(disputed.disputeCase);
    assert.equal(disputed.disputeCase.stage, 'OPEN_DISPUTE');
    assert.equal(disputed.disputeCase.preDisputeStatus, TokenStatus.PAID_OUT);
    assert.equal(disputed.disputeCase.evidenceLogs.length, 1);

    // Verify Lender 1 received a temporary dispute penalty
    const repDuringDispute = await contract.getLenderReputation(operatorCtx, OrgMsp.LENDER_1);
    assert.equal(repDuringDispute.disputedSlicesCount, 1);

    // Step 2: Seller submits counter-evidence (emits DisputeEvidenceSubmitted)
    const afterEvidence = await contract.submitDisputeEvidence(
      sellerCtx,
      token.id,
      'Seller attached NABL lab surface profilometer certificate & signed e-Waybill'
    );
    assert.equal(afterEvidence.disputeCase?.evidenceLogs.length, 2);

    // Step 3: Role violation check — Seller and Buyer cannot open investigation or rule on dispute
    await assert.rejects(
      async () =>
        contract.openArbitrationInvestigation(sellerCtx, token.id, 'Unauthorized investigation attempt'),
      /ROLE_VIOLATION.*SellerOrgMSP.*openArbitrationInvestigation/
    );
    await assert.rejects(
      async () =>
        contract.ruleOnDispute(
          buyerCtx,
          token.id,
          'DISPUTE_UPHELD_CANCEL',
          0,
          'Unauthorized buyer self-ruling'
        ),
      /ROLE_VIOLATION.*BuyerOrgMSP.*ruleOnDispute/
    );

    // Step 4: ArbitratorOrgMSP opens formal investigation (emits ArbitrationInvestigationOpened)
    const underInv = await contract.openArbitrationInvestigation(
      arbitratorCtx,
      token.id,
      'ArbitratorOrgMSP reviewing NABL certificate and Buyer QC sample'
    );
    assert.equal(underInv.disputeCase?.stage, 'UNDER_INVESTIGATION');
    assert.equal(underInv.disputeCase?.assignedArbitratorMsp, OrgMsp.ARBITRATOR);

    // Step 5: ArbitratorOrgMSP rules PARTIAL_SPLIT_ADJUSTMENT (adjusts face value to ₹9,60,000 = 96,000,000 paise)
    const ruled = await contract.ruleOnDispute(
      arbitratorCtx,
      token.id,
      'PARTIAL_SPLIT_ADJUSTMENT',
      96_000_000,
      'Arbitrator approved ₹40,000 commercial credit note; restored token to PAID_OUT at ₹9,60,000'
    );
    assert.equal(ruled.status, TokenStatus.PAID_OUT);
    assert.equal(ruled.disputeCase?.stage, 'RULED_PARTIAL_SETTLEMENT');
    assert.equal(ruled.disputeCase?.ruling?.adjustedFaceValuePaise, 96_000_000);

    // Verify Lender 1 dispute penalty was reversed upon arbitration resolution
    const repAfterRuling = await contract.getLenderReputation(operatorCtx, OrgMsp.LENDER_1);
    assert.equal(repAfterRuling.disputedSlicesCount, 0);

    // Step 6: Buyer repays the ruled ₹9,60,000 (96,000,000 paise) -> Waterfall settles lenders in full and remainder to seller
    const waterfall = await contract.recordRepayment(
      operatorCtx,
      token.id,
      96_000_000,
      'UPI999000333444'
    );
    assert.equal(waterfall.reconciledExact, true);
    assert.equal(waterfall.totalDistributedPaise, 96_000_000);
    // Lenders still recover 100% of their principal + discount (54,810,000 + 36,648,000 = 91,458,000 paise)
    // Seller absorbs the ₹40,000 commercial deduction out of the 10% holdback reserve (4,542,000 paise remainder)
    assert.equal(waterfall.sellerRemainderPaise, 4_542_000);

    // Verify all dispute & arbitration events were emitted on-chain
    const eventNames = ledger.getEvents().map((e) => e.eventName);
    assert.ok(eventNames.includes('DisputeRaised'));
    assert.ok(eventNames.includes('DisputeEvidenceSubmitted'));
    assert.ok(eventNames.includes('ArbitrationInvestigationOpened'));
    assert.ok(eventNames.includes('DisputeRuled'));
  });
});
