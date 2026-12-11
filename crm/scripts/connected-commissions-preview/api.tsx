import {createRoot} from 'react-dom/client';
import {createBrowserRouter,RouterProvider} from 'react-router-dom';
import '../../src/styles.css';
import '../../src/pages/Commissions.css';
import {CommissionView} from '../../src/features/commissions/CommissionsPage';
import {EditProtectionProvider} from '../../src/lib/editProtection';
import './api-preview.css';
function Preview(){return <><div className="api-preview-notice">Local layout preview · fictional records · no live connection, saves or emails <nav aria-label="Preview scenarios"><a href="?scenario=prepare">Prepare</a><a href="?scenario=review">Review</a><a href="?scenario=finish">Finish</a><a href="?scenario=completed">Completed</a></nav></div><div className="shell"><aside className="api-preview-sidebar"><strong>HOA | INSURANCE AGENCY</strong><span>Dashboard</span><span>Profitability</span><strong aria-current="page">Commissions</strong><span>Leads</span><span>Clients</span><span>Carriers</span><span>Relationships</span><span>Settings</span></aside><div className="api-preview-content"><div className="api-preview-search">Search accounts, relationships, contacts, policies, documents…</div><main className="main"><EditProtectionProvider><CommissionView owner/></EditProtectionProvider></main></div></div></>}
const router=createBrowserRouter([{path:'*',element:<Preview/>}]);
createRoot(document.getElementById('root')!).render(<RouterProvider router={router}/>);
