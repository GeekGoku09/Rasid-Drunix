import crypto from 'node:crypto';
import { Context, Contract, Info, Returns, Transaction } from './fabricShim.ts';
import {
  ArbitrationOutcome,
  ChildTokenAllocation,
  ChildWaterfallPayout,
  DisputeCaseRecord,
  DisputeEvidenceEntry,
  FundingSlice,
  LenderReputationProfile,
  LenderReputationTier,
  LenderWaterfallPayout,
  OrgMsp,
  PDC_INVOICE_DETAILS,
  ReceivableTokenPrivate,
  ReceivableTokenPublic,
  ReputationScoreEvent,
  TokenStatus,
  WaterfallSettlement,
} from './types.ts';

export function computeLenderReputationScoring(profile: LenderReputationProfile): LenderReputationProfile {
  const baseScore = 650;

  // 1. Funding Activity & Volume Bonus (+0 to +160 pts)
  const sliceCountBonus = Math.min(90, profile.totalSlicesFunded * 18);
  const volumeUnits = Math.floor(profile.totalPrincipalFundedPaise / 50_000_000); // per ₹5,00,000 advanced
  const volumeBonus = Math.min(40, volumeUnits * 10);
  const fullFundingBonus = Math.min(30, profile.completedFullFundings * 10);
  const fundingActivityBonus = sliceCountBonus + volumeBonus + fullFundingBonus;

  // 2. Timely Repayment Settlement Bonus (+0 to +180 pts)
  const timelySlicesPts = Math.min(140, profile.timelyRepaidSlicesCount * 35);
  const lateSlicesPts = Math.min(20, profile.lateRepaidSlicesCount * 10);
  const timelyRatioBonus =
    profile.settledSlicesCount > 0
      ? Math.round((profile.timelyRepaidSlicesCount / profile.settledSlicesCount) * 40)
      : 0;
  const timelyRepaymentBonus = timelySlicesPts + lateSlicesPts + timelyRatioBonus;

  // 3. MSME Competitive Rate Bonus (+0 to +40 pts for rates below 200 bps)
  const competitiveRateBonus =
    profile.totalSlicesFunded > 0 && profile.averageDiscountBps < 200
      ? Math.max(0, Math.min(40, Math.round((200 - profile.averageDiscountBps) * 0.8)))
      : 0;

  // 4. Dispute / Risk Friction Penalty (35 pts per disputed slice)
  const disputePenalty = profile.disputedSlicesCount * 35;

  const rawScore =
    baseScore + fundingActivityBonus + timelyRepaymentBonus + competitiveRateBonus - disputePenalty;
  const reputationScore = Math.max(300, Math.min(1000, rawScore));

  let tier: LenderReputationTier = 'SILVER_STANDARD';
  let maxSingleSliceShareBps = 7000;
  let riskPremiumSpreadBps = 0;
  let recommendedDiscountBps = 175;
  let priorityTrancheAccess = 'Standard Window (T+0 Offer Access)';

  if (reputationScore >= 820) {
    tier = 'PLATINUM_PRIME';
    maxSingleSliceShareBps = 10000;
    riskPremiumSpreadBps = -25;
    recommendedDiscountBps = 140;
    priorityTrancheAccess = 'Priority Senior Tranche · 100% Single-Slice Cap · -25 bps Risk Rebate';
  } else if (reputationScore >= 720) {
    tier = 'GOLD_PREFERRED';
    maxSingleSliceShareBps = 8500;
    riskPremiumSpreadBps = -10;
    recommendedDiscountBps = 155;
    priorityTrancheAccess = 'Preferred Tier-1 Tranche · 85% Single-Slice Cap · -10 bps Risk Rebate';
  } else if (reputationScore >= 600) {
    tier = 'SILVER_STANDARD';
    maxSingleSliceShareBps = 6500;
    riskPremiumSpreadBps = 0;
    recommendedDiscountBps = 175;
    priorityTrancheAccess = 'Standard Pool Access · 65% Recommended Slice Cap · 0 bps Spread';
  } else {
    tier = 'WATCHLIST';
    maxSingleSliceShareBps = 4000;
    riskPremiumSpreadBps = 35;
    recommendedDiscountBps = 210;
    priorityTrancheAccess = 'Restricted Subordinated Pool · 40% Slice Cap · +35 bps Risk Surcharge';
  }

  profile.reputationScore = reputationScore;
  profile.tier = tier;
  profile.maxSingleSliceShareBps = maxSingleSliceShareBps;
  profile.riskPremiumSpreadBps = riskPremiumSpreadBps;
  profile.recommendedDiscountBps = recommendedDiscountBps;
  profile.priorityTrancheAccess = priorityTrancheAccess;
  profile.scoreBreakdown = {
    baseScore,
    fundingActivityBonus,
    timelyRepaymentBonus,
    competitiveRateBonus,
    disputePenalty,
  };

  return profile;
}

export function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function deriveTokenId(irn: string, sellerGstin: string, buyerGstin: string): string {
  const digest = sha256Hex(`${irn.trim()}:${sellerGstin.trim().toUpperCase()}:${buyerGstin.trim().toUpperCase()}`);
  return `RSD-${digest.slice(0, 16).toUpperCase()}`;
}

/**
 * Pure integer-paise Waterfall Engine using BigInt Largest Remainder (Hamilton) method.
 * Guarantees 0-paise discrepancy across any number of lenders, partial/shortfall repayments,
 * and sub-tier child token allocations.
 */
