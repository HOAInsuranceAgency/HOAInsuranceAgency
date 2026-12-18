import { reviewRecordHash } from '../../amplify/functions/commissions/settlement-review';
import { statementIndexWrites, STATEMENT_INDEX_STATE } from '../../amplify/functions/commissions/statement-index';
import { depositSuggestions, depositPayrollStatements, depositRemainingCents, type CommissionDeposit } from '../../../shared/commissionDeposits';
import {
  payrollBlockers,
  suggestPayrollDates,
  type PayrollCycle,
  type PayrollSettings,
} from "../../../shared/commissionPayroll";
import { beforeEach, expect, it, vi } from "vitest";
import { commissionPolicy, line, statement } from "./commissionFixtures";
import {
  appendEntry,
  type CommissionPolicy,
} from "../../../shared/commissions";
import { createHash } from "node:crypto";
import {
  businessTypeConflict,
  intakePayrollStatements,
  intakeRowsKind,
  statementSummaryLabel,
  type IntakeRow,
  type IntakeSettlement,
  type StatementIntake,
} from "../../../shared/commissionIntake";
const h = vi.hoisted(() => ({
  get: vi.fn(),
  getMany: vi.fn(),
  approvedCycles: vi.fn(),
  list: vi.fn(),
  page: vi.fn(),
  commit: vi.fn(),
  session: vi.fn(),
  bind: vi.fn(),
  s3: vi.fn(),
  db: vi.fn(),
  sources: new Map<string, Record<string, unknown>>(),
}));
vi.mock("../../amplify/functions/commissions/store", () => ({
  get: h.get,
  getMany: h.getMany,
  approvedPayrollCycles: h.approvedCycles,
  list: h.list,
  page: h.page,
  commit: h.commit,
  table: () => "private-ledger",
  db: { send: h.db },
}));
vi.mock("../../amplify/functions/commissions/bind", () => ({
  bindPolicy: h.bind,
}));
vi.mock("../../amplify/functions/crm-access/user-status", () => ({
  assertUserSession: h.session,
}));
vi.mock("../../amplify/functions/crm-access/access", () => ({
  tableName: (model: string) => model,
  AccountAccess: class {
    async get(model: string, id: string) {
      return h.sources.get(`${model}:${id}`);
    }
    async requireRecord(model: string, id: string) {
      const record = h.sources.get(`${model}:${id}`);
      if (!record) throw new Error("Not authorized");
      return record;
    }
  },
}));
vi.mock("@aws-sdk/client-s3", async (original) => ({
  ...(await original<typeof import("@aws-sdk/client-s3")>()),
  S3Client: class {
    send = h.s3;
  },
}));
import {
  handler,
  type Event,
} from "../../amplify/functions/commissions/handler";
const request = (
  operation: string,
  input: unknown = {},
  role = "OWNER",
  groups = [role],
): Event => ({
  fieldName: "commissionAction",
  identity: { sub: "producer", groups },
  request: { headers: { "x-crm-role": role } },
  arguments: { operation, input },
});
let records: Map<string, unknown>;
beforeEach(() => {
  vi.resetAllMocks();
  records = new Map([["INDEX_STATE:"+STATEMENT_INDEX_STATE, {id:STATEMENT_INDEX_STATE, version:1}]]);
  h.page.mockImplementation(async (kind, token, limit=25) => {const rows=all<{id:string}>(kind).sort((a,b)=>a.id.localeCompare(b.id));const start=token?Number(token):0;return {items:rows.slice(start,start+limit),...(start+limit<rows.length?{cursor:String(start+limit)}:{})};});
  h.sources.clear();
  h.s3.mockResolvedValue({});
  h.db.mockResolvedValue({ Items: [] });
  h.session.mockResolvedValue(undefined);
  h.get.mockImplementation(async (k, id) =>
    structuredClone(records.get(`${k}:${id}`)),
  );
  h.getMany.mockImplementation(async (refs: { kind: string; id: string }[]) =>
    structuredClone(
      refs.map((r) => records.get(`${r.kind}:${r.id}`)).filter(Boolean),
    ),
  );
  h.approvedCycles.mockImplementation(async (minimumCutoff?: string) => structuredClone(all<PayrollCycle>('PAYROLL_CYCLE')
    .filter(c => c.status === 'APPROVED' && (!minimumCutoff || c.cutoff >= minimumCutoff))));
  h.list.mockImplementation(async (k, producer, recordKind) =>
    structuredClone(
      [...records.entries()]
        .filter(([key, v]) =>
          producer
            ? (v as { producerId?: string }).producerId === k &&
              (!recordKind || key.startsWith(`${recordKind}:`))
            : key.startsWith(`${k}:`),
        )
        .map(([key, v]) => ({ ...(v as object), kind: key.split(":")[0] })),
    ),
  );
  h.commit.mockImplementation(
    async (
      changes: {
        kind: string;
        value: { id: string; version?: number };
        previous?: { version: number };
      }[],
      _actor: string,
      extras: {
        ConditionCheck: {
          Key: { kind: string; id: string };
          ConditionExpression: string;
          ExpressionAttributeValues?: Record<string, unknown>;
        };
      }[] = [],
    ) => {
      expect(changes.length + extras.length + 1).toBeLessThanOrEqual(100);
      const seen = new Set<string>();
      for (const c of changes) {
        const k = c.kind + ":" + c.value.id;
        if (seen.has(k)) throw new Error("Duplicate transaction key");
        seen.add(k);
      }
      for (const extra of extras) {
        const c = extra.ConditionCheck,
          old = records.get(c.Key.kind + ":" + c.Key.id) as
            { version: number } | undefined;
        if (
          c.ConditionExpression === "attribute_not_exists(id)"
            ? !!old
            : old?.version !== c.ExpressionAttributeValues?.[":v"]
        )
          throw new Error("Transaction conflict");
      }
      for (const c of changes) {
        const old = records.get(`${c.kind}:${c.value.id}`) as
          { version: number } | undefined;
        if (
          (old?.version ?? 0) !== (c.previous?.version ?? 0) ||
          (old && !c.previous)
        ) {
          const e = new Error("conflict");
          e.name = "TransactionCanceledException";
          throw e;
        }
      }
      for (const c of changes) for (const write of statementIndexWrites('private-ledger', c as any)) {
        if (write.Put) records.set(String(write.Put.Item!.kind)+':'+write.Put.Item!.id,structuredClone(write.Put.Item));
        if (write.Delete) records.delete(String(write.Delete.Key!.kind)+':'+write.Delete.Key!.id);
      }
      for (const c of changes)
        records.set(
          `${c.kind}:${c.value.id}`,
          structuredClone({
            ...c.value,
            version: (c.previous?.version ?? 0) + 1,
          }),
        );
    },
  );
});
const hash = (v: string) => createHash("sha256").update(v).digest("hex");
const get = <T>(k: string, id: string): T =>
  structuredClone(records.get(k + ":" + id)) as T;
const reviewedCalculations=(s:IntakeSettlement)=>s.review!.records.flatMap(ref=>get<{rows:{calculations:any[]}[]}>('INTAKE_REVIEW',ref.id).rows.flatMap(r=>r.calculations));
const all = <T>(kind: string): T[] =>
  [...records.entries()]
    .filter(([k]) => k.startsWith(kind + ":"))
    .map(([, v]) => structuredClone(v)) as T[];
const seed = <T extends { id: string }>(kind: string, v: T) => {
  records.set(kind + ":" + v.id, structuredClone(v));
  for (const write of statementIndexWrites('private-ledger', {kind,value:v})) {
    if (write.Put) records.set(String(write.Put.Item!.kind)+':'+write.Put.Item!.id,structuredClone(write.Put.Item));
    if (write.Delete) records.delete(String(write.Delete.Key!.kind)+':'+write.Delete.Key!.id);
  }
};
const row = (p: Partial<IntakeRow> = {}): IntakeRow => ({
  id: "row1",
  version: 0,
  intakeId: "inbox",
  policyNumber: "POL-1",
  effectiveDate: "2026-01-01",
  policyId: "p",
  lineRef: "TX-1",
  agencyCents: 10000,
  transactionType: "RECEIPT",
  reviewStatus: "ELIGIBLE",
  note: "",
  postedCents: 0,
  ...p,
});
const intake = (p: Partial<StatementIntake> = {}): StatementIntake => ({
  id: "inbox",
  version: 1,
  carrierId: "c",
  carrierName: "Carrier",
  reference: "SOURCE-1",
  source: "statements/11111111-1111-1111-1111-111111111111",
  filename: "statement.pdf",
  fileHash: "source",
  documentReceivedOn: "2026-10-02",
  totalCents: 10000,
  createdAt: "2026-10-02T12:00:00Z",
  createdBy: "owner",
  status: "OPEN",
  rowCount: 0,
  rowTotalCents: 0,
  needsReview: 0,
  unmatched: 0,
  postedCents: 0,
  completedRows: 0,
  ...p,
});
const call = async (op: string, input: unknown = {}) =>
  (await handler(request(op, input))) as {
    ok: boolean;
    settlementId?: string;
    [key: string]: unknown;
  };
const version = () => get<StatementIntake>("STATEMENT_INTAKE", "inbox").version;
const save = (rows = [row()]) =>
  call("saveIntakeRows", {
    id: "inbox",
    version: version(),
    rows,
    confirmed: true,
    extractionReviewed: true,
  });
async function payment(
  ref = "BANK-1",
  amount = 10000,
  receivedOn = "2026-10-03",
  settlementType: IntakeSettlement['settlementType'] = "DEPOSIT",
) {
  const result = await call("recordIntakeSettlement", {
    id: "inbox",
    version: version(),
    reference: ref,
    totalCents: amount,
    receivedOn,
    settlementType,
    evidence: "TEST bank evidence",
    confirmed: true,
  });
  expect(result).toMatchObject({ ok: true });
  return get<IntakeSettlement>("INTAKE_SETTLEMENT", result.settlementId!);
}
async function allocate(
  s: IntakeSettlement,
  allocations = [{ rowId: "row1", amountCents: s.totalCents }],
) {
  const preview = await call('previewIntakeSettlement', {id:'inbox',settlementId:s.id,version:s.version,allocations});
  const result = await call("allocateIntakeSettlement", {
    previewToken: preview.token,
    id: "inbox",
    settlementId: s.id,
    version: s.version,
    confirmed: true,
    allocations,
  });
  expect(result, JSON.stringify(result)).toMatchObject({ ok: true });
  return get<IntakeSettlement>("INTAKE_SETTLEMENT", s.id);
}
const post = (s: IntakeSettlement, requestId = "request1") =>
  call("postIntakeSettlement", {
    id: "inbox",
    settlementId: s.id,
    version: s.version,
    requestId,
    confirmed: true,
  });
