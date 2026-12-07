import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider, Navigate, Outlet, Link } from 'react-router-dom';
import AccountDetail from '../../src/pages/AccountDetail';
import CarrierDetail from '../../src/pages/CarrierDetail';
import Relationships from '../../src/pages/Relationships';
import RelationshipDetail from '../../src/pages/RelationshipDetail';
import Settings from '../../src/pages/Settings';
import { AdminContext } from '../../src/lib/auth';
import { EditProtectionProvider } from '../../src/lib/editProtection';
import type { UserProfile } from '../../src/lib/client';
import { scenario } from './fixtures';
import '../../src/styles.css';
import './review.css';
const profile = { userId: 'rep-alex', email: 'alex@example.invalid', firstName: 'Alex', lastName: 'Sales (fictional)', role: 'OWNER', onboardingComplete: true } as UserProfile;
function Review() {
  return <AdminContext.Provider value={scenario !== 'read-only'}><EditProtectionProvider>
    <div className="record-review-shell"><aside className="record-review-brand"><img src="/logo.png" alt="HOA Insurance Agency"/><p>INSURANCE BUILT FOR ASSOCIATIONS</p><strong>Design review</strong><nav aria-label="Review pages"><Link to="/accounts/maple">Maple Grove lead</Link><Link to="/carriers/market-one">Carrier record</Link><Link to="/relationships">Relationships</Link><Link to="/settings?tab=agency">Settings</Link></nav></aside>
    <main><div className="record-review-tools"><div><strong>Local layout review</strong><p>Fictional records · Changes reset on reload · No emails or live services</p></div><nav aria-label="Review scenarios"><a href="/accounts/maple">Editable lead</a><a href="/accounts/maple?scenario=read-only">Read-only</a><a href="/accounts/maple?scenario=client">Client tabs</a></nav></div><Outlet/></main></div>
  </EditProtectionProvider></AdminContext.Provider>;
}
const router = createBrowserRouter([{element:<Review/>,children:[
  {path:'/accounts/:id',element:<AccountDetail profile={profile}/>},
  {path:'/carriers/:id',element:<CarrierDetail/>},
  {path:'/relationships',element:<Relationships/>},
  {path:'/relationships/:id',element:<RelationshipDetail/>},
  {path:'/settings',element:<Settings profile={profile}/>},
  {path:'*',element:<Navigate to="/accounts/maple" replace/>},
]}]);
const root = createRoot(document.getElementById('root')!);
root.render(<RouterProvider router={router}/>);
if (import.meta.hot) import.meta.hot.dispose(() => root.unmount());