export function calculateWaterfallExact(
  repaymentAmountPaise: number,
  slices: FundingSlice[],
  childAllocations: ChildTokenAllocation[],
  collectionUtr: string,
  settledAt: string
): WaterfallSettlement {
  if (!Number.isInteger(repaymentAmountPaise) || repaymentAmountPaise <= 0) {
    throw new Error('INVALID_MONEY_AMOUNT: Repayment amount must be a positive integer in paise');
  }

  const sliceClaims = slices.map((s) => ({
    slice: s,
    principalClaim: s.principalPaise,
    discountClaim: s.discountPaise,
    totalClaim: s.principalPaise + s.discountPaise,
  }));

  const totalLenderClaimPaise = sliceClaims.reduce((acc, s) => acc + s.totalClaim, 0);
  const lenderPayouts: LenderWaterfallPayout[] = [];

  let poolForLenders = Math.min(repaymentAmountPaise, totalLenderClaimPaise);

  if (totalLenderClaimPaise === 0 || slices.length === 0) {
    poolForLenders = 0;
  } else if (repaymentAmountPaise >= totalLenderClaimPaise) {
    // Full lender recovery: each lender receives 100% of principal + discount
    for (const item of sliceClaims) {
      lenderPayouts.push({
        sliceId: item.slice.sliceId,
        lenderOrg: item.slice.lenderOrg,
        lenderName: item.slice.lenderName,
        lenderVpa: item.slice.lenderVpa,
        principalClaimPaise: item.principalClaim,
        discountClaimPaise: item.discountClaim,
        totalClaimPaise: item.totalClaim,
        principalPaidPaise: item.principalClaim,
        discountPaidPaise: item.discountClaim,
        totalPaidPaise: item.totalClaim,
      });
    }
  } else {
    // Pro-rata shortfall distribution using BigInt Largest Remainder (Hamilton method)
    const poolBig = BigInt(poolForLenders);
    const totalClaimBig = BigInt(totalLenderClaimPaise);

    const floorAllocations = sliceClaims.map((item, idx) => {
      const claimBig = BigInt(item.totalClaim);
      const numerator = poolBig * claimBig;
      const floorShare = Number(numerator / totalClaimBig);
      const remainder = numerator % totalClaimBig;
      return { idx, item, floorShare, remainder };
    });

    const sumFloor = floorAllocations.reduce((acc, a) => acc + a.floorShare, 0);
    let unallocatedPaise = poolForLenders - sumFloor;

    // Sort by largest fractional remainder, tie-break by index
    const byRemainder = [...floorAllocations].sort((a, b) => {
      if (b.remainder > a.remainder) return 1;
      if (b.remainder < a.remainder) return -1;
      return a.idx - b.idx;
    });

    for (let i = 0; i < byRemainder.length && unallocatedPaise > 0; i++) {
      byRemainder[i].floorShare += 1;
      unallocatedPaise -= 1;
    }

    // Restore original slice order and split each lender's totalPaidPaise into principalPaid + discountPaid
    const restored = [...floorAllocations].sort((a, b) => a.idx - b.idx);
    for (const entry of restored) {
      const { item, floorShare: totalPaid } = entry;
      // Split totalPaid proportionally between principal and discount, reconciling exactly to totalPaid
      const principalPaid =
        item.totalClaim > 0
          ? Number((BigInt(totalPaid) * BigInt(item.principalClaim)) / BigInt(item.totalClaim))
          : 0;
      const discountPaid = totalPaid - principalPaid;

      lenderPayouts.push({
        sliceId: item.slice.sliceId,
        lenderOrg: item.slice.lenderOrg,
        lenderName: item.slice.lenderName,
        lenderVpa: item.slice.lenderVpa,
        principalClaimPaise: item.principalClaim,
        discountClaimPaise: item.discountClaim,
        totalClaimPaise: item.totalClaim,
        principalPaidPaise: principalPaid,
        discountPaidPaise: discountPaid,
        totalPaidPaise: totalPaid,
      });
    }
  }

  const remainingAfterLenders = repaymentAmountPaise - poolForLenders;
  const totalChildClaimPaise = childAllocations.reduce((acc, c) => acc + c.amountPaise, 0);
  const childTokenPayouts: ChildWaterfallPayout[] = [];
  let poolForChildren = Math.min(remainingAfterLenders, totalChildClaimPaise);

  if (totalChildClaimPaise === 0 || childAllocations.length === 0) {
    poolForChildren = 0;
  } else if (remainingAfterLenders >= totalChildClaimPaise) {
    for (const child of childAllocations) {
      childTokenPayouts.push({
        childTokenId: child.childTokenId,
        subSupplierName: child.subSupplierName,
        subSupplierOrg: child.subSupplierOrg,
        subSupplierVpa: child.subSupplierVpa,
        claimPaise: child.amountPaise,
        paidPaise: child.amountPaise,
      });
    }
  } else {
    // Pro-rata distribution across child tokens using BigInt Largest Remainder
    const poolBig = BigInt(poolForChildren);
    const totalChildBig = BigInt(totalChildClaimPaise);
    const childFloors = childAllocations.map((child, idx) => {
      const numerator = poolBig * BigInt(child.amountPaise);
      return {
        idx,
        child,
        paid: Number(numerator / totalChildBig),
        rem: numerator % totalChildBig,
      };
    });
    let remPaise = poolForChildren - childFloors.reduce((acc, c) => acc + c.paid, 0);
    const sorted = [...childFloors].sort((a, b) => (b.rem > a.rem ? 1 : b.rem < a.rem ? -1 : a.idx - b.idx));
    for (let i = 0; i < sorted.length && remPaise > 0; i++) {
      sorted[i].paid += 1;
      remPaise -= 1;
    }
    for (const c of childFloors.sort((a, b) => a.idx - b.idx)) {
      childTokenPayouts.push({
        childTokenId: c.child.childTokenId,
        subSupplierName: c.child.subSupplierName,
        subSupplierOrg: c.child.subSupplierOrg,
        subSupplierVpa: c.child.subSupplierVpa,
        claimPaise: c.child.amountPaise,
        paidPaise: c.paid,
      });
    }
  }

  const sellerRemainderPaise = remainingAfterLenders - poolForChildren;
  const totalDistributedPaise =
    lenderPayouts.reduce((acc, l) => acc + l.totalPaidPaise, 0) +
    childTokenPayouts.reduce((acc, c) => acc + c.paidPaise, 0) +
    sellerRemainderPaise;

  const reconciledExact = totalDistributedPaise === repaymentAmountPaise;
  if (!reconciledExact) {
    throw new Error(
      `WATERFALL_RECONCILIATION_ERROR: Distributed ${totalDistributedPaise} paise != repayment ${repaymentAmountPaise} paise`
    );
  }

  return {
    repaymentAmountPaise,
    collectionUtr,
    settledAt,
    lenderPayouts,
    childTokenPayouts,
    sellerRemainderPaise,
    totalDistributedPaise,
    reconciledExact,
  };
}

@Info({
  title: 'ReceivableTokenContract',
  description: 'Drunix / Hyperledger Fabric 2.5 Chaincode for MSME Tokenised E-Invoices',
})
export class ReceivableTokenContract extends Contract {
  constructor() {
    super('ReceivableTokenContract');
  }

  private assertRole(ctx: Context, allowedMsps: string[], actionName: string): string {
    const callerMsp = ctx.clientIdentity.getMSPID();
    if (!allowedMsps.includes(callerMsp)) {
      throw new Error(
        `ROLE_VIOLATION: MSP '${callerMsp}' is not authorized to invoke '${actionName}'. Allowed: [${allowedMsps.join(', ')}]`
      );
    }
    return callerMsp;
  }

  private assertIntegerPaise(amountPaise: number, label: string): void {
    if (typeof amountPaise !== 'number' || !Number.isInteger(amountPaise) || amountPaise <= 0) {
      throw new Error(`INVALID_PAISE_AMOUNT: '${label}' must be a positive integer in paise, got ${amountPaise}`);
    }
  }

  private emitEvent(ctx: Context, eventName: string, payload: Record<string, unknown>): void {
    ctx.stub.setEvent(eventName, Buffer.from(JSON.stringify(payload), 'utf8'));
  }

  /**
   * 1. mintFromEInvoice
   * Enforces double-financing guard by rejecting duplicate IRNs via on-chain IRN hash registry.
   * Stores only non-PII public metadata on world state and invoice specifics in `pdc_invoice_details`.
   */
  @Transaction()
  @Returns('ReceivableTokenPublic')
  public async mintFromEInvoice(
    ctx: Context,
    irn: string,
    sellerGstin: string,
    buyerGstin: string,
    faceValuePaise: number,
    dueDate: string,
    docHash: string,
    invoiceMetaJson = '{}'
  ): Promise<ReceivableTokenPublic> {
    const callerMsp = this.assertRole(ctx, [OrgMsp.SELLER], 'mintFromEInvoice');
    this.assertIntegerPaise(faceValuePaise, 'faceValuePaise');

    if (!irn || irn.trim().length < 8) {
      throw new Error('INVALID_IRN: E-Invoice Reference Number (IRN) is required');
    }

    const normalizedIrn = irn.trim().toLowerCase();
    const irnHash = sha256Hex(normalizedIrn);
    const irnGuardKey = `IRN_GUARD_${irnHash}`;

    const existingGuardBytes = await ctx.stub.getState(irnGuardKey);
    if (existingGuardBytes && existingGuardBytes.length > 0) {
      const existingTokenId = Buffer.from(existingGuardBytes).toString('utf8');
      throw new Error(
        `DOUBLE_FINANCING_GUARD: E-Invoice IRN is already tokenised under token ${existingTokenId}`
      );
    }

    const tokenId = deriveTokenId(normalizedIrn, sellerGstin, buyerGstin);
    const now = ctx.stub.getTxTimestamp();

    let meta: Partial<{
      invoiceNumber: string;
      sellerName: string;
      sellerVpa: string;
      buyerName: string;
      buyerVpa: string;
      lineItemsSummary: string;
      advanceRatioBps: number;
      maxDiscountBps: number;
    }> = {};
    try {
      meta = JSON.parse(invoiceMetaJson);
    } catch {
      meta = {};
    }

    const advanceRatioBps =
      typeof meta.advanceRatioBps === 'number' && meta.advanceRatioBps > 0 && meta.advanceRatioBps <= 10000
        ? Math.floor(meta.advanceRatioBps)
        : 9000; // Default 90.00% advance (10% seller holdback reserve)

    const publicToken: ReceivableTokenPublic = {
      id: tokenId,
      irnHash,
      status: TokenStatus.CREATED,
      fundedPercentage: 0,
      dueDate,
      sellerOrg: callerMsp,
      buyerOrg: OrgMsp.BUYER,
      isChildToken: false,
      childTokenIds: [],
      createdAt: now,
      updatedAt: now,
    };

    const privateData: ReceivableTokenPrivate = {
      tokenId,
      irn: normalizedIrn,
      invoiceNumber: meta.invoiceNumber ?? `INV-${tokenId.slice(-6)}`,
      docHash,
      sellerGstin: sellerGstin.trim().toUpperCase(),
      sellerName: meta.sellerName ?? 'Bharat Precision Gears MSME (Mock)',
      sellerVpa: meta.sellerVpa ?? 'bharatgears.msme@mockupi',
      buyerGstin: buyerGstin.trim().toUpperCase(),
      buyerName: meta.buyerName ?? 'Tata AutoComp Systems Demo (Mock)',
      buyerVpa: meta.buyerVpa ?? 'tataautocomp.corp@mockupi',
      lineItemsSummary: meta.lineItemsSummary ?? 'CNC Machined Transmission Shafts (HSN 8708)',
      faceValuePaise,
      advanceRatioBps,
      maxDiscountBps: meta.maxDiscountBps ?? 250,
      fundedFacePaise: 0,
      fundedPrincipalPaise: 0,
      carvedChildTotalPaise: 0,
      slices: [],
      childAllocations: [],
      waterfall: null,
    };

    await ctx.stub.putState(irnGuardKey, Buffer.from(tokenId, 'utf8'));
    await ctx.stub.putState(`TOKEN_${tokenId}`, Buffer.from(JSON.stringify(publicToken), 'utf8'));
    await ctx.stub.putPrivateData(
      PDC_INVOICE_DETAILS,
      `PDC_${tokenId}`,
      Buffer.from(JSON.stringify(privateData), 'utf8')
    );

    this.emitEvent(ctx, 'TokenMinted', {
      tokenId,
      irnHash,
      status: publicToken.status,
      faceValuePaise,
      dueDate,
      sellerOrg: callerMsp,
      buyerOrg: OrgMsp.BUYER,
    });

    return publicToken;
  }

