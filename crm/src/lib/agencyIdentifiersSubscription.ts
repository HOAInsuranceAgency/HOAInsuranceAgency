import { listAllPages } from '../../../shared/pagination';
import { AGENCY_SETTINGS_ID, EMPTY_IDENTIFIERS, type AgencyIdentifiers } from './agencySettings';

interface IdentifierRow {
  id: string;
  agencyNpn?: string | null;
  drlpNpn?: string | null;
  agencyEin?: string | null;
}
interface IdentifierQuery {
  filter: { id: { eq: string } };
  nextToken?: string;
}
interface Subscription { unsubscribe(): void }
interface IdentifierModel {
  list(query: IdentifierQuery): Promise<{ data: IdentifierRow[]; nextToken?: string | null; errors?: readonly unknown[] }>;
  onCreate(query: IdentifierQuery): { subscribe(observer: Observer): Subscription };
  onUpdate(query: IdentifierQuery): { subscribe(observer: Observer): Subscription };
  onDelete(query: IdentifierQuery): { subscribe(observer: Observer): Subscription };
}
interface Observer { next(row: IdentifierRow): void; error(error: unknown): void }
type Change = { row: IdentifierRow; deleted: boolean };

/** Keep the optional sidebar live without observeQuery's uncaught initial-list promise. */
export function subscribeAgencyIdentifiers(model: IdentifierModel, publish: (value: AgencyIdentifiers) => void): () => void {
  let active = true;
  let loaded = false;
  let current: IdentifierRow | undefined;
  const pending: Change[] = [];
  const subscriptions: Subscription[] = [];
  const query = { filter: { id: { eq: AGENCY_SETTINGS_ID } } };
  const close = () => { subscriptions.splice(0).forEach(subscription => subscription.unsubscribe()); };
  const stop = () => { active = false; close(); };
  const failed = () => {
    if (!active) return;
    stop();
    // Identifiers are optional. Preserve the existing hidden-on-error behavior.
    publish(EMPTY_IDENTIFIERS);
  };
  const show = () => publish({
    agencyNpn: current?.agencyNpn ?? '',
    drlpNpn: current?.drlpNpn ?? '',
    agencyEin: current?.agencyEin ?? '',
  });
  const apply = ({ row, deleted }: Change) => { current = deleted ? undefined : row; };
  const receive = (change: Change) => {
    if (!active || change.row.id !== AGENCY_SETTINGS_ID) return;
    if (!loaded) pending.push(change);
    else { apply(change); show(); }
  };

  try {
    for (const operation of ['onCreate', 'onUpdate', 'onDelete'] as const) {
      if (!active) break;
      const subscription = model[operation](query).subscribe({
        next: row => receive({ row, deleted: operation === 'onDelete' }),
        error: failed,
      });
      // A transport can fail synchronously before subscribe returns its handle.
      if (active) subscriptions.push(subscription);
      else subscription.unsubscribe();
    }
  } catch { failed(); }

  if (active) void (async () => {
    try {
      const rows = await listAllPages(nextToken => active
        ? model.list({ ...query, nextToken }) : Promise.resolve({ data: [] as IdentifierRow[] }));
      if (!active) return;
      current = rows.find(row => row.id === AGENCY_SETTINGS_ID);
      // Changes received during pagination must win over the initial snapshot.
      pending.forEach(apply);
      pending.length = 0;
      loaded = true;
      show();
    } catch { failed(); }
  })();

  return stop;
}
