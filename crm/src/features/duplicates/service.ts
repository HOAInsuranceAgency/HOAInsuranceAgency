import { communicationRequest } from '../../lib/communications';
import {
  attributes,
  blank,
  keys,
  type Account,
  type Call,
  type Check,
  type Request,
  type Result,
} from './model';

export const changedEvent = 'staging-duplicate-change';
export const call: Call = async <T>(req: Request) => {
  const { result } = await communicationRequest<{ result: T }>('duplicateReview', req, true);
  if (!['summary', 'audit', 'check'].includes(req.op)) window.dispatchEvent(new Event(changedEvent));
  return result;
};
type Fields = Record<string, unknown>;
export function buildDraft(base: Account | undefined, values: Fields, _salesperson?: string): Account {
  const draft = { ...(base ?? blank()) };
  for (const key of keys) if (key in values) draft[key] = String(values[key] ?? '').trim();
  const extra = { ...base?.attributes };
  for (const key of attributes) {
    if (!(key in values)) continue;
    const v = values[key];
    if (typeof v === 'string' || typeof v === 'boolean' || typeof v === 'number' || v === null)
      extra[key] = v === '' ? null : v;
  }
  draft.attributes = extra;
  if (!base) {
    draft.type = (values.type ?? 'ASSOCIATION') as Account['type'];
    draft.source = String(values.leadSource ?? '');
    if (!draft.contactName && (draft.contactEmail || draft.contactPhone)) draft.contactName = draft.name;
  } else if ('legalEntityType' in values && !('legalName' in values)) {
    // The Overview form edits one name, which maps to two account columns.
    if (draft.name === (base.legalName || base.name)) draft.name = base.name;
    else draft.legalName = draft.name;
  }
  return draft;
}
export type Pending = {
  draft: Account;
  check: Check;
  session: string;
  message?: string;
  resolve: (allow: boolean) => void;
};
let gate: ((pending: Pending) => void) | undefined;
export function attachGate(show: (pending: Pending) => void) {
  let active: Pending | undefined;
  gate = (pending) => {
    if (active) {
      pending.resolve(false);
      return;
    }
    active = pending;
    show({
      ...pending,
      resolve: (allow) => {
        active = undefined;
        pending.resolve(allow);
      },
    });
  };
  return () => {
    active?.resolve(false);
    gate = undefined;
  };
}
export async function prepare(draft: Account, session: string) {
  const check = await call<Check>({ op: 'check', draft, session });
  if (check.recoveredId) return { draft, recoveredId: check.recoveredId };
  const collision = check.matches.find((m) => m.reason === 'fein');
  const warning = check.changed && check.matches.some((m) => m.priority !== 'info');
  if (check.invalid || collision || warning) {
    if (!gate) throw new Error('Duplicate review is unavailable. Refresh before saving.');
    // Report server-side on a blocked save, including attempts made from list editors.
    const block =
      check.invalid || collision
        ? await call<Result>({ op: 'report', draft, token: collision?.token ?? '' })
        : undefined;
    const show = gate;
    const allow = await new Promise<boolean>((resolve) =>
      show({ draft, check, session, message: block?.message, resolve }),
    );
    if (!allow || block) return null;
  }
  return { draft, proof: check.proof };
}
