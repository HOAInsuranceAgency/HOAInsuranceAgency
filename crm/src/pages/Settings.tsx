import ProposalTemplateSettings from "../components/ProposalTemplateSettings";
import SalesWorkflowSettings from "../components/SalesWorkflowSettings";
import "../components/RecordWorkspace.css";
import { Tabs, TabPanel } from "../components/ui/Tabs";
import BrokerFeeSettings from '../components/BrokerFeeSettings';
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { list, uploadData } from "../lib/scopedStorage";
import { ACORD_FORMS, listTemplateFields, type AcordFormDef } from "../lib/acord";
import FileButton from "../components/FileButton";
import Team from "./Team";
import CommunicationSettings from "../components/CommunicationSettings";
import MarketingReportSettings from "../components/MarketingReportSettings";
import Licensing from "../components/Licensing";
import SignatureManager from "../components/SignatureManager";
import { friendlyError, type UserProfile } from "../lib/client";
import { Badge, flagBadge } from "../lib/badges";
import { useIsAdmin, useIsOwner } from "../lib/auth";
import { duplicateView } from "../features/duplicates/settings";
import { useDuplicates, type DuplicateIntegration } from "../features/duplicates/integration";
import { useAsyncResource } from "../lib/useAsyncResource";
import { SaveStatus, useSaveStatus } from "../components/SaveStatus";
import { FeinInput } from "../components/inputs";
import {
  EMPTY_IDENTIFIERS,
  loadAgencyIdentifiers,
  saveAgencyIdentifiers,
  type AgencyIdentifiers,
} from "../lib/agencySettings";

type TemplateDef = AcordFormDef;
type Tab = "templates" | "licensing" | "signature" | "agency" | "team" | "integrations" | "reports" | "duplicateRecords";

/** New ACORD forms: add to ACORD_FORMS + a mapping in lib/acord.ts. */
const TEMPLATES: TemplateDef[] = ACORD_FORMS;

export default function Settings({ profile }: { profile: UserProfile }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const isAdmin = useIsAdmin();
  const duplicates = useDuplicates();

  const TABS: [Tab, string][] = [
    ["templates", "Form templates"],
    ["licensing", "Licensing"],
    // Everyone manages their own signature; the Team tab manages others'.
    ["signature", "My signature"],
    // Admin-only, matching who the schema lets write these. Everyone still
    // *sees* the NPNs — they are in the sidebar, which is the point of them.
    ...(isAdmin
      ? ([
          ["agency", "Agency"],
          ["team", "Team"],
          ["integrations", "Front and Dialpad"],
          ["reports", "Marketing Reports"],
        ] as [Tab, string][])
      : []),
  ];
  if (duplicates && isAdmin) TABS.push(["duplicateRecords", "Duplicate Records"]);

  const requested = duplicateView(searchParams) ? "duplicateRecords" : searchParams.get("tab");
  const tab = TABS.find(([value]) => value === requested)?.[0] ?? TABS[0][0];

  const [visited, setVisited] = useState<Set<Tab>>(() => new Set([tab]));
  useEffect(() => {
    setVisited(previous => previous.has(tab) ? previous : new Set([...previous, tab]));
  }, [tab]);

  function selectTab(t: Tab) {
    // Keep the tab in the URL so Settings views are linkable.
    const next = new URLSearchParams(searchParams);
    next.set("tab", t);
    setSearchParams(next, { replace: true });
  }

  return (
    <>
      <header className="crm-page-header">
        <div>
          <p className="crm-eyebrow">Agency workspace</p>
          <h1>Settings</h1>
          <p className="sub">
            Manage your signature and the agency tools that support each client
            workflow.
          </p>
        </div>
      </header>
      <div className="crm-workspace">
        <Tabs
          variant="workspace"
          id="settings"
          label="Settings views"
          items={TABS.map(([value, label]) => ({ value, label }))}
          value={tab}
          onChange={selectTab}
        />
        <TabPanel tabsId="settings" value={tab} className="crm-workspace-panel">
          {TABS.filter(([value]) => value === tab || visited.has(value)).map(([value]) => (
            <div key={value} hidden={tab !== value}>
              {value === "duplicateRecords" && tab === value && isAdmin && duplicates && (
                <DuplicateRecords duplicates={duplicates} />
              )}
              {value === "templates" && <TemplatesPanel />}
              {value === "licensing" && <Licensing />}
              {value === "signature" && <MySignature profile={profile} />}
              {value === "agency" && isAdmin && <AgencyWorkspace profile={profile} />}
              {value === "team" && isAdmin && <Team profile={profile} />}
              {value === "integrations" && isAdmin && <CommunicationSettings />}
              {value === "reports" && isAdmin && <MarketingReportSettings />}
            </div>
          ))}
        </TabPanel>
      </div>
    </>
  );
}

