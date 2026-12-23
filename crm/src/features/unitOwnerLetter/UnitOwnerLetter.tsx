import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { accountPath } from '../../../../shared/crmRoutes';
import Modal from '../../components/Modal';
import { Link } from 'react-router-dom';
import { Button } from '../../components/ui/Button';
import { Field } from '../../components/ui/Field';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { friendlyError, type Carrier, type CrmDocument } from '../../lib/client';
import { downloadFile } from '../../lib/storage';
import { useAsyncResource } from '../../lib/useAsyncResource';
import { useLiveUpdateBlock } from '../../lib/useLiveUpdates';
import { currentManager, saveLetter } from './documents';
import {
  choice, coverage, excluded, genericContact, optionsFor, prepareLetter, propertyDefaults, sourceLabel, unavailable,
  policyDetails, type PolicyDetails, type CoverageChoice, type Letter, type LetterDraft, type PropertyFields, type Source,
} from './letter';
import './UnitOwnerLetter.css';

const PdfPreview = lazy(() => import('../../components/PdfPreview'));

interface Props {
  accountId: string;
  accountName: string;
  sources: Source[];
  carriers: Carrier[];
  today: string;
  initialId?: string;
  onClose: () => void;
  onSaved: () => void;
}

type TextProps = {
  label: string; value: string; onChange: (text: string) => void;
  hint?: string; fallback?: string; type?: 'date' | 'text'; readOnly?: boolean;
};

function LetterField({ label, value, onChange, hint, fallback, type = 'text', readOnly }: TextProps) {
  const marked = fallback && value === fallback;
  return <Field label={label} help={fallback && (!value.trim() || marked) &&
    <Button type="button" controlSize="compact" variant="link" aria-label={(marked ? 'Edit ' : 'Mark unavailable for ') + label}
      onClick={() => onChange(marked ? '' : fallback)}>
      {marked ? 'Enter details' : fallback === genericContact ? 'Use generic contact wording' : 'Mark as not provided'}
    </Button>}>
    {control => <Input {...control} type={marked ? 'text' : type} required readOnly={readOnly || !!marked}
      maxLength={300} value={value} placeholder={hint} onChange={event => onChange(event.target.value)} />}
  </Field>;
}

const detailLabels: Record<keyof PolicyDetails, string> = {
  company: 'insurer', number: 'policy number', effective: 'effective date', expiration: 'expiration date',
};

function AdditionalCoverage({ line, master, options, value, onChange, details, setDetail }: {
  details: NonNullable<LetterDraft['details']>;
  setDetail: (id: string, key: keyof PolicyDetails, text: string) => void;
  line: 'liability' | 'directors'; master: Source; options: Source[];
  value: CoverageChoice; onChange: (choice: CoverageChoice) => void;
}) {
  const liability = line === 'liability';
  const label = liability ? 'General liability' : 'Directors and officers';
  const selected = options.find(s => s.policy.id === value.selection);
  const separate = selected && selected.policy.id !== master.policy.id ? policyDetails(selected) : undefined;
  const reference = !liability && selected && coverage(selected)?.terms.directors?.limit;
  const update = (key: 'each' | 'aggregate', text: string) =>
    onChange({ ...value, values: { ...value.values, [key]: text } });
  return <section className="uo-coverage">
    <Field label={label} help={reference && <>Check both amounts against the recorded D&amp;O limit of <strong>{reference}</strong>.</>}>
      {control => <Select {...control} required value={value.selection} onChange={event => {
        const selection = event.target.value;
        const source = options.find(s => s.policy.id === selection);
        onChange({ ...choice(line, source), selection });
      }}>
        <option value="">Choose coverage…</option>
        {options.map(s => <option key={s.policy.id} value={s.policy.id}>
          {s.policy.id === master.policy.id ? 'Included on the property policy' : sourceLabel(s)}
        </option>)}
        <option value={excluded}>Not included</option>
        <option value={unavailable}>Not provided</option>
      </Select>}
    </Field>
    {selected && <div className="uo-grid">
      {separate && (Object.keys(separate) as (keyof PolicyDetails)[])
        .filter(key => !separate[key])
        .map(key => (
          <LetterField key={key} label={label + ' ' + detailLabels[key]} fallback={unavailable}
            type={key === 'effective' || key === 'expiration' ? 'date' : 'text'}
            value={details[selected.policy.id]?.[key] ?? ''}
            onChange={text => setDetail(selected.policy.id, key, text)} />
        ))}
      <LetterField label={liability ? 'Each occurrence' : 'Each claim'} fallback={unavailable}
        value={value.values.each} onChange={text => update('each', text)} />
      <LetterField label={liability ? 'General aggregate' : 'D&O aggregate'} fallback={unavailable}
        value={value.values.aggregate} onChange={text => update('aggregate', text)} />
    </div>}
  </section>;
}

