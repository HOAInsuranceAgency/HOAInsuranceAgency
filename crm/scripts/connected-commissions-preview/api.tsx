import {createRoot} from 'react-dom/client';
import '../../src/styles.css';
import CrmCommissionWorkspace from '../../src/features/commissions/CrmCommissionWorkspace';
import {CommissionWorkflowContext} from '../../src/lib/commissionWorkflow';
import {data} from './api-fixtures';
createRoot(document.getElementById('root')!).render(<div className="shell"><main className="main" style={{maxWidth:1400,width:'100%',margin:'0 auto'}}><div className="card"><strong>CRM API integration preview · fictional data</strong><p>This is the CRM-connected page using local service responses. Saving, approval, downloads and delivery are disabled here.</p><a href="./">Open the interactive fictional workflow</a></div><CommissionWorkflowContext.Provider value={{target:{tab:'run'},navigate:()=>{},storageKey:'fictional-api-preview'}}><CrmCommissionWorkspace data={data} refresh={async()=>{}} denied={()=>{}} renderPolicySetup={()=> <p>Policy editing uses the existing CRM policy-link editor in the application. This service-response preview is read only.</p>}/></CommissionWorkflowContext.Provider></main></div>);