beforeEach(() => {
  seed("POLICY", commissionPolicy());
  seed("CARRIER", commissionPolicy().carrierTerms);
  seed("STATEMENT_INTAKE", intake());
  h.s3.mockResolvedValue({
    ContentLength: 7,
    Body: { transformToByteArray: async () => Buffer.from("TESTPDF") },
  });
});
it.each([
  "intakeWorkspace",
  "getStatementIntake",
  "saveStatementIntake",
  "saveIntakeRows",
  "recordIntakeSettlement",
  "correctIntakeSettlement",
  "setIntakeBankPending",
  "allocateIntakeSettlement",
  "postIntakeSettlement",
  "extractIntakeDocument",
  "policyIntakeContext",
  "saveCarrierImportTemplate",
  "saveCarrierAliases",
  "voidIntakeSettlement",
  "voidStatementIntake",
])("restricts %s to active Owners before private reads", async (op) => {
  expect(
    await handler(request(op, {}, "ADMIN", ["OWNER", "ADMIN"])),
  ).toMatchObject({ ok: false });
  expect(h.get).not.toHaveBeenCalled();
  expect(h.list).not.toHaveBeenCalled();
  expect(h.s3).not.toHaveBeenCalled();
});
it("logs incomplete statements without earnings and detects duplicate files and references", async () => {
  records.delete("STATEMENT_INTAKE:inbox");
  const input = { ...intake(), version: 0, totalCents: undefined };
  expect(await call("saveStatementIntake", input)).toMatchObject({ ok: true });
  expect(all("EARNING")).toEqual([]);
  expect(get<CommissionPolicy>("POLICY", "p").entries).toEqual([]);
  expect(
    await call("saveStatementIntake", {
      ...input,
      id: "duplicate",
      reference: "SOURCE-2",
    }),
  ).toMatchObject({ ok: true,duplicate:true,intakeId:input.id });
  expect(all("STATEMENT_INTAKE")).toHaveLength(1);
  expect(all("EARNING")).toHaveLength(0);
  h.s3.mockResolvedValue({
    ContentLength: 9,
    Body: { transformToByteArray: async () => Buffer.from("OTHERFILE") },
  });
  expect(
    await call("saveStatementIntake", { ...input, id: "duplicate" }),
  ).toMatchObject({ ok: false });
});
it("saves missing matches and bad amounts and requires explicit extraction review", async () => {
  expect(
    await call("saveIntakeRows", {
      id: "inbox",
      version: 1,
      rows: [
        row({
          policyId: "",
          agencyCents: undefined,
          reviewStatus: "PENDING",
          importIssue: "Unreadable amount",
        }),
      ],
    }),
  ).toMatchObject({ ok: true });
  expect(get<StatementIntake>("STATEMENT_INTAKE", "inbox")).toMatchObject({
    unmatched: 1,
    needsReview: 1,
  });
  expect(
    await call("saveIntakeRows", {
      id: "inbox",
      version: version(),
      rows: [row({ version: 1, importIssue: "Unreadable amount" })],
      confirmed: true,
    }),
  ).toMatchObject({ ok: false });
});
it('keeps a rate exception on its original row and rejects stale or missing confirmation',async()=>{
  const raw=['POL-1','TX-1','100.00','2026-01-01','RENEWAL'];
  const pending=row({raw,reviewStatus:'PENDING'});
  expect(await save([pending])).toMatchObject({ok:true});
  const reviewed=row({version:1,raw,note:'Confirmed first bind against the original policy.'});
  const confirmation=businessTypeConflict(reviewed,commissionPolicy())!.key;
  for(const invalid of [
    {...reviewed,raw:undefined},
    {...reviewed,raw:[...raw.slice(0,4),'NEW']},
    {...reviewed,businessTypeReview:confirmation,note:''},
    {...reviewed,businessTypeReview:businessTypeConflict({...reviewed,id:'another'},commissionPolicy())!.key},
    {...reviewed,businessTypeReview:businessTypeConflict(reviewed,{...commissionPolicy(),producerBps:500})!.key}
  ]) expect(await save([invalid])).toMatchObject({ok:false,error:expect.stringMatching(/renewal.*new business/i)});
  expect(await save([{...reviewed,businessTypeReview:confirmation}])).toMatchObject({ok:true});
  expect(get<IntakeRow>(intakeRowsKind('inbox'),'row1')).toMatchObject({
    raw,reviewStatus:'ELIGIBLE',businessTypeReview:confirmation,note:reviewed.note,reviewedBy:expect.any(String)
  });
  const s=await allocate(await payment());
  expect(await post(s)).toMatchObject({ok:true,complete:true});
  expect(get<CommissionPolicy>('POLICY','p').entries[0].producerCents).toBe(1600);
});

it.each(['DEPOSIT','RETAINED'])('rejects zero and negative %s amounts before reserving the payment reference',async settlementType=>{
  await save();
  const prior=version();
  for(const totalCents of [0,-500]){
    expect(await call('recordIntakeSettlement',{id:'inbox',version:prior,settlementType,totalCents,reference:'BAD-1',
      receivedOn:'2026-10-03',evidence:'Bank receipt',confirmed:true})).toMatchObject({ok:false,error:expect.stringMatching(/positive deposit/)});
    expect(all('INTAKE_SETTLEMENT')).toHaveLength(0);
    expect(all('SETTLEMENT')).toHaveLength(0);
    expect(version()).toBe(prior);
  }
  expect(await payment('BAD-1',10000,'2026-10-03',settlementType as IntakeSettlement['settlementType'])).toMatchObject({status:'RECORDED'});
});

it("posts partial payments once and retains cumulative cents rounding", async () => {
  seed("STATEMENT_INTAKE", intake({ totalCents: 8 }));
  expect(await save([row({ agencyCents: 8 })])).toMatchObject({ ok: true });
  const a = await allocate(await payment("BANK-A", 3));
  expect(await post(a)).toMatchObject({ ok: true, complete: true });
  expect(await post(a)).toMatchObject({ ok: true });
  expect(get<CommissionPolicy>("POLICY", "p").entries).toHaveLength(1);
  expect(await save([row({ version: 2, agencyCents: 99 })])).toMatchObject({
    ok: false,
  });
  const b = await allocate(await payment("BANK-B", 5));
  expect(await post(b, "request2")).toMatchObject({ ok: true, complete: true });
  const p = get<CommissionPolicy>("POLICY", "p");
  expect(p.entries.map((e) => e.agencyCents)).toEqual([3, 5]);
  expect(p.entries.reduce((n, e) => n + e.producerCents, 0)).toBe(1);
  expect(get<StatementIntake>("STATEMENT_INTAKE", "inbox")).toMatchObject({
    completedRows: 1,
    postedCents: 8,
  });
});
it("rejects overallocations and control total differences", async () => {
  await save();
  const s = await payment("BANK-A", 10001);
  expect(
    await call("allocateIntakeSettlement", {
      id: "inbox",
      settlementId: s.id,
      version: s.version,
      confirmed: true,
      allocations: [{ rowId: "row1", amountCents: 10001 }],
    }),
  ).toMatchObject({ ok: false });
  seed("STATEMENT_INTAKE", intake({ version: version(), totalCents: 20000 }));
  expect(
    await call("allocateIntakeSettlement", {
      id: "inbox",
      settlementId: s.id,
      version: s.version,
      confirmed: true,
      allocations: [{ rowId: "row1", amountCents: 10000 }],
    }),
  ).toMatchObject({ ok: false });
  expect(all("EARNING")).toHaveLength(0);
});
it("prevents duplicate payment and transaction references across earlier reconciliation", async () => {
  records.set("SETTLEMENT:" + hash("c|bank-old"), {
    id: hash("c|bank-old"),
    version: 1,
  });
  expect(
    await call("recordIntakeSettlement", {
      id: "inbox",
      version: 1,
      reference: "BANK-OLD",
      receivedOn: "2026-10-03",
      totalCents: 10000,
      settlementType: "DEPOSIT",
      evidence: "Bank evidence",
      confirmed: true,
    }),
  ).toMatchObject({ ok: false });
  expect(all("INTAKE_SETTLEMENT")).toHaveLength(0);
  await save();
  const s = await allocate(await payment());
  records.set("CARRIER_TRANSACTION:" + hash("c|tx-1"), {
    id: hash("c|tx-1"),
    version: 1,
  });
  expect(await post(s)).toMatchObject({ ok: false });
  expect(get<CommissionPolicy>("POLICY", "p").entries).toHaveLength(0);
  expect(all("EARNING")).toHaveLength(0);
});
it("blocks payroll during interrupted posting and resumes without duplicates", async () => {
  seed("STATEMENT_INTAKE", intake({ totalCents: 70000 }));
  const rows = Array.from({ length: 7 }, (_, i) =>
    row({ id: "row" + i, lineRef: "TX-" + i }),
  );
  await save(rows);
  const s = await allocate(
    await payment("LARGE", 70000),
    rows.map((r) => ({ rowId: r.id, amountCents: 10000 })),
  );
  expect(await post(s)).toMatchObject({
    ok: true,
    complete: false,
    postedRows: 5,
  });
  const cycle = {
    ...suggestPayrollDates("2026-10"),
    status: "OPEN",
    batchIds: [],
    totalCents: 0,
    version: 1,
    revision: 1,
  } as PayrollCycle;
  expect(
    payrollBlockers(
      cycle,
      [],
      intakePayrollStatements(all("INTAKE_SETTLEMENT")),
    ),
  ).toHaveLength(1);
  expect(await post(s)).toMatchObject({ ok: true, postedRows: 5 });
  expect(
    await post(get<IntakeSettlement>("INTAKE_SETTLEMENT", s.id), "resume"),
  ).toMatchObject({ ok: true, complete: true, postedRows: 7 });
  expect(get<CommissionPolicy>("POLICY", "p").entries).toHaveLength(7);
  expect(
    payrollBlockers(
      cycle,
      [],
      intakePayrollStatements(all("INTAKE_SETTLEMENT")),
    ),
  ).toEqual([]);
});
it("uses the actual settlement date for payroll cutoffs", async () => {
  await save();
  await payment("LATE", 10000, "2026-10-24");
  const cycle = {
    ...suggestPayrollDates("2026-10"),
    status: "OPEN",
    batchIds: [],
    totalCents: 0,
    version: 1,
    revision: 1,
  } as PayrollCycle;
  expect(cycle.cutoff).toBe("2026-10-23");
  expect(
    payrollBlockers(
      cycle,
      [],
      intakePayrollStatements(all("INTAKE_SETTLEMENT")),
    ),
  ).toEqual([]);
});
it("voids only confirmed incorrect payments, retaining evidence and duplicate protection", async () => {
  const s = await payment();
  expect(
    await call("voidIntakeSettlement", {
      id: "inbox",
      settlementId: s.id,
      version: s.version,
      reason: "Incorrect bank record",
    }),
  ).toMatchObject({ ok: false });
  expect(
    await call("voidIntakeSettlement", {
      id: "inbox",
      settlementId: s.id,
      version: s.version,
      reason: "TEST bank record was incorrect",
      confirmed: true,
    }),
  ).toMatchObject({ ok: true });
  expect(intakePayrollStatements(all("INTAKE_SETTLEMENT"))).toEqual([]);
  expect(get<IntakeSettlement>("INTAKE_SETTLEMENT", s.id).evidence).toBe(
    "TEST bank evidence",
  );
  expect(get("SETTLEMENT", s.id)).toBeDefined();
});
it("rejects stale row edits and prevents two payments claiming the same balance", async () => {
  await save();
  expect(
    await call("saveIntakeRows", {
      id: "inbox",
      version: 1,
      rows: [row({ agencyCents: 9900 })],
      confirmed: true,
    }),
  ).toMatchObject({ ok: false });
  expect(get<IntakeRow>(intakeRowsKind("inbox"), "row1").agencyCents).toBe(
    10000,
  );
  const a = await allocate(await payment("A", 6000));
  const b = await payment("B", 6000);
  expect(
    await call("allocateIntakeSettlement", {
      id: "inbox",
      settlementId: b.id,
      version: b.version,
      confirmed: true,
      allocations: [{ rowId: "row1", amountCents: 6000 }],
    }),
  ).toMatchObject({ ok: false });
  expect(await post(a)).toMatchObject({ ok: true });
});

