import { RasidOrchestrator } from './orchestrator.ts';

export async function seedInitialLedgerData(orchestrator: RasidOrchestrator): Promise<void> {
  orchestrator.ledger.reset();
  orchestrator.offChainStore.clear();
  orchestrator.mockUpiAdapter.clear();

  // ---------------------------------------------------------------------------
  // Seed 1: Completed Lifecycle Invoice (REPAID with 2 Lenders + Sub-Tier Child Token)
  // Shows a complete historical waterfall in Seller, Buyer, and Lender views.
  // ---------------------------------------------------------------------------
  const seed1 = await orchestrator.createInvoice({
    irn: '71a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f701',
    invoiceNumber: 'INV-BPG-2026-0841',
    sellerGstin: '27MOCKS1001F1Z5',
    sellerName: 'Bharat Precision Gears MSME (Mock)',
    sellerVpa: 'bharatgears.msme@mockupi',
    buyerGstin: '27MOCKB2002C1Z9',
    buyerName: 'Tata AutoComp Systems Demo (Mock)',
    buyerVpa: 'tataautocomp.corp@mockupi',
    lineItemsSummary: '420x Helical Planetary Gear Assemblies (HSN 87084000)',
    faceValuePaise: 120_000_000, // ₹12,00,000.00
    advanceRatioBps: 9000,
    maxDiscountBps: 220,
    dueDate: '2026-10-25',
  });

  await orchestrator.acceptInvoice(seed1.publicState.id, { autoOffer: true, maxDiscountBps: 220 });

  // Carve a ₹40,000 (4,000,000 paise) Child Token for Tier-2 Sub-Supplier
  await orchestrator.carveChildToken({
    parentTokenId: seed1.publicState.id,
    subSupplierGstin: '27MOCKV3003K1Z1',
    subSupplierName: 'Kaveri Alloy Castings Tier-2 MSME (Mock)',
    amountPaise: 4_000_000,
    subSupplierVpa: 'kaverialloys.tier2@mockupi',
  });

  // Lender 1 funds 60% (₹7,20,000 = 72,000,000 paise) at 150 bps (1.50%)
  await orchestrator.fundSliceAndOrchestratePayout({
    tokenId: seed1.publicState.id,
    lenderRole: 'LENDER_1',
    amountPaise: 72_000_000,
    discountBps: 150,
    rail: 'UPI',
  });

  // Lender 2 funds remaining 40% (₹4,80,000 = 48,000,000 paise) at 175 bps (1.75%) -> Triggers Auto Payout
  await orchestrator.fundSliceAndOrchestratePayout({
    tokenId: seed1.publicState.id,
    lenderRole: 'LENDER_2',
    amountPaise: 48_000_000,
    discountBps: 175,
    rail: 'UPI',
  });

  // Buyer repays full ₹12,00,000 -> Waterfall settles Lender 1, Lender 2, Child Token Supplier, and Seller Remainder
  await orchestrator.repayAndOrchestrateWaterfall({
    tokenId: seed1.publicState.id,
    repaymentAmountPaise: 120_000_000,
    rail: 'IMPS',
    autoClose: false,
  });

  // ---------------------------------------------------------------------------
  // Seed 2: Partially Funded Invoice (OFFERED, 50% funded by Lender 1, open for Lender 2)
  // ---------------------------------------------------------------------------
  const seed2 = await orchestrator.createInvoice({
    irn: '82b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a802',
    invoiceNumber: 'INV-BPG-2026-0889',
    sellerGstin: '27MOCKS1001F1Z5',
    sellerName: 'Bharat Precision Gears MSME (Mock)',
    sellerVpa: 'bharatgears.msme@mockupi',
    buyerGstin: '29MOCKB4004M1Z3',
    buyerName: 'Mahindra Electric Mobility Demo (Mock)',
    buyerVpa: 'mahindra.ev@mockupi',
    lineItemsSummary: 'EV Traction Motor Stator Laminations Batch #19 (HSN 85030090)',
    faceValuePaise: 80_000_000, // ₹8,00,000.00
    advanceRatioBps: 9000,
    maxDiscountBps: 240,
    dueDate: '2026-11-18',
  });

  await orchestrator.acceptInvoice(seed2.publicState.id, { autoOffer: true, maxDiscountBps: 240 });

  await orchestrator.fundSliceAndOrchestratePayout({
    tokenId: seed2.publicState.id,
    lenderRole: 'LENDER_1',
    amountPaise: 40_000_000, // 50% funded (₹4,00,000)
    discountBps: 160,
    rail: 'UPI',
  });

  // ---------------------------------------------------------------------------
  // Seed 3: Newly Uploaded E-Invoice awaiting Buyer Acceptance (CREATED)
  // Ready for Buyer to click "Accept Invoice" in the Buyer Role UI!
  // ---------------------------------------------------------------------------
  await orchestrator.createInvoice({
    irn: '93c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b903',
    invoiceNumber: 'INV-BPG-2026-0912',
    sellerGstin: '27MOCKS1001F1Z5',
    sellerName: 'Bharat Precision Gears MSME (Mock)',
    sellerVpa: 'bharatgears.msme@mockupi',
    buyerGstin: '27MOCKB2002C1Z9',
    buyerName: 'Tata AutoComp Systems Demo (Mock)',
    buyerVpa: 'tataautocomp.corp@mockupi',
    lineItemsSummary: 'CNC Forged Differential Bevel Pinion Sets (HSN 87085000)',
    faceValuePaise: 100_000_000, // ₹10,00,000.00
    advanceRatioBps: 9000,
    maxDiscountBps: 250,
    dueDate: '2026-12-05',
  });

  // ---------------------------------------------------------------------------
  // Seed 4: Disputed Invoice on Mahindra Electric Mobility (Funded by Lender 1 & Lender 2)
  // Demonstrates dispute distribution across both Lenders and Buyer 2
  // ---------------------------------------------------------------------------
  const seed4 = await orchestrator.createInvoice({
    irn: 'a4d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c004',
    invoiceNumber: 'INV-BPG-2026-0794',
    sellerGstin: '27MOCKS1001F1Z5',
    sellerName: 'Bharat Precision Gears MSME (Mock)',
    sellerVpa: 'bharatgears.msme@mockupi',
    buyerGstin: '29MOCKB4004M1Z3',
    buyerName: 'Mahindra Electric Mobility Demo (Mock)',
    buyerVpa: 'mahindra.ev@mockupi',
    lineItemsSummary: 'High-Torque Rotor Shaft Splines Batch #11 (HSN 87084000)',
    faceValuePaise: 90_000_000, // ₹9,00,000.00
    advanceRatioBps: 9000,
    maxDiscountBps: 230,
    dueDate: '2026-11-10',
  });

  await orchestrator.acceptInvoice(seed4.publicState.id, { autoOffer: true, maxDiscountBps: 230 });
  await orchestrator.fundSliceAndOrchestratePayout({
    tokenId: seed4.publicState.id,
    lenderRole: 'LENDER_1',
    amountPaise: 50_000_000, // ₹5,00,000 slice by SIDBI (Lender 1)
    discountBps: 155,
    rail: 'UPI',
  });
  await orchestrator.fundSliceAndOrchestratePayout({
    tokenId: seed4.publicState.id,
    lenderRole: 'LENDER_2',
    amountPaise: 40_000_000, // ₹4,00,000 slice by Kotak (Lender 2)
    discountBps: 170,
    rail: 'UPI',
  });
  await orchestrator.raiseDispute(
    seed4.publicState.id,
    'Batch #11 metallurgical hardness certificate discrepancy flagged on Buyer GRN audit',
    'BUYER',
    'QUALITY_DEFECT',
    15_000_000 // ₹1,50,000 claimed deduction
  );
  await orchestrator.submitDisputeEvidence({
    tokenId: seed4.publicState.id,
    statement: 'Seller uploaded NABL-accredited lab Rockwell Hardness test report (60 HRC verified) & signed e-Waybill.',
    role: 'SELLER',
  });
  await orchestrator.openArbitrationInvestigation({
    tokenId: seed4.publicState.id,
    investigationNotes: 'ArbitratorOrgMSP (MSME Samadhaan Panel) cross-verifying NABL metallurgy certificate against Buyer GRN lot sample.',
    role: 'ARBITRATOR',
  });

  // ---------------------------------------------------------------------------
  // Seed 5: Disputed Invoice on Tata AutoComp Systems (Partially Funded by Lender 1)
  // Demonstrates dispute distribution across Buyer 1 and Lender 1 (OPEN_DISPUTE stage)
  // ---------------------------------------------------------------------------
  const seed5 = await orchestrator.createInvoice({
    irn: 'b5e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d105',
    invoiceNumber: 'INV-BPG-2026-0815',
    sellerGstin: '27MOCKS1001F1Z5',
    sellerName: 'Bharat Precision Gears MSME (Mock)',
    sellerVpa: 'bharatgears.msme@mockupi',
    buyerGstin: '27MOCKB2002C1Z9',
    buyerName: 'Tata AutoComp Systems Demo (Mock)',
    buyerVpa: 'tataautocomp.corp@mockupi',
    lineItemsSummary: 'Synchromesh Ring Assemblies Lot #04 (HSN 87089900)',
    faceValuePaise: 60_000_000, // ₹6,00,000.00
    advanceRatioBps: 9000,
    maxDiscountBps: 210,
    dueDate: '2026-11-14',
  });

  await orchestrator.acceptInvoice(seed5.publicState.id, { autoOffer: true, maxDiscountBps: 210 });
  await orchestrator.fundSliceAndOrchestratePayout({
    tokenId: seed5.publicState.id,
    lenderRole: 'LENDER_1',
    amountPaise: 36_000_000, // ₹3,60,000 slice by SIDBI (Lender 1)
    discountBps: 150,
    rail: 'UPI',
  });
  await orchestrator.raiseDispute(
    seed5.publicState.id,
    'Short delivery of 18 synchromesh units reported at Chakan plant warehouse',
    'BUYER',
    'SHORT_DELIVERY',
    9_000_000 // ₹90,000 claimed short-delivery deduction
  );

  // ---------------------------------------------------------------------------
  // Seed 6: Second Timely Repaid & Closed Invoice (Boosts Timely Repayment Reputation)
  // ---------------------------------------------------------------------------
  const seed6 = await orchestrator.createInvoice({
    irn: 'c6f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e206',
    invoiceNumber: 'INV-BPG-2026-0752',
    sellerGstin: '27MOCKS1001F1Z5',
    sellerName: 'Bharat Precision Gears MSME (Mock)',
    sellerVpa: 'bharatgears.msme@mockupi',
    buyerGstin: '29MOCKB4004M1Z3',
    buyerName: 'Mahindra Electric Mobility Demo (Mock)',
    buyerVpa: 'mahindra.ev@mockupi',
    lineItemsSummary: '280x Hardened Differential Crown Wheels (HSN 87085000)',
    faceValuePaise: 110_000_000, // ₹11,00,000.00
    advanceRatioBps: 9000,
    maxDiscountBps: 200,
    dueDate: '2026-10-29',
  });

  await orchestrator.acceptInvoice(seed6.publicState.id, { autoOffer: true, maxDiscountBps: 200 });
  await orchestrator.fundSliceAndOrchestratePayout({
    tokenId: seed6.publicState.id,
    lenderRole: 'LENDER_1',
    amountPaise: 66_000_000, // 60% funded at 145 bps
    discountBps: 145,
    rail: 'UPI',
  });
  await orchestrator.fundSliceAndOrchestratePayout({
    tokenId: seed6.publicState.id,
    lenderRole: 'LENDER_2',
    amountPaise: 44_000_000, // 40% funded at 165 bps
    discountBps: 165,
    rail: 'UPI',
  });
  await orchestrator.repayAndOrchestrateWaterfall({
    tokenId: seed6.publicState.id,
    repaymentAmountPaise: 110_000_000,
    rail: 'UPI',
    autoClose: true,
  });
}
