import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider, Navigate } from 'react-router-dom';
import AccountDetail from '../../src/pages/AccountDetail';
import { AdminContext } from '../../src/lib/auth';
import { EditProtectionProvider } from '../../src/lib/editProtection';
import type { UserProfile } from '../../src/lib/client';
import { scenario } from './fixtures';
import '../../src/styles.css';
import './review.css';
const profile = { userId: 'rep-alex', email: 'alex@example.invalid', firstName: 'Alex', lastName: 'Sales (fictional)', role: 'OWNER', onboardingComplete: true } as UserProfile;
function Review() {
  return <AdminContext.Provider value={scenario !== 'read-only'}><EditProtectionProvider>
    <div className="record-review-shell"><aside className="record-review-brand"><img src="/logo.png" alt="HOA Insurance Agency"/><p>INSURANCE BUILT FOR ASSOCIATIONS</p><strong>Lead record review</strong><p>Maple Grove</p></aside>
    <main><div className="record-review-tools"><div><strong>Local layout review</strong><p>Fictional records · Changes reset on reload · No emails or live services</p></div><nav aria-label="Review scenarios"><a href="/accounts/maple">Editable lead</a><a href="/accounts/maple?scenario=read-only">Read-only</a><a href="/accounts/maple?scenario=client">Client tabs</a></nav></div><AccountDetail profile={profile}/></main></div>
  </EditProtectionProvider></AdminContext.Provider>;
}
const router = createBrowserRouter([{path:'/accounts/:id',element:<Review/>},{path:'*',element:<Navigate to="/accounts/maple" replace/>}]);
const root = createRoot(document.getElementById('root')!);
root.render(<RouterProvider router={router}/>);
if (import.meta.hot) import.meta.hot.dispose(() => root.unmount());
