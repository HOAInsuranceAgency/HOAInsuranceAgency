import { isAuthorizationError } from '../../../../shared/authorizationError';
import { CommissionAccessContext } from './context';
import { useContext, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Button } from "../../components/ui/Button";
import { Input } from "../../components/ui/Input";
import { useLiveUpdateBlock } from "../../lib/useLiveUpdates";
import { FinancialStale } from './context';
import {useCommissionSetupStep} from '../../lib/commissionSetupReview';

export function ActionForm({
  title,
  submit,
  children,
  onDone,
  button = 'Save',
  disabled = false,
  draft,
}: {
  title: string;
  submit: () => Promise<unknown>;
  children: ReactNode;
  // A callback that resets visible fields must return that acknowledged draft.
  // Otherwise keep the submitted baseline, preserving edits made while saving.
  onDone: () => Promise<void | { savedDraft: unknown }>;
  button?: string;
  disabled?: boolean;
  draft?: unknown;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [saved, setSaved] = useState(false);
  const lock = useRef(false);
  const stale = useContext(FinancialStale);
  const invalidate = useContext(CommissionAccessContext);
  const serialized = JSON.stringify(draft);
  const form=useRef<HTMLFormElement>(null);
  const {deferred,locked}=useCommissionSetupStep(title,submit,form,stale||disabled);
  const baseline = useRef(serialized);
  useLiveUpdateBlock(busy || serialized !== baseline.current);
  async function run(e: FormEvent) {
    e.preventDefault();
    if (lock.current || stale || deferred) return;
    lock.current = true;
    setBusy(true);
    setError('');
    setSaved(false);
    const submitted = serialized;
    try {
      await submit();
      const completed = await onDone();
      baseline.current = completed ? JSON.stringify(completed.savedDraft) : submitted;
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save.');
      if (isAuthorizationError(err)) invalidate(err);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <form ref={form} className="card commission-form" onSubmit={(e) => void run(e)}>
      <h2>{title}</h2>
      <fieldset disabled={busy || stale || locked}>
        <div className="commission-form-body">{children}</div>
        <div className="form-actions" hidden={deferred}>
          <Button variant="primary" type="submit" disabled={disabled}>
            {busy ? 'Saving…' : button}
          </Button>
        </div>
        {deferred&&<p>These facts are included in the single policy confirmation below.</p>}
      </fieldset>
      {error && (
        <p role="alert" className="error-text">
          {error}
        </p>
      )}
      {saved && <p className="commission-saved" role="status">Saved.</p>}
    </form>
  );
}

export function Field({
  label,
  value,
  change,
  type = 'text',
}: {
  label: string;
  value: string;
  change: (v: string) => void;
  type?: string;
}) {
  return (
    <label className="field">
      {label}
      <Input required type={type} value={value} onChange={(e) => change(e.target.value)} />
    </label>
  );
}
