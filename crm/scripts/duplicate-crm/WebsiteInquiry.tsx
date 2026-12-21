import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import Modal from '../../src/components/Modal';
import { Button } from '../../src/components/ui/Button';
import { Input } from '../../src/components/ui/Input';
import { Select } from '../../src/components/ui/Select';
import { liveUpdates } from '../../src/lib/liveUpdates';
import { blank, type Result } from '../../src/features/duplicates/model';
import { call } from './service';

export function WebsiteInquiry() {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const requestId = useRef(crypto.randomUUID());
  const [name, setName] = useState('Quills Reach Association');
  const [address, setAddress] = useState('125 Maple St');
  const [form, setForm] = useState('website-quote');
  const [contactName, setContactName] = useState('Sam Sample');
  const [contactEmail, setContactEmail] = useState('sample@example.invalid');
  const [contactPhone, setContactPhone] = useState('401-555-0123');
  const [units, setUnits] = useState('42');
  const [city, setCity] = useState('Warwick');
  const [state, setState] = useState('RI');
  const [zip, setZip] = useState('02886');
  async function create() {
    setBusy(true);
    setError('');
    try {
      const result = await call<Result>({
        op: 'website',
        requestId: requestId.current,
        draft: {
          ...blank(),
          source: form,
          name: name.trim() || contactName.trim(),
          legalName: name.trim(),
          address,
          city,
          state,
          zip,
          contactName,
          contactEmail,
          contactPhone,
          unitCount: units,
        },
      });
      if (!result.id || result.blocked) throw new Error(result.message);
      requestId.current = crypto.randomUUID();
      liveUpdates.invalidate();
      setOpen(false);
      navigate('/accounts/' + result.id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Button variant="link" controlSize="compact" onClick={() => setOpen(true)}>
        Test website inquiry
      </Button>
      {open &&
        createPortal(
          <div className="crm-duplicates">
            <Modal
              title="Simulate a website inquiry"
              className="crm-save-prompt"
              onClose={() => {
                if (!busy) setOpen(false);
              }}
            >
              <div className="crm-save-body">
                <p>
                  Use fictional details. Each submission creates a local lead. Matches go to Owner review. No
                  messages are sent. Repeat a submission to test matching.
                </p>
                <label className="field">
                  Website form
                  <Select value={form} onChange={(e) => setForm(e.target.value)} disabled={busy}>
                    <option value="website-quote">Quote request</option>
                    <option value="website-contact">Contact form</option>
                  </Select>
                </label>
                <label className="field">
                  {form === 'website-contact' ? 'Insured name (optional)' : 'Insured name'}
                  <Input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    maxLength={200}
                    disabled={busy}
                  />
                </label>
                {form === 'website-contact' && (
                  <p className="du-muted">
                    Leave the insured blank to test an inquiry under the contact’s name.
                  </p>
                )}
                <label className="field">
                  Contact name
                  <Input
                    value={contactName}
                    onChange={(e) => setContactName(e.target.value)}
                    disabled={busy}
                  />
                </label>
                <div className="crm-inquiry-row">
                  <label className="field">
                    Contact email
                    <Input
                      value={contactEmail}
                      type="email"
                      onChange={(e) => setContactEmail(e.target.value)}
                      disabled={busy}
                    />
                  </label>
                  <label className="field">
                    Contact phone
                    <Input
                      value={contactPhone}
                      type="tel"
                      onChange={(e) => setContactPhone(e.target.value)}
                      disabled={busy}
                    />
                  </label>
                </div>
                <label className="field">
                  Property street
                  <Input value={address} onChange={(e) => setAddress(e.target.value)} disabled={busy} />
                </label>
                <div className="crm-inquiry-row">
                  <label className="field">
                    City
                    <Input value={city} onChange={(e) => setCity(e.target.value)} disabled={busy} />
                  </label>
                  <label className="field">
                    State
                    <Input
                      maxLength={2}
                      value={state}
                      onChange={(e) => setState(e.target.value.toUpperCase())}
                      disabled={busy}
                    />
                  </label>
                  <label className="field">
                    ZIP code
                    <Input value={zip} onChange={(e) => setZip(e.target.value)} disabled={busy} />
                  </label>
                  <label className="field">
                    Units
                    <Input
                      type="number"
                      min="1"
                      value={units}
                      onChange={(e) => setUnits(e.target.value)}
                      disabled={busy}
                    />
                  </label>
                </div>
                {error && (
                  <p role="alert" className="du-alert">
                    {error}
                  </p>
                )}
                <div className="du-actions">
                  <Button variant="secondary" onClick={() => setOpen(false)} disabled={busy}>
                    Cancel
                  </Button>
                  <Button
                    variant="primary"
                    onClick={() => void create()}
                    disabled={busy || (!name.trim() && (form !== 'website-contact' || !contactName.trim()))}
                  >
                    {busy ? 'Creating…' : 'Create local inquiry'}
                  </Button>
                </div>
              </div>
            </Modal>
          </div>,
          document.body,
        )}
    </>
  );
}