  /**
   * 2. acceptInvoice
   * BuyerOrgMSP only. Confirms delivery of goods/services and obligates Buyer repayment on dueDate.
   */
  @Transaction()
  @Returns('ReceivableTokenPublic')
  public async acceptInvoice(ctx: Context, tokenId: string): Promise<ReceivableTokenPublic> {
    const callerMsp = this.assertRole(ctx, [OrgMsp.BUYER], 'acceptInvoice');
    const publicToken = await this.readPublicToken(ctx, tokenId);

    if (publicToken.status !== TokenStatus.CREATED) {
      throw new Error(
        `INVALID_STATE_TRANSITION: Cannot accept invoice in state '${publicToken.status}' (expected CREATED)`
      );
    }

    publicToken.status = TokenStatus.ACCEPTED;
    publicToken.updatedAt = ctx.stub.getTxTimestamp();

    await ctx.stub.putState(`TOKEN_${tokenId}`, Buffer.from(JSON.stringify(publicToken), 'utf8'));

    this.emitEvent(ctx, 'InvoiceAccepted', {
      tokenId,
      status: publicToken.status,
      acceptedByMsp: callerMsp,
      dueDate: publicToken.dueDate,
    });

    return publicToken;
  }

  /**
   * 3. offerForFunding
   * SellerOrgMSP only. Lists an ACCEPTED receivable token for fractional funding by LenderOrgs.
   */
  @Transaction()
  @Returns('ReceivableTokenPublic')
  public async offerForFunding(
    ctx: Context,
    tokenId: string,
    maxDiscountBps = 250
  ): Promise<ReceivableTokenPublic> {
    const callerMsp = this.assertRole(ctx, [OrgMsp.SELLER], 'offerForFunding');
    const publicToken = await this.readPublicToken(ctx, tokenId);

    if (publicToken.status !== TokenStatus.ACCEPTED) {
      throw new Error(
        `INVALID_STATE_TRANSITION: Cannot offer token in state '${publicToken.status}' (expected ACCEPTED)`
      );
    }

    const privateData = await this.readPrivateInvoice(ctx, tokenId);
    privateData.maxDiscountBps = maxDiscountBps;
    publicToken.status = TokenStatus.OFFERED;
    publicToken.updatedAt = ctx.stub.getTxTimestamp();

    await ctx.stub.putState(`TOKEN_${tokenId}`, Buffer.from(JSON.stringify(publicToken), 'utf8'));
    await ctx.stub.putPrivateData(
      PDC_INVOICE_DETAILS,
      `PDC_${tokenId}`,
      Buffer.from(JSON.stringify(privateData), 'utf8')
    );

    this.emitEvent(ctx, 'TokenOffered', {
      tokenId,
      status: publicToken.status,
      offeredByMsp: callerMsp,
      maxDiscountBps,
      fundableCapPaise: privateData.faceValuePaise - privateData.carvedChildTotalPaise,
    });

    return publicToken;
  }