function Preview({ file }: { file: File }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    const objectUrl = URL.createObjectURL(file);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [file]);
  return <Suspense fallback={<p role="status">Opening preview…</p>}>
    {url && <PdfPreview url={url} title="Unit owner letter preview" />}
  </Suspense>;
}

export default function UnitOwnerLetter(props: Props) {
  const { accountId, accountName, sources, carriers, today, initialId, onClose, onSaved } = props;
  const properties = sources.filter(s => s.lines.includes('property'));
  const [propertyId, setPropertyId] = useState(initialId || (properties.length === 1 ? properties[0].policy.id : ''));
  const master = properties.find(s => s.policy.id === propertyId);
  const manager = useAsyncResource(() => currentManager(accountId), [accountId], { initialData: '' });
  const [preview, setPreview] = useState<{ letter: Letter; file: File }>();
  const [saved, setSaved] = useState<CrmDocument>();
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [error, setError] = useState('');
  const body = useRef<HTMLDivElement>(null);
  const savedLink = useRef<HTMLAnchorElement>(null);
  useLiveUpdateBlock(true);
  useEffect(() => {
    body.current?.scrollIntoView?.({ block: 'start' });
    if (saved) savedLink.current?.focus();
  }, [preview, saved]);

  async function run(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try { await action(); }
    catch (e) { setError(friendlyError(e, 'Could not finish the letter. Please try again.')); }
    finally { setBusy(false); lock.current = false; }
  }

  function review(draft: LetterDraft) {
    if (!master) return;
    void run(async () => {
      const letter = prepareLetter(draft, master, sources);
      const { renderLetter } = await import('./pdf');
      setPreview({ letter, file: await renderLetter(letter) });
    });
  }

  function save() {
    if (!preview || saved) return;
    void run(async () => {
      const document = await saveLetter(accountId, sources, carriers, preview.letter, preview.file);
      setSaved(document);
      onSaved();
    });
  }

  const selector = <Field label="Property policy">
    {control => <Select {...control} value={propertyId} disabled={busy || properties.length === 1}
      onChange={e => { setError(''); setPropertyId(e.target.value); }}>
      {!master && <option value="">Choose a bound property policy…</option>}
      {properties.map(s => <option key={s.policy.id} value={s.policy.id}>{sourceLabel(s)}</option>)}
    </Select>}
  </Field>;

  return <Modal className="modal-form uo-letter" title="Unit owner letter" onClose={() => { if (!lock.current) onClose(); }}>
    <div ref={body}>
      {saved ? <div className="uo-saved">
        <h3 role="status">Saved to Documents</h3>
        <p>{saved.name}</p>
        <p className="small muted">Linked to the property policy. No email was sent.</p>
        <div className="uo-actions">
          <Link ref={savedLink} to={accountPath(accountId, { tab: 'documents', link: 'policy:' + propertyId })}>View in Documents</Link>
          <Button variant="primary" disabled={busy} onClick={() => void run(async () => {
            await downloadFile(saved.s3Key, { filename: saved.name });
          })}>{busy ? 'Downloading…' : 'Download PDF'}</Button>
        </div>
      </div> : null}
      {!saved && <div hidden={!!preview}>
        <p className="uo-intro">Check the details against the bound policies. Changes here apply only to this letter.</p>
        {selector}
        {master && (manager.loading ? <p role="status">Checking the management contact…</p> :
          <LetterForm key={propertyId} {...{ master, accountName, sources, today, busy, review }}
            contact={manager.data} managerError={!!manager.error} />)}
      </div>}
      {preview && !saved && <>
        <Preview file={preview.file} />
        <div className="uo-actions">
          <Button disabled={busy} onClick={() => { setPreview(undefined); setError(''); }}>Edit details</Button>
          <Button variant="primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save PDF to Documents'}</Button>
        </div>
      </>}
      {error && <p role="alert" className="error-text">{error}</p>}
    </div>
  </Modal>;
}

