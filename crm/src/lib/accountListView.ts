import { normalizeAccountView, LEAD_VIEWS, type AccountListStage, type AccountListView } from "../../../shared/accountViews";
export { normalizeAccountView, accountStateCode, LEAD_VIEWS, type AccountListStage, type AccountListView, type LeadView } from "../../../shared/accountViews";
const viewIds = { Active: "active", Snoozed: "snoozed", "Follow-up due": "due", "All leads": "all" } as const;
const parameters = ["view", "salesperson", "state", "sort", "dir", "columns", "filters", "match", "q", "density"] as const;
export function accountViewKey(scope: string | undefined, stage: AccountListStage) {
  // App supplies an opaque Cognito sub plus the exact active role. Never use
  // a person's name/email or the browser's last signed-in account as a fallback.
  return scope && /^[a-zA-Z0-9_-]{1,128}:(OWNER|ADMIN|STAFF|PRODUCER)$/.test(scope)
    ? `hoa-crm:account-view:v1:${scope}:${stage}` : null;
}

export function hasAccountViewParams(params: URLSearchParams) {
  return parameters.some(key => params.has(key));
}

export function accountViewFromParams(params: URLSearchParams, stage: AccountListStage, admin: boolean) {
  let filters:unknown;
  try { const raw=params.get('filters'); if(raw&&raw.length<=9000)filters=JSON.parse(raw); } catch { /* Invalid copied filters are ignored. */ }
  return normalizeAccountView({
    filters,filterLogic:params.get('match'),search:params.get('q'),density:params.get('density'),
    leadView: LEAD_VIEWS.find(view => viewIds[view] === params.get('view')),
    salesperson: params.get('salesperson'), state: params.get('state'), sortKey: params.get('sort'), dir: params.get('dir'), columns: params.has('columns') ? params.get('columns')!.split(',') : undefined,
  }, stage, admin);
}

export function accountViewParams(current: URLSearchParams, view: AccountListView, stage: AccountListStage) {
  const next = new URLSearchParams(current);
  parameters.forEach(key => next.delete(key));
  if (stage === 'LEAD') next.set('view', viewIds[view.leadView]);
  if (view.salesperson) next.set('salesperson', view.salesperson);
  if (view.state) next.set('state', view.state);
  next.set('sort', view.sortKey); next.set('dir', view.dir);
  if (view.columns) next.set('columns', view.columns.join(','));
  if(view.filters?.length){next.set('filters',JSON.stringify(view.filters));next.set('match',view.filterLogic??'all');}
  if(view.search)next.set('q',view.search);
  if(view.density)next.set('density',view.density);
  return next;
}

export function readAccountView(key: string | null, stage: AccountListStage, admin: boolean) {
  try {
    const stored = key ? JSON.parse(window.localStorage.getItem(key) ?? 'null') : null;
    if (stored?.version === 1) return normalizeAccountView(stored, stage, admin);
  } catch { /* Disabled storage or malformed preferences must not block work. */ }
  return normalizeAccountView({}, stage, admin);
}

export function saveAccountView(key: string | null, view: AccountListView) {
  try { if (key) window.localStorage.setItem(key, JSON.stringify({ version: 1, ...view })); }
  catch { /* URL navigation still works when browser storage is unavailable. */ }
}