it("validates later reversal rows before any part of the settlement posts", async () => {
  seed("STATEMENT_INTAKE", intake({ totalCents: 49900 }));
  const rows = [
    ...Array.from({ length: 5 }, (_, i) =>
      row({ id: "r" + i, lineRef: "T" + i }),
    ),
    row({
      id: "bad",
      lineRef: "REV",
      transactionType: "REVERSAL",
      agencyCents: -100,
      originalId: "missing-receipt",
      note: "TEST reversal",
    }),
  ];
  await save(rows);
  const s = await payment("BAD-TAIL", 49900);
  expect(
    await call("allocateIntakeSettlement", {
      id: "inbox",
      settlementId: s.id,
      version: s.version,
      confirmed: true,
      allocations: rows.map((r) => ({
        rowId: r.id,
        amountCents: r.agencyCents,
      })),
    }),
  ).toMatchObject({ ok: false });
  expect(get<IntakeSettlement>("INTAKE_SETTLEMENT", s.id).status).toBe(
    "RECORDED",
  );
  expect(get<CommissionPolicy>("POLICY", "p").entries).toHaveLength(0);
});
it('validates an adjustment against the allocated settlement, not an earlier partial payment', async () => {
  seed('POLICY', appendEntry(commissionPolicy(), line({agencyCents:10000, lineRef:'ORIGINAL'}),
    {...statement(),receivedOn:'2026-10-05'}, 'original'));
  expect(await save([
    row({agencyCents:12000}),
    row({id:'adjust',lineRef:'REV-2',transactionType:'REVERSAL',agencyCents:-2000,
      originalId:'original',note:'Confirmed reversal'}),
  ])).toMatchObject({ok:true});
  const early = await payment('EARLY', 5000, '2026-10-03');
  const later = await payment('LATER', 5000, '2026-10-08');
  const allocations = [{rowId:'row1',amountCents:7000},{rowId:'adjust',amountCents:-2000}];
  const earlyInput = {id:'inbox',settlementId:early.id,version:early.version,allocations};
  const invalidDate = {ok:false, error:expect.stringMatching(/cannot precede its original receipt/)};
  expect(await call('previewIntakeSettlement',earlyInput)).toMatchObject(invalidDate);
  expect(await call('allocateIntakeSettlement',{...earlyInput,confirmed:true})).toMatchObject(invalidDate);
  expect(get<IntakeSettlement>('INTAKE_SETTLEMENT',early.id).allocations).toEqual([]);
  expect(await post(await allocate(later,allocations))).toMatchObject({ok:true,complete:true});
  expect(get<CommissionPolicy>('POLICY','p').entries).toContainEqual(
    expect.objectContaining({originalId:'original',agencyCents:-2000,receivedOn:'2026-10-08'}));
});

it("handles zero-net partial settlements without unlocking the original statement total", async () => {
  seed(
    "POLICY",
    appendEntry(
      commissionPolicy(),
      line({ agencyCents: 10000 }),
      statement(),
      "original",
    ),
  );
  seed("STATEMENT_INTAKE", intake({ totalCents: 0 }));
  await save([
    row(),
    row({
      id: "reversal",
      lineRef: "REV-1",
      transactionType: "REVERSAL",
      agencyCents: -10000,
      originalId: "original",
      note: "TEST carrier offset",
    }),
  ]);
  const s = await allocate(await payment("NET", 0, "2026-10-03", "NET_SETTLEMENT"), [
    { rowId: "row1", amountCents: 5000 },
    { rowId: "reversal", amountCents: -5000 },
  ]);
  expect(await post(s)).toMatchObject({ ok: true, complete: true });
  const parent = get<StatementIntake>("STATEMENT_INTAKE", "inbox");
  expect(parent).toMatchObject({ postedCents: 0, completedRows: 0 });
  expect(
    await call("saveStatementIntake", { ...parent, totalCents: 100 }),
  ).toMatchObject({ ok: false });
});

it("saves and recovers a private working draft without creating payroll or receipt records", async () => {
  const result = await call("saveIntakeWorkingDraft", { id:"inbox", scope:"rows", version:0, baseVersion:version(), data:{amount:"12.50"} });
  expect(result).toMatchObject({ok:true, draft:{version:1,baseVersion:1,data:{amount:"12.50"}}});
  expect(await call("getIntakeWorkingDraft",{id:"inbox",scope:"rows"})).toMatchObject({ok:true,draft:{data:{amount:"12.50"}}});
  expect(all("INTAKE_ROWS#inbox")).toHaveLength(0);
  expect(all("INTAKE_SETTLEMENT")).toHaveLength(0);
  expect(all("PAYROLL_STATE")).toHaveLength(0);
  expect(get<CommissionPolicy>("POLICY","p").entries).toHaveLength(0);
  const other = request("getIntakeWorkingDraft",{id:"inbox",scope:"rows"});
  other.identity = {...other.identity,sub:"another-owner"};
  expect(await handler(other)).toMatchObject({ok:true,draft:null});
});
it("rejects stale draft saves and changed statement versions without overwriting recovery data", async () => {
  const input = {id:"inbox",scope:"settlement",version:0,baseVersion:version(),data:{reference:"TEST"}};
  expect(await call("saveIntakeWorkingDraft",input)).toMatchObject({ok:true});
  expect(await call("saveIntakeWorkingDraft",input)).toMatchObject({ok:false});
  seed("STATEMENT_INTAKE",intake({version:2}));
  expect(await call("saveIntakeWorkingDraft",{...input,version:1})).toMatchObject({ok:false});
  expect(await call("getIntakeWorkingDraft",{id:"inbox",scope:"settlement"})).toMatchObject({draft:{baseVersion:1,data:{reference:"TEST"}}});
});
it("rejects unauthorized, unknown and oversized draft saves", async () => {
  const input={id:"inbox",scope:"rows",version:0,baseVersion:1,data:{}};
  expect(await handler(request("saveIntakeWorkingDraft",input,"ADMIN",["OWNER","ADMIN"]))).toMatchObject({ok:false});
  expect(await handler(request("getIntakeWorkingDraft",input,"ADMIN",["OWNER","ADMIN"]))).toMatchObject({ok:false});
  expect(await call("saveIntakeWorkingDraft",{...input,scope:"payroll"})).toMatchObject({ok:false});
  expect(await call("saveIntakeWorkingDraft",{...input,data:{text:"x".repeat(100_001)}})).toMatchObject({ok:false});
  expect(all("INTAKE_WORKING_DRAFT")).toHaveLength(0);
});
it("discards working values with a versioned tombstone and leaves the statement intact",async()=>{
  const input={id:"inbox",scope:"rows",version:0,baseVersion:1,data:{amount:"TEST"}};
  await call("saveIntakeWorkingDraft",input);
  expect(await call("saveIntakeWorkingDraft",{...input,version:1,data:null})).toMatchObject({ok:true,draft:{version:2,data:null}});
  expect(version()).toBe(1);
});

it("previews the validated settlement using saved rates without recording money or locking rows",async()=>{
  await save([row()]);
  const s=await payment('PREVIEW-ONLY',10000);
  const before=h.commit.mock.calls.length;
  const result=await call('previewIntakeSettlement',{id:'inbox',settlementId:s.id,version:s.version,allocations:[{rowId:'row1',amountCents:10000}]});
  expect(result).toMatchObject({ok:true,employeeCents:1600,calculations:[{producerBps:1600,amountCents:1600,reviewOnly:false}]});
  expect(h.commit).toHaveBeenCalledTimes(before);
  expect(get<IntakeSettlement>('INTAKE_SETTLEMENT',s.id).status).toBe('RECORDED');
  expect(get<CommissionPolicy>('POLICY','p').entries).toHaveLength(0);
  expect(await handler(request('previewIntakeSettlement',{id:'inbox',settlementId:s.id,version:s.version,allocations:[]},'ADMIN',['OWNER','ADMIN']))).toMatchObject({ok:false});
});
it("rejects an unbalanced financial preview without changing the recorded settlement",async()=>{
  await save([row()]);
  const s=await payment('PREVIEW-INVALID',10000);
  expect(await call('previewIntakeSettlement',{id:'inbox',settlementId:s.id,version:s.version,allocations:[{rowId:'row1',amountCents:9999}]})).toMatchObject({ok:false});
  expect(get<IntakeSettlement>('INTAKE_SETTLEMENT',s.id).allocations).toHaveLength(0);
});


