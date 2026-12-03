export type TokenStatus =
  | 'CREATED'
  | 'ACCEPTED'
  | 'OFFERED'
  | 'FUNDED'
  | 'PAID_OUT'
  | 'REPAID'
  | 'CLOSED'
  | 'DISPUTED';

export type RoleView =
  | 'SELLER'
  | 'BUYER'
  | 'LENDER_1'
  | 'LENDER_2'
  | 'OPERATOR'
  | 'ARBITRATOR';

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

export interface FundingSlice {
  sliceId: string;
  lenderOrg: string;
  lenderName: string;
  lenderVpa: string;
  sliceFacePaise: number;
  principalPaise: number;
  discountBps: number;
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

export interface ReceivableTokenPublic {
  id: string;
  irnHash: string;
  status: TokenStatus;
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
  advanceRatioBps: number;
  maxDiscountBps: number;
  fundedFacePaise: number;
  fundedPrincipalPaise: number;
  carvedChildTotalPaise: number;
  slices: FundingSlice[];
  childAllocations: ChildTokenAllocation[];
  waterfall: WaterfallSettlement | null;
}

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

export interface PaymentReceipt {
  utr: string;
  idempotencyKey: string;
  tokenId: string;
  legType:
    | 'SELLER_PAYOUT'
    | 'BUYER_COLLECTION'
    | 'LENDER_SETTLEMENT'
    | 'CHILD_SUPPLIER_SETTLEMENT'
    | 'SELLER_REMAINDER';
  payerVpa: string;
  payeeVpa: string;
  amountPaise: number;
  rail: 'UPI' | 'IMPS';
  adapterName: string;
  status: 'SUCCESS';
  latencyMs: number;
  retryCount: number;
  settledAt: string;
  isMock: boolean;
}

export interface RoleScopedInvoiceDTO {
  publicState: ReceivableTokenPublic;
  privateDetails: ReceivableTokenPrivate | null;
  offChainDocument: OffChainEInvoiceRecord | null;
  settlements: PaymentReceipt[];
  pdcAccessGranted: boolean;
}

export interface BuyerExposureSummary {
  buyerGstin: string;
  buyerName: string;
  buyerOrg: string;
  activeInvoiceCount: number;
  settledInvoiceCount: number;
  lender1PrincipalExposurePaise: number;
  lender1DiscountExposurePaise: number;
  lender2PrincipalExposurePaise: number;
  lender2DiscountExposurePaise: number;
  totalActiveExposurePaise: number;
  totalSettledVolumePaise: number;
  invoices: Array<{
    tokenId: string;
    invoiceNumber: string;
    status: TokenStatus;
    dueDate: string;
    faceValuePaise: number;
    lender1ExposurePaise: number;
    lender2ExposurePaise: number;
  }>;
}

export interface LedgerEventRecord {
  eventId: string;
  eventName: string;
  tokenId: string;
  txId: string;
  blockNumber: string | number;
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
  maxSingleSliceShareBps: number;
  riskPremiumSpreadBps: number;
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

/**
 * Formats integer paise into Indian Rupee format (e.g., 100000000 -> ₹10,00,000.00)
 */
export function formatInrFromPaise(paise: number): string {
  const rupees = paise / 100;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(rupees);
}

export function formatPaiseExact(paise: number): string {
  return `${new Intl.NumberFormat('en-IN').format(paise)} paise`;
}