function DuplicateRecords({ duplicates }: { duplicates: DuplicateIntegration }) {
  const [params, setParams] = useSearchParams();
  const owner = useIsOwner();
  if (!owner) return <>{duplicates.audit}</>;

  const section = duplicateView(params) ?? "review";
  return (
    <>
      <Tabs
        id="duplicate-sections"
        label="Duplicate Records views"
        items={[
          { value: "review", label: "Owner review" },
          { value: "audit", label: "Duplicate audit" },
        ]}
        value={section}
        onChange={(value) => {
          const next = new URLSearchParams(params);
          next.set("tab", "duplicateRecords");
          if (value === "audit") next.set("duplicateView", "audit");
          else next.delete("duplicateView");
          setParams(next, { replace: true });
        }}
      />
      <TabPanel tabsId="duplicate-sections" value={section}>
        {section === "review" ? duplicates.queue : duplicates.audit}
      </TabPanel>
    </>
  );
}

function AgencyWorkspace({ profile }: { profile: UserProfile }) {
  const [params, setParams] = useSearchParams();
  const sections = [
    { value: "workflow", label: "Sales workflow & handoff" },
    { value: "proposals", label: "Proposal controls" },
    { value: "identifiers", label: "Agency details" },
    { value: "billing", label: "Broker fees" },
  ] as const;
  const section =
    sections.find((item) => item.value === params.get("section"))?.value ??
    "identifiers";
  return (
    <div className="agency-settings-workspace">
      <Tabs
        id="agency-sections"
        label="Agency settings sections"
        items={sections}
        value={section}
        onChange={(value) => {
          const next = new URLSearchParams(params);
          next.set("section", value);
          setParams(next, { replace: true });
        }}
      />
      <TabPanel tabsId="agency-sections" value={section}>
        {section==="workflow" && <SalesWorkflowSettings />}
        {section==="proposals" && <ProposalTemplateSettings initiallyOpen />}
        <div hidden={section !== "identifiers"}>
          <AgencyPanel profile={profile} />
        </div>
        <div hidden={section !== "billing"}>
          <BrokerFeeSettings />
        </div>
      </TabPanel>
    </div>
  );
}

