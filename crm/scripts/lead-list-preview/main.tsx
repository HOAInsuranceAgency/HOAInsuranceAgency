import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, Route, Routes } from 'react-router-dom';
import AccountsList from '../../src/pages/AccountsList';
import { AccountsListDataProvider } from '../../src/lib/accountsListData';
import { ReportContext } from '../../src/components/ReportDownload';
import { scenario } from './fixtures';
import '../../src/styles.css';
import './review.css';
function Review() {
  return <div className="list-review"><aside><img src="/logo.png" alt="HOA Insurance Agency"/><p>INSURANCE BUILT FOR ASSOCIATIONS</p><a href="/">Leads</a><span>LOCAL REVIEW</span></aside><main>
    <div className="list-review-notice"><div><strong>Lead list review</strong><p>Fictional records · No connected services. Saved views remain in this browser; sample record edits reset on reload.</p></div><nav aria-label="Review scenarios"><a href="/">Administrator</a><a href="/?scenario=rep">Salesperson</a><a href="/?scenario=read-only">Read-only</a><a href="/?scenario=saved-error">Saved-view error</a></nav></div>
    <BrowserRouter><AccountsListDataProvider><ReportContext.Provider value={{disabled:false,asOf:null,isTest:true}}><Routes>
      <Route path="/" element={<AccountsList stage="LEAD" viewScope={`review-${scenario}:${scenario==='admin'?'ADMIN':'PRODUCER'}`}/>}/>
      <Route path="*" element={<section className="card"><h1>Record navigation</h1><p>The CRM opens the selected record or the new-lead form here. This focused preview covers the list release only.</p><Link to="/">Back to leads</Link></section>}/>
    </Routes></ReportContext.Provider></AccountsListDataProvider></BrowserRouter>
  </main></div>;
}
createRoot(document.getElementById('root')!).render(<Review/>);