const bankDeposit = (patch: Record<string,unknown> = {}) => ({payor:'TEST Unknown Payor',reference:'TEST-BANK-OCT-01',receivedOn:'2026-10-21',totalCents:10000,evidence:'TEST bank evidence',confirmed:true,...patch});
it('splits one verified receipt across statements atomically and recognizes retries',async()=>{
  seed('STATEMENT_INTAKE',intake({id:'a',totalCents:4000}));seed('STATEMENT_INTAKE',intake({id:'b',totalCents:6000}));
  const d=await recordDeposit();
  const input={id:d.id,version:d.version,requestId:'split-request',confirmed:true,allocations:[{intakeId:'a',version:1,amountCents:4000},{intakeId:'b',version:1,amountCents:6000}]};
  expect(await call('matchCommissionDeposit',input)).toMatchObject({ok:true,remainingCents:0});
  const portions=all<IntakeSettlement>('INTAKE_SETTLEMENT');
  expect(portions).toHaveLength(2);
  expect(portions.reduce((n,p)=>n+p.totalCents,0)).toBe(10000);
  for(const p of portions)expect(p).toMatchObject({bankReference:d.reference,depositId:d.id,receivedOn:d.receivedOn,evidence:d.evidence,status:'RECORDED'});
  expect(all('COMMISSION_DEPOSIT')).toHaveLength(1);
  expect(await call('matchCommissionDeposit',input)).toMatchObject({ok:true,remainingCents:0});
  expect(all('INTAKE_SETTLEMENT')).toHaveLength(2);
  expect(await call('matchCommissionDeposit',{...input,allocations:[{intakeId:'a',version:1,amountCents:3000}]})).toMatchObject({ok:false});
  expect(all('EARNING')).toHaveLength(0);
});
it('keeps only the unmatched balance in reconciliation and restores only a voided portion',async()=>{
  seed('STATEMENT_INTAKE',intake({id:'a',totalCents:4000}));seed('STATEMENT_INTAKE',intake({id:'b',totalCents:4000}));
  const d=await recordDeposit();
  expect(await call('matchCommissionDeposit',{id:d.id,version:d.version,requestId:'partial-pair',confirmed:true,allocations:[{intakeId:'a',version:1,amountCents:4000},{intakeId:'b',version:1,amountCents:4000}]})).toMatchObject({ok:true,remainingCents:2000});
  const partial=get<CommissionDeposit>('COMMISSION_DEPOSIT',d.id);
  expect(depositPayrollStatements([partial])[0].totalCents).toBe(2000);
  expect(await call('resolveUnmatchedDeposit',{id:d.id,version:partial.version,status:'VOID',reason:'wrong',confirmed:true})).toMatchObject({ok:false});
  const a=all<IntakeSettlement>('INTAKE_SETTLEMENT').find(p=>p.intakeId==='a')!;
  expect(await call('voidIntakeSettlement',{id:'a',settlementId:a.id,version:a.version,reason:'Wrong statement portion',confirmed:true})).toMatchObject({ok:true});
  expect(depositRemainingCents(get<CommissionDeposit>('COMMISSION_DEPOSIT',d.id))).toBe(6000);
  expect(all<IntakeSettlement>('INTAKE_SETTLEMENT').find(p=>p.intakeId==='b')!.status).toBe('RECORDED');
});
it.each(['stale','excess','carrier','unconfirmed'])('rejects an invalid combined match (%s) without partial writes',async kind=>{
  seed('STATEMENT_INTAKE',intake({id:'a',totalCents:6000}));seed('STATEMENT_INTAKE',intake({id:'b',totalCents:6000,carrierId:kind==='carrier'?'other':'c'}));
  const d=await recordDeposit({carrierId:'c'});
  const before=all('INTAKE_SETTLEMENT');
  expect(await call('matchCommissionDeposit',{id:d.id,version:d.version,requestId:'invalid',confirmed:kind!=='unconfirmed',allocations:[{intakeId:'a',version:1,amountCents:5000},{intakeId:'b',version:kind==='stale'?0:1,amountCents:kind==='excess'?6000:5000}]})).toMatchObject({ok:false});
  expect(all('INTAKE_SETTLEMENT')).toEqual(before);expect(get<CommissionDeposit>('COMMISSION_DEPOSIT',d.id).version).toBe(d.version);
});
async function recordDeposit(patch:Record<string,unknown>={}) {
  const r=await call('recordUnmatchedDeposit',bankDeposit(patch));
  expect(r).toMatchObject({ok:true});
  return get<CommissionDeposit>('COMMISSION_DEPOSIT',r.depositId as string);
}
it('logs a deposit without a statement, policy or employee earning and retries idempotently',async()=>{
  records.clear();
  const d=await recordDeposit();
  expect(d).toMatchObject({status:'AWAITING_REMITTANCE',receivedOn:'2026-10-21',totalCents:10000,version:1});
  const retried=await recordDeposit(); expect(retried.id).toBe(d.id);
  expect(all('COMMISSION_DEPOSIT')).toHaveLength(1);
  for(const kind of ['EARNING','POLICY','INTAKE_SETTLEMENT','BATCH'])expect(all(kind)).toHaveLength(0);
  expect((await call('intakeWorkspace')).deposits).toHaveLength(1);
});
it.each(['ADMIN','SALES','EMPLOYEE'])('rejects %s deposit writes and reads',async role=>{
  expect(await handler(request('recordUnmatchedDeposit',bankDeposit(),role))).toMatchObject({ok:false});
  expect(await handler(request('intakeWorkspace',{},role))).toMatchObject({ok:false});
  expect(h.commit).not.toHaveBeenCalled();
});
it.each([{confirmed:false},{totalCents:0},{totalCents:-1},{totalCents:1.5},{receivedOn:'2999-01-01'},{receivedOn:'2026-02-30'},{reference:''},{evidence:''},{carrierId:'missing'}])('rejects incomplete or invalid bank evidence %j',async patch=>{
  expect(await call('recordUnmatchedDeposit',bankDeposit(patch))).toMatchObject({ok:false}); expect(all('COMMISSION_DEPOSIT')).toHaveLength(0);
});
it('rejects altered reuse of a bank reference and duplicate existing receipts',async()=>{
  await recordDeposit();
  expect(await call('recordUnmatchedDeposit',bankDeposit({totalCents:5000}))).toMatchObject({ok:false});
  seed('INTAKE_SETTLEMENT',{id:'existing',version:1,reference:'Already-Saved'} as IntakeSettlement);
  expect(await call('recordUnmatchedDeposit',bankDeposit({reference:' already-saved '}))).toMatchObject({ok:false});
});
it('suggests exact balances first without choosing or approving a match',async()=>{
  const d=await recordDeposit({carrierId:undefined});
  const result=depositSuggestions(d,[intake({id:'partial',totalCents:20000}),intake({id:'exact'}),intake({id:'void',status:'VOID'}),intake({id:'small',totalCents:5000})],[]);
  expect(result.map(s=>s.intake.id)).toEqual(['exact','partial','small']);
  expect(result[0].reason).toMatch(/Carrier must be confirmed/);
  expect(depositSuggestions({...d,carrierId:'other'},[intake()],[])).toEqual([]);
  expect(depositSuggestions(d,[intake()],[{intakeId:'inbox',totalCents:10000,status:'RECORDED'} as IntakeSettlement])).toEqual([]);
  expect(get<CommissionDeposit>('COMMISSION_DEPOSIT',d.id).status).toBe('AWAITING_REMITTANCE');
});
it('carries authoritative bank evidence into a confirmed statement link exactly once',async()=>{
  seed('STATEMENT_INTAKE',intake());
  const d=await recordDeposit();
  const r=await call('recordIntakeSettlement',{id:'inbox',version:1,depositId:d.id,depositVersion:d.version,confirmed:true,receivedOn:'2026-11-01',totalCents:1,evidence:'forged',reference:'forged'});
  expect(r).toMatchObject({ok:true});
  expect(get<IntakeSettlement>('INTAKE_SETTLEMENT',r.settlementId!)).toMatchObject({depositId:d.id,receivedOn:d.receivedOn,totalCents:d.totalCents,evidence:d.evidence,reference:d.reference,status:'RECORDED',allocations:[],postedRows:[]});
  expect(get<CommissionDeposit>('COMMISSION_DEPOSIT',d.id)).toMatchObject({status:'LINKED',intakeId:'inbox',settlementId:r.settlementId});
  expect(await call('recordIntakeSettlement',{id:'inbox',version:version(),depositId:d.id,depositVersion:d.version,confirmed:true})).toMatchObject({ok:false});
  expect(all('INTAKE_SETTLEMENT')).toHaveLength(1); expect(all('EARNING')).toHaveLength(0);
});
it('requires confirmation, current versions, sufficient balance and the right carrier to link',async()=>{
  seed('CARRIER',commissionPolicy().carrierTerms); seed('STATEMENT_INTAKE',intake());
  const d=await recordDeposit({carrierId:'c'});
  for(const patch of [{confirmed:false},{depositVersion:0},{version:0}]) expect(await call('recordIntakeSettlement',{id:'inbox',version:1,depositId:d.id,depositVersion:1,confirmed:true,...patch})).toMatchObject({ok:false});
  seed('STATEMENT_INTAKE',intake({carrierId:'other'}));
  expect(await call('recordIntakeSettlement',{id:'inbox',version:1,depositId:d.id,depositVersion:1,confirmed:true})).toMatchObject({ok:false});
  seed('STATEMENT_INTAKE',intake({totalCents:9999}));
  expect(await call('recordIntakeSettlement',{id:'inbox',version:1,depositId:d.id,depositVersion:1,confirmed:true})).toMatchObject({ok:false});
  expect(all('INTAKE_SETTLEMENT')).toHaveLength(0); expect(get<CommissionDeposit>('COMMISSION_DEPOSIT',d.id).status).toBe('AWAITING_REMITTANCE');
});
it('blocks ordinary receipt entry from duplicating a saved bank deposit',async()=>{
  seed('STATEMENT_INTAKE',intake()); const d=await recordDeposit();
  expect(await call('recordIntakeSettlement',{id:'inbox',version:1,reference:d.reference,receivedOn:d.receivedOn,totalCents:d.totalCents,evidence:d.evidence,settlementType:'DEPOSIT',confirmed:true})).toMatchObject({ok:false});
  expect(all('INTAKE_SETTLEMENT')).toHaveLength(0);
});
it('guards an ordinary receipt against a bank deposit recorded during its save',async()=>{
  seed('STATEMENT_INTAKE',intake());
  const implementation=h.commit.getMockImplementation()!;
  h.commit.mockImplementationOnce(async(...args)=>{
    seed('COMMISSION_DEPOSIT',{id:hash('test-bank-oct-01'),version:1} as CommissionDeposit);
    return implementation(...args);
  });
  expect(await call('recordIntakeSettlement',{id:'inbox',version:1,...bankDeposit(),settlementType:'DEPOSIT'})).toMatchObject({ok:false});
  expect(all('INTAKE_SETTLEMENT')).toHaveLength(0);
});
it('keeps received unknown money in cutoff blockers and links the review to its deposit',async()=>{
  const d=await recordDeposit();
  const c={...suggestPayrollDates('2026-10'),version:1,status:'OPEN',revision:1,batchIds:[],totalCents:0} as PayrollCycle;
  seed('PAYROLL_CYCLE',c);
  expect(payrollBlockers(c,[],depositPayrollStatements([d])).join(' ')).toMatch(/unmatched deposit/);
  expect(payrollBlockers({...c,cutoff:'2026-10-20'},[],depositPayrollStatements([d]))).toEqual([]);
  const w=await call('payrollWorkspace'); const cycle=(w.cycles as PayrollCycle[])[0];
  expect(cycle.preview?.issues).toContainEqual(expect.objectContaining({target:{tab:'statements',depositId:d.id}}));
  seed('PAYROLL_SETTINGS',{id:'payroll',version:1,enabled:false,hrRecipient:'',reviewRecipient:''} as PayrollSettings);
  expect(await call('approvePayrollCycle',{id:c.id,version:1,confirmed:true,previewToken:cycle.preview?.token})).toMatchObject({ok:false});
});
it('requires an evidenced human resolution and preserves history without earnings',async()=>{
  const d=await recordDeposit();
  for(const patch of [{confirmed:false},{reason:''},{version:0},{status:'LINKED'}])expect(await call('resolveUnmatchedDeposit',{id:d.id,version:1,status:'NO_EMPLOYEE_COMMISSION',reason:'TEST bank reimbursement; no employee commission',confirmed:true,...patch})).toMatchObject({ok:false});
  expect(await call('resolveUnmatchedDeposit',{id:d.id,version:1,status:'NO_EMPLOYEE_COMMISSION',reason:'TEST bank reimbursement; no employee commission',confirmed:true})).toMatchObject({ok:true});
  const resolved=get<CommissionDeposit>('COMMISSION_DEPOSIT',d.id);
  expect(resolved.resolutionReason).toMatch(/reimbursement/);expect(depositPayrollStatements([resolved])).toEqual([]);expect(all('EARNING')).toEqual([]);
});
it('holds already approved payroll when a newly recorded deposit falls within its cutoff',async()=>{
  seed('PAYROLL_CYCLE',{...suggestPayrollDates('2026-10'),version:1,status:'APPROVED',revision:1,batchIds:[],totalCents:0} as PayrollCycle);
  await recordDeposit();
  expect(get<PayrollCycle>('PAYROLL_CYCLE','2026-10').reviewRequired).toMatch(/carrier receipt/);
});
it('voids the linked deposit together with an incorrect unposted receipt',async()=>{
  seed('STATEMENT_INTAKE',intake());const d=await recordDeposit();
  const r=await call('recordIntakeSettlement',{id:'inbox',version:1,depositId:d.id,depositVersion:1,confirmed:true});expect(r.ok).toBe(true);
  const s=get<IntakeSettlement>('INTAKE_SETTLEMENT',r.settlementId!);
  expect(await call('voidIntakeSettlement',{id:'inbox',version:s.version,settlementId:s.id,confirmed:true,reason:'TEST wrong bank entry'})).toMatchObject({ok:true});
  expect(get<CommissionDeposit>('COMMISSION_DEPOSIT',d.id)).toMatchObject({status:'VOID',resolutionReason:'TEST wrong bank entry'});
  expect(get<IntakeSettlement>('INTAKE_SETTLEMENT',s.id).status).toBe('VOID');
});

