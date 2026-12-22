/** Fictional component fixtures. No CRM connection or provider requests. */
import { type LeadWorkflow, type TeamEligibility, type WorkflowContext } from '../../../shared/leadWorkflow';
export type { WorkflowContext, TeamEligibility, Communication } from '../../../shared/leadWorkflow';
const params = new URLSearchParams(location.search);
export const role = params.get('role') || 'sales';
export const scenario = params.get('scenario') || 'lead';
export const previewNow = '2026-09-14T13:00:00.000Z';
export const team: TeamEligibility[] = [
  ['sales','Avery Brooks',true], ['owner','Jordan Ellis',false], ['specialist','Sam Patel',true],
].map(([userId,name,salesperson]) => ({ userId: String(userId), name: String(name), email: `${userId}@example.test`, frontId: `tea_${userId}`, enabled: true, salesperson: !!salesperson, handoffEligible: !!salesperson, available: true }));
const bound = ['renewal','service'].includes(scenario);
const wf: LeadWorkflow = { accountId:'example', name:'Willow Court Condominium', salespersonId:'sales',disposition:bound?'BOUND':'ACTIVE',conversationId:'cnv_example',version:1,updatedAt:previewNow };
const carrier = scenario === 'carrier';
const context: WorkflowContext = { workflow:wf,team,actorId:role,trackingHealthy:scenario!=='gap',frontContext:{conversationId:'cnv_example',assigneeId:'tea_sales',routing:'SALESPERSON',purpose:carrier?'CARRIER':'PROSPECT',context:bound?'SERVICE':'LEAD'}, tasks:[],issues:[],communications:[{id:'comm_example',accountId:'example',conversationId:'cnv_example',provider:'front',providerId:'msg_example',channel:'EMAIL',direction:'INBOUND',at:'2026-09-10T14:00:00.000Z',from:'jane@example.test',to:['sales@example.test'],subject:scenario==='service'?'Certificate request':'Insurance review',text:scenario==='service'?'Please send our certificate of insurance to the property manager.':'Could you call me about our upcoming insurance renewal?',status:'RECEIVED',classification:'SUBSTANTIVE',resolved:scenario==='healthy',version:1}] };
let linked = !['new', 'match'].includes(scenario);
const record = { id: 'example', accountId: 'example', updatedAt: previewNow };
let account: Record<string, unknown> = { ...record, name: wf.name, stage: bound ? 'CLIENT' : 'LEAD',
  address: '22 Willow Court', city: 'Boston', state: 'MA', zip: '02110', unitCount: 12, currentPolicyExpiration: '2027-12-01' };
let contacts = [{ ...record, id: 'jane', name: 'Jane Smith', email: 'jane@example.test', phone: '+16175550123', isPrimary: true }];
let coverage = [{ ...record, id: 'policy', carrierName: 'Example Mutual' }];
if (!bound) context.snooze = { accountId: 'example', version: 0, followUpOn: null, note: '' };
const recipient = scenario === 'new' ? { name: 'Sam Rivera', handle: 'sam@example.test', type: 'email' }
  : { name: 'Jane Smith', handle: 'jane@example.test', type: 'email' };