  /**
   * Stretch Goal: carveChildToken
   * SellerOrgMSP carves a child receivable token from an ACCEPTED or OFFERED parent token
   * so a Tier-2 sub-supplier is paid directly in the same atomic repayment waterfall.
   */
  @Transaction()
  @Returns('ReceivableTokenPublic')
  public async carveChildToken(
    ctx: Context,
    parentTokenId: string,
    subSupplierGstin: string,
    subSupplierName: string,
    amountPaise: number,
    subSupplierVpa = 'kaverialloys.tier2@mockupi'
  ): Promise<ReceivableTokenPublic> {
    this.assertRole(ctx, [OrgMsp.SELLER], 'carveChildToken');
    this.assertIntegerPaise(amountPaise, 'amountPaise');

    const parentPublic = await this.readPublicToken(ctx, parentTokenId);
    if (parentPublic.isChildToken) {
      throw new Error('INVALID_PARENT_TOKEN: Cannot carve a child token from another child token');
    }
    if (
      parentPublic.status !== TokenStatus.ACCEPTED &&
      parentPublic.status !== TokenStatus.OFFERED
    ) {
      throw new Error(
        `INVALID_STATE_TRANSITION: Child token can only be carved when parent is ACCEPTED or OFFERED (current: ${parentPublic.status})`
      );
    }

    const parentPrivate = await this.readPrivateInvoice(ctx, parentTokenId);

    // Ensure carving does not exceed unpledged Seller retention / available face value
    // Specifically: fundedPrincipal + fundingDiscount + carvedChildTotal + amountPaise <= faceValuePaise
    const currentLenderClaims = parentPrivate.slices.reduce(
      (acc, s) => acc + s.principalPaise + s.discountPaise,
      0
    );
    const maxUnencumberedPaise =
      parentPrivate.faceValuePaise - currentLenderClaims - parentPrivate.carvedChildTotalPaise;

    if (amountPaise > maxUnencumberedPaise) {
      throw new Error(
        `OVER_CARVE_GUARD: Requested child token (${amountPaise} paise) exceeds available unencumbered value (${maxUnencumberedPaise} paise)`
      );
    }

    const now = ctx.stub.getTxTimestamp();
    const childIndex = parentPublic.childTokenIds.length + 1;
    const childHash = sha256Hex(`${parentTokenId}:CHILD:${childIndex}:${subSupplierGstin}`).slice(0, 10).toUpperCase();
    const childTokenId = `RSD-CH-${childHash}`;
    const subSupplierGstinHash = sha256Hex(subSupplierGstin.trim().toUpperCase());

    const allocation: ChildTokenAllocation = {
      childTokenId,
      parentTokenId,
      subSupplierGstinHash,
      subSupplierName,
      subSupplierOrg: OrgMsp.SUB_SUPPLIER,
      subSupplierVpa,
      amountPaise,
      status: TokenStatus.ACCEPTED,
      createdAt: now,
    };

    parentPrivate.carvedChildTotalPaise += amountPaise;
    parentPrivate.childAllocations.push(allocation);
    parentPublic.childTokenIds.push(childTokenId);
    parentPublic.updatedAt = now;

    const childPublic: ReceivableTokenPublic = {
      id: childTokenId,
      irnHash: sha256Hex(`${parentPublic.irnHash}:CHILD:${childTokenId}`),
      status: TokenStatus.ACCEPTED,
      fundedPercentage: 100,
      dueDate: parentPublic.dueDate,
      sellerOrg: OrgMsp.SUB_SUPPLIER,
      buyerOrg: parentPublic.buyerOrg,
      isChildToken: true,
      parentTokenId,
      childTokenIds: [],
      createdAt: now,
      updatedAt: now,
    };

    const childPrivate: ReceivableTokenPrivate = {
      tokenId: childTokenId,
      irn: `${parentPrivate.irn}-child-${childIndex}`,
      invoiceNumber: `SUB-${parentPrivate.invoiceNumber}-${childIndex}`,
      docHash: sha256Hex(`${parentPrivate.docHash}:${childTokenId}`),
      sellerGstin: subSupplierGstin.trim().toUpperCase(),
      sellerName: subSupplierName,
      sellerVpa: subSupplierVpa,
      buyerGstin: parentPrivate.sellerGstin,
      buyerName: parentPrivate.sellerName,
      buyerVpa: parentPrivate.sellerVpa,
      lineItemsSummary: `Sub-Tier Raw Material Supply linked to ${parentPrivate.invoiceNumber}`,
      faceValuePaise: amountPaise,
      advanceRatioBps: 10000,
      maxDiscountBps: 0,
      fundedFacePaise: amountPaise,
      fundedPrincipalPaise: amountPaise,
      carvedChildTotalPaise: 0,
      slices: [],
      childAllocations: [],
      waterfall: null,
    };

    await ctx.stub.putState(`TOKEN_${parentTokenId}`, Buffer.from(JSON.stringify(parentPublic), 'utf8'));
    await ctx.stub.putPrivateData(
      PDC_INVOICE_DETAILS,
      `PDC_${parentTokenId}`,
      Buffer.from(JSON.stringify(parentPrivate), 'utf8')
    );

    await ctx.stub.putState(`TOKEN_${childTokenId}`, Buffer.from(JSON.stringify(childPublic), 'utf8'));
    await ctx.stub.putPrivateData(
      PDC_INVOICE_DETAILS,
      `PDC_${childTokenId}`,
      Buffer.from(JSON.stringify(childPrivate), 'utf8')
    );

    this.emitEvent(ctx, 'ChildTokenCarved', {
      parentTokenId,
      childTokenId,
      subSupplierName,
      amountPaise,
      dueDate: parentPublic.dueDate,
    });

    return childPublic;
  }

  /**
   * 4. fundSlice
   * Lender1OrgMSP or Lender2OrgMSP only.
   * Partial funding allowed; never exceeds invoice face value.
   */
  @Transaction()
  @Returns('ReceivableTokenPublic')
  public async fundSlice(
    ctx: Context,
    tokenId: string,
    sliceFacePaise: number,
    discountBps: number,
    lenderName?: string,
    lenderVpa?: string
  ): Promise<ReceivableTokenPublic> {
    const callerMsp = this.assertRole(ctx, [OrgMsp.LENDER_1, OrgMsp.LENDER_2], 'fundSlice');
    this.assertIntegerPaise(sliceFacePaise, 'sliceFacePaise');

    if (typeof discountBps !== 'number' || !Number.isInteger(discountBps) || discountBps < 0 || discountBps > 5000) {
      throw new Error(`INVALID_DISCOUNT_BPS: discountBps must be an integer between 0 and 5000, got ${discountBps}`);
    }

    const publicToken = await this.readPublicToken(ctx, tokenId);
    const privateData = await this.readPrivateInvoice(ctx, tokenId);

    // Allow funding directly from ACCEPTED or OFFERED state
    if (publicToken.status !== TokenStatus.OFFERED && publicToken.status !== TokenStatus.ACCEPTED) {
      throw new Error(
        `INVALID_STATE_TRANSITION: Cannot fund slice when token is in state '${publicToken.status}' (expected OFFERED or ACCEPTED)`
      );
    }

    const remainingFacePaise = privateData.faceValuePaise - privateData.fundedFacePaise;
    if (sliceFacePaise > remainingFacePaise) {
      throw new Error(
        `OVER_FUNDING_GUARD: Requested slice (${sliceFacePaise} paise) exceeds remaining invoice face value (${remainingFacePaise} paise)`
      );
    }

    // Calculate principal advanced and discount in exact integer paise
    const principalPaise = Number(
      (BigInt(sliceFacePaise) * BigInt(privateData.advanceRatioBps)) / BigInt(10000)
    );
    const discountPaise = Number(
      (BigInt(principalPaise) * BigInt(discountBps)) / BigInt(10000)
    );

    // Ensure total claims (Lenders + Carved Child Tokens) never exceed faceValuePaise
    const existingLenderClaims = privateData.slices.reduce(
      (acc, s) => acc + s.principalPaise + s.discountPaise,
      0
    );
    const newTotalClaims =
      existingLenderClaims + principalPaise + discountPaise + privateData.carvedChildTotalPaise;
    if (newTotalClaims > privateData.faceValuePaise) {
      throw new Error(
        `OVER_FUNDING_GUARD: Total lender + child claims (${newTotalClaims} paise) would exceed invoice face value (${privateData.faceValuePaise} paise)`
      );
    }

    const defaultLenderName =
      callerMsp === OrgMsp.LENDER_1
        ? 'SIDBI MSME Factoring Desk (Lender 1)'
        : 'Kotak Trade Receivables Fund (Lender 2)';
    const defaultLenderVpa =
      callerMsp === OrgMsp.LENDER_1 ? 'sidbi.factor@mockupi' : 'kotak.treds@mockupi';

    const now = ctx.stub.getTxTimestamp();
    const sliceId = `SLC-${tokenId.slice(-4)}-${privateData.slices.length + 1}`;
    const slice: FundingSlice = {
      sliceId,
      lenderOrg: callerMsp,
      lenderName: lenderName ?? defaultLenderName,
      lenderVpa: lenderVpa ?? defaultLenderVpa,
      sliceFacePaise,
      principalPaise,
      discountBps,
      discountPaise,
      fundedAt: now,
    };

    privateData.slices.push(slice);
    privateData.fundedFacePaise += sliceFacePaise;
    privateData.fundedPrincipalPaise += principalPaise;

    const fundedPct = Math.round((privateData.fundedFacePaise / privateData.faceValuePaise) * 10000) / 100;
    publicToken.fundedPercentage = fundedPct;
    publicToken.status =
      privateData.fundedFacePaise === privateData.faceValuePaise
        ? TokenStatus.FUNDED
        : TokenStatus.OFFERED;
    publicToken.updatedAt = now;

    await ctx.stub.putState(`TOKEN_${tokenId}`, Buffer.from(JSON.stringify(publicToken), 'utf8'));
    await ctx.stub.putPrivateData(
      PDC_INVOICE_DETAILS,
      `PDC_${tokenId}`,
      Buffer.from(JSON.stringify(privateData), 'utf8')
    );

    this.emitEvent(ctx, 'SliceFunded', {
      tokenId,
      sliceId,
      lenderOrg: callerMsp,
      sliceFacePaise,
      principalPaise,
      discountBps,
      discountPaise,
      fundedPercentage: publicToken.fundedPercentage,
      status: publicToken.status,
    });

    if (publicToken.status === TokenStatus.FUNDED) {
      this.emitEvent(ctx, 'TokenFullyFunded', {
        tokenId,
        totalFundedFacePaise: privateData.fundedFacePaise,
        totalPrincipalDisbursablePaise: privateData.fundedPrincipalPaise,
        sliceCount: privateData.slices.length,
      });
    }

    // Update Lender On-Chain Reputation for funding this slice
    await this.updateLenderReputationOnFunding(
      ctx,
      callerMsp,
      slice.lenderName,
      tokenId,
      sliceId,
      principalPaise,
      discountBps,
      publicToken.status === TokenStatus.FUNDED,
      now
    );

    return publicToken;
  }