it('holds approved payroll atomically for direct receipts inside its cutoff, but not later receipts',async()=>{
  seed('STATEMENT_INTAKE',intake());
  const c={...suggestPayrollDates('2026-10'),cutoff:'2026-10-10',version:1,status:'APPROVED',revision:1,batchIds:[],totalCents:0} as PayrollCycle;
  seed('PAYROLL_CYCLE',c);
  await payment('LATER',100,'2026-10-11');
  expect(get<PayrollCycle>('PAYROLL_CYCLE',c.id).reviewRequired).toBeUndefined();
  await payment('LATE-RECEIPT',100,'2026-10-03');
  expect(get<PayrollCycle>('PAYROLL_CYCLE',c.id).reviewRequired).toMatch(/carrier receipt/);
  const changes=h.commit.mock.calls.at(-1)![0];
  expect(changes.map((c:{kind:string})=>c.kind)).toEqual(expect.arrayContaining(['INTAKE_SETTLEMENT','STATEMENT_INTAKE','PAYROLL_STATE','PAYROLL_CYCLE']));
  expect(changes.find((c:{kind:string})=>c.kind==='PAYROLL_CYCLE').previous).toMatchObject({version:1});
});
it('puts a linked bank deposit and the affected payroll hold in the same receipt transaction',async()=>{
  seed('STATEMENT_INTAKE',intake());const d=await recordDeposit();
  seed('PAYROLL_CYCLE',{...suggestPayrollDates('2026-10'),version:1,status:'APPROVED',revision:1,batchIds:[],totalCents:0} as PayrollCycle);
  expect(await call('recordIntakeSettlement',{id:'inbox',version:1,depositId:d.id,depositVersion:1,confirmed:true})).toMatchObject({ok:true});
  expect(h.commit.mock.calls.at(-1)![0].map((c:{kind:string})=>c.kind)).toEqual(expect.arrayContaining(['COMMISSION_DEPOSIT','INTAKE_SETTLEMENT','PAYROLL_CYCLE']));
});
it('posts an ordinary receipt without querying unrelated earnings history',async()=>{
  seed('STATEMENT_INTAKE',intake());await save();const s=await allocate(await payment());
  const list=h.list.getMockImplementation()!;
  h.list.mockImplementation(async (...args)=>{if(args[0]==='EARNING')throw new Error('History exceeds 5000 rows');return list(...args);});
  expect(await post(s)).toMatchObject({ok:true,complete:true});
  expect(get<CommissionPolicy>('POLICY','p').entries).toHaveLength(1);
});

it('retries safely if payroll is approved during receipt discovery without saving a partial settlement',async()=>{
  seed('STATEMENT_INTAKE',intake());
  const list=h.approvedCycles.getMockImplementation()!;
  h.approvedCycles.mockImplementation(async (...args)=>{
    const result=await list(...args);
    records.set('PAYROLL_STATE:reconciliation',{id:'reconciliation',version:1});
    seed('PAYROLL_CYCLE',{...suggestPayrollDates('2026-10'),version:1,status:'APPROVED',revision:1,batchIds:[],totalCents:0} as PayrollCycle);
    return result;
  });
  expect(await call('recordIntakeSettlement',{id:'inbox',version:1,reference:'RACE',totalCents:100,receivedOn:'2026-10-03',settlementType:'DEPOSIT',evidence:'TEST bank evidence',confirmed:true})).toMatchObject({ok:false});
  expect(all('INTAKE_SETTLEMENT')).toEqual([]);expect(version()).toBe(1);
});