if (scenario === 'new') {
  Object.assign(context.communications[0], {
    from: recipient.handle, subject: 'Insurance quote for Maple Grove HOA',
    text: 'Could we get a quote for Maple Grove HOA? Please call me to discuss the renewal.',
  });
}
if (['lead','handoff','quote'].includes(scenario)) {
  wf.leadProgress = scenario === 'quote' ? 'QUOTED' : 'CONTACTED';
  context.communications[0].text = 'Our policy expires on January 15, 2028. We have 24 units. New contact: Riley Chen <riley@example.test>. Could you send the list of documents you need?';
  context.communications.push({ ...context.communications[0], id: 'sent_example', providerId: 'msg_sent',
    direction: 'OUTBOUND', status: 'SENT', from: 'sales@example.test', to: [recipient.handle],
    text: 'Could you confirm the unit count and current policy expiration?', at: '2026-09-09T12:00:00.000Z' });
}
if (scenario === 'handoff') context.frontHandoff = {
  accountId: 'example', conversationId: 'cnv_example', from: 'sales', requestedBy: 'sales', to: 'specialist',
  summary: 'Jane is reviewing the renewal with the board.', outstanding: 'Loss runs and the application',
  nextAction: 'Call Jane before the board meeting.', status: 'PENDING', version: 1, at: previewNow,
};
function notice(message:string) { window.dispatchEvent(new CustomEvent('preview-action',{detail:message})); }
export async function communicationRequest<T=Record<string,unknown>>(op:string,input?:Record<string,unknown>,_write?:boolean):Promise<T> {
  let result:unknown={notice:'Preview only. No real records changed.'};
  if (op === 'context') result = linked ? structuredClone(context) : { workflow: null, team, actorId: role, issues: [], communications: [], tasks: [] };
  else if (op === 'duplicateReview' && input?.op === 'check') result = {
    result: { matches: scenario === 'match' ? [{ reason: 'name', record: account }] : [], invalid: false },
  };
  else if (op === 'linkConversation') { linked = true; result = {}; }
  else if (op === 'createLead' && input) {
    const front = input.front as import('../../../shared/frontLead').FrontLeadCreation;
    account = { ...record, stage: 'LEAD', ...input.fields as object };
    wf.name = String(account.name);
    contacts = front.contact ? [{ ...record, id: 'new-contact', isPrimary: true, email: '', phone: '', ...front.contact }] : [];
    coverage = front.carrierName ? [{ ...record, id: 'new-policy', carrierName: front.carrierName }] : [];
    linked = true;
    result = { id: 'example' };
  } else if (op === 'updateFrontLead' && input) {
    Object.assign(account, input.fields);
    wf.name = String(account.name);
    if (input.contact) {
      const item = input.contact as { id?: string; name: string; email?: string; phone?: string };
      const contact = { ...record, id: item.id ?? crypto.randomUUID(), isPrimary: !contacts.length,
        name: item.name, email: item.email ?? '', phone: item.phone ?? '' };
      contacts = item.id ? contacts.map(c => c.id === item.id ? { ...contact, isPrimary: c.isPrimary } : c) : [...contacts, contact];
    }
    if (input.carrier) {
      const item = input.carrier as { id?: string; carrierName: string };
      coverage = item.id ? coverage.map(c => c.id === item.id ? { ...c, ...item } : c)
        : [...coverage, { ...record, id: crypto.randomUUID(), carrierName: item.carrierName }];
    }
  } else if (op === 'saveLeadSnooze' && input) {
    context.snooze = { accountId: 'example', version: Number(input.version) + 1, followUpOn: input.followUpOn as string | null,
      action: input.action as string | undefined, note: String(input.note) };
    result = { snooze: context.snooze };
  }
  else if (op === 'frontHandoffQueue') result = { items: context.frontHandoff?.status === 'PENDING'
    ? [{ ...context.frontHandoff, name: wf.name }] : [] };
  else if (op === 'frontHandoff' && input) {
    const request = input as import('../../../shared/frontLead').FrontHandoffInput;
    const details = 'details' in request ? request.details : context.frontHandoff!;
    const status = request.decision === 'REQUEST' ? 'PENDING' : request.decision === 'CANCEL' ? 'CANCELLED'
      : request.decision === 'DECLINE' ? 'DECLINED' : 'COMPLETED';
    context.frontHandoff = { ...details, accountId: 'example', conversationId: 'cnv_example', from: wf.salespersonId!,
      requestedBy: role, status, at: previewNow, version: request.handoffVersion + 1 };
    if (status === 'COMPLETED') {
      wf.salespersonId = details.to;
      wf.version++;
      context.frontContext!.assigneeId = team.find(m => m.userId === details.to)?.frontId;
    }
    result = { notice: status === 'PENDING' ? 'Handoff requested.' : 'Handoff ' + status.toLowerCase() + '.' };
  }
  else if(op==='team') result={team};
  else if(op==='accountSummary') result={summary:{...account,source:'Organic Website',contacts,notes:scenario === 'new' ? undefined : 'Property manager prefers afternoon calls.',quotes:scenario==='quote'?[{id:'quote_example',status:'QUOTED',lines:['Property']}]:[],
    documents: scenario === 'new' ? [] : [{ id: 'prior', name: 'Willow policy.pdf', category: 'PRIOR_POLICY' },
      { id: 'values', name: 'Building schedule.xlsx', category: 'STATEMENT_OF_VALUES' }],url:'https://example.test/accounts/example',more:false}};
  else if(op==='work') result={items:[]};
  else if(op==='smsComposer') result={channelId:'cha_preview',sender:'+15085550123'};
  else if(op==='prepareBusinessDraft') result={draft:{channelId:'cha_preview',originalMessageId:'msg_example',recipient:recipient.handle,subject:context.communications[0].subject,body:'Fictional test draft',attachments:[]}};
  else if(op==='setResponsibilities') {wf.salespersonId=String(input?.salespersonId);result={};notice('Lead team changed in this preview only.');}
  else notice(`Preview action: ${op}. No email was sent or real record changed.`);
  return result as T;
}
export const client = { models: {
  Account: { list: async () => ({ data: [account] }), get: async () => ({ data: account }) },
  Contact: { list: async () => ({ data: contacts }) },
  PriorCarrier: { list: async () => ({ data: coverage }) },
  Policy: { list: async () => ({ data: [{ id: 'policy_example', policyNumber: 'TEST-1001', lines: ['Property'], expirationDate: '2027-12-01' }] }) },
} };
export const fmtDateTime=(value:string)=>new Date(value).toLocaleString('en-US',{timeZone:'America/New_York'});
export const fmtDate=(value:string)=>new Date(`${value.slice(0,10)}T12:00:00Z`).toLocaleDateString('en-US');
export const fmtProviderPhone=(value:string)=>value==='+16175550123'?'(617) 555-0123':value;
export const friendlyError=(error:unknown)=>String(error);
export default {contextUpdates:{subscribe:(fn:(value:unknown)=>void)=>{const timer=setTimeout(()=>fn({conversation:{id:'cnv_example',recipient,subject: scenario === 'new' ? 'Insurance quote for Maple Grove HOA' : 'Willow Court Condominium'}}),0);return{unsubscribe:()=>clearTimeout(timer)};}},openUrl:(url:string)=>notice(`Preview destination: ${url}`),createDraft:async()=>{notice('Draft prepared. In Front you would review and send it; this preview sends nothing.');}};
export { fmtMoney } from '../../fixtures/presentation';
