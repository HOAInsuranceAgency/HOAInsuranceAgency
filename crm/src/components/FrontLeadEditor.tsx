import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ACCOUNT_TYPE_OPTIONS, type AccountType } from '../../../shared/enums';
import { acquisitionLabel, LEAD_SOURCES, LEAD_SOURCE_LABELS } from '../../../shared/leadSource';
import { US_STATES } from '../../../shared/usStates';
import { friendlyError } from '../lib/client';
import { communicationRequest } from '../lib/communications';
import { isAuthorizationError } from '../../../shared/authorizationError';
import {
  findPossibleLeads, leadUpdate, loadFrontLead, newLeadRequest,
  type LeadDraft, type LeadDetails, type LeadReview,
} from '../lib/frontLead';
import { useAsyncResource } from '../lib/useAsyncResource';
import { changesFrontIdentity } from '../../../shared/frontLead';
import { useDuplicates } from '../features/duplicates/integration';
import { useMounted } from '../lib/useMounted';
import { Button } from './ui/Button';
import { Input } from './ui/Input';
import { Select } from './ui/Select';
import './FrontLeadEditor.css';

type Props = {
  conversationId: string;
  seed: LeadDraft;
  accountId?: string;
  salespersonId?: string;
  onCancel: () => void;
  onSaved: (notice: string) => void;
  onDenied: (error: unknown) => void;
};

export default function FrontLeadEditor(props: Props) {
  const { accountId, onCancel } = props;
  const details = useAsyncResource(() => loadFrontLead(accountId!), [accountId], { manual: !accountId });
  if (accountId && !details.data) return <div className="front-disclosure">
    {details.error ? <><p role="alert">{details.error}</p>
      <Button onClick={() => void details.refetch()}>Retry</Button></> : <p role="status">Loading lead details…</p>}
    <Button variant="link" onClick={onCancel}>Cancel</Button>
  </div>;
  return <LeadForm {...props} saved={details.data} />;
}

