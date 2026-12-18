import { useRef, useState } from 'react';
import type { Policy } from '../lib/client';
import { carrierPolicyNumber, displayPolicyNumber } from '../lib/commissionPolicySearch';
import { commissionAction } from '../lib/commissions';
import { Button } from './ui/Button';
import { Field } from './ui/Field';
import { Input } from './ui/Input';

export interface LinkedNumberEdit {
  policy: Policy;
  refresh: () => Promise<void>;
  saved: (number: string, updatedAt: string) => void;
}

/** Separate, atomic save. Never include this number in a generic coverage update. */
export function LinkedPolicyNumber({ policy, refresh, saved, onPending }: LinkedNumberEdit & {
  onPending: (state: 'editing' | 'saving' | undefined) => void;
}) {
  const [draft, setDraft] = useState<{ text: string; revision: string }>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmed, setConfirmed] = useState('');
  const flight = useRef(false);
  const number = carrierPolicyNumber(policy.policyNumber, policy.id);
  const changed = draft && draft.revision !== policy.updatedAt;
  const value = draft?.text.trim() ?? '';
  const invalid = draft && (!value || !carrierPolicyNumber(value,policy.id) || /^policy number pending$/i.test(value));
  const linked = policy.commissionSnapshotId === policy.id ||
    (!policy.commissionSnapshotId && policy.commissionSetupPending === true);
  const ready = !!draft && !invalid && !changed && !busy && !!policy.updatedAt && linked;
  function edit(text: string) {
    setConfirmed('');
    setError('');
    const next = text === number ? undefined : {text, revision: draft?.revision ?? policy.updatedAt};
    setDraft(next);
    onPending(next ? 'editing' : undefined);
  }
  async function submit() {
    if (!ready || flight.current) return;
    flight.current = true;
    setBusy(true);
    setError('');
    onPending('saving');
    try {
      const result = await commissionAction('updatePolicyNumber', {
        id: policy.id, accountId: policy.accountId, policyUpdatedAt: policy.updatedAt, policyNumber: value,
      });
      setDraft(undefined);
      onPending(undefined);
      setConfirmed(value);
      if (result.policyUpdatedAt) saved(value, result.policyUpdatedAt);
      else void refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not save the linked policy number.');
      onPending('editing');
    } finally {
      setBusy(false);
      flight.current = false;
    }
  }
  return <Field label="Policy number" id="coverage-policy-number"
    help={policy.commissionSetupPending
      ? 'Saving updates the policy number and pending commission setup together. Earnings stay on hold.'
      : 'Save the carrier number here to update both the policy and commission tracking. Other policy edits stay open.'}
    error={changed ? 'The policy changed. Check the latest saved number before editing again.'
      : invalid ? 'Enter the number issued by the carrier.' : error}>
    {control => <>
      <Input {...control} placeholder="Policy number pending" value={draft?.text ?? number} disabled={busy}
        maxLength={200} onChange={event=>edit(event.target.value)}
        onKeyDown={event=>{ if (event.key==='Enter') { event.preventDefault(); void submit(); } }}/>
      {draft && <div className="form-actions">
        <Button type="button" disabled={!ready} onClick={()=>void submit()}>{busy?'Saving…':error?'Retry number save':'Save policy number'}</Button>
        <Button type="button" variant="link" disabled={busy} onClick={()=>edit(number)}>Discard number edit</Button>
      </div>}
      {draft && <span className="small muted">Saved number · {displayPolicyNumber(number,policy.id)}</span>}
      {(error || changed || !policy.updatedAt || !linked) &&
        <Button type="button" variant="secondary" disabled={busy} onClick={()=>void refresh()}>Refresh linked number</Button>}
      {confirmed && confirmed===number && <span role="status" className="small">{policy.commissionSetupPending
        ? 'Policy number updated. Commission setup is still pending.'
        : 'Policy and commission tracking updated.'}</span>}
    </>}
  </Field>;
}