  /**
   * 5. markPaidOut
   * OperatorMSP only. Requires non-empty payoutReferenceUtr from UPI/IMPS adapter.
   */
  @Transaction()
  @Returns('ReceivableTokenPublic')
  public async markPaidOut(
    ctx: Context,
    tokenId: string,
    payoutReferenceUtr: string
  ): Promise<ReceivableTokenPublic> {
    this.assertRole(ctx, [OrgMsp.OPERATOR], 'markPaidOut');

    if (!payoutReferenceUtr || payoutReferenceUtr.trim().length < 5) {
      throw new Error('MISSING_PAYOUT_REFERENCE: A valid UPI/IMPS UTR reference is required for markPaidOut');
    }

    const publicToken = await this.readPublicToken(ctx, tokenId);
    if (publicToken.status !== TokenStatus.FUNDED) {
      throw new Error(
        `INVALID_STATE_TRANSITION: Cannot markPaidOut when token status is '${publicToken.status}' (expected FUNDED)`
      );
    }

    const privateData = await this.readPrivateInvoice(ctx, tokenId);
    publicToken.status = TokenStatus.PAID_OUT;
    publicToken.payoutReferenceUtr = payoutReferenceUtr.trim();
    publicToken.updatedAt = ctx.stub.getTxTimestamp();

    await ctx.stub.putState(`TOKEN_${tokenId}`, Buffer.from(JSON.stringify(publicToken), 'utf8'));

    this.emitEvent(ctx, 'SellerPaidOut', {
      tokenId,
      status: publicToken.status,
      payoutReferenceUtr: publicToken.payoutReferenceUtr,
      sellerDisbursedPaise: privateData.fundedPrincipalPaise,
    });

    return publicToken;
  }

  /**
   * 6. recordRepayment
   * OperatorMSP or BuyerOrgMSP.
   * Splits repayment pro-rata principal + discount to lenders, child token payouts to sub-tier suppliers,
   * and remainder to seller. Reconciles to exact integer paise.
   */
  @Transaction()
  @Returns('WaterfallSettlement')
  public async recordRepayment(
    ctx: Context,
    tokenId: string,
    repaymentAmountPaise: number,
    collectionUtr: string
  ): Promise<WaterfallSettlement> {
    this.assertRole(ctx, [OrgMsp.OPERATOR, OrgMsp.BUYER], 'recordRepayment');
    this.assertIntegerPaise(repaymentAmountPaise, 'repaymentAmountPaise');

    if (!collectionUtr || collectionUtr.trim().length < 5) {
      throw new Error('MISSING_COLLECTION_UTR: A valid UPI/IMPS collection UTR is required');
    }

    const publicToken = await this.readPublicToken(ctx, tokenId);
    if (publicToken.status !== TokenStatus.PAID_OUT) {
      throw new Error(
        `INVALID_STATE_TRANSITION: Cannot recordRepayment in state '${publicToken.status}' (expected PAID_OUT)`
      );
    }

    const privateData = await this.readPrivateInvoice(ctx, tokenId);
    const now = ctx.stub.getTxTimestamp();

    const waterfall = calculateWaterfallExact(
      repaymentAmountPaise,
      privateData.slices,
      privateData.childAllocations,
      collectionUtr.trim(),
      now
    );

    privateData.waterfall = waterfall;
    publicToken.status = TokenStatus.REPAID;
    publicToken.repaymentReferenceUtr = collectionUtr.trim();
    publicToken.updatedAt = now;

    // Also update any linked child tokens to REPAID
    for (const childPayout of waterfall.childTokenPayouts) {
      const alloc = privateData.childAllocations.find((c) => c.childTokenId === childPayout.childTokenId);
      if (alloc) {
        alloc.status = TokenStatus.REPAID;
      }
      const childBytes = await ctx.stub.getState(`TOKEN_${childPayout.childTokenId}`);
      if (childBytes && childBytes.length > 0) {
        const childToken = JSON.parse(Buffer.from(childBytes).toString('utf8')) as ReceivableTokenPublic;
        childToken.status = TokenStatus.REPAID;
        childToken.repaymentReferenceUtr = collectionUtr.trim();
        childToken.updatedAt = now;
        await ctx.stub.putState(
          `TOKEN_${childPayout.childTokenId}`,
          Buffer.from(JSON.stringify(childToken), 'utf8')
        );
      }
    }

    await ctx.stub.putState(`TOKEN_${tokenId}`, Buffer.from(JSON.stringify(publicToken), 'utf8'));
    await ctx.stub.putPrivateData(
      PDC_INVOICE_DETAILS,
      `PDC_${tokenId}`,
      Buffer.from(JSON.stringify(privateData), 'utf8')
    );

    this.emitEvent(ctx, 'RepaymentRecorded', {
      tokenId,
      status: publicToken.status,
      repaymentAmountPaise,
      collectionUtr: collectionUtr.trim(),
      lenderPayoutsCount: waterfall.lenderPayouts.length,
      childPayoutsCount: waterfall.childTokenPayouts.length,
      sellerRemainderPaise: waterfall.sellerRemainderPaise,
      reconciledExact: waterfall.reconciledExact,
    });

    // Update each participating Lender's On-Chain Reputation for timely/late repayment settlement
    const settledDateOnly = now.slice(0, 10);
    const isTimely = settledDateOnly <= publicToken.dueDate;
    for (const lp of waterfall.lenderPayouts) {
      await this.updateLenderReputationOnRepayment(
        ctx,
        lp.lenderOrg,
        lp.lenderName,
        tokenId,
        lp.sliceId,
        lp.totalPaidPaise,
        isTimely,
        now
      );
    }

    return waterfall;
  }

  /**
   * 7. closeToken
   * Transitions REPAID -> CLOSED once settlement UTRs are reconciled.
   */
  @Transaction()
  @Returns('ReceivableTokenPublic')
  public async closeToken(ctx: Context, tokenId: string): Promise<ReceivableTokenPublic> {
    const callerMsp = this.assertRole(
      ctx,
      [OrgMsp.OPERATOR, OrgMsp.SELLER, OrgMsp.BUYER],
      'closeToken'
    );
    const publicToken = await this.readPublicToken(ctx, tokenId);

    if (publicToken.status !== TokenStatus.REPAID) {
      throw new Error(
        `INVALID_STATE_TRANSITION: Cannot closeToken in state '${publicToken.status}' (expected REPAID)`
      );
    }

    const now = ctx.stub.getTxTimestamp();
    publicToken.status = TokenStatus.CLOSED;
    publicToken.updatedAt = now;

    // Also close any child tokens
    for (const childId of publicToken.childTokenIds) {
      const childBytes = await ctx.stub.getState(`TOKEN_${childId}`);
      if (childBytes && childBytes.length > 0) {
        const childToken = JSON.parse(Buffer.from(childBytes).toString('utf8')) as ReceivableTokenPublic;
        childToken.status = TokenStatus.CLOSED;
        childToken.updatedAt = now;
        await ctx.stub.putState(`TOKEN_${childId}`, Buffer.from(JSON.stringify(childToken), 'utf8'));
      }
    }

    await ctx.stub.putState(`TOKEN_${tokenId}`, Buffer.from(JSON.stringify(publicToken), 'utf8'));

    this.emitEvent(ctx, 'TokenClosed', {
      tokenId,
      status: publicToken.status,
      closedByMsp: callerMsp,
    });

    return publicToken;
  }