function LetterForm({ master, accountName, sources, today, contact, managerError, busy, review }: {
  master: Source; accountName: string; sources: Source[]; today: string; contact: string;
  managerError: boolean; busy: boolean; review: (draft: LetterDraft) => void;
}) {
  const [property, setProperty] = useState(() => ({ ...propertyDefaults(master, accountName, today), contact }));
  const [liability, setLiability] = useState(() => choice('liability', master.lines.includes('liability') ? master : undefined));
  const [directors, setDirectors] = useState(() => choice('directors', master.lines.includes('directors') ? master : undefined));
  const [details, setDetails] = useState<NonNullable<LetterDraft['details']>>({});
  function setDetail(id: string, key: keyof PolicyDetails, text: string) {
    setDetails(previous => ({ ...previous, [id]: { ...previous[id], [key]: text } }));
  }
  const policy = master.policy;
  function field(key: keyof PropertyFields, label: string, options: Partial<TextProps> = {}): ReactNode {
    return <LetterField label={label} fallback={unavailable} {...options} value={property[key]}
      onChange={value => setProperty(p => ({ ...p, [key]: value }))} />;
  }
  return <form onSubmit={e => { e.preventDefault(); review({ property, liability, directors, details }); }}>
    <fieldset disabled={busy}>
      <legend>Letter details</legend>
      <div className="uo-grid">
        {field('association', 'Association name', { fallback: undefined })}
        {field('letterDate', 'Letter date', { type: 'date', fallback: undefined })}
        {field('company', 'Insurance company')}
        {field('number', 'Policy number', { readOnly: !!master.number })}
        {field('effective', 'Effective date', { type: 'date', readOnly: !!policy.effectiveDate, fallback: undefined })}
        {field('expiration', 'Expiration date', { type: 'date', readOnly: !!policy.expirationDate, fallback: undefined })}
      </div>
    </fieldset>
    <fieldset disabled={busy}>
      <legend>Property coverage</legend>
      {!coverage(master) && <p className="small warning-text">The saved coverage details could not be read. Check the policy before continuing.</p>}
      <div className="uo-grid">
        {field('limit', 'Building limit')}
        {field('valuation', 'Valuation basis')}
        {field('buildings', 'Buildings insured')}
        {field('backup', 'Sewer or drain backup', { hint: 'Coverage, limit and deductible' })}
      </div>
      {policy.perOccurrenceDeductible != null && policy.perUnitDeductible != null &&
        <p className="small">Recorded deductibles are {policy.perOccurrenceDeductible.toLocaleString('en-US', { style: 'currency', currency: 'USD' })} per occurrence and {policy.perUnitDeductible.toLocaleString('en-US', { style: 'currency', currency: 'USD' })} per unit. Enter the standard amount used in the letter.</p>}
      <div className="uo-grid">
        {field('deductible', 'Standard property deductible', { hint: 'Amount, including currency' })}
        {field('basis', 'Deductible basis', { hint: 'How the deductible applies' })}
      </div>
    </fieldset>
    <fieldset disabled={busy}>
      <legend>Liability coverage</legend>
      <p className="small muted">Select a policy covering this term or indicate what to show in the letter.</p>
      <div className="uo-grid">
        <AdditionalCoverage details={details} setDetail={setDetail} line="liability" master={master} options={optionsFor(sources, 'liability', property)}
          value={liability} onChange={setLiability} />
        <AdditionalCoverage details={details} setDetail={setDetail} line="directors" master={master} options={optionsFor(sources, 'directors', property)}
          value={directors} onChange={setDirectors} />
      </div>
    </fieldset>
    <fieldset disabled={busy}>
      <legend>Damage reporting</legend>
      {managerError && <p className="small warning-text">Could not check the management contact. Confirm whom owners should notify.</p>}
      {field('contact', 'Property manager or association contact', { fallback: genericContact })}
    </fieldset>
    <div className="uo-actions">
      <span className="small muted">Review the PDF before saving it to Documents.</span>
      <Button type="submit" variant="primary" disabled={busy}>{busy ? 'Preparing…' : 'Review PDF'}</Button>
    </div>
  </form>;
}
