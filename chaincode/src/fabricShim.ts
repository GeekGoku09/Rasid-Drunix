import { bytesToUtf8, randomHex, sha256Hex, utf8ToBytes } from './isoCrypto.ts';
import { LedgerEventRecord, OrgMsp, PDC_INVOICE_DETAILS } from './types.ts';

/**
 * Portable Hyperledger Fabric 2.5 / Drunix Contract API Shim & In-Memory Ledger Engine.
 * Mirrors `fabric-contract-api` and `fabric-shim` interfaces (`Contract`, `Context`, `ChaincodeStub`, `ClientIdentity`)
 * so the ReceivableTokenContract is 100% portable to a Drunix / Fabric 2.5 peer container while
 * also executing deterministically in unit tests and the embedded gateway simulator.
 */

export function Info(_options?: unknown): ClassDecorator {
  return () => {};
}

export function Transaction(_commit?: boolean): MethodDecorator {
  return () => {};
}

export function Returns(_returnType?: string): MethodDecorator {
  return () => {};
}

export interface ClientIdentity {
  getMSPID(): string;
  getID(): string;
}

export interface ChaincodeStub {
  getTxID(): string;
  getTxTimestamp(): string;
  getState(key: string): Promise<Uint8Array>;
  putState(key: string, value: Uint8Array): Promise<void>;
  getPrivateData(collection: string, key: string): Promise<Uint8Array>;
  putPrivateData(collection: string, key: string, value: Uint8Array): Promise<void>;
  setEvent(name: string, payload: Uint8Array): void;
  getAllKeysByPrefix(prefix: string): Promise<string[]>;
}

export class Context {
  public stub!: ChaincodeStub;
  public clientIdentity!: ClientIdentity;
}

export class Contract {
  public name: string;
  constructor(name = 'ReceivableTokenContract') {
    this.name = name;
  }
  createContext(): Context {
    return new Context();
  }
}

const PDC_ALLOWED_MSPS = new Set<string>([
  OrgMsp.SELLER,
  OrgMsp.BUYER,
  OrgMsp.LENDER_1,
  OrgMsp.LENDER_2,
  OrgMsp.OPERATOR,
  OrgMsp.SUB_SUPPLIER,
  OrgMsp.ARBITRATOR,
]);

/**
 * Deterministic Drunix / Fabric 2.5 Ledger Engine for unit tests and local gateway execution.
 * Enforces MSP private data collection policies, generates block heights & SHA-256 txIds,
 * and broadcasts chaincode events to subscribers.
 */
export class DrunixLedgerState {
  private worldState = new Map<string, Uint8Array>();
  private privateCollections = new Map<string, Map<string, Uint8Array>>();
  private events: LedgerEventRecord[] = [];
  private blockNumber = 100;
  private eventListeners: Array<(evt: LedgerEventRecord) => void> = [];

  constructor() {
    this.privateCollections.set(PDC_INVOICE_DETAILS, new Map());
  }

  public onEvent(listener: (evt: LedgerEventRecord) => void): () => void {
    this.eventListeners.push(listener);
    return () => {
      this.eventListeners = this.eventListeners.filter((l) => l !== listener);
    };
  }

  public getEvents(): LedgerEventRecord[] {
    return [...this.events];
  }

  public getBlockHeight(): number {
    return this.blockNumber;
  }

  public reset(): void {
    this.worldState.clear();
    this.privateCollections.clear();
    this.privateCollections.set(PDC_INVOICE_DETAILS, new Map());
    this.events = [];
    this.blockNumber = 100;
  }

  public exportSnapshot(): {
    blockNumber: number;
    worldState: Array<[string, string]>;
    privateCollections: Array<[string, Array<[string, string]>]>;
    events: LedgerEventRecord[];
  } {
    const worldStateEntries: Array<[string, string]> = [];
    for (const [k, v] of this.worldState.entries()) {
      worldStateEntries.push([k, bytesToUtf8(v)]);
    }
    const privateColEntries: Array<[string, Array<[string, string]>]> = [];
    for (const [colName, colMap] of this.privateCollections.entries()) {
      const entries: Array<[string, string]> = [];
      for (const [k, v] of colMap.entries()) {
        entries.push([k, bytesToUtf8(v)]);
      }
      privateColEntries.push([colName, entries]);
    }
    return {
      blockNumber: this.blockNumber,
      worldState: worldStateEntries,
      privateCollections: privateColEntries,
      events: [...this.events],
    };
  }