function TemplatesPanel() {
  const isAdmin = useIsAdmin();
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const pending = useRef(new Set<string>());
  function start(path: string) {
    if (pending.current.has(path)) return false;
    pending.current.add(path); setBusy(new Set(pending.current)); return true;
  }
  function finish(path: string) { pending.current.delete(path); setBusy(new Set(pending.current)); }
  const [fields, setFields] = useState<Record<string, string[]>>({});
  const [error, setError] = useState("");

  /**
   * Which templates are in S3. The transform lives in the fetcher so the
   * resource holds the shape the panel reads.
   *
   * This read had no error state and no loading gate, and the panel renders an
   * assertion off it — "N templates not uploaded yet — generating those forms
   * will fail". Before the list returned, and forever after it failed, that
   * claimed every ACORD template was missing. It is gated on `loaded` below.
   */
  const uploadedRes = useAsyncResource(
    async () => {
      const { items } = await list({ path: "templates/" });
      const present: Record<string, boolean> = {};
      for (const item of items) present[item.path] = true;
      return present;
    },
    [],
    {
      initialData: {} as Record<string, boolean>,
      errorMessage: "Couldn't check which templates are uploaded",
    }
  );
  const uploaded = uploadedRes.data;
  const setUploaded = uploadedRes.setData;

  async function upload(tpl: TemplateDef, file: File | undefined) {
    if (!isAdmin || !file || !start(tpl.path)) return;
    setError("");
    try {
      await uploadData({
        path: tpl.path,
        data: file,
        options: { contentType: "application/pdf" },
      }).result;
      setUploaded((u) => ({ ...(u ?? {}), [tpl.path]: true }));
      setFields((f) => ({ ...f, [tpl.path]: [] }));
    } catch (err) {
      setError(friendlyError(err, "Upload failed"));
    } finally {
      finish(tpl.path);
    }
  }

  async function inspect(tpl: TemplateDef) {
    if (!start(tpl.path)) return;
    setError("");
    try {
      const names = await listTemplateFields(tpl.path);
      setFields((f) => ({ ...f, [tpl.path]: names }));
    } catch (err) {
      setError(friendlyError(err, "Could not read template"));
    } finally {
      finish(tpl.path);
    }
  }

  const missing = TEMPLATES.filter((t) => !uploaded[t.path]).length;

  return (
    <div className="card">
      <h2>ACORD templates</h2>
      <p className="muted small" style={{ marginTop: 0 }}>
        ACORD forms are licensed, so the fillable PDFs are uploaded here rather
        than shipped with the app. If a generated form comes out with blank
        boxes, use <em>Inspect fields</em> and send the list over — the field
        mapping needs updating.
      </p>

      {/* Only claim a template is missing once we know. `uploaded` is `{}`
          until the S3 list returns, which would otherwise flag every form. */}
      {uploadedRes.error && (
        <p className="error-text" role="alert">{uploadedRes.error} <button disabled={uploadedRes.loading || busy.size > 0} onClick={() => void uploadedRes.refetch()}>Retry templates</button></p>
      )}
      {uploadedRes.loaded && !uploadedRes.error && missing > 0 && (
        <p className="small" style={{ color: "var(--amber)" }}>
          {missing} template{missing === 1 ? "" : "s"} not uploaded yet —
          generating {missing === 1 ? "that form" : "those forms"} will fail
          until {missing === 1 ? "it's" : "they're"} added.
        </p>
      )}

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Form</th>
              <th>Status</th>
              <th>Template file</th>
            </tr>
          </thead>
          <tbody>
            {TEMPLATES.map((tpl) => (
              <TemplateRow
                key={tpl.path}
                tpl={tpl}
                // `null` until the S3 listing settles — the badge would
                // otherwise read "Missing" for every form on first paint.
                isUploaded={uploadedRes.loaded && !uploadedRes.error ? !!uploaded[tpl.path] : null}
                canUpload={isAdmin}
                busy={busy.has(tpl.path) || uploadedRes.loading}
                fieldNames={fields[tpl.path]}
                onUpload={(f) => upload(tpl, f)}
                onInspect={() => inspect(tpl)}
                onCloseFields={() =>
                  setFields((f) => ({ ...f, [tpl.path]: [] }))
                }
              />
            ))}
          </tbody>
        </table>
      </div>

      {error && <p className="error-text">{error}</p>}
    </div>
  );
}

function TemplateRow({
  tpl,
  isUploaded,
  canUpload,
  busy,
  fieldNames,
  onUpload,
  onInspect,
  onCloseFields,
}: {
  tpl: TemplateDef;
  /** `null` while the S3 listing is still in flight — presence is unknown. */
  isUploaded: boolean | null;
  canUpload: boolean;
  busy: boolean;
  fieldNames: string[] | undefined;
  onUpload: (file: File | undefined) => void;
  onInspect: () => void;
  onCloseFields: () => void;
}) {
  // "ACORD 25 — Certificate of Liability Insurance" → number + title, so the
  // form number can lead the column instead of being buried in a sentence.
  const [num, ...rest] = tpl.label.split(" — ");
  const title = rest.join(" — ");

  return (
    <>
      <tr>
        <td>
          <strong>{num}</strong>
          <div className="muted small">{title}</div>
          <div className="muted small">{tpl.note}</div>
        </td>
        <td>
          {/* One-off pair: this is the only place a template's presence is
              badged, so the wording stays at the call site. */}
          {isUploaded === null ? (
            <span className="muted small">—</span>
          ) : (
            <Badge
              {...flagBadge(isUploaded, {
                on: { cls: "green", label: "Uploaded" },
                off: { cls: "amber", label: "Missing" },
              })}
            />
          )}
        </td>
        <td style={{ whiteSpace: "nowrap" }}>
          <div className="toolbar" style={{ margin: 0 }}>
            {canUpload && <FileButton
              label={isUploaded ? "Replace PDF…" : "Upload PDF…"}
              accept="application/pdf"
              busy={busy}
              onFiles={(files) => onUpload(files?.[0])}
            />}
            {isUploaded && (
              <button className="secondary" disabled={busy} onClick={onInspect}>
                {busy ? "Reading…" : "Inspect fields"}
              </button>
            )}
          </div>
        </td>
      </tr>
      {fieldNames?.length ? (
        <tr>
          <td colSpan={3} style={{ background: "#f8fafc" }}>
            <div className="toolbar" style={{ marginTop: 0 }}>
              <strong className="small">
                {fieldNames.length} form fields in {num}
              </strong>
              <div className="grow" />
              <button className="link" onClick={onCloseFields}>
                Hide
              </button>
            </div>
            <div className="ocr-text" style={{ maxHeight: 240 }}>
              {fieldNames.join("\n")}
            </div>
          </td>
        </tr>
      ) : null}
    </>
  );
}

