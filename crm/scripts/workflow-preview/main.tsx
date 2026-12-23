import {createRoot} from 'react-dom/client';
import {useState} from 'react';
import SalesWorkflowSettings from '../../src/components/SalesWorkflowSettings';
import PolicyHandoffs from '../../src/components/PolicyHandoff';
import {scenario,team} from './fixtures';
import '../../src/styles.css';
import './review.css';

function Review(){
  const [policy,showPolicy]=useState(location.pathname.startsWith('/accounts/'));
  const [revision,refresh]=useState(0);
  function change(){refresh(v=>v+1);}
  return <>
    <header className="test-mast">
      <img src="/logo.png" alt="HOA Insurance Agency"/>
      <div><strong>Workflow review</strong><span>Local only · Fictional records · Delivery off</span></div>
      <button onClick={()=>location.reload()}>Reset example</button>
    </header>
    <main className="test-stage" onClickCapture={e=>{
      if(!(e.target instanceof Element))return;
      const link=e.target.closest('a');
      if(link?.closest('.route-review') || link?.closest('.handoff-resources')){
        e.preventDefault();showPolicy(true);
      }
    }}>
      <div className="test-controls">
        <nav><button aria-pressed={!policy} onClick={()=>showPolicy(false)}>Admin settings</button>
        <button aria-pressed={policy} onClick={()=>showPolicy(true)}>Maple Run · Policies</button></nav>
        {policy?<><label>Viewing as <select value={scenario.actor} onChange={e=>{scenario.actor=e.target.value;change();}}>
          {team.filter(u=>u.userId!=='other').map(u=><option value={u.userId} key={u.userId}>{u.name}</option>)}
        </select></label>
        <label><input type="checkbox" checked={scenario.issued} onChange={e=>{scenario.issued=e.target.checked;change();}}/> Invoice issued</label></>:
          <label><input type="checkbox" checked={scenario.repUnavailable} onChange={e=>{scenario.repUnavailable=e.target.checked;change();}}/> Unverified rep email · Refresh preview after changes</label>}
      </div>
      <section hidden={policy}><SalesWorkflowSettings/></section>
      {policy&&<section className="card" key={revision}><h2>Maple Run Condominium Association</h2><PolicyHandoffs accountId="maple-run" policyNumbers={{maple:'DEMO-2027'}}/></section>}
    </main>
  </>;
}
createRoot(document.getElementById('root')!).render(<Review/>);