  /**
   * 8. raiseDispute
   * Transitions token to DISPUTED, freezes payouts, and opens a formal DisputeCaseRecord.
   */
  @Transaction()
  @Returns('ReceivableTokenPublic')
  public async raiseDispute(
    ctx: Context,
    tokenId: string,
    reason: string,
    category: 'QUALITY_DEFECT' | 'SHORT_DELIVERY' | 'PRICING_VARIANCE' | 'DELIVERY_DELAY' = 'QUALITY_DEFECT',
    claimedDeductionPaise = 0
  ): Promise<ReceivableTokenPublic> {
    const callerMsp = this.assertRole(
      ctx,
      [OrgMsp.BUYER, OrgMsp.SELLER, OrgMsp.LENDER_1, OrgMsp.LENDER_2],
      'raiseDispute'
    );

    if (!reason || reason.trim().length < 4) {
      throw new Error('INVALID_DISPUTE_REASON: Dispute reason must be provided');
    }

    const publicToken = await this.readPublicToken(ctx, tokenId);
    if (publicToken.status === TokenStatus.CLOSED) {
      throw new Error('INVALID_STATE_TRANSITION: Cannot dispute an already CLOSED token');
    }
    if (publicToken.status === TokenStatus.DISPUTED) {
      throw new Error('INVALID_STATE_TRANSITION: Token is already in DISPUTED state');
    }

    const now = ctx.stub.getTxTimestamp();
    const preDisputeStatus = publicToken.status;
    const caseId = `DSP-${tokenId.slice(-6)}-${sha256Hex(`${tokenId}:${now}`).slice(0, 4).toUpperCase()}`;

    const initialEvidence: DisputeEvidenceEntry = {
      evidenceId: `EVD-${caseId}-1`,
      submittedByMsp: callerMsp,
      statement: reason.trim(),
      docHash: sha256Hex(`${callerMsp}:${reason.trim()}:${now}`),
      submittedAt: now,
    };

    const disputeCase: DisputeCaseRecord = {
      caseId,
      tokenId,
      stage: 'OPEN_DISPUTE',
      preDisputeStatus,
      raisedByMsp: callerMsp,
      reason: reason.trim(),
      category,
      claimedDeductionPaise: Math.max(0, Math.floor(claimedDeductionPaise)),
      evidenceLogs: [initialEvidence],
      openedAt: now,
      updatedAt: now,
    };

    publicToken.status = TokenStatus.DISPUTED;
    publicToken.disputeReason = reason.trim();
    publicToken.disputedByMsp = callerMsp;
    publicToken.disputeCase = disputeCase;
    publicToken.updatedAt = now;

    await ctx.stub.putState(`TOKEN_${tokenId}`, Buffer.from(JSON.stringify(publicToken), 'utf8'));

    this.emitEvent(ctx, 'DisputeRaised', {
      tokenId,
      caseId,
      status: publicToken.status,
      stage: disputeCase.stage,
      preDisputeStatus,
      disputedByMsp: callerMsp,
      category,
      reason: publicToken.disputeReason,
    });

    // Update Lender Reputation if funded slices are caught in a disputed invoice
    try {
      const privateData = await this.readPrivateInvoice(ctx, tokenId);
      for (const slice of privateData.slices) {
        await this.updateLenderReputationOnDispute(
          ctx,
          slice.lenderOrg,
          slice.lenderName,
          tokenId,
          slice.sliceId,
          publicToken.disputeReason,
          now
        );
      }
    } catch {
      // Ignore if private data is unavailable
    }

    return publicToken;
  }

  /**
   * 9. submitDisputeEvidence
   * Allows Buyer, Seller, Lenders, or Arbitrator to log cryptographic evidence hashes
   * onto an active DISPUTED token.
   */
  @Transaction()
  @Returns('ReceivableTokenPublic')
  public async submitDisputeEvidence(
    ctx: Context,
    tokenId: string,
    statement: string,
    docHash?: string
  ): Promise<ReceivableTokenPublic> {
    const callerMsp = this.assertRole(
      ctx,
      [OrgMsp.BUYER, OrgMsp.SELLER, OrgMsp.LENDER_1, OrgMsp.LENDER_2, OrgMsp.ARBITRATOR],
      'submitDisputeEvidence'
    );

    if (!statement || statement.trim().length < 4) {
      throw new Error('INVALID_EVIDENCE_STATEMENT: Evidence statement must be provided');
    }

    const publicToken = await this.readPublicToken(ctx, tokenId);
    if (publicToken.status !== TokenStatus.DISPUTED || !publicToken.disputeCase) {
      throw new Error(
        `INVALID_STATE_TRANSITION: Cannot submit evidence when token is in state '${publicToken.status}' (expected DISPUTED)`
      );
    }

    const now = ctx.stub.getTxTimestamp();
    const disputeCase = publicToken.disputeCase;
    const evidenceId = `EVD-${disputeCase.caseId}-${disputeCase.evidenceLogs.length + 1}`;
    const resolvedDocHash =
      docHash && docHash.trim().length >= 8
        ? docHash.trim()
        : sha256Hex(`${callerMsp}:${statement.trim()}:${now}`);

    const entry: DisputeEvidenceEntry = {
      evidenceId,
      submittedByMsp: callerMsp,
      statement: statement.trim(),
      docHash: resolvedDocHash,
      submittedAt: now,
    };

    disputeCase.evidenceLogs.push(entry);
    disputeCase.updatedAt = now;
    publicToken.updatedAt = now;

    await ctx.stub.putState(`TOKEN_${tokenId}`, Buffer.from(JSON.stringify(publicToken), 'utf8'));

    this.emitEvent(ctx, 'DisputeEvidenceSubmitted', {
      tokenId,
      caseId: disputeCase.caseId,
      evidenceId,
      submittedByMsp: callerMsp,
      docHash: resolvedDocHash,
      stage: disputeCase.stage,
    });

    return publicToken;
  }

  /**
   * 10. openArbitrationInvestigation
   * Strictly ArbitratorOrgMSP only. Transitions a disputed case from OPEN_DISPUTE to UNDER_INVESTIGATION.
   */
  @Transaction()
  @Returns('ReceivableTokenPublic')
  public async openArbitrationInvestigation(
    ctx: Context,
    tokenId: string,
    investigationNotes: string
  ): Promise<ReceivableTokenPublic> {
    const callerMsp = this.assertRole(
      ctx,
      [OrgMsp.ARBITRATOR],
      'openArbitrationInvestigation'
    );

    const publicToken = await this.readPublicToken(ctx, tokenId);
    if (publicToken.status !== TokenStatus.DISPUTED || !publicToken.disputeCase) {
      throw new Error(
        `INVALID_STATE_TRANSITION: Cannot open investigation when token is in state '${publicToken.status}' (expected DISPUTED)`
      );
    }

    const now = ctx.stub.getTxTimestamp();
    publicToken.disputeCase.stage = 'UNDER_INVESTIGATION';
    publicToken.disputeCase.assignedArbitratorMsp = callerMsp;
    publicToken.disputeCase.investigationNotes =
      investigationNotes?.trim() || 'Arbitrator reviewing NIC e-Waybill, GRN logs, and PDC invoice details.';
    publicToken.disputeCase.updatedAt = now;
    publicToken.updatedAt = now;

    await ctx.stub.putState(`TOKEN_${tokenId}`, Buffer.from(JSON.stringify(publicToken), 'utf8'));

    this.emitEvent(ctx, 'ArbitrationInvestigationOpened', {
      tokenId,
      caseId: publicToken.disputeCase.caseId,
      arbitratorMsp: callerMsp,
      stage: publicToken.disputeCase.stage,
      investigationNotes: publicToken.disputeCase.investigationNotes,
    });

    return publicToken;
  }

