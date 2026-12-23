import { Select } from '../../src/components/ui/Select';
import { useEffect, useState } from 'react';
import { mountPreview } from '../preview-support/mount';
import { BrowserRouter } from 'react-router-dom';
import FrontSidebar from '../../src/pages/FrontSidebar';
import { role, scenario, team } from './fixtures';
import { AdminContext } from '../preview-support/auth';
import '../../src/styles.css';
function Preview() {
  const [width, setWidth] = useState(360), [notice, setNotice] = useState('');
  useEffect(() => { const receive = (e: Event) => setNotice((e as CustomEvent<string>).detail); window.addEventListener('preview-action', receive); return () => window.removeEventListener('preview-action', receive); }, []);
  function choose(key: string, value: string) {
    const p = new URLSearchParams(location.search);
    p.set(key, value);
    if (key === 'scenario' && value === 'handoff') p.set('role', 'owner');
    location.search = p.toString();
  }
  return <div style={{ maxWidth: 840, margin: 'auto', padding: '24px 16px' }}><header><p className="muted small">DESIGN REVIEW · FICTIONAL DATA</p><h1 style={{ fontSize: 28 }}>Front sales sidebar</h1><p>Choose a conversation and try the sidebar. Changes reset when you reload. No live records or messages are used.</p>
    <div className="form-grid"><label className="field">View as<Select value={role} onChange={e => choose('role', e.target.value)}>{team.map(p => <option key={p.userId} value={p.userId}>{p.name}{p.userId === 'owner' ? ' · Admin' : ' · Sales'}</option>)}</Select></label><label className="field">Situation<Select value={scenario} onChange={e => choose('scenario', e.target.value)}>{Object.entries({ new: 'New inquiry', match: 'Possible duplicate', lead: 'Lead conversation', quote: 'Quote recorded', handoff: 'Handoff for admin review', carrier: 'Carrier conversation', service: 'Client conversation', gap: 'Connection issue' }).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</Select></label></div></header>
    {notice && <p className="card" role="status">{notice}</p>}
    <label className="field" style={{ maxWidth: 240 }}>Panel width<Select value={width} onChange={e => setWidth(Number(e.target.value))}>{[260, 340, 360, 440, 768].map(w => <option key={w} value={w}>{w} pixels</option>)}</Select></label><div style={{ width, maxWidth: '100%', border: '1px solid #dce3ed', borderRadius: 12, overflow: 'hidden', marginTop: 16 }}><FrontSidebar /></div>
  </div>;
}
mountPreview(<BrowserRouter><AdminContext.Provider value={role === 'owner'}><Preview /></AdminContext.Provider></BrowserRouter>);
