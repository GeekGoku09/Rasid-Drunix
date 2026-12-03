export enum TokenStatus {
  CREATED = 'CREATED',
  ACCEPTED = 'ACCEPTED',
  OFFERED = 'OFFERED',
  FUNDED = 'FUNDED',
  PAID_OUT = 'PAID_OUT',
  REPAID = 'REPAID',
  CLOSED = 'CLOSED',
  DISPUTED = 'DISPUTED',
}

export enum OrgMsp {
  SELLER = 'SellerOrgMSP',
  BUYER = 'BuyerOrgMSP',
  LENDER_1 = 'Lender1OrgMSP',
  LENDER_2 = 'Lender2OrgMSP',
  OPERATOR = 'OperatorMSP',
  SUB_SUPPLIER = 'SubSupplierOrgMSP',
  ARBITRATOR = 'ArbitratorOrgMSP',
}

export type DisputeStage =
  | 'OPEN_DISPUTE'
  | 'UNDER_INVESTIGATION'
  | 'RULED_REJECTED_RESTORED'
  | 'RULED_PARTIAL_SETTLEMENT'
  | 'RULED_UPHELD_BUYER';

export type ArbitrationOutcome =
  | 'DISPUTE_REJECTED_RESTORE'
  | 'PARTIAL_SPLIT_ADJUSTMENT'
  | 'DISPUTE_UPHELD_CANCEL';

export interface DisputeEvidenceEntry {
  evidenceId: string;
  submittedByMsp: string;
  statement: string;
  docHash: string;
  submittedAt: string;
}

export interface ArbitrationRulingRecord {
  rulingId: string;
  arbitratorMsp: string;
  outcome: ArbitrationOutcome;
  originalFaceValuePaise: number;
  adjustedFaceValuePaise: number;
  restoredStatus: TokenStatus;
  rulingSummary: string;
  ruledAt: string;
}

export interface DisputeCaseRecord {
  caseId: string;
  tokenId: string;
  stage: DisputeStage;
  preDisputeStatus: TokenStatus;
  raisedByMsp: string;
  reason: string;
  category: 'QUALITY_DEFECT' | 'SHORT_DELIVERY' | 'PRICING_VARIANCE' | 'DELIVERY_DELAY';
  claimedDeductionPaise: number;
  assignedArbitratorMsp?: string;
  investigationNotes?: string;
  evidenceLogs: DisputeEvidenceEntry[];
  ruling?: ArbitrationRulingRecord;
  openedAt: string;
  updatedAt: string;
}

export const PDC_INVOICE_DETAILS = 'pdc_invoice_details';

export interface FundingSlice {
  sliceId: string;
  lenderOrg: string;
  lenderName: string;
  lenderVpa: string;
  /** Slice allocation against the invoice face value in integer paise */
  sliceFacePaise: number;
  /** Net principal advanced upfront to the Seller in integer paise */
  principalPaise: number;
  /** Discount rate in basis points (e.g. 150 = 1.50%) */
  discountBps: number;
  /** Exact integer paise discount earned by lender on full repayment */
  discountPaise: number;
  fundedAt: string;
}

export interface ChildTokenAllocation {
  childTokenId: string;
  parentTokenId: string;
  subSupplierGstinHash: string;
  subSupplierName: string;
  subSupplierOrg: string;
  subSupplierVpa: string;
  amountPaise: number;
  status: TokenStatus;
  createdAt: string;
  settlementUtr?: string;
}

export interface LenderWaterfallPayout {
  sliceId: string;
  lenderOrg: string;
  lenderName: string;
  lenderVpa: string;
  principalClaimPaise: number;
  discountClaimPaise: number;
  totalClaimPaise: number;
  principalPaidPaise: number;
  discountPaidPaise: number;
  totalPaidPaise: number;
  settlementUtr?: string;
}

export interface ChildWaterfallPayout {
  childTokenId: string;
  subSupplierName: string;
  subSupplierOrg: string;
  subSupplierVpa: string;
  claimPaise: number;
  paidPaise: number;
  settlementUtr?: string;
}