  /**
   * 11. ruleOnDispute
   * Strictly ArbitratorOrgMSP only.
   * Rules on an active dispute and transitions the ReceivableToken status accordingly:
   * - DISPUTE_REJECTED_RESTORE: Dismisses dispute, restores token to `preDisputeStatus` (e.g. PAID_OUT/OFFERED),
   *   and reverses the dispute penalty on participating lenders' reputation scores.
   * - PARTIAL_SPLIT_ADJUSTMENT: Adjusts the invoice face value in integer paise (`adjustedFaceValuePaise`)
   *   and restores token to `preDisputeStatus` so waterfall repayment proceeds on the adjusted obligation.
   * - DISPUTE_UPHELD_CANCEL: Upholds buyer's claim of non-delivery/defect and transitions token to CLOSED.
   */
  @Transaction()
  @Returns('ReceivableTokenPublic')
  public async ruleOnDispute(
    ctx: Context,
    tokenId: string,
    outcome: ArbitrationOutcome,
    adjustedFaceValuePaise: number,
    rulingSummary: string
  ): Promise<ReceivableTokenPublic> {
    const callerMsp = this.assertRole(ctx, [OrgMsp.ARBITRATOR], 'ruleOnDispute');

    if (!rulingSummary || rulingSummary.trim().length < 4) {
      throw new Error('INVALID_RULING_SUMMARY: Arbitrator ruling summary is required');
    }

    const publicToken = await this.readPublicToken(ctx, tokenId);
    if (publicToken.status !== TokenStatus.DISPUTED || !publicToken.disputeCase) {
      throw new Error(
        `INVALID_STATE_TRANSITION: Cannot ruleOnDispute when token is in state '${publicToken.status}' (expected DISPUTED)`
      );
    }

    const privateData = await this.readPrivateInvoice(ctx, tokenId);
    const originalFaceValuePaise = privateData.faceValuePaise;
    const now = ctx.stub.getTxTimestamp();
    const disputeCase = publicToken.disputeCase;

    let nextStatus: TokenStatus = disputeCase.preDisputeStatus;
    let finalFaceValuePaise = originalFaceValuePaise;

    if (outcome === 'DISPUTE_REJECTED_RESTORE') {
      disputeCase.stage = 'RULED_REJECTED_RESTORED';
      nextStatus = disputeCase.preDisputeStatus;
    } else if (outcome === 'PARTIAL_SPLIT_ADJUSTMENT') {
      this.assertIntegerPaise(adjustedFaceValuePaise, 'adjustedFaceValuePaise');
      if (adjustedFaceValuePaise > originalFaceValuePaise) {
        throw new Error(
          `INVALID_ARBITRATION_AMOUNT: Adjusted face value (${adjustedFaceValuePaise} paise) cannot exceed original face value (${originalFaceValuePaise} paise)`
        );
      }
      disputeCase.stage = 'RULED_PARTIAL_SETTLEMENT';
      finalFaceValuePaise = adjustedFaceValuePaise;
      privateData.faceValuePaise = adjustedFaceValuePaise;
      nextStatus = disputeCase.preDisputeStatus;
    } else if (outcome === 'DISPUTE_UPHELD_CANCEL') {
      disputeCase.stage = 'RULED_UPHELD_BUYER';
      nextStatus = TokenStatus.CLOSED;
      finalFaceValuePaise = 0;
    } else {
      throw new Error(`INVALID_ARBITRATION_OUTCOME: Unsupported outcome '${String(outcome)}'`);
    }

    const rulingId = `RUL-${disputeCase.caseId}`;
    disputeCase.assignedArbitratorMsp = callerMsp;
    disputeCase.ruling = {
      rulingId,
      arbitratorMsp: callerMsp,
      outcome,
      originalFaceValuePaise,
      adjustedFaceValuePaise: finalFaceValuePaise,
      restoredStatus: nextStatus,
      rulingSummary: rulingSummary.trim(),
      ruledAt: now,
    };
    disputeCase.updatedAt = now;

    publicToken.status = nextStatus;
    publicToken.updatedAt = now;

    await ctx.stub.putState(`TOKEN_${tokenId}`, Buffer.from(JSON.stringify(publicToken), 'utf8'));
    await ctx.stub.putPrivateData(
      PDC_INVOICE_DETAILS,
      `PDC_${tokenId}`,
      Buffer.from(JSON.stringify(privateData), 'utf8')
    );

    this.emitEvent(ctx, 'DisputeRuled', {
      tokenId,
      caseId: disputeCase.caseId,
      rulingId,
      arbitratorMsp: callerMsp,
      outcome,
      stage: disputeCase.stage,
      restoredStatus: nextStatus,
      originalFaceValuePaise,
      adjustedFaceValuePaise: finalFaceValuePaise,
      rulingSummary: rulingSummary.trim(),
    });

    // If dispute was dismissed or resolved for settlement, reverse the dispute friction penalty on lenders
    if (outcome === 'DISPUTE_REJECTED_RESTORE' || outcome === 'PARTIAL_SPLIT_ADJUSTMENT') {
      for (const slice of privateData.slices) {
        await this.reverseLenderDisputePenaltyOnArbitration(
          ctx,
          slice.lenderOrg,
          slice.lenderName,
          tokenId,
          slice.sliceId,
          outcome,
          now
        );
      }
    }

    return publicToken;
  }

  private createDefaultReputationProfile(lenderOrg: string, lenderName?: string): LenderReputationProfile {
    const resolvedName =
      lenderName ??
      (lenderOrg === OrgMsp.LENDER_1
        ? 'SIDBI MSME Factoring Desk (Lender 1)'
        : 'Kotak Trade Receivables Fund (Lender 2)');

    const initial: LenderReputationProfile = {
      lenderOrg,
      lenderName: resolvedName,
      reputationScore: 650,
      tier: 'SILVER_STANDARD',
      totalSlicesFunded: 0,
      completedFullFundings: 0,
      totalPrincipalFundedPaise: 0,
      settledSlicesCount: 0,
      timelyRepaidSlicesCount: 0,
      lateRepaidSlicesCount: 0,
      disputedSlicesCount: 0,
      totalSettledPaise: 0,
      averageDiscountBps: 0,
      maxSingleSliceShareBps: 6500,
      riskPremiumSpreadBps: 0,
      recommendedDiscountBps: 175,
      priorityTrancheAccess: 'Standard Pool Access · 65% Recommended Slice Cap · 0 bps Spread',
      scoreBreakdown: {
        baseScore: 650,
        fundingActivityBonus: 0,
        timelyRepaymentBonus: 0,
        competitiveRateBonus: 0,
        disputePenalty: 0,
      },
      history: [],
      updatedAt: new Date().toISOString(),
    };

    return computeLenderReputationScoring(initial);
  }

  @Transaction(false)
  public async getLenderReputation(ctx: Context, lenderOrg: string): Promise<LenderReputationProfile> {
    const bytes = await ctx.stub.getState(`REPUTATION_${lenderOrg}`);
    if (!bytes || bytes.length === 0) {
      return this.createDefaultReputationProfile(lenderOrg);
    }
    return JSON.parse(Buffer.from(bytes).toString('utf8')) as LenderReputationProfile;
  }

  @Transaction(false)
  public async listLenderReputations(ctx: Context): Promise<LenderReputationProfile[]> {
    const l1 = await this.getLenderReputation(ctx, OrgMsp.LENDER_1);
    const l2 = await this.getLenderReputation(ctx, OrgMsp.LENDER_2);
    return [l1, l2].sort((a, b) => b.reputationScore - a.reputationScore);
  }

