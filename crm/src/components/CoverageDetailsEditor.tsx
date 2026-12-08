import { COVERAGE_FIELDS, COVERAGE_LABELS, coverageGroups, type CoverageGroup, type CoverageDetails, type CoverageEndorsement, type CoverageRequirement } from '../../../shared/coverageDetails';
import { Field } from './ui/Field';
import { Input } from './ui/Input';
import { Select } from './ui/Select';
import { Textarea } from './ui/Textarea';
import { Button } from './ui/Button';

export default function CoverageDetailsEditor({ value, lines, disabled, onChange }: { value: CoverageDetails; lines: string[]; disabled?: boolean; onChange: (value: CoverageDetails) => void }) {
  const endorsement = (index: number, patch: Partial<CoverageEndorsement>) => onChange({ ...value, endorsements: value.endorsements.map((r, i) => i === index ? { ...r, ...patch } : r) });
  const requirement = (index: number, patch: Partial<CoverageRequirement>) => onChange({ ...value, requirements: value.requirements.map((r, i) => i === index ? { ...r, ...patch } : r) });
  return <fieldset disabled={disabled} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
    {[...new Set([...coverageGroups(lines), ...Object.keys(value.terms) as CoverageGroup[]])].map(group => <details className="coverage-entry-section" key={group} open><summary>{COVERAGE_LABELS[group]}</summary><div className="form-grid">
      {Object.entries(COVERAGE_FIELDS[group]).map(([key, label]) => <Field label={label} key={key}>{control => <Textarea {...control} rows={2} maxLength={1200} value={value.terms[group]?.[key] ?? ''} onChange={e => onChange({ ...value, terms: { ...value.terms, [group]: { ...value.terms[group], [key]: e.target.value } } })} />}</Field>)}
    </div></details>)}
    <details className="coverage-entry-section"><summary>Quote reference & revision</summary><div className="form-grid">
      <Field label="Carrier quote reference">{c => <Input {...c} maxLength={200} value={value.quoteReference} onChange={e => onChange({ ...value, quoteReference: e.target.value })} />}</Field>
      <Field label="Program">{c => <Input {...c} maxLength={200} value={value.program} onChange={e => onChange({ ...value, program: e.target.value })} />}</Field>
      <Field label="Revision date">{c => <Input {...c} type="date" value={value.revisionDate} onChange={e => onChange({ ...value, revisionDate: e.target.value })} />}</Field>
    </div></details>
    <details className="coverage-entry-section" open={value.endorsements.length > 0 || undefined}><summary>Endorsements & exclusions{value.endorsements.length ? ` (${value.endorsements.length})` : ''}</summary>
      <p className="muted small">Record the carrier's terms. Optional and unconfirmed items are not included coverage. Explanations appear in the proposal; source references stay internal.</p>
      {value.endorsements.map((r, i) => <fieldset key={i} style={{ border: '1px solid var(--border, #dce3ed)', borderRadius: 8, margin: '12px 0', padding: 12 }}><legend>Endorsement {i + 1}</legend><div className="form-grid">
        <Field label="Title">{c => <Input {...c} maxLength={200} value={r.title} onChange={e => endorsement(i, { title: e.target.value })} />}</Field>
        <Field label="Status">{c => <Select {...c} value={r.status} onChange={e => endorsement(i, { status: e.target.value as CoverageEndorsement['status'] })}><option value="CONFIRM">Needs confirmation</option><option value="INCLUDED">Included</option><option value="OPTIONAL">Optional</option><option value="EXCLUDED">Excluded</option></Select>}</Field>
        <Field label="Form number">{c => <Input {...c} maxLength={100} value={r.form} onChange={e => endorsement(i, { form: e.target.value })} />}</Field>
        <Field label="Edition">{c => <Input {...c} maxLength={40} value={r.edition} onChange={e => endorsement(i, { edition: e.target.value })} />}</Field>
        <Field label="Reviewed client explanation" className="full">{c => <Textarea {...c} rows={2} maxLength={1200} value={r.explanation} onChange={e => endorsement(i, { explanation: e.target.value })} />}</Field>
      </div><details><summary>Source reference</summary><div className="form-grid"><Field label="Source document / revision">{c => <Input {...c} maxLength={200} value={r.source} onChange={e => endorsement(i, { source: e.target.value })} />}</Field><Field label="Page">{c => <Input {...c} type="number" min={1} max={10000} value={r.page ?? ''} onChange={e => endorsement(i, { page: e.target.value ? Number(e.target.value) : null })} />}</Field></div></details><Button type="button" variant="link" onClick={() => onChange({ ...value, endorsements: value.endorsements.filter((_, n) => n !== i) })}>Remove endorsement {i + 1}</Button></fieldset>)}
      <Button type="button" variant="secondary" disabled={value.endorsements.length >= 40} onClick={() => onChange({ ...value, endorsements: [...value.endorsements, { title: '', form: '', edition: '', status: 'CONFIRM', explanation: '', source: '', page: null }] })}>Add endorsement or exclusion</Button>
    </details>
    <details className="coverage-entry-section" open={value.requirements.length > 0 || undefined}><summary>Carrier requirements{value.requirements.length ? ` (${value.requirements.length})` : ''}</summary>
      {value.requirements.map((r, i) => <fieldset key={i} style={{ border: 0, padding: '12px 0', margin: 0 }}><legend>Requirement {i + 1}</legend><div className="form-grid">
        <Field label="Requirement">{c => <Textarea {...c} maxLength={600} rows={2} value={r.description} onChange={e => requirement(i, { description: e.target.value })} />}</Field>
        <Field label="Responsible party">{c => <Input {...c} maxLength={160} value={r.responsibleParty} onChange={e => requirement(i, { responsibleParty: e.target.value })} />}</Field>
        <Field label="Deadline">{c => <Input {...c} type="date" value={r.dueDate} onChange={e => requirement(i, { dueDate: e.target.value })} />}</Field>
        <Field label="Completion">{c => <Select {...c} value={r.status} onChange={e => requirement(i, { status: e.target.value as CoverageRequirement['status'] })}><option value="CONFIRM">Needs confirmation</option><option value="OPEN">Outstanding</option><option value="COMPLETE">Complete</option></Select>}</Field>
      </div><Button type="button" variant="link" onClick={() => onChange({ ...value, requirements: value.requirements.filter((_, n) => n !== i) })}>Remove requirement {i + 1}</Button></fieldset>)}
      <Button type="button" variant="secondary" disabled={value.requirements.length >= 40} onClick={() => onChange({ ...value, requirements: [...value.requirements, { description: '', responsibleParty: '', dueDate: '', status: 'OPEN' }] })}>Add requirement</Button>
    </details>
  </fieldset>;
}
