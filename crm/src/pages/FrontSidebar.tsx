import { assertGraphqlErrors } from '../lib/apiResponse';
import { ControlSizeProvider } from "../components/ui/ControlDensity";
import { Input } from "../components/ui/Input";
import { Textarea } from "../components/ui/Textarea";
import { Button } from "../components/ui/Button";
import { Select } from "../components/ui/Select";
import { useEffect, useState, useRef } from "react";
import Front, { type ApplicationMessageId } from "@frontapp/plugin-sdk";
import LeadWorkflowPanel from "../components/LeadWorkflowPanel";
import { FrontHandoffQueue } from '../components/FrontHandoff';
import { blankLead, suggestedLead } from '../lib/frontLead';
import { individualChannel, individualReference, type ReadIndividualMail } from '../lib/individualFront';
import { isIndividualThread } from '../../../shared/frontLead';
import { client, friendlyError } from "../lib/client";
import { communicationRequest as request } from "../lib/communications";
import { listAllPages } from "../../../shared/pagination";

export default function FrontSidebar() {
  const activeId = useRef<string | null>(null);
  const inboxReader = useRef<ReadIndividualMail>();
  const [seed, setSeed] = useState(blankLead);
  const searchVersion = useRef(0);
  const scope = useRef(0), smsFlight = useRef<object | null>(null), linkFlight = useRef<object | null>(null);
  const [linkBusy, setLinkBusy] = useState(false);
  const [smsTo, setSmsTo] = useState(""), [smsBody, setSmsBody] = useState(""), [smsBusy, setSmsBusy] = useState(false);
  const [conversationId, setConversationId] = useState<string | null>(null), [status, setStatus] = useState("Select one conversation in Front.");
  const [search, setSearch] = useState(""), [matches, setMatches] = useState<{ id: string; name: string }[]>([]), [error, setError] = useState("");
  const [searchBusy, setSearchBusy] = useState(false), [searched, setSearched] = useState(false);
  const [revision, setRevision] = useState(0), [purpose, setPurpose] = useState<"PROSPECT" | "CARRIER">("PROSPECT");
  useEffect(() => {
    let selected: string | undefined;
    const subscription = Front.contextUpdates.subscribe(context => {
      const conversation = "conversation" in context ? context.conversation : undefined;
      const id = conversation?.id ?? null;
      const channel = conversation && individualChannel(conversation, context.teammate?.id);
      const key = channel ? context.teammate.id + ':' + id : id || '';
      // Front supplies SDK functions through a Proxy. They may not be own properties.
      inboxReader.current = channel && context.type === 'singleConversation'
        ? () => context.listMessages() : undefined;
      setSeed(conversation ? suggestedLead(conversation) : blankLead);
      if (selected === key) return;
      selected = key;
      scope.current++; smsFlight.current = null; linkFlight.current = null; setLinkBusy(false);
      searchVersion.current++; setSearchBusy(false); setSearched(false);
      setPurpose("PROSPECT"); setSmsBusy(false);
      activeId.current = channel ? null : id;
      setConversationId(activeId.current); setSmsTo(""); setSmsBody(""); setStatus(id ? "" : "Select one conversation in Front."); setSearch(""); setMatches([]); setError("");
      if (id && channel) {
        const generation = scope.current;
        void individualReference(context.teammate.id, id).then(ref => {
          if (generation !== scope.current) return;
          activeId.current = ref;
          setConversationId(ref);
        }).catch(() => {
          if (generation === scope.current) setError('Could not identify this individual conversation. Reopen the sidebar in Front.');
        });
      }
    });
    return () => { scope.current++; searchVersion.current++; smsFlight.current = null; linkFlight.current = null; subscription.unsubscribe(); };
  }, []);
  const open = (url: string) => { void Front.openUrl(url); };
  return <ControlSizeProvider size="compact"><main className="front-crm-sidebar">{status && <div className="card front-empty"><h1>Your lead workspace</h1><p>{status}</p><p className="muted small">Contact details, communication history, and the account salesperson will appear here.</p></div>}
    {error && <p role="alert" className="error-text workflow-notice">{friendlyError(error, "Could not complete that action. Please try again.")}</p>}
    {conversationId && <>
      {isIndividualThread(conversationId) && <p className="card small">Individual agency inbox · Only you see this link. Your team can see saved CRM details and handoff notes. Email history stays in Front.</p>}
      <LeadWorkflowPanel key={`${conversationId}:${revision}`} conversationId={conversationId} onOpen={open} seed={seed}
      readIndividual={isIndividualThread(conversationId) ? async () => {
        if (activeId.current !== conversationId || !inboxReader.current) throw new Error('Reopen the selected conversation.');
        const generation = scope.current;
        const page = await inboxReader.current();
        if (generation !== scope.current) throw new Error('The selected conversation changed.');
        return page;
      } : undefined}
      onReplyDraft={async (id, body) => {
        if (activeId.current !== conversationId) throw new Error('Select the original conversation before drafting.');
        await Front.createDraft({ replyOptions: { type: 'reply', originalMessageId: id as ApplicationMessageId },
          content: { type: 'text', body } });
      }} />
      <div key={conversationId} className="front-extra-tools"><details className="front-disclosure"><summary>Send a text <span className="front-summary-hint">From the shared main line</span></summary><p className="muted small">Prepare a draft, then review and send it in Front.</p>
      <form onSubmit={async e => {
        e.preventDefault();
        if (smsFlight.current) return;
        const attempt = {}, captured = scope.current;
        smsFlight.current = attempt; setSmsBusy(true); setError("");
        const current = () => captured === scope.current && smsFlight.current === attempt;
        try {
          const setup = await request("smsComposer");
          if (!current()) return;
          await Front.createDraft({ channelId: setup.channelId as Parameters<typeof Front.createDraft>[0]["channelId"], to: [smsTo.trim()], content: { body: smsBody, type: "text" } });
        } catch(e) { if (current()) setError(`Could not open the text draft: ${String(e)}. Use Front's native composer and select the shared main line.`); }
        finally { if (current()) { smsFlight.current = null; setSmsBusy(false); } }
      }}>
      <label className="field">Prospect number<Input required type="tel" value={smsTo} onChange={e => setSmsTo(e.target.value)} placeholder="(617) 555-0123" /></label><label className="field">Message<Textarea required rows={3} value={smsBody} onChange={e => setSmsBody(e.target.value)} placeholder="Write your message…" /></label><Button disabled={smsBusy || !smsTo.trim() || !smsBody.trim()}>Open draft in Front</Button></form></details>
      <details className="front-disclosure"><summary>Find or link a lead <span className="front-summary-hint">Choose the right CRM account</span></summary><form onSubmit={async e => { e.preventDefault(); const captured = conversationId, version = ++searchVersion.current, term = search.trim().toLocaleLowerCase(); setError(""); setMatches([]); setSearched(false); setSearchBusy(true); try {
        // DynamoDB's limit applies before filtering. Search every page, and
        // compare locally so capitalization cannot hide an existing account.
        const accounts = await listAllPages(async nextToken => {
          const p = await client.models.Account.list({ nextToken, limit: 200, selectionSet: ["id", "name"] });
          assertGraphqlErrors(p);
          return p;
        });
        if (captured === activeId.current && version === searchVersion.current) {
          setMatches(accounts.filter(a => a.name.toLocaleLowerCase().includes(term)).map(a => ({ id: a.id, name: a.name })).sort((a, b) => a.name.localeCompare(b.name)));
          setSearched(true);
        }
      } catch(e) { if (captured === activeId.current && version === searchVersion.current) setError(String(e)); }
      finally { if (captured === activeId.current && version === searchVersion.current) setSearchBusy(false); }
      }}><label className="field">Association or client name<Input required value={search} onChange={e => { setSearch(e.target.value); searchVersion.current++; setMatches([]); setSearched(false); setSearchBusy(false); }} placeholder="Search by name" /></label><Button disabled={searchBusy || !search.trim()}>{searchBusy ? "Searching…" : "Search CRM"}</Button></form>
      {searched && !matches.length && <p role="status" className="muted small">No matching CRM leads or clients. Try another part of the name.</p>}
      <label className="field">Conversation purpose<Select value={purpose} onChange={e => { if (e.target.value === "PROSPECT" || e.target.value === "CARRIER") setPurpose(e.target.value); }}><option value="PROSPECT">Prospect</option><option value="CARRIER">Carrier</option></Select></label>
      {matches.map(m => <p key={m.id}><Button variant="link"  disabled={linkBusy} onClick={async () => {
        if (linkFlight.current) return;
        const attempt = {}, captured = scope.current, searchAtStart = searchVersion.current;
        linkFlight.current = attempt; setLinkBusy(true); setError("");
        const current = () => captured === scope.current && linkFlight.current === attempt;
        try {
          await request("linkConversation", { accountId: m.id, conversationId, purpose }, true);
          if (current()) { setRevision(n => n + 1); if (searchAtStart === searchVersion.current) setMatches([]); }
        } catch(e) { if (current()) setError(String(e)); }
        finally { if (current()) { linkFlight.current = null; setLinkBusy(false); } }
      }}>{m.name}</Button></p>)}
      </details></div></>}
    <FrontHandoffQueue open={open} />
  </main></ControlSizeProvider>;
}
