import { attributes, blank, keys, type Account, type Call, type Check, type Result } from './model';
export type Pending = {
  draft: Account;
  check: Check;
  session: string;
  signal?: AbortSignal;
  message?: string;
  resolve: (allow: boolean) => void;
};
type Fields = Record<string, unknown>;
export function createWarningFlow(call: Call, producer?: (id?: string) => string) {
  function buildDraft(base: Account | undefined, values: Fields, _salesperson?: string): Account {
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
      if (producer) draft.producer = producer(_salesperson);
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
  let gate: ((pending: Pending) => void) | undefined;
  function attachGate(show: (pending: Pending) => void) {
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
  async function prepare(draft: Account, session: string, signal?: AbortSignal) {
    if (signal?.aborted) return null;
    const check = await call<Check>({ op: 'check', draft, session });
    if (signal?.aborted) return null;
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
      if (signal?.aborted) return null;
      const show = gate;
      const allow = await new Promise<boolean>((resolve) =>
        show({ draft, check, session, signal, message: block?.message, resolve }),
      );
      if (!allow || block) return null;
    }
    return { draft, proof: check.proof };
  }

  return { buildDraft, attachGate, prepare };
}