  private async updateLenderReputationOnFunding(
    ctx: Context,
    lenderOrg: string,
    lenderName: string,
    tokenId: string,
    sliceId: string,
    principalPaise: number,
    discountBps: number,
    completedFullFunding: boolean,
    timestamp: string
  ): Promise<LenderReputationProfile> {
    const profile = await this.getLenderReputation(ctx, lenderOrg);
    const prevScore = profile.reputationScore;

    const prevWeight = profile.totalPrincipalFundedPaise;
    const newTotalPrincipal = prevWeight + principalPaise;
    profile.averageDiscountBps =
      newTotalPrincipal > 0
        ? Math.round(
            (profile.averageDiscountBps * prevWeight + discountBps * principalPaise) /
              newTotalPrincipal
          )
        : discountBps;

    profile.lenderName = lenderName;
    profile.totalSlicesFunded += 1;
    profile.totalPrincipalFundedPaise = newTotalPrincipal;
    if (completedFullFunding) {
      profile.completedFullFundings += 1;
    }
    profile.updatedAt = timestamp;

    computeLenderReputationScoring(profile);
    const delta = profile.reputationScore - prevScore;

    const evt: ReputationScoreEvent = {
      eventId: `REP-${tokenId.slice(-4)}-${profile.history.length + 1}`,
      tokenId,
      eventType: 'SLICE_FUNDED',
      scoreDelta: delta,
      resultingScore: profile.reputationScore,
      description: `Funded slice ${sliceId} (${discountBps} bps)${completedFullFunding ? ' · Completed 100% Invoice Funding' : ''}`,
      timestamp,
    };
    profile.history.unshift(evt);

    await ctx.stub.putState(
      `REPUTATION_${lenderOrg}`,
      Buffer.from(JSON.stringify(profile), 'utf8')
    );

    this.emitEvent(ctx, 'LenderReputationUpdated', {
      tokenId,
      lenderOrg,
      reputationScore: profile.reputationScore,
      scoreDelta: delta,
      tier: profile.tier,
      riskPremiumSpreadBps: profile.riskPremiumSpreadBps,
      reason: 'SLICE_FUNDED',
    });

    return profile;
  }

  private async updateLenderReputationOnRepayment(
    ctx: Context,
    lenderOrg: string,
    lenderName: string,
    tokenId: string,
    sliceId: string,
    settledPaise: number,
    isTimely: boolean,
    timestamp: string
  ): Promise<LenderReputationProfile> {
    const profile = await this.getLenderReputation(ctx, lenderOrg);
    const prevScore = profile.reputationScore;

    profile.lenderName = lenderName;
    profile.settledSlicesCount += 1;
    if (isTimely) {
      profile.timelyRepaidSlicesCount += 1;
    } else {
      profile.lateRepaidSlicesCount += 1;
    }
    profile.totalSettledPaise += settledPaise;
    profile.updatedAt = timestamp;

    computeLenderReputationScoring(profile);
    const delta = profile.reputationScore - prevScore;

    const evt: ReputationScoreEvent = {
      eventId: `REP-${tokenId.slice(-4)}-${profile.history.length + 1}`,
      tokenId,
      eventType: isTimely ? 'TIMELY_REPAYMENT' : 'LATE_REPAYMENT',
      scoreDelta: delta,
      resultingScore: profile.reputationScore,
      description: `${isTimely ? 'Timely' : 'Post-maturity'} waterfall settlement on slice ${sliceId}`,
      timestamp,
    };
    profile.history.unshift(evt);

    await ctx.stub.putState(
      `REPUTATION_${lenderOrg}`,
      Buffer.from(JSON.stringify(profile), 'utf8')
    );

    this.emitEvent(ctx, 'LenderReputationUpdated', {
      tokenId,
      lenderOrg,
      reputationScore: profile.reputationScore,
      scoreDelta: delta,
      tier: profile.tier,
      riskPremiumSpreadBps: profile.riskPremiumSpreadBps,
      reason: isTimely ? 'TIMELY_REPAYMENT' : 'LATE_REPAYMENT',
    });

    return profile;
  }

  private async updateLenderReputationOnDispute(
    ctx: Context,
    lenderOrg: string,
    lenderName: string,
    tokenId: string,
    sliceId: string,
    reason: string | undefined,
    timestamp: string
  ): Promise<LenderReputationProfile> {
    const profile = await this.getLenderReputation(ctx, lenderOrg);
    const prevScore = profile.reputationScore;

    profile.lenderName = lenderName;
    profile.disputedSlicesCount += 1;
    profile.updatedAt = timestamp;

    computeLenderReputationScoring(profile);
    const delta = profile.reputationScore - prevScore;

    const evt: ReputationScoreEvent = {
      eventId: `REP-${tokenId.slice(-4)}-${profile.history.length + 1}`,
      tokenId,
      eventType: 'DISPUTE_PENALTY',
      scoreDelta: delta,
      resultingScore: profile.reputationScore,
      description: `Dispute friction on funded slice ${sliceId}: ${reason ?? 'Invoice disputed'}`,
      timestamp,
    };
    profile.history.unshift(evt);

    await ctx.stub.putState(
      `REPUTATION_${lenderOrg}`,
      Buffer.from(JSON.stringify(profile), 'utf8')
    );

    this.emitEvent(ctx, 'LenderReputationUpdated', {
      tokenId,
      lenderOrg,
      reputationScore: profile.reputationScore,
      scoreDelta: delta,
      tier: profile.tier,
      riskPremiumSpreadBps: profile.riskPremiumSpreadBps,
      reason: 'DISPUTE_PENALTY',
    });

    return profile;
  }

  private async reverseLenderDisputePenaltyOnArbitration(
    ctx: Context,
    lenderOrg: string,
    lenderName: string,
    tokenId: string,
    sliceId: string,
    outcome: ArbitrationOutcome,
    timestamp: string
  ): Promise<LenderReputationProfile> {
    const profile = await this.getLenderReputation(ctx, lenderOrg);
    const prevScore = profile.reputationScore;

    profile.lenderName = lenderName;
    profile.disputedSlicesCount = Math.max(0, profile.disputedSlicesCount - 1);
    profile.updatedAt = timestamp;

    computeLenderReputationScoring(profile);
    const delta = profile.reputationScore - prevScore;

    const evt: ReputationScoreEvent = {
      eventId: `REP-${tokenId.slice(-4)}-${profile.history.length + 1}`,
      tokenId,
      eventType: 'ARBITRATION_REVERSAL',
      scoreDelta: delta,
      resultingScore: profile.reputationScore,
      description: `Arbitrator ruling (${outcome}) cleared dispute penalty on slice ${sliceId}`,
      timestamp,
    };
    profile.history.unshift(evt);

    await ctx.stub.putState(
      `REPUTATION_${lenderOrg}`,
      Buffer.from(JSON.stringify(profile), 'utf8')
    );

    this.emitEvent(ctx, 'LenderReputationUpdated', {
      tokenId,
      lenderOrg,
      reputationScore: profile.reputationScore,
      scoreDelta: delta,
      tier: profile.tier,
      riskPremiumSpreadBps: profile.riskPremiumSpreadBps,
      reason: 'ARBITRATION_REVERSAL',
    });

    return profile;
  }

  @Transaction(false)
  public async readPublicToken(ctx: Context, tokenId: string): Promise<ReceivableTokenPublic> {
    const bytes = await ctx.stub.getState(`TOKEN_${tokenId}`);
    if (!bytes || bytes.length === 0) {
      throw new Error(`TOKEN_NOT_FOUND: ReceivableToken '${tokenId}' does not exist on ledger`);
    }
    return JSON.parse(Buffer.from(bytes).toString('utf8')) as ReceivableTokenPublic;
  }

  @Transaction(false)
  public async readPrivateInvoice(ctx: Context, tokenId: string): Promise<ReceivableTokenPrivate> {
    const bytes = await ctx.stub.getPrivateData(PDC_INVOICE_DETAILS, `PDC_${tokenId}`);
    if (!bytes || bytes.length === 0) {
      throw new Error(`PDC_RECORD_NOT_FOUND: Private invoice details for '${tokenId}' not found`);
    }
    return JSON.parse(Buffer.from(bytes).toString('utf8')) as ReceivableTokenPrivate;
  }

  @Transaction(false)
  public async listAllPublicTokens(ctx: Context): Promise<ReceivableTokenPublic[]> {
    const keys = await ctx.stub.getAllKeysByPrefix('TOKEN_');
    const tokens: ReceivableTokenPublic[] = [];
    for (const key of keys) {
      const bytes = await ctx.stub.getState(key);
      if (bytes && bytes.length > 0) {
        tokens.push(JSON.parse(Buffer.from(bytes).toString('utf8')) as ReceivableTokenPublic);
      }
    }
    return tokens.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
}