export interface WaterfallSettlement {
  repaymentAmountPaise: number;
  collectionUtr: string;
  settledAt: string;
  lenderPayouts: LenderWaterfallPayout[];
  childTokenPayouts: ChildWaterfallPayout[];
  sellerRemainderPaise: number;
  sellerRemainderUtr?: string;
  totalDistributedPaise: number;
  reconciledExact: boolean;
}

/**
 * On-Chain Public World State for ReceivableToken
 * Strictly contains NO personal data, NO raw GSTIN, NO PAN/Aadhaar, and NO raw IRN.
 */
export interface ReceivableTokenPublic {
  id: string;
  irnHash: string;
  status: TokenStatus;
  /** Funded percentage of fundable invoice capacity (0 to 100) */
  fundedPercentage: number;
  dueDate: string;
  sellerOrg: string;
  buyerOrg: string;
  isChildToken: boolean;
  parentTokenId?: string;
  childTokenIds: string[];
  payoutReferenceUtr?: string;
  repaymentReferenceUtr?: string;
  disputeReason?: string;
  disputedByMsp?: string;
  disputeCase?: DisputeCaseRecord;
  createdAt: string;
  updatedAt: string;
}

/**
 * Private Data Collection (`pdc_invoice_details`)
 * Shared only among SellerOrgMSP, BuyerOrgMSP, funding LenderOrgs, and OperatorMSP.
 */
export interface ReceivableTokenPrivate {
  tokenId: string;
  irn: string;
  invoiceNumber: string;
  docHash: string;
  sellerGstin: string;
  sellerName: string;
  sellerVpa: string;
  buyerGstin: string;
  buyerName: string;
  buyerVpa: string;
  lineItemsSummary: string;
  faceValuePaise: number;
  /** Advance ratio in basis points (default 9000 = 90% principal advance, 10% retention margin) */
  advanceRatioBps: number;
  maxDiscountBps: number;
  fundedFacePaise: number;
  fundedPrincipalPaise: number;
  carvedChildTotalPaise: number;
  slices: FundingSlice[];
  childAllocations: ChildTokenAllocation[];
  waterfall: WaterfallSettlement | null;
}

export interface LedgerEventRecord {
  eventId: string;
  eventName: string;
  tokenId: string;
  txId: string;
  blockNumber: number;
  callerMsp: string;
  timestamp: string;
  payload: Record<string, unknown>;
}

export type LenderReputationTier =
  | 'PLATINUM_PRIME'
  | 'GOLD_PREFERRED'
  | 'SILVER_STANDARD'
  | 'WATCHLIST';

export interface ReputationScoreEvent {
  eventId: string;
  tokenId: string;
  eventType:
    | 'SLICE_FUNDED'
    | 'TIMELY_REPAYMENT'
    | 'LATE_REPAYMENT'
    | 'DISPUTE_PENALTY'
    | 'ARBITRATION_REVERSAL';
  scoreDelta: number;
  resultingScore: number;
  description: string;
  timestamp: string;
}

export interface LenderReputationProfile {
  lenderOrg: string;
  lenderName: string;
  reputationScore: number;
  tier: LenderReputationTier;
  totalSlicesFunded: number;
  completedFullFundings: number;
  totalPrincipalFundedPaise: number;
  settledSlicesCount: number;
  timelyRepaidSlicesCount: number;
  lateRepaidSlicesCount: number;
  disputedSlicesCount: number;
  totalSettledPaise: number;
  averageDiscountBps: number;
  /** Maximum percentage of a single invoice this lender is permitted to fund (in bps, e.g. 8000 = 80%) */
  maxSingleSliceShareBps: number;
  /** Risk premium spread adjustment in bps (negative = rebate/lower cost of capital, positive = surcharge) */
  riskPremiumSpreadBps: number;
  /** Suggested competitive discount rate in bps factoring in reputation risk premium */
  recommendedDiscountBps: number;
  priorityTrancheAccess: string;
  scoreBreakdown: {
    baseScore: number;
    fundingActivityBonus: number;
    timelyRepaymentBonus: number;
    competitiveRateBonus: number;
    disputePenalty: number;
  };
  history: ReputationScoreEvent[];
  updatedAt: string;
}