  public importSnapshot(snapshot: {
    blockNumber: number;
    worldState: Array<[string, string]>;
    privateCollections: Array<[string, Array<[string, string]>]>;
    events: LedgerEventRecord[];
  }): void {
    this.worldState.clear();
    for (const [k, v] of snapshot.worldState) {
      this.worldState.set(k, utf8ToBytes(v));
    }
    this.privateCollections.clear();
    for (const [colName, entries] of snapshot.privateCollections) {
      const colMap = new Map<string, Uint8Array>();
      for (const [k, v] of entries) {
        colMap.set(k, utf8ToBytes(v));
      }
      this.privateCollections.set(colName, colMap);
    }
    if (!this.privateCollections.has(PDC_INVOICE_DETAILS)) {
      this.privateCollections.set(PDC_INVOICE_DETAILS, new Map());
    }
    this.events = [...snapshot.events];
    this.blockNumber = snapshot.blockNumber;
  }

  public createContextForMsp(mspId: string, userId = 'app-user', fixedTimestamp?: string): Context {
    const ctx = new Context();
    const timestamp = fixedTimestamp ?? new Date().toISOString();
    const txSeed = `${mspId}:${userId}:${this.blockNumber}:${timestamp}:${randomHex(6)}`;
    const txId = sha256Hex(txSeed);

    ctx.clientIdentity = {
      getMSPID: () => mspId,
      getID: () => `x509::/OU=client/CN=${userId}::/O=${mspId}`,
    };

    ctx.stub = {
      getTxID: () => txId,
      getTxTimestamp: () => timestamp,
      getState: async (key: string): Promise<Uint8Array> => {
        return this.worldState.get(key) ?? new Uint8Array();
      },
      putState: async (key: string, value: Uint8Array): Promise<void> => {
        this.worldState.set(key, new Uint8Array(value));
      },
      getPrivateData: async (collection: string, key: string): Promise<Uint8Array> => {
        if (!PDC_ALLOWED_MSPS.has(mspId)) {
          throw new Error(`PDC_ACCESS_DENIED: MSP ${mspId} is not a member of private collection ${collection}`);
        }
        const col = this.privateCollections.get(collection);
        if (!col) {
          throw new Error(`PDC_NOT_FOUND: Private collection ${collection} is not configured`);
        }
        return col.get(key) ?? new Uint8Array();
      },
      putPrivateData: async (collection: string, key: string, value: Uint8Array): Promise<void> => {
        if (!PDC_ALLOWED_MSPS.has(mspId)) {
          throw new Error(`PDC_ACCESS_DENIED: MSP ${mspId} cannot write to private collection ${collection}`);
        }
        let col = this.privateCollections.get(collection);
        if (!col) {
          col = new Map();
          this.privateCollections.set(collection, col);
        }
        col.set(key, new Uint8Array(value));
      },
      setEvent: (name: string, payload: Uint8Array): void => {
        this.blockNumber += 1;
        let parsedPayload: Record<string, unknown> = {};
        try {
          parsedPayload = JSON.parse(bytesToUtf8(payload));
        } catch {
          parsedPayload = { raw: bytesToUtf8(payload) };
        }
        const tokenId = typeof parsedPayload.tokenId === 'string' ? parsedPayload.tokenId : 'GLOBAL';
        const record: LedgerEventRecord = {
          eventId: `EVT-${this.blockNumber}-${txId.slice(0, 8)}`,
          eventName: name,
          tokenId,
          txId,
          blockNumber: this.blockNumber,
          callerMsp: mspId,
          timestamp,
          payload: parsedPayload,
        };
        this.events.unshift(record);
        for (const listener of this.eventListeners) {
          listener(record);
        }
      },
      getAllKeysByPrefix: async (prefix: string): Promise<string[]> => {
        const keys: string[] = [];
        for (const k of this.worldState.keys()) {
          if (k.startsWith(prefix)) {
            keys.push(k);
          }
        }
        return keys;
      },
    };

    return ctx;
  }
}