it('rejects an old financial preview after terms change, then accepts a fresh human confirmation', async () => {
  await save(); const s=await payment(); const allocations=[{rowId:'row1',amountCents:10000}];
  const input={id:'inbox',settlementId:s.id,version:s.version,allocations};
  const preview=await call('previewIntakeSettlement',input);
  seed('POLICY',{...get<CommissionPolicy>('POLICY','p'),version:2,producerBps:2000});
  expect(await call('allocateIntakeSettlement',{...input,confirmed:true,previewToken:preview.token})).toMatchObject({ok:false,error:expect.stringMatching(/changed/)});
  expect(get<IntakeSettlement>('INTAKE_SETTLEMENT',s.id).status).toBe('RECORDED');
  const approved=await allocate(s);expect(await post(approved)).toMatchObject({ok:true});
  expect(get<CommissionPolicy>('POLICY','p').entries[0].producerCents).toBe(2000);
});
it('rejects changed terms after allocation and lets the Owner review and resume remaining rows only', async () => {
  seed('STATEMENT_INTAKE',intake({totalCents:70000}));
  const rows=Array.from({length:7},(_,i)=>row({id:'row'+i,lineRef:'PART-'+i}));await save(rows);
  const allocations=rows.map(r=>({rowId:r.id,amountCents:10000}));
  const approved=await allocate(await payment('PARTIAL',70000),allocations);
  expect(await post(approved)).toMatchObject({ok:true,complete:false});
  const interrupted=get<IntakeSettlement>('INTAKE_SETTLEMENT',approved.id);
  const p=get<CommissionPolicy>('POLICY','p');seed('POLICY',{...p,version:p.version+1,producerBps:2000});
  expect(await post(interrupted,'resume')).toMatchObject({ok:false,error:expect.stringMatching(/changed after review/)});
  expect(get<CommissionPolicy>('POLICY','p').entries).toHaveLength(5);
  const reviewed=await allocate(interrupted,allocations);
  expect(reviewedCalculations(reviewed)).toHaveLength(2);
  expect(await post(reviewed,'resume')).toMatchObject({ok:true,complete:true});
  expect(get<CommissionPolicy>('POLICY','p').entries).toHaveLength(7);
});
it('cannot post a legacy allocation without reviewing its employee calculations', async () => {
  await save();const s=await allocate(await payment());
  seed('INTAKE_SETTLEMENT',{...s,review:undefined});
  expect(await post(s)).toMatchObject({ok:false,error:expect.stringMatching(/Review the remaining employee calculations/)});
  expect(get<CommissionPolicy>('POLICY','p').entries).toHaveLength(0);
});
it('current work and payroll do not read 5001 archived settlements, while history remains paged', async () => {
  for(let i=0;i<5001;i++) {
    seed('STATEMENT_INTAKE',intake({id:'old'+String(i).padStart(5,'0'),status:'VOID'}));
    seed('INTAKE_SETTLEMENT',{id:'old'+i,version:1,intakeId:'old'+i,reference:'OLD-'+i,status:'POSTED',statementIds:[],postedRows:[],allocations:[]} as unknown as IntakeSettlement);
  }
  const list=h.list.getMockImplementation()!;
  h.list.mockImplementation((kind,...args)=>{if(['INTAKE_SETTLEMENT','STATEMENT_INTAKE'].includes(kind))throw new Error('Agency history must not be loaded');return list(kind,...args);});
  expect(await save()).toMatchObject({ok:true});
  expect(await call('getStatementIntake',{id:'inbox'})).toMatchObject({ok:true,settlements:[]});
  const s=await allocate(await payment());expect(await post(s)).toMatchObject({ok:true});
  expect(await call('intakeWorkspace')).toMatchObject({ok:true});
  expect(await call('payrollWorkspace')).toMatchObject({ok:true});
  const first=await call('intakeWorkspace',{history:true});expect(first.historyCursor).toBeDefined();
  const second=await call('intakeWorkspace',{history:true,cursor:first.historyCursor});
  expect((second.intakes as StatementIntake[]).map(s=>s.id)).not.toEqual((first.intakes as StatementIntake[]).map(s=>s.id));
});
it('fails closed for unindexed legacy statements instead of hiding pending receipts', async () => {
  records.delete('INDEX_STATE:'+STATEMENT_INDEX_STATE);
  expect(await call('intakeWorkspace')).toMatchObject({ok:false,error:expect.stringMatching(/lookup upgrade/)});
  expect(await call('payrollWorkspace')).toMatchObject({ok:false,error:expect.stringMatching(/lookup upgrade/)});
});

it('checks the policy version in the posting transaction when another Owner changes it after calculation',async()=>{
 await save();const approved=await allocate(await payment());
 const commit=h.commit.getMockImplementation()!;
 h.commit.mockImplementationOnce(async(...args)=>{const policy=get<CommissionPolicy>('POLICY','p');seed('POLICY',{...policy,version:policy.version+1,producerBps:2000});return commit(...args);});
 expect(await post(approved)).toMatchObject({ok:false});
 expect(get<CommissionPolicy>('POLICY','p').entries).toHaveLength(0);expect(all('EARNING')).toHaveLength(0);
 expect(get<IntakeSettlement>('INTAKE_SETTLEMENT',approved.id).postedRows).toHaveLength(0);
});
it('compares actual calculated earnings with the retained approval before committing',async()=>{
 await save();const approved=await allocate(await payment());
 const ref=approved.review!.records[0],snapshot=get<{id:string;rows:{rowId:string;calculations:any[]}[]}>('INTAKE_REVIEW',ref.id);
 snapshot.rows[0].calculations[0].amountCents++;
 seed('INTAKE_REVIEW',snapshot);ref.hash=reviewRecordHash(snapshot.rows);seed('INTAKE_SETTLEMENT',approved);
 expect(await post(approved)).toMatchObject({ok:false,error:expect.stringMatching(/calculations changed after review/)});
 expect(get<CommissionPolicy>('POLICY','p').entries).toHaveLength(0);
});
it('resumes when DynamoDB returns approval maps in a different property order',async()=>{
 await save();const approved=await allocate(await payment());
 const reverse=(v:object)=>Object.fromEntries(Object.entries(v).reverse());
 seed('INTAKE_SETTLEMENT',{...approved,allocations:approved.allocations.map(a=>reverse(a))});
 const rereviewed=await allocate(get<IntakeSettlement>('INTAKE_SETTLEMENT',approved.id));
 for(const ref of rereviewed.review!.records){const snapshot=get<{id:string;rows:{calculations:any[]}[]}>('INTAKE_REVIEW',ref.id);snapshot.rows.forEach(r=>r.calculations=r.calculations.map(c=>reverse(c)));seed('INTAKE_REVIEW',snapshot);}
 expect(await post(rereviewed)).toMatchObject({ok:true,complete:true});
});
it('requires a fresh preview for a newly approved employee split and posts exactly the reviewed shares',async()=>{
 await save();const receipt=await payment();const allocations=[{rowId:'row1',amountCents:10000}];
 const input={id:'inbox',settlementId:receipt.id,version:receipt.version,allocations};
 const prior=await call('previewIntakeSettlement',input);
 const policy=get<CommissionPolicy>('POLICY','p');
 seed('POLICY',{...policy,version:policy.version+1,allocations:[{id:'split',from:'2026-01-01',method:'INDIVIDUAL_PLAN_RATE' as const,houseBps:0,agreement:'Reviewed agreement',approvedBy:'other-owner',approvedAt:'2026-10-03T12:00:00Z',participants:[{producerId:policy.producerId,producerName:policy.producerName,shareBps:5000,producerBps:1600,planVersion:1,agreement:'A',eligible:true},{producerId:'second',producerName:'Second employee',shareBps:5000,producerBps:1000,planVersion:1,agreement:'B',eligible:true}]}]});
 expect(await call('allocateIntakeSettlement',{...input,previewToken:prior.token,confirmed:true})).toMatchObject({ok:false});
 const fresh=await allocate(receipt);expect(reviewedCalculations(fresh).map(c=>c.amountCents).sort()).toEqual([500,800]);
 expect(await post(fresh)).toMatchObject({ok:true});
 expect(all<{amountCents:number}>('EARNING').map(e=>e.amountCents).sort()).toEqual([500,800]);
});

it('batch-loads 1000 active inbox statements without per-statement histories',async()=>{
 for(let i=0;i<1000;i++)seed('STATEMENT_INTAKE',intake({id:'active-'+i}));
 h.get.mockClear();h.list.mockClear();h.getMany.mockClear();
 const result=await call('intakeWorkspace');expect(result.ok).toBe(true);expect((result.intakes as unknown[]).length).toBe(1001);
 expect(h.get.mock.calls.filter(([kind])=>kind==='INDEX_STATE')).toHaveLength(1);
 expect(h.list.mock.calls.some(([kind])=>kind.startsWith('INTAKE_SETTLEMENTS#'))).toBe(false);
 expect(h.list.mock.calls.length).toBeLessThanOrEqual(4);expect(h.getMany.mock.calls.length).toBeLessThanOrEqual(3);
});
it('carries receipt totals into deposit suggestions during partial posting without double-counting',async()=>{
 seed('STATEMENT_INTAKE',intake({totalCents:70000}));const rows=Array.from({length:7},(_,i)=>row({id:'r'+i,lineRef:'S'+i}));await save(rows);
 const s=await allocate(await payment('PARTS',70000),rows.map(r=>({rowId:r.id,amountCents:10000})));await post(s);
 const inbox=await call('intakeWorkspace');expect(inbox.receiptTotals).toEqual({inbox:70000});expect(inbox.settlements).toHaveLength(1);
 await post(get<IntakeSettlement>('INTAKE_SETTLEMENT',s.id),'rest');
 const history=await call('intakeWorkspace',{history:true});expect(history.receiptTotals).toEqual({inbox:70000});expect(history.settlements).toEqual([]);
});

function approvedCarrierCycle(id: string, overrides: Partial<PayrollCycle> = {}) {
  const cycle: PayrollCycle = { ...suggestPayrollDates('2026-10'), id, version: 1, revision: 1,
    status: 'APPROVED', batchIds: [], totalCents: 0, ...overrides };
  seed('PAYROLL_CYCLE', cycle);
  return cycle;
}

function manualCarrierDraft(pending = false) {
  return { ...statement(), version: 0, reference: 'MANUAL-REMITTANCE', receivedOn: '2026-10-03',
    source: 'statements/12345678-1234-1234-1234-123456789abc',
    lines: [line({ lineRef: 'MANUAL-1', reviewStatus: pending ? 'PENDING' : 'ELIGIBLE', eligible: !pending })] };
}

it('holds unpaid approvals when an in-cutoff manual statement first arrives, including pending eligibility', async () => {
  approvedCarrierCycle('unpaid');
  approvedCarrierCycle('earlier', { cutoff: '2026-10-02' });
  approvedCarrierCycle('part-paid', { batchIds: ['partial'] });
  seed('BATCH', {id: 'partial', status: 'APPROVED', totalCents: 20000, paidCents: 5000, version: 1});
  const saved = await call('saveStatement', manualCarrierDraft(true));
  expect(saved, JSON.stringify(saved)).toMatchObject({ok: true});
  expect(get<PayrollCycle>('PAYROLL_CYCLE', 'unpaid').reviewRequired).toMatch(/carrier receipt/);
  expect(get<PayrollCycle>('PAYROLL_CYCLE', 'earlier').reviewRequired).toBeUndefined();
  expect(get<PayrollCycle>('PAYROLL_CYCLE', 'part-paid').reviewRequired).toBeUndefined();
  expect(get<CommissionPolicy>('POLICY', 'p').entries).toHaveLength(0);
  expect(h.commit.mock.calls.at(-1)![0].map((change: {kind:string}) => change.kind))
    .toEqual(expect.arrayContaining(['STATEMENT', 'PAYROLL_CYCLE', 'PAYROLL_STATE']));
});