function LeadForm({ conversationId, seed, accountId, salespersonId, saved, onCancel, onSaved, onDenied }: Props & { saved?: LeadDetails }) {
  const [draft, setDraft] = useState(() => saved?.draft ?? seed);
  const [contactId, setContactId] = useState(saved?.contact?.id ?? '');
  const [carrierId, setCarrierId] = useState(saved?.carrier?.id ?? '');
  const duplicates = useDuplicates();
  const [review, setReview] = useState<LeadReview>();
  const matches = review?.matches;
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const requestId = useRef(crypto.randomUUID());
  // The duplicate dialog lives above the conversation-keyed workflow panel.
  const duplicateReview = useRef<AbortController>();
  useLayoutEffect(() => {
    const controller = new AbortController();
    duplicateReview.current = controller;
    return () => controller.abort();
  }, []);
  const lock = useRef(false);
  const mounted = useMounted();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, [matches]);
  const set = (key: keyof LeadDraft, value: string) => {
    setDraft(d => ({ ...d, [key]: value }));
    setError('');
  };

  async function perform(action: () => Promise<string | void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const message = await action();
      if (mounted.current && message) onSaved(message);
    } catch (e) {
      if (!mounted.current) return;
      if (isAuthorizationError(e)) onDenied(e);
      else setError(friendlyError(e, 'Could not save these details. Please try again.'));
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  function submit() {
    void perform(async () => {
      const signal = duplicateReview.current?.signal;
      if (accountId && saved) {
        const changes = leadUpdate(draft, saved, accountId, conversationId, contactId, carrierId);
        if (changesFrontIdentity(changes.fields) && duplicates?.beforeEdit) {
          const session = crypto.randomUUID();
          const prepared = await duplicates.beforeEdit({
            id: accountId, ...changes.fields, duplicateVersion: Date.parse(changes.updatedAt),
          }, session, signal);
          if (signal?.aborted || !prepared) return;
          changes.duplicateCheck = { proof: prepared.proof, requestId: session };
        }
        await communicationRequest('updateFrontLead', changes, true);
        return 'Lead details saved.';
      }
      const request = newLeadRequest(draft, conversationId, requestId.current, salespersonId);
      if (!matches) {
        const found = await findPossibleLeads(draft, requestId.current);
        if (mounted.current) setReview(found);
        return;
      }
      const duplicateCheck = await duplicates?.beforeCreate(draft, salespersonId ?? '', requestId.current, signal);
      if (signal?.aborted || duplicates && !duplicateCheck) return;
      // The server checks the original request fingerprint on retries. A
      // different CRM create receipt cannot stand in for a Front link.
      const created = await communicationRequest('createLead', {
        ...request, ...(duplicateCheck ? { duplicateCheck } : {}),
      }, true);
      if (!created.id) throw new Error('Could not confirm the save. Refresh this conversation before trying again.');
      return 'Lead created and linked to this conversation.';
    });
  }

  function linkExisting(id: string) {
    void perform(async () => {
      await communicationRequest('linkConversation', { accountId: id, conversationId, purpose: 'PROSPECT' }, true);
      return 'Conversation linked to the existing account.';
    });
  }

  function field(key: keyof LeadDraft, label: string, options: React.InputHTMLAttributes<HTMLInputElement> = {}) {
    return <label className="field">{label}<Input maxLength={500} {...options} value={draft[key]} onChange={e => set(key, e.target.value)} /></label>;
  }

  const chosenContact = saved?.contacts.find(c => c.id === contactId);
  const chosenCarrier = saved?.carriers.find(c => c.id === carrierId);
  const contactEdited = draft.contactName !== (chosenContact?.name ?? '') || draft.contactEmail !== (chosenContact?.email ?? '') || draft.contactPhone !== (chosenContact?.phone ?? '');
  const carrierEdited = draft.carrierName !== (chosenCarrier?.carrierName ?? '');
  const title = matches ? 'Review new lead' : saved ? 'Edit lead details' : 'Create a lead';
  return <form className="front-lead-form" onSubmit={event => { event.preventDefault(); submit(); }}>
    <h2 ref={heading} tabIndex={-1}>{title}</h2>
    <fieldset disabled={busy}>
      {matches ? <>
        <div className="front-review">
          <strong>{draft.name}</strong>
          <span>{ACCOUNT_TYPE_OPTIONS.find(o => o.value === draft.type)?.label} · {acquisitionLabel(draft.leadSource)}</span>
          <span>{[draft.address, draft.city, draft.state, draft.zip].filter(Boolean).join(', ')}</span>
          {draft.unitCount && <span>{draft.unitCount} units</span>}
          {draft.carrierName && <span>Current carrier · {draft.carrierName}</span>}
          {draft.currentPolicyExpiration && <span>Policy expires {draft.currentPolicyExpiration}</span>}
          <span>{[draft.contactName, draft.contactEmail, draft.contactPhone].filter(Boolean).join(' · ')}</span>
          <Button type="button" variant="link" onClick={() => { setReview(undefined); setError(''); }}>Edit details</Button>
        </div>
        {matches.length ? <>
          <h3>Possible duplicates ({matches.length})</h3>
          <p className="small">Link an existing account to keep its history. A manager may represent more than one association.</p>
          {matches.map(match => <div className="front-match" key={match.id}>
            <strong>{match.name}</strong>
            {match.location && <span>{match.location}</span>}
            <span className="muted small">{match.reasons.join(' · ')}</span>
            <Button type="button" variant="primary" aria-label={`Link to ${match.name}`} onClick={() => linkExisting(match.id)}>Link this account</Button>
          </div>)}
        </> : !review?.nextToken && <p className="small" role="status">No matches found in the leads and clients you can access.</p>}
        {review?.nextToken && <>
          <p className="small" role="status">Account check complete. More contacts are available to check for shared email addresses or phone numbers.</p>
          <Button type="button" onClick={() => void perform(async () => {
            const next = await findPossibleLeads(draft, requestId.current, review);
            if (mounted.current) setReview(next);
          })}>Check more contacts</Button>
        </>}
        <p className="muted small">Creating a lead links this conversation as new business.</p>
      </> : <>
        {!saved && <p className="small muted">Review the details from Front before saving.</p>}
        {field('name', 'Association or client', { required: true, maxLength: 200 })}
        {!saved && <>
          <label className="field">Account type<Select value={draft.type} onChange={e => set('type', e.target.value as AccountType)}>
            {ACCOUNT_TYPE_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </Select></label>
          <label className="field">Lead source<Select required value={draft.leadSource} onChange={e => set('leadSource', e.target.value)}>
            <option value="">Choose a source</option>
            {LEAD_SOURCES.map(value => <option key={value} value={value}>{LEAD_SOURCE_LABELS[value]}</option>)}
          </Select></label>
        </>}
        <h3>Contact</h3>
        {saved && saved.contacts.length > 1 && <label className="field">Contact to edit<Select value={contactId} disabled={contactEdited} onChange={e => {
          const selected = saved.contacts.find(c => c.id === e.target.value);
          if (!selected) return;
          setContactId(selected.id);
          setDraft({ ...draft, contactName: selected.name, contactEmail: selected.email ?? '', contactPhone: selected.phone ?? '' });
        }}>{saved.contacts.map(c => <option key={c.id} value={c.id}>{c.name}{c.isPrimary ? ' · Primary' : ''}{c.email ? ' · ' + c.email : ''}</option>)}</Select></label>}
        {saved?.hasHistory && !saved.contacts.length ? <p className="small">Add a current contact in the CRM to preserve contact history.</p> : <>
          {field('contactName', 'Contact name', { maxLength: 200, required: !!chosenContact })}
          {field('contactEmail', 'Contact email', { type: 'email', maxLength: 254 })}
          {field('contactPhone', 'Contact phone', { type: 'tel', maxLength: 80 })}
        </>}
        <details className="front-property" open={!!saved || !!(seed.address || seed.city || seed.state || seed.zip || seed.unitCount)}>
          <summary>Property &amp; coverage</summary>
          {field('address', 'Street address')}
          {field('city', 'City')}
          <div className="front-field-pair">
            <label className="field">State<Select value={draft.state} onChange={e => set('state', e.target.value)}>
              <option value="">—</option>{US_STATES.map(code => <option key={code}>{code}</option>)}
            </Select></label>
            {field('zip', 'ZIP', { maxLength: 10 })}
          </div>
          {field('unitCount', 'Unit count', { type: 'number', min: 0, max: 100000, step: 1 })}
          {field('currentPolicyExpiration', 'Current policy expiration', { type: 'date' })}
          {saved && saved.carriers.length > 0 && <label className="field">Coverage to edit<Select value={carrierId} disabled={carrierEdited} onChange={e => {
            setCarrierId(e.target.value);
            set('carrierName', saved.carriers.find(c => c.id === e.target.value)?.carrierName ?? '');
          }}>
            <option value="">Choose coverage or add a carrier</option>
            {saved.carriers.map(c => <option key={c.id} value={c.id}>
              {[c.carrierName || 'Carrier not recorded', c.lineOfBusiness, c.policyNumber, c.expirationDate].filter(Boolean).join(' · ')}
            </option>)}
            <option value="new">Add a carrier</option>
          </Select></label>}
          {(!saved?.carriers.length || carrierId) && field('carrierName', 'Current carrier', { maxLength: 200 })}
        </details>
      </>}
      {error && <p role="alert" className="error-text">{error}</p>}
      <div className="front-lead-buttons">
        <Button variant={matches?.length ? 'secondary' : 'primary'} type="submit">
          {busy ? !saved && !matches ? 'Checking…' : 'Working…' : saved ? 'Save changes' : !matches ? 'Check for duplicates' : matches.length ? 'Create a separate lead' : 'Create and link lead'}
        </Button>
        <Button variant="link" type="button" onClick={onCancel}>Cancel</Button>
      </div>
    </fieldset>
  </form>;
}