/**
 * The agency's own identifiers, which the sidebar shows everyone for copying.
 *
 * A few fields and one save, so `useSaveStatus` carries the whole lifecycle
 * rather than a hand-rolled saving/saved/error trio. `markDirty` on each
 * keystroke is what stops "Saved." sitting over an edited field.
 */
function AgencyPanel({ profile }: { profile: UserProfile }) {
  const saveStatus = useSaveStatus();
  const [ids, setIds] = useState<AgencyIdentifiers>(EMPTY_IDENTIFIERS);

  const res = useAsyncResource(async () => {
    const value = await loadAgencyIdentifiers();
    if (!value) throw new Error("Couldn’t load the agency identifiers. Try again before editing.");
    return value;
  }, [], {
    initialData: null as AgencyIdentifiers | null,
    errorMessage: "Couldn't load the agency identifiers",
  });

  // Seeded from the read rather than initialised from it: the fetch resolves
  // after first paint, so the inputs have to be told about it.
  useEffect(() => {
    if (res.data) setIds(res.data);
  }, [res.data]);

  function edit(field: keyof AgencyIdentifiers, value: string) {
    setIds((n) => ({ ...n, [field]: value }));
    saveStatus.markDirty();
  }

  async function save() {
    await saveStatus.run(
      async () => {
        const saved = await saveAgencyIdentifiers(
          ids,
          `${profile.firstName} ${profile.lastName}`
        );
        // Reflect what was actually stored: the save trims, so a value typed
        // with a stray space would otherwise still show it in the field.
        setIds({
          agencyNpn: saved.agencyNpn ?? "",
          drlpNpn: saved.drlpNpn ?? "",
          agencyEin: saved.agencyEin ?? "",
        });
      },
      {
        savedMessage: "Identifiers saved.",
        errorMessage: "Couldn't save the identifiers.",
      }
    );
  }

  return (
    <div className="card">
      <h2>Agency identifiers</h2>
      <p className="muted small" style={{ marginTop: 0 }}>
        Shown to everyone in the sidebar, with a copy button, because carriers
        and state portals ask for them constantly. Only admins can change them.
      </p>

      {res.error && <p className="error-text" role="alert">{res.error} <button disabled={res.loading} onClick={() => void res.refetch()}>Retry agency identifiers</button></p>}
      {!res.loaded ? (
        <p className="muted small">Loading…</p>
      ) : !res.error && (
        <fieldset disabled={saveStatus.busy} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="agency-npn">Agency NPN</label>
              <input
                id="agency-npn"
                inputMode="numeric"
                value={ids.agencyNpn}
                onChange={(e) => edit("agencyNpn", e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="drlp-npn">DRLP NPN</label>
              <input
                id="drlp-npn"
                inputMode="numeric"
                value={ids.drlpNpn}
                onChange={(e) => edit("drlpNpn", e.target.value)}
              />
              <p className="muted small" style={{ margin: "4px 0 0" }}>
                The Designated Responsible Licensed Producer's own number.
              </p>
            </div>
            <div className="field">
              <label htmlFor="agency-ein">Agency EIN</label>
              {/* The same formatter the association FEIN uses, so both tax
                  ids are written and read the same way. */}
              <FeinInput
                id="agency-ein"
                value={ids.agencyEin}
                onChange={(v) => edit("agencyEin", v)}
              />
              <p className="muted small" style={{ margin: "4px 0 0" }}>
                The agency's federal employer identification number.
              </p>
            </div>
          </div>
          <div className="form-actions">
            <button className="primary" disabled={saveStatus.busy} onClick={save}>
              {saveStatus.busy ? "Saving…" : "Save"}
            </button>
            <SaveStatus {...saveStatus.status} />
          </div>
        </fieldset>
      )}
    </div>
  );
}

/**
 * Self-service signature. Everyone can set their own without an admin —
 * the Team tab exists to manage other people's.
 */
function MySignature({ profile }: { profile: UserProfile }) {
  const [me, setMe] = useState(profile);
  return (
    <div className="card">
      <h2>My signature</h2>
      <p className="muted small" style={{ marginTop: 0 }}>
        Stamped onto every ACORD form you generate — certificates and carrier
        submissions. Draw it here, or upload an image if you already have one.
      </p>
      <SignatureManager profile={me} onChange={setMe} />
    </div>
  );
}