it.each(['manual', 'guided'])('holds an intervening approval atomically at %s posting and replays without duplicate earnings', async mode => {
  let submit: () => Promise<{ ok: boolean }>;
  if (mode === 'manual') {
    const saved = await call('saveStatement', manualCarrierDraft());
    expect(saved, JSON.stringify(saved)).toMatchObject({ok: true});
    const draft = [...records.entries()].find(([key]) => key.startsWith('STATEMENT:'))![1] as {id:string;version:number};
    submit = () => call('postStatement', {id: draft.id, version: draft.version, confirmed: true});
  } else {
    await save();
    const reviewed = await allocate(await payment());
    submit = () => post(reviewed);
  }
  approvedCarrierCycle('affected');
  approvedCarrierCycle('unrelated', {producerIds: ['somebody-else']});
  approvedCarrierCycle('part-paid', {batchIds: ['partial']});
  seed('BATCH', {id: 'partial', status: 'APPROVED', totalCents: 10000, paidCents: 500, version: 1});
  const currentList = h.approvedCycles.getMockImplementation()!;
  let simulateApproval = true;
  h.approvedCycles.mockImplementation(async (...args) => {
    const rows = await currentList(...args);
    if (simulateApproval) {
      simulateApproval = false;
      const key = 'PAYROLL_STATE:reconciliation';
      const revision = (records.get(key) as {version:number}).version;
      records.set(key, {id: 'reconciliation', version: revision + 1});
    }
    return rows;
  });
  expect((await submit()).ok).toBe(false);
  expect(get<CommissionPolicy>('POLICY', 'p').entries).toHaveLength(0);
  expect(get<PayrollCycle>('PAYROLL_CYCLE', 'affected').reviewRequired).toBeUndefined();
  const posted = await submit();
  expect(posted, JSON.stringify(posted)).toMatchObject({ok: true});
  expect(get<CommissionPolicy>('POLICY', 'p').entries).toHaveLength(1);
  expect(get<PayrollCycle>('PAYROLL_CYCLE', 'affected').reviewRequired).toMatch(/carrier (commission|receipt)/i);
  expect(get<PayrollCycle>('PAYROLL_CYCLE', 'unrelated').reviewRequired).toBeUndefined();
  expect(get<PayrollCycle>('PAYROLL_CYCLE', 'part-paid').reviewRequired).toBeUndefined();
  const writes = h.commit.mock.calls.at(-1)![0] as {kind:string}[];
  for (const kind of ['PAYROLL_STATE', 'PAYROLL_CYCLE', 'POLICY', 'STATEMENT']) expect(writes.filter(w => w.kind === kind)).toHaveLength(1);
  const count = h.commit.mock.calls.length;
  expect(await submit()).toMatchObject({ok: true});
  expect(h.commit).toHaveBeenCalledTimes(count);
});

it('requires explicit confirmation to exclude or restore a pending source row', async () => {
  const pending = row({reviewStatus:'PENDING',policyId:'',policyNumber:'',lineRef:'',summaryLabel:'TOTAL COMMISSION'});
  expect(await save([pending])).toMatchObject({ok:true});
  const excluded = {...get<IntakeRow>(intakeRowsKind('inbox'),'row1'),deleted:true,note:'Confirmed source summary'};
  expect(await call('saveIntakeRows',{id:'inbox',version:version(),rows:[excluded]})).toMatchObject({ok:false});
  expect(get<StatementIntake>('STATEMENT_INTAKE','inbox').rowTotalCents).toBe(10000);
  expect(await save([excluded])).toMatchObject({ok:true});
  expect(get<StatementIntake>('STATEMENT_INTAKE','inbox')).toMatchObject({rowTotalCents:0,rowCount:0});
  const restored = {...get<IntakeRow>(intakeRowsKind('inbox'),'row1'),deleted:false};
  expect(await call('saveIntakeRows',{id:'inbox',version:version(),rows:[restored]})).toMatchObject({ok:false});
  expect(await save([restored])).toMatchObject({ok:true});
  expect(get<StatementIntake>('STATEMENT_INTAKE','inbox')).toMatchObject({rowTotalCents:10000,rowCount:1});
});

it.each([false,true])('preserves a resolved noncommissionable remainder when a portion is voided (legacy=%s)',async legacy=>{
  seed('STATEMENT_INTAKE',intake({id:'a',totalCents:60000}));seed('STATEMENT_INTAKE',intake({id:'b',totalCents:100000}));
  const d=await recordDeposit({totalCents:100000});
  expect(await call('matchCommissionDeposit',{id:d.id,version:d.version,requestId:'excluded-partial',confirmed:true,allocations:[{intakeId:'a',version:1,amountCents:60000}]})).toMatchObject({ok:true,remainingCents:40000});
  const partial=get<CommissionDeposit>('COMMISSION_DEPOSIT',d.id);
  expect(await call('resolveUnmatchedDeposit',{id:d.id,version:partial.version,status:'NO_EMPLOYEE_COMMISSION',reason:'Verified $400 reimbursement',confirmed:true})).toMatchObject({ok:true});
  const resolved=get<CommissionDeposit>('COMMISSION_DEPOSIT',d.id);
  expect(depositRemainingCents(resolved)).toBe(0);
  expect(resolved.excludedCents).toBe(40000);
  if(legacy){delete resolved.excludedCents;delete resolved.exclusions;seed('COMMISSION_DEPOSIT',resolved);}
  const a=all<IntakeSettlement>('INTAKE_SETTLEMENT').find(p=>p.intakeId==='a')!;
  expect(await call('voidIntakeSettlement',{id:'a',settlementId:a.id,version:a.version,reason:'Wrong statement portion',confirmed:true})).toMatchObject({ok:true});
  const corrected=get<CommissionDeposit>('COMMISSION_DEPOSIT',d.id);
  expect(corrected).toMatchObject({status:'AWAITING_REMITTANCE',excludedCents:40000,resolutionReason:'Verified $400 reimbursement'});
  expect(depositRemainingCents(corrected)).toBe(60000);
  expect(depositPayrollStatements([corrected])[0].totalCents).toBe(60000);
  const input={id:d.id,version:corrected.version,requestId:'corrected-portion',confirmed:true};
  expect(await call('matchCommissionDeposit',{...input,allocations:[{intakeId:'b',version:1,amountCents:60001}]})).toMatchObject({ok:false});
  expect(await call('matchCommissionDeposit',{...input,allocations:[{intakeId:'b',version:1,amountCents:60000}]})).toMatchObject({ok:true,remainingCents:0});
  const b=all<IntakeSettlement>('INTAKE_SETTLEMENT').find(p=>p.intakeId==='b')!;
  expect(await call('voidIntakeSettlement',{id:'b',settlementId:b.id,version:b.version,reason:'Remittance corrected again',confirmed:true})).toMatchObject({ok:true});
  expect(depositRemainingCents(get<CommissionDeposit>('COMMISSION_DEPOSIT',d.id))).toBe(60000);
  expect(all('EARNING')).toEqual([]);
});

it('checks earlier transaction claims before reviewed rows are saved, leaving a draft possible',async()=>{
  seed('INTAKE_TRANSACTION',{id:hash('c|tx-1'),intakeId:'earlier',rowId:'other'});
  const initial=version();
  expect(await save()).toMatchObject({ok:false});
  expect(version()).toBe(initial);
  expect(await save([row({reviewStatus:'PENDING'})])).toMatchObject({ok:true});
});
it('rejects a policy number assigned to another account even when a note is present',async()=>{
  seed('POLICY',{...commissionPolicy(),id:'other',accountId:'other-account',policyNumber:'POL-2'});
  const initial=version();
  expect(await save([row({policyNumber:'POL-2',note:'General exception'})])).toMatchObject({ok:false});
  expect(version()).toBe(initial);
});

it('requires a separate number explanation and explicit eligibility for owner-written corrections',async()=>{
  const note='Owner-written business. No employee commission.';
  expect(await save([row({reviewStatus:'INELIGIBLE',policyNumber:'MISMATCH',note})])).toMatchObject({ok:false});
  expect(await save([row({reviewStatus:'ELIGIBLE',note})])).toMatchObject({ok:false});
  expect(await save([row({reviewStatus:'INELIGIBLE',note})])).toMatchObject({ok:true});
});

it('recognizes GNY totals without excluding a real policy or a non-date reference',()=>{
  const mapping={policy:0,reference:1,amount:2,effective:-1,transaction:-1};
  expect(statementSummaryLabel(['AGENT TOTALS','11/30/26','100'],mapping)).toBe('AGENT TOTALS');
  expect(statementSummaryLabel(['REPORT TOTALS','','100'],mapping)).toBe('REPORT TOTALS');
  expect(statementSummaryLabel(['AGENT TOTALS','TX-120','100'],mapping)).toBeUndefined();
  expect(statementSummaryLabel(['POL-1','REPORT TOTALS','100'],mapping)).toBeUndefined();
});
it('stores the canonical reason and reviewer, validates custom text and keeps original source values',async()=>{
  expect(await save([row({reviewStatus:'PENDING',raw:['Original','TX-1'],sourceRow:5})])).toMatchObject({ok:true});
  const pending=get<IntakeRow>(intakeRowsKind('inbox'),'row1');
  const excluded={...pending,deleted:true,note:'Existing source review',raw:['edited'],sourceRow:42};
  expect(await save([{...excluded,exclusion:{code:'other',label:'Other',custom:'  '}}])).toMatchObject({ok:false});
  expect(await save([{...excluded,exclusion:{code:'unknown' as never,label:'Other'}}])).toMatchObject({ok:false});
  expect(await save([{...excluded,exclusion:{code:'total',label:'incorrect supplied label'}}])).toMatchObject({ok:true});
  const stored=get<IntakeRow>(intakeRowsKind('inbox'),'row1');
  expect(stored).toMatchObject({exclusion:{code:'total',label:'Total or subtotal'},reviewedBy:expect.any(String),
    reviewedAt:expect.any(String),note:'Existing source review',raw:['Original','TX-1'],sourceRow:5,deleted:true});
  expect(await save([{...stored,deleted:false}])).toMatchObject({ok:true});
  expect(get<IntakeRow>(intakeRowsKind('inbox'),'row1').exclusion).toBeUndefined();
});

