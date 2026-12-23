import { useLiveMembership } from "./lib/useLiveMembership";
import { HostedDuplicates } from "./features/duplicates/HostedDuplicates";
import { duplicateRecordsPath } from "./features/duplicates/settings";
import { useDuplicates } from "./features/duplicates/integration";
import { LiveUpdatesProvider } from "./lib/LiveUpdatesProvider";
import { Button } from "./components/ui/Button";
import { Select } from "./components/ui/Select";
import Relationships from "./pages/Relationships";
import RelationshipDetail from "./pages/RelationshipDetail";
import FrontSidebar from "./pages/FrontSidebar";
import { useEffect, useRef, useState } from "react";
import { Navigate, NavLink, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { Authenticator, useAuthenticator } from "@aws-amplify/ui-react";
import type { AuthUser } from "aws-amplify/auth";
import { client, type UserProfile } from "./lib/client";
import { listAllPages } from "../../shared/pagination";
import { useAsyncResource } from "./lib/useAsyncResource";
import { loadProducerLicenses, type SavedProducerLicense } from "./lib/producerOnboarding";
import CopyValue from "./components/CopyValue";
import {
  EMPTY_IDENTIFIERS,
  type AgencyIdentifiers as AgencyIdentifierValues,
} from "./lib/agencySettings";
import { subscribeAgencyIdentifiers } from './lib/agencyIdentifiersSubscription';
import {
  AdminContext,
  OwnerContext,
  fetchUserGroups,
  roleFromGroups,
  rolesFromGroups,
  type Role,
  useIsAdmin,
  useIsOwner,
} from "./lib/auth";
import { clearActiveRole, restoreActiveRole, setActiveRole } from "./lib/activeRole";
import MagicLinkSignIn from "./components/MagicLinkSignIn";
import Dashboard from "./pages/Dashboard";
import Commissions from "./pages/Commissions";
import OwnerProfitability from "./pages/OwnerProfitability";
import AccountsList from "./pages/AccountsList";
import { AccountsListDataProvider } from "./lib/accountsListData";
import AccountDetail from "./pages/AccountDetail";
import NewLead from "./pages/NewLead";
import Carriers from "./pages/Carriers";
import CarrierDetail from "./pages/CarrierDetail";
import Onboarding from "./pages/Onboarding";
import Settings from "./pages/Settings";
import SearchResults from "./pages/SearchResults";
import UniversalSearch from "./components/UniversalSearch";
import QuotesList from "./pages/QuotesList";
import PoliciesList from "./pages/PoliciesList";
import { useEditProtection } from "./lib/editProtection";
import { clearNewLeadDrafts, clearOtherUsersLeadDrafts, LeadDraftScope } from "./lib/newLeadDraft";

export default function App() {
  return (
    <Authenticator.Provider>
      <AuthGate />
    </Authenticator.Provider>
  );
}

/**
 * Passwordless email links and Google. Authenticator.Provider supplies the
 * auth context headlessly and restores the session after the OAuth callback.
 */
function AuthGate() {
  const { authStatus, user, signOut } = useAuthenticator((ctx) => [
    ctx.authStatus,
    ctx.user,
  ]);

  if (authStatus === "authenticated" && user) {
    return <ProfileGate key={user.userId} user={user} signOut={signOut} />;
  }

  // On reload, authStatus is "configuring" while Amplify restores the
  // stored session. Show a neutral splash (not the login screen) so an
  // already-signed-in user never sees a sign-in flash. Only render the
  // sign-in screen once we're definitively unauthenticated — unless the
  // URL carries a magic-link token, which must reach MagicLinkSignIn
  // immediately to complete the flow.
  const hasMagicToken = window.location.hash.includes("magic=");
  if (authStatus === "configuring" && !hasMagicToken) {
    return <div className="auth-screen" aria-busy="true" />;
  }

  return (
    <div className="auth-screen">
      <MagicLinkSignIn embedded={/^\/front-sidebar\/?$/.test(window.location.pathname)} />
    </div>
  );
}

function ProfileGate({ user, signOut }: { user: AuthUser; signOut: () => void }) {
  const navigate = useNavigate();
  const { requestLeave, cancelPending } = useEditProtection();
  useEffect(() => { clearOtherUsersLeadDrafts(user.userId); }, [user.userId]);
  const roleSessionVersion = useRef(0);
  const sessionMounted = useRef(true);
  const guardedSignOut = () => {
    const version = roleSessionVersion.current;
    requestLeave(() => {
      if (!sessionMounted.current || version !== roleSessionVersion.current) return;
      clearNewLeadDrafts(); signOut();
    });
  };
  // Profile and Cognito groups resolve behind ONE loading gate: settling
  // admin status after first paint would flash the admin-only controls
  // into (or out of) a page that's already on screen. That is why this is a
  // single hook over a tuple rather than one hook per read.
  const { data, loading, error, refetch, setData, invalidate } = useAsyncResource(
    async () => {
      // A queued action belongs to the membership snapshot that requested it.
      cancelPending();
      const version = ++roleSessionVersion.current;
      clearActiveRole();
      const [rows, gs] = await Promise.all([
        listAllPages(async (nextToken) => {
          const result = await client.models.UserProfile.listUserProfileByUserId(
            { userId: user.userId }, { nextToken },
          );
          if (result.errors?.length) {
            throw new Error(result.errors[0].message || "Couldn't load your profile.");
          }
          return result;
        }),
        fetchUserGroups(true),
      ]);
      const profile = rows[0] ?? null;
      // Adding PRODUCER to an already onboarded staff/admin profile still
      // requires producer details, including a license saved in the database.
      const producerLicenses = profile && gs.includes("PRODUCER")
        ? await loadProducerLicenses(profile.id)
        : [];
      const activeRole = version === roleSessionVersion.current
        ? restoreActiveRole(user.userId, gs)
        : roleFromGroups(gs);
      return { profile, groups: gs, activeRole, producerLicenses };
    },
    [user.userId],
    {
      initialData: { profile: null as UserProfile | null, groups: [] as string[], activeRole: "STAFF" as Role, producerLicenses: [] as SavedProducerLicense[] },
      errorMessage: "Couldn't load your profile.",
    }
  );
  const { profile, groups, activeRole, producerLicenses } = data;
  const latestMembership = useRef(data);
  latestMembership.current = data;
  useLiveMembership({ enabled: !loading && !!profile && !error, groups,
    onChanged: () => { void refetch(); },
    onDenied: failure => { ++roleSessionVersion.current; cancelPending(); clearActiveRole(); invalidate(failure); },
  });
  useEffect(() => {
    sessionMounted.current = true;
    const refreshRoles = () => { void refetch(); };
    window.addEventListener("team-roles-changed", refreshRoles);
    return () => {
      sessionMounted.current = false;
      roleSessionVersion.current++;
      cancelPending();
      window.removeEventListener("team-roles-changed", refreshRoles);
      clearActiveRole();
    };
  }, [refetch, cancelPending]);

  function switchRole(role: Role) {
    if (!groups.includes(role) || role === activeRole) return;
    const version = roleSessionVersion.current;
    requestLeave(() => {
      if (!sessionMounted.current || version !== roleSessionVersion.current) return;
      const current = latestMembership.current;
      if (!current.groups.includes(role) || role === current.activeRole) return;
      clearNewLeadDrafts(user.userId);
      setActiveRole(user.userId, role, current.groups);
      setData(current => ({ ...current, activeRole: role }));
      // A record or settings page from the previous view may be inaccessible.
      // Remounting the shell also discards its old results and subscriptions.
      navigate(role === "ADMIN" || role === "OWNER" ? "/" : "/leads", { replace: true });
    });
  }

  // This read used to have no catch at all: a failed profile/groups fetch
  // left "Loading…" on screen forever. It is the app's front door, so the
  // failure gets a real screen with a way out.
  if (error) {
    return (
      <div className="main">
        <div className="card" style={{ maxWidth: 480, textAlign: "center", marginTop: 40 }}>
          <h2>Couldn't load your profile</h2>
          <p className="error-text">{error}</p>
          <p className="muted small">
            You're signed in — this is the profile read failing, so a retry
            usually clears it.
          </p>
          <div className="form-actions" style={{ justifyContent: "center" }}>
            <Button variant="primary"  onClick={() => void refetch()}>
              Try again
            </Button>
            <Button variant="secondary"  onClick={guardedSignOut}>
              Sign out
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (loading) return <div className="main">Loading…</div>;

  const missingProducerDetails = groups.includes("PRODUCER") &&
    (!profile?.npn?.trim() || producerLicenses.length === 0);
  if (!profile || !profile.onboardingComplete || missingProducerDetails) {
    return (
      <Onboarding
        user={user}
        existing={profile}
        existingLicenses={producerLicenses}
        role={roleFromGroups(groups)}
        roles={rolesFromGroups(groups)}
        onComplete={(p, licenses) => setData((d) => ({ ...d, profile: p, producerLicenses: licenses }))}
      />
    );
  }

  return (
    <OwnerContext.Provider value={activeRole === "OWNER" && groups.includes("OWNER")}>
      <AdminContext.Provider value={(activeRole === "OWNER" || activeRole === "ADMIN") && groups.includes(activeRole)}>
        <LeadDraftScope key={`${user.userId}:${activeRole}`} userId={user.userId} role={activeRole}>
          <LiveUpdatesProvider userId={user.userId} role={activeRole}>
            <HostedDuplicates>
              <Shell key={activeRole} profile={profile} signOut={guardedSignOut} activeRole={activeRole} roles={rolesFromGroups(groups)} onRoleChange={switchRole} />
            </HostedDuplicates>
          </LiveUpdatesProvider>
        </LeadDraftScope>
      </AdminContext.Provider>
    </OwnerContext.Provider>
  );
}

function NotFound() {
  const isAdmin = useIsAdmin();
  return (
    <div className="card" style={{ maxWidth: 480, textAlign: "center", marginTop: 40 }}>
      <h2>Page not found</h2>
      <p className="muted small">That page doesn't exist (or moved).</p>
      <NavLink to={isAdmin ? "/" : "/leads"}>
        <Button variant="primary" >Back to {isAdmin ? "dashboard" : "leads"}</Button>
      </NavLink>
    </div>
  );
}

const iconProps = {
  width: 18,
  height: 18,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
};

function IconGrid() {
  return (
    <svg {...iconProps}>
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <rect x="14" y="14" width="7" height="7" rx="1" />
    </svg>
  );
}

function IconFunnel() {
  return (
    <svg {...iconProps}>
      <path d="M3 4h18l-7 8.5V19l-4 2v-8.5L3 4z" />
    </svg>
  );
}
function IconUsers() {
  return (
    <svg {...iconProps}>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20c0-3.5 3-5.5 6.5-5.5s6.5 2 6.5 5.5" />
      <path d="M16 5a3.5 3.5 0 010 6.6M21.5 20c0-2.8-1.9-4.6-4.5-5.3" />
    </svg>
  );
}
function IconBuilding() {
  return (
    <svg {...iconProps}>
      <path d="M4 21V5a1 1 0 011-1h9a1 1 0 011 1v16" />
      <path d="M15 9h4a1 1 0 011 1v11" />
      <path d="M2 21h20" />
      <path d="M7.5 8h2M7.5 12h2M7.5 16h2M11.5 8h0M18 13h0M18 17h0" />
    </svg>
  );
}
function IconGear() {
  return (
    <svg {...iconProps}>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 00.34 1.87l.06.06a2 2 0 11-2.83 2.83l-.06-.06a1.7 1.7 0 00-1.87-.34 1.7 1.7 0 00-1.03 1.56V21a2 2 0 11-4 0v-.09a1.7 1.7 0 00-1.03-1.56 1.7 1.7 0 00-1.87.34l-.06.06a2 2 0 11-2.83-2.83l.06-.06a1.7 1.7 0 00.34-1.87 1.7 1.7 0 00-1.56-1.03H3a2 2 0 110-4h.09a1.7 1.7 0 001.56-1.03 1.7 1.7 0 00-.34-1.87l-.06-.06a2 2 0 112.83-2.83l.06.06a1.7 1.7 0 001.87.34h.01A1.7 1.7 0 0010 4.09V4a2 2 0 114 0v.09a1.7 1.7 0 001.03 1.56h.01a1.7 1.7 0 001.87-.34l.06-.06a2 2 0 112.83 2.83l-.06.06a1.7 1.7 0 00-.34 1.87v.01A1.7 1.7 0 0019.91 11H20a2 2 0 110 4h-.09a1.7 1.7 0 00-1.56 1.03z" />
    </svg>
  );
}
function IconMenu() {
  return (
    <svg {...iconProps} width={22} height={22}>
      <path d="M3 6h18M3 12h18M3 18h18" />
    </svg>
  );
}
function IconClose() {
  return (
    <svg {...iconProps} width={22} height={22}>
      <path d="M5 5l14 14M19 5L5 19" />
    </svg>
  );
}

function IconCoin() {
  return (
    <svg {...iconProps}>
      <circle cx="9" cy="9" r="7" />
      <path d="M9 5.5v7M11.2 6.8c-.5-.6-1.3-1-2.2-1-1.3 0-2.3.8-2.3 1.8s.9 1.5 2.3 1.7c1.4.2 2.3.7 2.3 1.7s-1 1.8-2.3 1.8c-.9 0-1.7-.4-2.2-1" />
    </svg>
  );
}

// Documents is no longer a destination: its only content was the search,
// which now lives in the top bar on every page (the /documents URL still
// redirects to /search for old bookmarks).
const NAV_ITEMS = [
  { to: "/", end: true, label: "Dashboard", icon: <IconGrid /> },
  { to: "/leads", label: "Leads", icon: <IconFunnel /> },
  { to: "/clients", label: "Clients", icon: <IconUsers /> },
  { to: "/carriers", label: "Carriers", icon: <IconBuilding /> },
  { to: "/settings", label: "Settings", icon: <IconGear /> },
];

/**
 * The agency's identifiers, above the signed-in user in the rail.
 *
 * Subscribed rather than fetched once, so an admin correcting a digit in
 * Settings → Agency is reflected in everyone's sidebar without a reload. It is
 * one row, so the subscription is cheap.
 *
 * Deliberately NOT part of `ProfileGate`'s loading gate. That gate exists to
 * settle admin status before first paint, because admin-only controls flashing
 * in or out is jarring; these are reference numbers, and blocking the whole
 * app's front door on them would trade a real cost for a cosmetic one. If the
 * read fails or the row has never been written, the block renders nothing at
 * all rather than an empty label — and each number appears only once it
 * exists, so an agency that has set two of the three shows two.
 */
function AgencyIdentifiers() {
  const [ids, setIds] = useState<AgencyIdentifierValues>(EMPTY_IDENTIFIERS);

  useEffect(() => subscribeAgencyIdentifiers(client.models.AgencySettings, setIds), []);

  if (!ids.agencyNpn && !ids.drlpNpn && !ids.agencyEin) return null;

  return (
    <div className="user-npns">
      {ids.agencyNpn && <CopyValue inverse label="Agency NPN" value={ids.agencyNpn} />}
      {ids.drlpNpn && <CopyValue inverse label="DRLP NPN" value={ids.drlpNpn} />}
      {ids.agencyEin && <CopyValue inverse label="Agency EIN" value={ids.agencyEin} />}
    </div>
  );
}

export function Shell({ profile, signOut, activeRole, roles, onRoleChange }: {
  profile: UserProfile;
  signOut: () => void;
  activeRole: Role;
  roles: Role[];
  onRoleChange: (role: Role) => void;
}) {
  const location = useLocation();
  const isAdmin = useIsAdmin();
  const isOwner = useIsOwner();
  const duplicates = useDuplicates();
  const homePath = isAdmin && !duplicates?.offline ? "/" : "/leads";
  const [menuOpen, setMenuOpen] = useState(false);
  const navItems = [
    ...NAV_ITEMS.slice(0, 1),
    ...(isOwner ? [{ to: "/owner", label: "Profitability", icon: <IconGrid /> }] : []),
    { to: "/commissions", label: "Commissions", icon: <IconCoin /> },
    ...NAV_ITEMS.slice(1, 4),
    { to: "/relationships", label: "Relationships", icon: <IconUsers /> },
    ...NAV_ITEMS.slice(4),
  ].filter((item) => duplicates?.offline ? ["/leads", "/clients", "/settings"].includes(item.to) : item.to !== "/" || isAdmin);

  if (/^\/front-sidebar\/?$/.test(location.pathname)) return <FrontSidebar />;

  return (
    <div className="shell">
      <aside className={`sidebar${menuOpen ? " sidebar--open" : ""}`}>
        <div className="sidebar-top">
          <NavLink to={homePath} className="brand" onClick={() => setMenuOpen(false)}>
            <img src="/logo.png" alt="HOA Insurance Agency" />
          </NavLink>
          <Button variant="inverse" iconOnly
            className="hamburger"
            aria-label={menuOpen ? "Close menu" : "Open menu"}
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen(!menuOpen)}
          >
            {menuOpen ? <IconClose /> : <IconMenu />}
          </Button>
        </div>
        <nav onClick={() => setMenuOpen(false)}>
          {navItems.map((item) => (
            <NavLink key={item.to} to={item.to} end={"end" in item ? item.end : undefined}>
              {item.icon}
              <span>{item.label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="spacer" />
        <div className="user">
          <AgencyIdentifiers />
          <div>
            {profile.firstName} {profile.lastName}
          </div>
          {roles.length > 1 ? (
            <div className="role-switcher">
              <Select id="active-role" aria-label="Active role" value={activeRole} onChange={event => onRoleChange(event.target.value as Role)}>
                {roles.map(role => <option key={role} value={role}>{role}</option>)}
              </Select>
            </div>
          ) : <div className="muted small">{activeRole}</div>}
          {!duplicates?.offline && <Button variant="inverse" controlSize="compact" onClick={signOut}>Sign out</Button>}
        </div>
      </aside>
      <main className="main">
        <UniversalSearch />
        {duplicates?.notice}
        <AccountsListDataProvider>
          <Routes>
            {duplicates && isOwner && (
              <Route path="/duplicate-review" element={<Navigate replace to={
                duplicates.offline && new URLSearchParams(location.search).get("tab") !== "queue"
                  ? duplicateRecordsPath + "&report=matches"
                  : duplicateRecordsPath
              } />} />
            )}
            <Route
              path="/"
              element={isAdmin && !duplicates?.offline ? <Dashboard /> : <Navigate to="/leads" replace />}
            />
            <Route path="/commissions" element={<Commissions />} />
            <Route path="/owner" element={isOwner ? <OwnerProfitability /> : <Navigate to={homePath} replace />} />
            <Route path="/relationships" element={<Relationships />} />
            <Route path="/relationships/:id" element={<RelationshipDetail />} />
            <Route path="/leads" element={<AccountsList stage="LEAD" viewScope={`${profile.userId}:${activeRole}`} />} />
            <Route path="/leads/new" element={<NewLead />} />
            <Route path="/lead-work" element={<Navigate to="/leads" replace />} />
            <Route path="/clients" element={<AccountsList stage="CLIENT" viewScope={`${profile.userId}:${activeRole}`} />} />
            <Route path="/accounts/:id" element={<AccountDetail profile={profile} />} />
            <Route path="/carriers" element={<Carriers />} />
            <Route path="/carriers/:id" element={<CarrierDetail />} />
            <Route path="/tasks" element={<Navigate to="/leads" replace />} />
            <Route path="/quotes" element={<QuotesList />} />
            <Route path="/policies" element={<PoliciesList />} />
            <Route path="/search" element={<SearchResults />} />
            {/* The old document-search page — redirect, don't 404, the
                bookmarks people made of it. */}
            <Route path="/documents" element={<Navigate to="/search" replace />} />
            <Route path="/financing" element={<Navigate to={isAdmin ? "/?tab=finance" : "/leads"} replace />} />
            <Route path="/settings" element={<Settings profile={profile} />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </AccountsListDataProvider>
      </main>
    </div>
  );
}
