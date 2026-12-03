import express, { Request, Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import { PaymentRail } from './src/backend/adapters/paymentAdapter.ts';
import { RasidOrchestrator, RoleView } from './src/backend/orchestrator.ts';
import { seedInitialLedgerData } from './src/backend/seedData.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export async function createRasidServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  const orchestrator = new RasidOrchestrator();
  await seedInitialLedgerData(orchestrator);

  const parseRole = (req: Request): RoleView => {
    const raw =
      (req.query.role as string) ||
      (req.headers['x-rasid-role'] as string) ||
      (req.body && req.body.role) ||
      'SELLER';
    const upper = raw.toUpperCase();
    if (
      upper === 'SELLER' ||
      upper === 'BUYER' ||
      upper === 'LENDER_1' ||
      upper === 'LENDER_2' ||
      upper === 'OPERATOR' ||
      upper === 'ARBITRATOR'
    ) {
      return upper;
    }
    return 'SELLER';
  };

  // Mount routes at both root (/invoices, /fund, /repay, /exposure) and /api/* prefix
  const prefixes = ['', '/api'];

  for (const prefix of prefixes) {
    // Health & System Metadata
    app.get(`${prefix}/health`, (_req: Request, res: Response) => {
      res.json({
        status: 'ok',
        network: 'Drunix 2.5.x Compatible (Fabric Gateway Simulator + Portable Chaincode)',
        channel: 'rasid-msme-channel',
        chaincode: 'ReceivableTokenContract',
        privateDataCollection: 'pdc_invoice_details',
        blockHeight: orchestrator.ledger.getBlockHeight(),
        activePaymentAdapter: orchestrator.activePaymentAdapter.name,
        activeAdapterKey: orchestrator.getActiveAdapterKey(),
        eInvoiceVerifier: orchestrator.eInvoiceVerifier.name,
      });
    });

    // GET /invoices (role-scoped)
    app.get(`${prefix}/invoices`, async (req: Request, res: Response) => {
      try {
        const role = parseRole(req);
        const invoices = await orchestrator.listInvoicesForRole(role);
        res.json({
          role,
          mspId: orchestrator.roleToMsp(role),
          blockHeight: orchestrator.ledger.getBlockHeight(),
          activePaymentAdapter: orchestrator.activePaymentAdapter.name,
          activeAdapterKey: orchestrator.getActiveAdapterKey(),
          invoices,
        });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
      }
    });

    // POST /invoices (Seller uploads e-invoice -> verify off-chain -> mintFromEInvoice)
    app.post(`${prefix}/invoices`, async (req: Request, res: Response) => {
      try {
        const body = req.body ?? {};
        const created = await orchestrator.createInvoice({
          irn:
            body.irn ??
            `irn-${Date.now()}-${Math.random().toString(16).slice(2, 10)}-drunix-msme-mock`,
          invoiceNumber: body.invoiceNumber ?? `INV-BPG-${Math.floor(1000 + Math.random() * 9000)}`,
          sellerGstin: body.sellerGstin ?? '27MOCKS1001F1Z5',
          sellerName: body.sellerName ?? 'Bharat Precision Gears MSME (Mock)',
          sellerVpa: body.sellerVpa ?? 'bharatgears.msme@mockupi',
          buyerGstin: body.buyerGstin ?? '27MOCKB2002C1Z9',
          buyerName: body.buyerName ?? 'Tata AutoComp Systems Demo (Mock)',
          buyerVpa: body.buyerVpa ?? 'tataautocomp.corp@mockupi',
          lineItemsSummary:
            body.lineItemsSummary ?? 'CNC Machined Transmission Shafts (HSN 8708)',
          faceValuePaise: Number(body.faceValuePaise ?? 100_000_000),
          advanceRatioBps: body.advanceRatioBps ? Number(body.advanceRatioBps) : 9000,
          maxDiscountBps: body.maxDiscountBps ? Number(body.maxDiscountBps) : 250,
          dueDate: body.dueDate ?? '2026-12-15',
        });
        res.status(201).json(created);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
      }
    });

    // POST /invoices/:id/accept (Buyer accepts invoice -> token ready for funding)
    app.post(`${prefix}/invoices/:id/accept`, async (req: Request, res: Response) => {
      try {
        const tokenId = req.params.id;
        const autoOffer = req.body?.autoOffer !== false;
        const maxDiscountBps = req.body?.maxDiscountBps ? Number(req.body.maxDiscountBps) : 250;
        const callerRole: RoleView = req.body?.callerRole ?? 'BUYER';
        const updated = await orchestrator.acceptInvoice(tokenId, {
          autoOffer,
          maxDiscountBps,
          callerRole,
        });
        res.json(updated);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
      }
    });

    // POST /invoices/:id/offer
    app.post(`${prefix}/invoices/:id/offer`, async (req: Request, res: Response) => {
      try {
        const tokenId = req.params.id;
        const maxDiscountBps = req.body?.maxDiscountBps ? Number(req.body.maxDiscountBps) : 250;
        const updated = await orchestrator.offerInvoice(tokenId, maxDiscountBps);
        res.json(updated);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
      }
    });

    // Stretch Goal: POST /invoices/:id/carve-child
    app.post(`${prefix}/invoices/:id/carve-child`, async (req: Request, res: Response) => {
      try {
        const parentTokenId = req.params.id;
        const { subSupplierGstin, subSupplierName, amountPaise, subSupplierVpa } = req.body ?? {};
        const result = await orchestrator.carveChildToken({
          parentTokenId,
          subSupplierGstin: subSupplierGstin ?? '27MOCKV3003K1Z1',
          subSupplierName: subSupplierName ?? 'Kaveri Alloy Castings Tier-2 MSME (Mock)',
          amountPaise: Number(amountPaise ?? 5_000_000),
          subSupplierVpa: subSupplierVpa ?? 'kaverialloys.tier2@mockupi',
        });
        res.status(201).json(result);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
      }
    });

    // POST /fund (Lender funds a slice; when 100% funded, orchestrator pays Seller & calls markPaidOut)
    app.post(`${prefix}/fund`, async (req: Request, res: Response) => {
      try {
        const { tokenId, lenderRole, amountPaise, discountBps, rail, idempotencyKey } =
          req.body ?? {};
        const resolvedRole: 'LENDER_1' | 'LENDER_2' =
          lenderRole === 'LENDER_2' ? 'LENDER_2' : 'LENDER_1';
        const result = await orchestrator.fundSliceAndOrchestratePayout({
          tokenId,
          lenderRole: resolvedRole,
          amountPaise: Number(amountPaise),
          discountBps: Number(discountBps ?? 150),
          rail: (rail as PaymentRail) ?? 'UPI',
          idempotencyKey,
        });
        res.json(result);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
      }
    });

    // POST /repay (Buyer repays -> verify collection -> recordRepayment waterfall -> pay each lender & child token & seller remainder)
    app.post(`${prefix}/repay`, async (req: Request, res: Response) => {
      try {
        const { tokenId, repaymentAmountPaise, rail, idempotencyKey, autoClose } = req.body ?? {};
        const result = await orchestrator.repayAndOrchestrateWaterfall({
          tokenId,
          repaymentAmountPaise: repaymentAmountPaise ? Number(repaymentAmountPaise) : undefined,
          rail: (rail as PaymentRail) ?? 'UPI',
          idempotencyKey,
          autoClose: Boolean(autoClose),
        });
        res.json(result);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
      }
    });

    // POST /invoices/:id/close
    app.post(`${prefix}/invoices/:id/close`, async (req: Request, res: Response) => {
      try {
        const updated = await orchestrator.closeToken(req.params.id, parseRole(req));
        res.json(updated);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
      }
    });

    // POST /invoices/:id/dispute
    app.post(`${prefix}/invoices/:id/dispute`, async (req: Request, res: Response) => {
      try {
        const reason = req.body?.reason ?? 'Quality or quantity variance reported on goods receipt';
        const category = req.body?.category ?? 'QUALITY_DEFECT';
        const claimedDeductionPaise = Number(req.body?.claimedDeductionPaise ?? 0);
        const updated = await orchestrator.raiseDispute(
          req.params.id,
          reason,
          parseRole(req),
          category,
          claimedDeductionPaise
        );
        res.json(updated);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
      }
    });

    // POST /invoices/:id/dispute/evidence
    app.post(`${prefix}/invoices/:id/dispute/evidence`, async (req: Request, res: Response) => {
      try {
        const statement = req.body?.statement ?? 'Counter-evidence submitted with signed e-Waybill and QC report';
        const docHash = req.body?.docHash;
        const role = req.body?.role ? parseRole(req) : 'SELLER';
        const updated = await orchestrator.submitDisputeEvidence({
          tokenId: req.params.id,
          statement,
          docHash,
          role,
        });
        res.json(updated);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
      }
    });

    // POST /invoices/:id/dispute/investigate (ArbitratorOrgMSP only)
    app.post(`${prefix}/invoices/:id/dispute/investigate`, async (req: Request, res: Response) => {
      try {
        const investigationNotes =
          req.body?.investigationNotes ??
          'ArbitratorOrgMSP opened formal investigation; reviewing NIC e-Waybill & GRN logs.';
        const role: RoleView = req.body?.role ? parseRole(req) : 'ARBITRATOR';
        const updated = await orchestrator.openArbitrationInvestigation({
          tokenId: req.params.id,
          investigationNotes,
          role,
        });
        res.json(updated);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
      }
    });

    // POST /invoices/:id/dispute/rule (ArbitratorOrgMSP only)
    app.post(`${prefix}/invoices/:id/dispute/rule`, async (req: Request, res: Response) => {
      try {
        const outcome = req.body?.outcome ?? 'DISPUTE_REJECTED_RESTORE';
        const adjustedFaceValuePaise = Number(req.body?.adjustedFaceValuePaise ?? 0);
        const rulingSummary =
          req.body?.rulingSummary ??
          'Arbitrator verified delivery records and issued binding on-chain ruling.';
        const role: RoleView = req.body?.role ? parseRole(req) : 'ARBITRATOR';
        const updated = await orchestrator.ruleOnDispute({
          tokenId: req.params.id,
          outcome,
          adjustedFaceValuePaise,
          rulingSummary,
          role,
        });
        res.json(updated);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
      }
    });

    // GET /exposure (Lender exposure grouped by Buyer + Lender Reputations)
    app.get(`${prefix}/exposure`, async (_req: Request, res: Response) => {
      try {
        const [exposure, reputations] = await Promise.all([
          orchestrator.getLenderExposureByBuyer(),
          orchestrator.getLenderReputations(),
        ]);
        res.json({ exposure, reputations });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
      }
    });

    // GET /reputation (On-Chain Lender Reputation Profiles & Risk Premiums)
    app.get(`${prefix}/reputation`, async (_req: Request, res: Response) => {
      try {
        const reputations = await orchestrator.getLenderReputations();
        res.json({ reputations });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
      }
    });

    // GET /events (Live ledger event feed + payment settlement audit trail)
    app.get(`${prefix}/events`, (_req: Request, res: Response) => {
      res.json({
        blockHeight: orchestrator.ledger.getBlockHeight(),
        events: orchestrator.getEvents(),
        settlements: orchestrator.offChainStore.getSettlements(),
        activePaymentAdapter: orchestrator.activePaymentAdapter.name,
        activeAdapterKey: orchestrator.getActiveAdapterKey(),
      });
    });

    // POST /adapter (Swap between MockUpiAdapter and NpciSandboxAdapter or arm transient failure)
    app.post(`${prefix}/adapter`, (req: Request, res: Response) => {
      try {
        const { adapterKey, armTransientFailures } = req.body ?? {};
        if (adapterKey === 'mock_upi' || adapterKey === 'npci_sandbox') {
          orchestrator.setPaymentAdapter(adapterKey);
        }
        if (typeof armTransientFailures === 'number' && armTransientFailures > 0) {
          orchestrator.armTransientFailureForDemo(armTransientFailures);
        }
        res.json({
          activePaymentAdapter: orchestrator.activePaymentAdapter.name,
          activeAdapterKey: orchestrator.getActiveAdapterKey(),
        });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
      }
    });

    // POST /demo/reset (Reset to seed data or clean empty state)
    app.post(`${prefix}/demo/reset`, async (req: Request, res: Response) => {
      try {
        const empty = Boolean(req.body?.empty);
        if (empty) {
          orchestrator.ledger.reset();
          orchestrator.offChainStore.clear();
          orchestrator.mockUpiAdapter.clear();
        } else {
          await seedInitialLedgerData(orchestrator);
        }
        res.json({ status: 'reset_complete', blockHeight: orchestrator.ledger.getBlockHeight() });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
      }
    });
  }

  // Mount Vite middleware in development or static dist in production
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  return { app, orchestrator };
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isMain) {
  const PORT = Number(process.env.PORT ?? 3000);
  createRasidServer().then(({ app }) => {
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`[Rasid Server] Listening on http://0.0.0.0:${PORT}`);
    });
  });
}