it.each([{transactionId:'TX-1'},{invoice:'99001',invoiceLine:'99001 / POL-1'}])('retains the original carrier transaction across drafts and rejects a renamed duplicate %j',async sourceDetails=>{
  const reference=sourceDetails.transactionId||sourceDetails.invoiceLine!;
  seed('INTAKE_TRANSACTION',{id:hash('c|'+reference.toLowerCase()),intakeId:'earlier',rowId:'other'});
  expect(await save([row({lineRef:'edited',reviewStatus:'PENDING',sourceDetails})])).toMatchObject({ok:true});
  const stored=get<IntakeRow>('INTAKE_ROWS#inbox','row1');
  expect(stored.sourceDetails).toEqual(sourceDetails);
  expect(await save([{...stored,sourceDetails:undefined,reviewStatus:'ELIGIBLE',lineRef:'different'}])).toMatchObject({ok:false});
  expect(all('EARNING')).toHaveLength(0);
});
it('checks the carrier ID again at posting if another transaction arrives during review',async()=>{
  expect(await save([row({lineRef:'corrected',sourceDetails:{transactionId:'TX-1'}})])).toMatchObject({ok:true});
  const settlement=await allocate(await payment());
  seed('CARRIER_TRANSACTION',{id:hash('c|tx-1')});
  expect(await post(settlement)).toMatchObject({ok:false});
  expect(all('EARNING')).toHaveLength(0);
});
it('claims both the original ID and the corrected reference on successful posting',async()=>{
  expect(await save([row({lineRef:'corrected',sourceDetails:{transactionId:'TX-1'}})])).toMatchObject({ok:true});
  expect(await post(await allocate(await payment()))).toMatchObject({ok:true});
  for(const reference of ['corrected','tx-1']) expect(get('INTAKE_TRANSACTION',hash('c|'+reference))).toMatchObject({rowId:'row1',intakeId:'inbox'});
  expect(get<CommissionPolicy>('POLICY','p').entries).toHaveLength(1);
  expect(all('INTAKE_TRANSACTION')).toHaveLength(2);
});

const correctionInput=(receipt:IntakeSettlement)=>({
  id:'inbox',version:version(),settlementId:receipt.id,settlementVersion:receipt.version,reference:receipt.reference,
  receivedOn:'2026-10-26',totalCents:8500,settlementType:'DEPOSIT',evidence:'Reviewed bank receipt',
  reason:'Bank confirmed the actual amount and posting date',confirmed:true,
});
it('corrects a direct unposted receipt with one transaction, preserving evidence and moving it past cutoff',async()=>{
  await save();
  const original=await payment();
  const input=correctionInput(original);
  const priorCalls=h.commit.mock.calls.length;
  expect(await call('correctIntakeSettlement',input)).toMatchObject({ok:true,settlementId:original.id});
  expect(h.commit).toHaveBeenCalledTimes(priorCalls+1);
  const corrected=get<IntakeSettlement>('INTAKE_SETTLEMENT',original.id);
  expect(corrected).toMatchObject({reference:original.reference,receivedOn:input.receivedOn,totalCents:8500,
    createdAt:original.createdAt,createdBy:original.createdBy,status:'RECORDED',
    correction:{by:'producer',reason:input.reason,previous:{receivedOn:original.receivedOn,totalCents:10000,evidence:original.evidence}}});
  expect(get<{amount:number}>('SETTLEMENT',original.id).amount).toBe(8500);
  expect(all('INTAKE_SETTLEMENT')).toHaveLength(1);
  expect(all('BATCH')).toHaveLength(0);
  expect(await call('correctIntakeSettlement',input)).toMatchObject({ok:false});
  expect(await paymentAttempt(original.reference)).toMatchObject({ok:false});
});
function paymentAttempt(reference:string){
  return call('recordIntakeSettlement',{id:'inbox',version:version(),reference,totalCents:10000,receivedOn:'2026-10-03',
    settlementType:'DEPOSIT',evidence:'Bank receipt',confirmed:true});
}
it('replaces a mistaken reference once and keeps both reference numbers reserved',async()=>{
  const original=await payment();
  const result=await call('correctIntakeSettlement',{...correctionInput(original),reference:'FIXED'});
  expect(result.ok).toBe(true);
  expect(get<IntakeSettlement>('INTAKE_SETTLEMENT',original.id).status).toBe('VOID');
  expect(all<IntakeSettlement>('INTAKE_SETTLEMENT').filter(r=>r.status!=='VOID')).toHaveLength(1);
  expect(get<IntakeSettlement>('INTAKE_SETTLEMENT',result.settlementId!).correction?.previous.id).toBe(original.id);
  for(const ref of ['FIXED',original.reference]) expect(await paymentAttempt(ref)).toMatchObject({ok:false});
});
it('rejects stale, unsupported, unverified, duplicate and allocated payment corrections without changing either receipt',async()=>{
  await save();
  const original=await payment(), other=await payment('BANK-2');
  const input=correctionInput(original);
  for(const patch of [{settlementVersion:0},{version:0},{reason:''},{confirmed:false},{reference:other.reference},
      {receivedOn:'2099-12-01'},{totalCents:0},{settlementId:'other'},{depositId:'another'}])
    expect(await call('correctIntakeSettlement',{...input,...patch})).toMatchObject({ok:false});
  expect(get<IntakeSettlement>('INTAKE_SETTLEMENT',original.id)).toEqual(original);
  expect(get<IntakeSettlement>('INTAKE_SETTLEMENT',other.id)).toEqual(other);
  for(const patch of [{status:'POSTED'},{postedRows:['row1']},{allocations:[{rowId:'row1',amountCents:10000}]},
    {status:'VOID'},{depositId:'linked'},{bankReference:'split'},{status:'POSTING'}]) {
    seed('INTAKE_SETTLEMENT',{...original,...patch});
    expect(await call('correctIntakeSettlement',input)).toMatchObject({ok:false});
  }
});

it('keeps bank follow-up separate from earnings and clears it only when a receipt is recorded or the user clears it',async()=>{
  const flag=(pending:boolean)=>call('setIntakeBankPending',{id:'inbox',version:version(),pending});
  await save();
  expect(await flag(true)).toMatchObject({ok:true});
  expect(get<StatementIntake>('STATEMENT_INTAKE','inbox').pendingBankActivity?.by).toBe('producer');
  expect(all('INTAKE_SETTLEMENT')).toHaveLength(0);
  expect(all('SETTLEMENT')).toHaveLength(0);
  expect(all('BATCH')).toHaveLength(0);
  expect(await flag(false)).toMatchObject({ok:true});
  expect(get<StatementIntake>('STATEMENT_INTAKE','inbox').pendingBankActivity).toBeUndefined();
  await flag(true);
  await payment();
  expect(get<StatementIntake>('STATEMENT_INTAKE','inbox').pendingBankActivity).toBeUndefined();
  expect(await flag(true)).toMatchObject({ok:false});
  expect(all('INTAKE_SETTLEMENT')).toHaveLength(1);
});

it('prevents exclusion of a posted row even if the historical allocation is unavailable',async()=>{
  await save();
  const saved=get<IntakeRow>(intakeRowsKind('inbox'),'row1');
  seed(intakeRowsKind('inbox'),{...saved,postedCents:10000});
  const result=await call('saveIntakeRows',{id:'inbox',version:version(),confirmed:true,
    rows:[{...saved,deleted:true,exclusion:{code:'total',label:'Total or subtotal'}}]});
  expect(result).toMatchObject({ok:false});
  expect(get<IntakeRow>(intakeRowsKind('inbox'),'row1').deleted).toBeUndefined();
});

it('keeps old layouts alongside new ones and never overwrites a stale saved mapping',async()=>{
  const first={id:'c',version:2,carrierId:'c',headers:['Policy','ID','Amount'],mapping:{policy:0,reference:1,amount:2,effective:-1,transaction:-1}};
  seed('CARRIER_IMPORT_TEMPLATE',first);
  const second={...first,headers:['Policy','Transaction ID','Commission'],version:0};
  expect(await call('saveCarrierImportTemplate',second)).toMatchObject({ok:true});
  expect(await call('saveCarrierImportTemplate',second)).toMatchObject({ok:false});
  expect(await call('saveCarrierImportTemplate',first)).toMatchObject({ok:true});
  expect(all('CARRIER_IMPORT_TEMPLATE')).toHaveLength(2);
  expect(get('CARRIER_IMPORT_TEMPLATE','c')).toMatchObject({headers:first.headers,version:3});
});
it('versions saved carrier descriptions and rejects generic or stale updates',async()=>{
  const input={carrierId:'c',version:0,names:['GNY','Empire Ins']};
  expect(await call('saveCarrierAliases',{...input,names:['ACH']})).toMatchObject({ok:false});
  expect(await call('saveCarrierAliases',input)).toMatchObject({ok:true});
  expect(await call('saveCarrierAliases',{...input,names:[]})).toMatchObject({ok:false});
  expect(get('CARRIER_ALIASES','c')).toMatchObject({version:1,names:input.names});
});
it('preserves printed metadata without creating a payment and clears pending bank activity on an actual saved match',async()=>{
  const update={...intake(),statementPeriod:'September 2026',statementDate:'2026-09-30'};
  expect(await call('saveStatementIntake',update)).toMatchObject({ok:true});
  expect(get('STATEMENT_INTAKE','inbox')).toMatchObject({statementPeriod:update.statementPeriod,statementDate:update.statementDate,documentReceivedOn:'2026-10-02'});
  expect(all('INTAKE_SETTLEMENT')).toHaveLength(0);
  expect(await call('setIntakeBankPending',{id:'inbox',version:version(),pending:true})).toMatchObject({ok:true});
  const deposit=await recordDeposit();
  expect(await call('matchCommissionDeposit',{id:deposit.id,version:deposit.version,requestId:'new-match',confirmed:true,
    allocations:[{intakeId:'inbox',version:version(),amountCents:10000}]})).toMatchObject({ok:true});
  expect(get<StatementIntake>('STATEMENT_INTAKE','inbox').pendingBankActivity).toBeUndefined();
  expect(all('EARNING')).toHaveLength(0);
});

it('rejects a consolidated confirmation when the displayed rate or designation is stale',async()=>{
  const input={id:'inbox',version:version(),rows:[row()],confirmed:true,extractionReviewed:true};
  expect(await call('saveIntakeRows',{...input,reviewVersions:{p:0}})).toMatchObject({ok:false,error:expect.stringMatching(/terms changed/)});
  expect(version()).toBe(1);
  expect(await call('saveIntakeRows',{...input,reviewVersions:{p:1}})).toMatchObject({ok:true});
});
