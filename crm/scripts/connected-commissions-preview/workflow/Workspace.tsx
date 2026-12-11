import { useEffect, useRef, useState } from 'react';

import { draftBaseKey, draftDifferences, draftFacts } from './drafts';
import { LocalCommissionRepository, normalizePreview } from './repository';

import { createSeed } from './seed';

import { calculations, currentRun, dateLabel, employeeName, issues, latest, money, nextAction, paid, phase, runStatus, receivedFor, statementRows, type Command } from './workflow';

import { sum } from '../../../../shared/commissions';

import type { Role, State } from './types';

import { Button, DraftContext, DraftScopeContext, DraftFactsContext, Field, RecordLink, Select, recordLabel, type Focus, type ViewProps } from './ui';

import { Inspector } from './editors';

import '../../../src/components/LeadWorkspaceHeader.css';

import '../../../src/components/LeadRecordBrief.css';

import '../../../src/components/RecordWorkspace.css';

import './workspace.css';



const STORE='hoa-connected-commission-preview-v2';

const LAST_VIEW='hoa-connected-commission-preview-last-run';

function routeFocus():Focus|null {const parts=window.location.hash.match(/^#\/record\/([a-z]+)\/([^/]+)$/);if(!parts||!['row','account','policy','agreement','statement','receipt','document','report','invoice','add','schedule','approve','finish','settings','records','activity','calculations','history'].includes(parts[1]))return null;try{return {kind:parts[1] as Focus['kind'],id:decodeURIComponent(parts[2])};}catch{return null;}}

function writeRoute(value:Focus|null,replace=false){const url=value?`#/record/${value.kind}/${encodeURIComponent(value.id)}`:window.location.pathname+window.location.search;window.history[replace?'replaceState':'pushState'](null,'',url);}

function savedState():State {try{const data=JSON.parse(localStorage.getItem(STORE)||'null');if(data?.schema===1&&Array.isArray(data.runs)&&Array.isArray(data.accounts)&&data.settings?.reportEmailsEnabled===false)return normalizePreview(data);}catch{}return normalizePreview(createSeed());}

export default function ConnectedCommissionWorkspace({initialState}:{initialState?:State}) {

  const [state,setState]=useState<State>(()=>initialState?normalizePreview(initialState):savedState());const [selectedRun,setSelectedRun]=useState(()=>currentRun(initialState?normalizePreview(initialState):savedState()).id);

  const [lastViewed,setLastViewed]=useState(()=>{try{return initialState?'':localStorage.getItem(LAST_VIEW)||'';}catch{return '';}});

  function selectRun(id:string){setSelectedRun(id);setLastViewed(id);if(!initialState){try{localStorage.setItem(LAST_VIEW,id);}catch{ /* Local storage availability is reported by the main save effect. */ }}}

  const stateRef=useRef(state);stateRef.current=state;

  const [focus,setFocus]=useState<Focus|null>(()=>initialState?null:routeFocus());const [backstack,setBackstack]=useState<Focus[]>([]);const drafts=useRef<Record<string,unknown>>({});const [role,setRole]=useState<Role>('OWNER');const [message,setMessage]=useState('');const [error,setError]=useState('');

  const [draftRender,setDraftRender]=useState(0);const [draftGeneration,setDraftGeneration]=useState(0);const positions=useRef<Record<string,{scroll:number;control:number}>>({});
  const [scenario,setScenario]=useState('monthly');const panel=useRef<HTMLElement>(null);const trigger=useRef<HTMLElement|null>(null);

  const run=state.runs.find(r=>r.id===selectedRun)||currentRun(state);const writable=role==='OWNER';
  const scope=focus?focus.kind+':'+focus.id:'workspace';const facts=focus?draftFacts(state,focus,run):{};const baseline=drafts.current[draftBaseKey(scope)] as Record<string,string>|undefined;const draftChanges=baseline?draftDifferences(baseline,facts):[];
  function clearDraft(){for(const key of Object.keys(drafts.current))if(key.startsWith(scope+':')||key===draftBaseKey(scope))delete drafts.current[key];setDraftGeneration(n=>n+1);setError('');}
  function reviewedDraft(){drafts.current[draftBaseKey(scope)]=structuredClone(facts);setDraftGeneration(n=>n+1);setError('');}

  useEffect(()=>{if(initialState)return;try{if(!localStorage.getItem(STORE))localStorage.setItem(STORE,JSON.stringify(stateRef.current));}catch{setError('Browser storage is unavailable. Changes cannot be safely saved.');}

    const refresh=(event:StorageEvent)=>{if(event.key===STORE){const next=savedState();stateRef.current=next;setState(next);setMessage('Saved records changed in another view. Review the updated facts before confirming.');}};

    window.addEventListener('storage',refresh);return()=>window.removeEventListener('storage',refresh);

  },[initialState]);

  useEffect(()=>{if(focus){const prior=positions.current[focus.kind+':'+focus.id];const controls=panel.current?.querySelectorAll<HTMLElement>('input,select,textarea,button,a,summary');if(prior){(controls?.[prior.control]||panel.current)?.focus();if(typeof window.scrollTo==='function')window.scrollTo(0,prior.scroll);}else panel.current?.focus();}else trigger.current?.focus();},[focus?.kind,focus?.id]);

  useEffect(()=>{if(initialState)return;const restore=()=>{const value=routeFocus();setFocus(value);setBackstack([]);if(value&&['report','finish','approve','calculations','schedule'].includes(value.kind)&&stateRef.current.runs.some(r=>r.id===value.id))setSelectedRun(value.id);};restore();window.addEventListener('popstate',restore);window.addEventListener('hashchange',restore);return()=>{window.removeEventListener('popstate',restore);window.removeEventListener('hashchange',restore);};},[initialState]);

  function open(value:Focus|null){if(value&&!focus)trigger.current=document.activeElement as HTMLElement;if(value&&focus&&(value.kind!==focus.kind||value.id!==focus.id)){const controls=Array.from(panel.current?.querySelectorAll<HTMLElement>('input,select,textarea,button,a,summary')||[]);positions.current[focus.kind+':'+focus.id]={scroll:window.scrollY,control:controls.indexOf(document.activeElement as HTMLElement)};setBackstack([...backstack,focus]);}if(!value)setBackstack([]);setFocus(value);if(!initialState)writeRoute(value);setError('');}

  function commit(command:Command){try{const before=stateRef.current;if(baseline&&focus&&draftDifferences(baseline,draftFacts(before,focus,run)).length)throw Error('Compare the changed saved facts before applying your preserved entries.');const repository=new LocalCommissionRepository(()=>initialState?stateRef.current:savedState(),next=>{if(!initialState)localStorage.setItem(STORE,JSON.stringify(next));});const next=repository.execute(command,before.revision,role);stateRef.current=next;setState(next);if(focus){for(const key of Object.keys(drafts.current))if(key.startsWith(scope+':')||key===draftBaseKey(scope))delete drafts.current[key];}setError('');setMessage(next.revision===before.revision?'Already recorded. Nothing was counted twice.':next.events[0]?.title||'Saved');return true;}catch(e){setError((e as Error).message);return false;}}

  function refreshSaved(){if(initialState)return;const next=savedState();stateRef.current=next;setState(next);setError('');setMessage('Saved records refreshed. Review any unfinished choices against the current evidence.');}

  function resetLocal(next:State){if(!initialState)localStorage.setItem(STORE,JSON.stringify(next));stateRef.current=next;setState(next);}

  const props:ViewProps={state,run,writable,commit,open};const snapshot=latest(run),lines=run.status==='OPEN'?calculations(state,run):snapshot?.lines||[],queue=issues(state,run);

  const total=run.status==='OPEN'?sum(lines.map(l=>l.employee)):snapshot?.total||0;const held=lines.filter(l=>l.held);const agency=sum(lines.map(l=>l.agency));const action=nextAction(state,run);

  function primary(){if(action.target==='add')return open({kind:'add',id:'library'});if(action.target==='next'){if(commit({type:'NEXT'})){setSelectedRun(stateRef.current.runs.find(r=>r.status==='OPEN')?.id||currentRun(stateRef.current).id);open(null);}return;}if(action.target==='approve')return open({kind:'approve',id:run.id});if(action.target==='submit'||action.target==='payment')return open({kind:'finish',id:run.id});const issue=queue.find(q=>q.id===action.target);if(issue)open(issue.ref.kind==='run'?{kind:'report',id:run.id}:issue.ref);}

  return <DraftContext.Provider value={drafts}><div className="cw-app">

    <div className="cw-preview-bar"><strong>Local CRM preview</strong><span>Fictional records · Saved only in this browser · Report emails disabled</span><details><summary>Preview options</summary><div className="cw-preview-options"><a href="./api.html">Inspect the CRM-connected screen</a><Field label="Fictional case"><Select value={scenario} onChange={e=>setScenario(e.target.value)}><option value="monthly">Monthly workflow</option><option value="historical">Last payroll pattern · $536.80</option><option value="large">Large statement · 240 rows</option><option value="agency">Agency-bill retained commission</option></Select></Field><Button onClick={()=>{if(window.confirm('Replace this browser’s fictional changes with the selected case?')){const next=createSeed(scenario as Parameters<typeof createSeed>[0]);drafts.current={};resetLocal(next);setSelectedRun('current');open(null);setMessage('Fictional case loaded');}}}>Reset to selected case</Button><p>Fictional current date: {dateLabel(state.today)}</p><Button disabled={state.today>=run.payday} onClick={()=>{resetLocal({...state,today:run.payday,revision:state.revision+1});setMessage("Fictional clock advanced to payday. No payment has been recorded.");}}>Advance preview to payday</Button><Field label="Preview access"><Select value={role} onChange={e=>setRole(e.target.value as Role)}><option value="OWNER">Owner</option><option value="READER">Read-only colleague</option></Select></Field></div></details></div>

    <div className="cw-shell"><aside className="cw-nav"><img src="/logo.png" alt="HOA Insurance Agency"/><nav aria-label="CRM"><Button variant="inverse" onClick={()=>{setSelectedRun(currentRun(state).id);open(null);}}>Commissions</Button><Button variant="inverse" onClick={()=>open({kind:'records',id:'all'})}>CRM records</Button><Button variant="inverse" onClick={()=>open({kind:'settings',id:'settings'})}>Workflow settings</Button><Button variant="inverse" onClick={()=>open({kind:'activity',id:'all'})}>Activity</Button></nav><small>{writable?'Morgan Lee · Owner':'Read-only colleague'}<br/>Fictional workspace</small></aside>

    <main className="cw-main"><header className="lead-workspace-header"><div className="lead-workspace-title"><div><p className="lead-workspace-eyebrow">Commission workspace</p><h1>{run.name}</h1></div><div className="cw-actions">{lastViewed!==run.id&&state.runs.some(r=>r.id===lastViewed)&&<Button variant="link" onClick={()=>{selectRun(lastViewed);open(null);}}>Resume last viewed</Button>}<Button variant="link" onClick={()=>open({kind:'history',id:'all'})}>History</Button><Button onClick={()=>open({kind:'add',id:'library'})} disabled={!writable}>Receive statement</Button></div></div>

      <dl className="cw-facts"><div><dt>Status</dt><dd><span className={`cw-status ${run.status==='PAID'?'complete':''}`}>{runStatus(state,run)}</span></dd></div><div><dt>Payday</dt><dd><button className="cw-text-button" onClick={()=>open({kind:'schedule',id:run.id})}>{dateLabel(run.payday)}</button></dd></div><div><dt>Receipts through</dt><dd>{dateLabel(run.cutoff)}</dd></div><div><dt>Agency receipts</dt><dd><button className="cw-text-button" onClick={()=>open({kind:'calculations',id:run.id})}>{money(agency)}</button></dd></div><div><dt>Employee earnings</dt><dd><button className="cw-text-button" onClick={()=>open({kind:'calculations',id:run.id})}>{money(total)}</button></dd></div><div><dt>Held source rows</dt><dd>{new Set(held.map(l=>l.rowId)).size}</dd></div></dl>

      <nav className="cw-phases" aria-label="Payroll progress">{['Prepare','Review','Finish'].map((name,i)=><button key={name} aria-current={phase(state,run)===name?'step':undefined} onClick={()=>open(name==='Prepare'?{kind:'add',id:'library'}:name==='Review'?{kind:run.status==='OPEN'?'approve':'calculations',id:run.id}:{kind:'finish',id:run.id})}><span>{i+1}</span>{name}{(run.status!=='OPEN'||name==='Prepare'&&run.statementIds.length>0)&&name!=='Finish'?' ✓':''}</button>)}</nav>

    </header>

    {!writable&&<p className="cw-notice">You can review records. Morgan Lee (Owner) completes commission decisions and payroll approval.</p>}

    <div role="status" className="cw-live">{message}</div>{error&&!focus&&<div role="alert" className="cw-error">{error}{!initialState&&<Button onClick={refreshSaved}>Refresh saved records</Button>}</div>}

    <div className={`cw-layout ${focus?'has-inspector':''}`}><div className="cw-work">

      <section className={`lead-next-work cw-card ${queue.length?'needs-attention':''}`} aria-labelledby="next-action"><span className="lead-brief-eyebrow">Next action</span><h2 id="next-action">{action.title}</h2><p>{action.detail}</p>{!focus&&<Button variant="primary" onClick={primary} disabled={!writable&&action.target==='next'}>{action.action}</Button>}</section>

      {(run.status==='PAID'||run.status==='COMPLETE')?<section className="cw-card"><h2>Completed payroll</h2><p className="cw-large-money">{run.status==='COMPLETE'?'No employee payment due':money(paid(run))+' paid'}</p><p>Approved {dateLabel(snapshot!.approvedOn)}{run.submitted?' · Submitted '+dateLabel(run.submitted.sentOn):''}</p>{run.payments.map(p=><p key={p.id}>{money(p.amount)} · {dateLabel(p.paidOn)} · {p.reference}</p>)}<RecordLink open={open} refValue={{kind:'report',id:run.id}}>Open preserved report and event history</RecordLink></section>:<>

      {run.status==='OPEN'&&queue.length>0&&<section className="cw-card" aria-labelledby="decisions"><div className="cw-heading"><h2 id="decisions">Needs your decision <span className="cw-count">{queue.length}</span></h2>{!queue.length&&run.statementIds.length>0&&<span className="cw-good">Ready to review</span>}</div>{queue.length?<ul className="cw-decisions">{queue.map((issue,index)=><li key={issue.id}><div><strong>{issue.title}</strong><p>{issue.detail}</p><small>{issue.owner} · {issue.rowIds.length?`${issue.rowIds.length} linked ${issue.rowIds.length===1?'row':'rows'}`:'Run requirement'}</small></div>{(index>0||focus)&&<Button onClick={()=>open(issue.ref.kind==='run'?{kind:'report',id:run.id}:issue.ref)}>{issue.action}</Button>}</li>)}</ul>:<p>{run.statementIds.length?'Known facts are connected. Review the totals and approve when ready.':'Add statements to automatically prepare matches, receipts and calculations.'}</p>}</section>}

      <section className="cw-card"><div className="cw-heading"><h2>Statements & receipts</h2><span className="cw-muted">{run.statementIds.length} included</span></div>{!run.statementIds.length?<div className="cw-empty"><h3>Your saved documents are ready</h3><p>Two fictional statements and their receipt evidence are available. Add both together to begin.</p><Button onClick={()=>open({kind:'add',id:'library'})}>Choose saved statements</Button></div>:<ul className="cw-statements">{state.statements.filter(s=>run.statementIds.includes(s.id)).map(st=><li key={st.id}><div><RecordLink open={open} refValue={{kind:'statement',id:st.id}}><strong>{st.name}</strong></RecordLink><p>{statementRows(st).length} policy rows · {st.rows.filter(r=>r.summary).length} summary rows separated</p><div className="cw-inline-links">{state.receipts.filter(r=>r.portions[st.id]).map(r=><RecordLink key={r.id} open={open} refValue={{kind:'receipt',id:r.id}}>{r.reference} · {dateLabel(r.receivedOn)}</RecordLink>)}</div></div><div className="cw-amount"><strong>{money(st.total)}</strong><small>{money(receivedFor(state,st.id,run))} received in scope</small></div></li>)}</ul>}</section>

      {lines.length>0&&<section className="cw-card"><div className="cw-heading"><h2>Employee totals</h2><Button variant="link" onClick={()=>open({kind:'calculations',id:run.id})}>How these are calculated</Button></div>{[...new Set((snapshot&&run.status!=='OPEN'?snapshot.lines:lines).filter(l=>l.employeeId&&l.employeeId!=='HOUSE').map(l=>l.employeeId))].map(id=><div className="cw-total" key={id}><div><strong>{employeeName(state,id)}</strong><small>Saved agreement · rounded per source line</small></div><strong>{money(sum((snapshot&&run.status!=='OPEN'?snapshot.lines:lines).filter(l=>l.employeeId===id).map(l=>l.employee)))}</strong></div>)}{held.length>0&&<details><summary>{new Set(held.map(l=>l.rowId)).size} held rows · excluded from employee pay</summary>{held.map((l,i)=><p key={i}>{l.held} · <RecordLink open={open} refValue={{kind:'statement',id:l.statementId}}>Review source</RecordLink></p>)}</details>}</section>}

      </>}

    </div>

    {focus?<section ref={panel} tabIndex={-1} className="cw-inspector cw-card" aria-label={recordLabel(state,focus)}><div className="cw-inspector-heading"><h2>{recordLabel(state,focus)}</h2><Button onClick={()=>open(null)} aria-label="Back to payroll">Back to payroll</Button></div>{backstack.length>0&&<Button variant="link" onClick={()=>{setFocus(backstack.at(-1)!);if(!initialState)writeRoute(backstack.at(-1)!,true);setBackstack(backstack.slice(0,-1));setError('');}}>Return to previous record</Button>}{error&&<div role="alert" className="cw-error">{error}{!initialState&&<Button onClick={refreshSaved}>Refresh saved records</Button>}</div>}{baseline&&<details open={draftChanges.length>0} className="cw-draft-review"><summary>{draftChanges.length?'Saved facts changed · compare your draft':'Unfinished entries kept privately'}</summary>{draftChanges.length>0&&<><p role="alert">Your entries are kept. Compare these saved changes before continuing; nothing has been approved.</p><dl>{draftChanges.map(change=><div key={change.label}><dt>{change.label}</dt><dd>{change.before.slice(0,180)} → <strong>{change.after.slice(0,180)}</strong></dd></div>)}</dl><Button onClick={reviewedDraft}>I compared the changes · keep my entries</Button></>}<Button onClick={clearDraft}>Discard unfinished entries</Button></details>}<DraftScopeContext.Provider value={scope}><DraftFactsContext.Provider value={{facts,changed:()=>setDraftRender(draftRender+1)}}><fieldset className="cw-draft-fields" disabled={draftChanges.length>0}><Inspector key={`${focus.kind}:${focus.id}:${focus.version||''}:${draftGeneration}`} focus={focus} {...props} selectRun={id=>{selectRun(id);open(null);}}/></fieldset></DraftFactsContext.Provider></DraftScopeContext.Provider></section>:<aside className="cw-context"><section className="cw-card"><h2>Linked records</h2><p>Open any source without losing your place.</p><ul>{[...new Set(lines.map(l=>l.accountId).filter(Boolean))].map(id=><li key={id}><RecordLink open={open} refValue={{kind:'account',id}}>{state.accounts.find(a=>a.id===id)?.name}</RecordLink></li>)}</ul><Button variant="link" onClick={()=>open({kind:'records',id:'all'})}>Find CRM records</Button></section><section className="cw-card lead-recent-work"><div className="cw-heading"><h2>Recent activity</h2><Button variant="link" onClick={()=>open({kind:'activity',id:'all'})}>View all</Button></div><ol>{state.events.slice(0,4).map(e=><li key={e.id}><span className="lead-event-dot"/><div><strong>{e.title}</strong><span>{dateLabel(e.on)}</span></div></li>)}</ol></section><section className="cw-card cw-safeguards"><strong>Approval stays with you</strong><p>Only unresolved facts need a decision. Approval, submission and actual payment remain separate.</p><small>Report emails disabled</small></section></aside>}

    </div><footer className="cw-footer">Local fictional workspace · No production connection or email delivery</footer></main></div>

  </div></DraftContext.Provider>;

}



export function CalculationList({state,run,open}:ViewProps){const lines=run.status==='OPEN'?calculations(state,run):latest(run)?.lines||[];return <><p>Every amount is tied to the saved policy, dated agreement, statement and actual receipt. Agency commission and employee earnings are separate.</p><div className="cw-calculations">{lines.map((l,i)=><article key={`${l.rowId}-${i}`}><div className="cw-heading"><RecordLink open={open} refValue={{kind:'account',id:l.accountId}}>{state.accounts.find(a=>a.id===l.accountId)?.name||'Policy not matched'}</RecordLink><strong>{money(l.employee)}</strong></div><p>{employeeName(state,l.employeeId)} · {money(l.agency)} × {l.rateBps/100}%</p><small>{l.held||l.explanation}</small><div className="cw-inline-links"><RecordLink open={open} refValue={{kind:'policy',id:l.policyId}}>{state.policies.find(p=>p.id===l.policyId)?.number||'Find policy'}</RecordLink>{l.agreementId&&<RecordLink open={open} refValue={{kind:'agreement',id:l.agreementId}}>Agreement</RecordLink>}<RecordLink open={open} refValue={{kind:'statement',id:l.statementId}}>Statement</RecordLink>{l.receiptIds.map(id=><RecordLink key={id} open={open} refValue={{kind:'receipt',id}}>Receipt</RecordLink>)}</div></article>)}</div></>;}
