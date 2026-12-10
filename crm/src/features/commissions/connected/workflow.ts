import { day, ratio, sum } from '../../../../../shared/commissions';
import { importedMoney, parseStatementCsv } from '../../../../../shared/commissionImport';
import type { Account, Calculation, Issue, Policy, Receipt, Ref, Role, Run, SourceRow, State, Statement } from './types';

export const money = (cents:number) => new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(cents/100);
export const dateLabel = (date:string) => new Date(date+'T12:00:00').toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'});
export const employeeName = (s:State,id?:string) => id==='HOUSE'?'House · no employee commission':s.employees.find(e=>e.id===id)?.name || 'Recipient needed';
export const currentRun = (s:State) => [...s.runs].filter(r=>r.status!=='PAID'&&r.status!=='COMPLETE').sort((a,b)=>a.payday.localeCompare(b.payday))[0] || s.runs.at(-1)!;
export const latest = (r:Run) => r.snapshots.at(-1);
export const paid = (r:Run) => sum(r.payments.map(p=>p.amount));
export const normalNumber = (value:string) => value.toUpperCase().replace(/[^A-Z0-9]/g,'');
const coreNumber = (value:string) => {
  const n=normalNumber(value); const d=value.toUpperCase().match(/D0*(\d{6,})/); return d?`D${d[1]}`:n;
};
export function policyCandidates(s:State,statement:Statement,row:SourceRow) {
  return s.policies.filter(p=>p.status!=='QUOTED'&&p.carrierId===statement.carrierId&&(!row.effective||p.effective===row.effective)&&
    (normalNumber(p.number)===normalNumber(row.policyNumber)||coreNumber(p.number)===coreNumber(row.policyNumber)));
}
export function classification(s:State,p:Policy) {
  if(p.classification)return p.classification;
  const relationship=s.accounts.find(a=>a.id===p.accountId)?.relationship;
  return relationship?.approved && relationship.from<=p.effective&&(!relationship.to||relationship.to>=p.effective)?relationship.classification:undefined;
}
export function policyProblems(s:State,p:Policy):string[] {
  const account=s.accounts.find(a=>a.id===p.accountId)!;
  if(p.status==='QUOTED')return ['Bind the policy after authorization and carrier confirmation'];
  if(!p.recipient)return ['Confirm who earns commission'];
  if(p.recipient==='HOUSE')return [];
  if(s.employees.find(e=>e.id===p.recipient)?.owner)return ['Choose an employee or House · no employee commission'];
  const cls=classification(s,p); if(!cls)return ['Confirm the dated account classification'];
  const parties=p.shares?.length?p.shares:[{employeeId:p.recipient,agreementId:p.agreementId,bps:10000}];
  if(sum(parties.map(x=>x.bps))!==10000)return ['Shares must total 100%'];
  for(const party of parties){
    const agreement=s.agreements.find(a=>a.id===party.agreementId&&a.employeeId===party.employeeId);
    if(!agreement||agreement.from>p.effective||(agreement.to&&agreement.to<p.effective))return ['Select an agreement covering the original policy effective date'];
    if(cls==='GIM'&&(agreement.gimNewBps==null||agreement.gimRenewalBps==null))return ['The saved agreement needs GIM rates'];
    if(agreement.cutoff&&!account.historyConfirmed)return ['Confirm original account history because this agreement has a cutoff'];
    if(agreement.cutoff&&!account.firstBoundOn)return ['Record the verified original bind date for this cutoff'];
  }
  return [];
}
export const statementRows = (s:Statement) => s.rows.filter(r=>!r.summary&&!r.exclusion);
export const receivedFor = (s:State,id:string,run?:Run) => sum(s.receipts.filter(r=>r.verified&&(!run||(r.receivedOn>=run.from&&r.receivedOn<=run.cutoff))).map(r=>r.portions[id]||0));
export const receiptRemaining = (r:Receipt) => r.amount-sum(Object.values(r.portions));
export function eligibleReceipts(s:State,st:Statement) { return s.receipts.filter(r=>r.verified&&r.carrierId===st.carrierId&&(receiptRemaining(r)>0||r.portions[st.id])); }
export function suggestions(s:State,r:Receipt):Record<string,number> {
  const candidates=s.statements.filter(st=>st.prepared&&st.carrierId===r.carrierId).map(st=>({id:st.id,left:st.total-receivedFor(s,st.id)+ (r.portions[st.id]||0)})).filter(st=>st.left>0);
  const exact=candidates.filter(st=>st.left===r.amount);
  if(exact.length===1)return {[exact[0].id]:r.amount};
  if(sum(candidates.map(c=>c.left))===r.amount)return Object.fromEntries(candidates.map(c=>[c.id,c.left]));
  return {...r.portions};
}
/** Deterministic largest-remainder allocation: exact cents, including partial receipts. */
export function splitCents(total:number,weights:number[]) {
  if(!Number.isSafeInteger(total)||total<0||weights.some(w=>!Number.isSafeInteger(w)||w<0))throw Error('Allocation requires nonnegative whole cents');
  const denominator=sum(weights); if(!denominator)return weights.map(()=>0);
  const d=BigInt(denominator); const exact=weights.map(w=>BigInt(w)*BigInt(total));
  const result=exact.map(n=>Number(n/d)); let remaining=total-sum(result);
  const indices=exact.map((n,i)=>({i,remainder:n%d})).sort((a,b)=>a.remainder===b.remainder?a.i-b.i:a.remainder>b.remainder?-1:1);
  for(const item of indices){if(!remaining)break; result[item.i]++;remaining--;}
  return result;
}
export function calculations(s:State,run:Run):Calculation[] {
  const results:Calculation[]=[];
  for(const st of s.statements.filter(x=>x.prepared&&run.statementIds.includes(x.id))){
    const rows=statementRows(st); const receiptList=s.receipts.filter(r=>r.verified&&r.portions[st.id]&&r.receivedOn>=run.from&&r.receivedOn<=run.cutoff);
    const allocation=splitCents(Math.max(0,sum(receiptList.map(r=>r.portions[st.id]))),rows.map(r=>Math.max(0,r.amount)));
    rows.forEach((row,i)=>{
      const p=s.policies.find(p=>p.id===row.policyId); const problems=p?policyProblems(s,p):['Policy match needed'];
      const conflict=p&&row.transaction&&p.transaction!==row.transaction&&!row.decision;
      if(!p||problems.length||conflict||row.deferred||row.amount<0){
        results.push({rowId:row.id,statementId:st.id,policyId:p?.id||'',accountId:p?.accountId||'',receiptIds:receiptList.map(r=>r.id),employeeId:p?.recipient||'',agency:allocation[i],shareBps:10000,rateBps:0,employee:0,explanation:'Held pending review',held:row.deferred||problems[0]||(row.amount<0?'Review reversal against original receipt':'Confirm original transaction')});return;
      }
      if(p.recipient==='HOUSE'){results.push({rowId:row.id,statementId:st.id,policyId:p.id,accountId:p.accountId,receiptIds:receiptList.map(r=>r.id),employeeId:'HOUSE',agency:allocation[i],shareBps:10000,rateBps:0,employee:0,explanation:'House business · agency receipt retained, no employee earnings'});return;}
      const parties=p.shares?.length?p.shares:[{employeeId:p.recipient!,agreementId:p.agreementId!,bps:10000}];
      const shares=splitCents(allocation[i],parties.map(x=>x.bps));
      parties.forEach((party,j)=>{
        const a=s.agreements.find(a=>a.id===party.agreementId)!; const cls=classification(s,p)!;const account=s.accounts.find(a=>a.id===p.accountId)!;
        const excluded=Boolean(a.cutoff&&account.firstBoundOn&&account.firstBoundOn<a.cutoff);
        const rate=excluded?0:cls==='GIM'?(p.transaction==='NEW'?a.gimNewBps!:a.gimRenewalBps!):(p.transaction==='NEW'?a.newBps:a.renewalBps);
        results.push({rowId:row.id,statementId:st.id,policyId:p.id,accountId:p.accountId,receiptIds:receiptList.map(r=>r.id),employeeId:party.employeeId,agency:shares[j],shareBps:party.bps,rateBps:rate,employee:ratio(shares[j],rate,10000),agreementId:a.id,explanation:excluded?'Earlier account excluded by the saved agreement':`${cls==='GIM'?'GIM':'Standard'} · ${p.transaction==='NEW'?'new business':'renewal'} · ${rate/100}%${parties.length>1?` · ${party.bps/100}% share`:''} · rounded per source line`});
      });
    });
  }
  return results;
}
export function fingerprint(s:State,r:Run) {
  const statements=s.statements.filter(st=>r.statementIds.includes(st.id));const policyIds=new Set(statements.flatMap(st=>st.rows.map(x=>x.policyId)));
  const policies=s.policies.filter(p=>policyIds.has(p.id)); const accounts=s.accounts.filter(a=>policies.some(p=>p.accountId===a.id)).map(({workOwner:_,name:__,...facts})=>facts);
  const agreements=s.agreements.filter(a=>policies.some(p=>p.agreementId===a.id||p.shares?.some(x=>x.agreementId===a.id)));
  return JSON.stringify({statements,policies,accounts,agreements,receipts:s.receipts.filter(x=>Object.keys(x.portions).some(id=>r.statementIds.includes(id))),from:r.from,cutoff:r.cutoff,payday:r.payday});
}
export function issues(s:State,r:Run):Issue[] {
  if(r.status==='PAID'||r.status==='COMPLETE')return [];
  const list:Issue[]=[]; const add=(issue:Issue)=>list.push(issue);
  if(r.hold)add({id:'hold',kind:'HOLD',title:'Submitted payroll is on hold',detail:r.hold,action:'Review hold and preserved report',owner:'Owner',ref:{kind:'run',id:r.id},rowIds:[]});
  if(r.status==='APPROVED'&&latest(r)?.fingerprint!==fingerprint(s,r))add({id:'stale',kind:'STALE',title:'Source facts changed after approval',detail:'Compare the new calculation with the preserved approved report.',action:'Review changes',owner:'Owner',ref:{kind:'run',id:r.id},rowIds:[]});
  if(r.status!=='OPEN')return list;
  if(r.cutoff>s.today)add({id:'cutoff',kind:'SCHEDULE',title:`Receipt cutoff is ${dateLabel(r.cutoff)}`,detail:'Wait until the cutoff or explicitly change the scope to process earlier.',action:'Review payroll dates',owner:'Owner',ref:{kind:'schedule',id:r.id},rowIds:[]});
  const grouped=new Map<string,Issue>();
  for(const st of s.statements.filter(x=>x.prepared&&r.statementIds.includes(x.id))){
    const rows=statementRows(st); const total=sum(rows.map(x=>x.amount));
    if(total!==st.total)add({id:`total-${st.id}`,kind:'SOURCE',title:`${st.name}: control total differs`,detail:`Source ${money(st.total)}; transactions ${money(total)}. Review the source before approval.`,action:'Review source total',owner:'Owner',ref:{kind:'statement',id:st.id},rowIds:[]});
    const receiptTotal=receivedFor(s,st.id,r);
    if(!receiptTotal)add({id:`receipt-${st.id}`,kind:'RECEIPT',title:`Connect payment for ${st.name}`,detail:receivedFor(s,st.id)?'The saved receipt falls outside this run. Change the scope deliberately or leave it for a later run.':'Choose saved receipt evidence or record actual money received.',action:'Connect receipt',owner:'Finance / Owner',ref:{kind:'statement',id:st.id},rowIds:[]});
    for(const row of rows){
      if(row.deferred)continue;
      const p=s.policies.find(p=>p.id===row.policyId); const problems=p?policyProblems(s,p):['Match the source to a policy'];
      const duplicate=rows.some(other=>other.id!==row.id&&other.reference===row.reference&&other.policyNumber===row.policyNumber);
      const why=!row.reference?'Transaction reference missing':row.amount<0?'Review reversal against original receipt':duplicate?'Duplicate-looking transaction':problems[0]|| (row.transaction&&p?.transaction!==row.transaction&&!row.decision?'Statement and CRM transaction differ':undefined);
      if(!why)continue;
      const key=`${p?.id||normalNumber(row.policyNumber)}:${why}`;
      const entry=grouped.get(key); if(entry)entry.rowIds.push(row.id);
      else grouped.set(key,{id:key,kind:why==='Statement and CRM transaction differ'?'TRANSACTION':p?'POLICY':'SOURCE',title:p?`${s.accounts.find(a=>a.id===p.accountId)?.name}: ${why}`:why,detail:`${row.policyNumber} · ${why}. Saved dates and agreement terms are carried over.`,action:why==='Statement and CRM transaction differ'?'Confirm original transaction':p?'Complete missing facts':'Review source match',owner:employeeName(s,p?.setupOwner||s.settings.setupOwner),ref:p?{kind:'policy',id:p.id}:{kind:'statement',id:st.id},rowIds:[row.id]});
    }
  }
  const proposed=calculations(s,r);
  if(proposed.length&&proposed.every(line=>line.held)&&!list.length&&!grouped.size)add({id:'all-held',kind:'HOLD',title:'All included rows are held',detail:'Return at least one row to review or leave this run open. No employee payroll is ready for approval.',action:'Review held source rows',owner:'Owner',ref:{kind:'statement',id:proposed[0].statementId},rowIds:proposed.map(line=>line.rowId)});
  return [...list,...grouped.values()];
}
export function phase(_s:State,r:Run) {return r.status!=='OPEN'?'Finish':!r.statementIds.length?'Prepare':'Review';}
export function nextAction(s:State,r:Run) {
  if(r.status==='COMPLETE')return {title:'Complete · no employee payment due',detail:'Agency receipts are reconciled. No employee payroll submission or payment is needed.',action:'Continue next run',target:'next'};
  if(r.status==='PAID')return {title:'Payroll is complete',detail:`${money(paid(r))} recorded paid. The approved report and full history are preserved.`,action:'Continue next run',target:'next'};
  const queue=issues(s,r); if(queue.length)return {title:`${queue.length} ${queue.length===1?'decision':'decisions'} before ${r.status==='OPEN'?'approval':'continuing'}`,detail:queue[0].title,action:queue[0].action,target:queue[0].id};
  if(!r.statementIds.length)return {title:'Add the statements for this payroll',detail:'Known formats, policy details and saved receipts will be prepared for you.',action:'Add statements',target:'add'};
  if(r.status==='OPEN')return {title:'Ready for your approval',detail:'Review employee totals, held items and receipt scope. Approve the displayed revision once.',action:'Review and approve payroll',target:'approve'};
  if(r.status==='APPROVED')return {title:'Approved · ready for payroll',detail:'Download the approved report, then record actual submission evidence.',action:'Record submission',target:'submit'};
  return {title:paid(r)?'Partial employee payment recorded':'Payroll submitted · awaiting payment',detail:`${money((latest(r)?.total||0)-paid(r))} remains. Confirm only actual payment evidence.`,action:'Record actual payment',target:'payment'};
}
export type Command =
 | {type:'PREPARE'; ids:string[]; runId:string; chunkSize?:number}
 | {type:'POLICY'; id:string; version:number; patch:Partial<Pick<Policy,'recipient'|'agreementId'|'classification'|'transaction'|'shares'>>; evidence:Ref; note:string}
 | {type:'BIND'; id:string}
 | {type:'ACCOUNT'; id:string; patch:Partial<Pick<Account,'workOwner'|'firstBoundOn'|'historyConfirmed'|'neverBound'>>}
 | {type:'ROW'; statementId:string; rowId:string; policyId?:string; exclusion?:string; deferred?:string; reference?:string; resume?:boolean}
 | {type:'CONTROL'; statementId:string; total:number; evidence:string}
 | {type:'CONNECT'; receiptId:string; portions:Record<string,number>}
 | {type:'RECEIPT'; receipt:Receipt}
 | {type:'RETENTION'; invoiceId:string}
 | {type:'SCHEDULE'; runId:string; from:string; cutoff:string; payday:string; reason:string}
 | {type:'APPROVE'; runId:string; expected:string}
 | {type:'SUBMIT'; runId:string; evidence:Ref; sentOn:string}
 | {type:'PAY'; runId:string; employeeId:string; amount:number; paidOn:string; reference:string; evidence:Ref}
 | {type:'RELEASE'; runId:string; reason:string}
 | {type:'REOPEN'; runId:string; reason:string}
 | {type:'HOLD'; runId:string; reason:string}
 | {type:'NEXT'}
 | {type:'SETTINGS'; reviewDays:number; handoffDays:number; processingDays:number; setupOwner:string; backupOwner:string}
 | {type:'DOCUMENT'; document:State['documents'][number]}
 | {type:'EVENT'; kind:'SUBMISSION'|'PAYMENT'; runId:string; date:string; reference:string; description:string; amount?:number; employeeId?:string}
 | {type:'PAYROLL_CONFIRMATIONS';runId:string;text:string;filename:string}
 | {type:'WITHDRAW';runId:string;date:string;reference:string;evidence:string}
 | {type:'IMPORT'; statement:Statement; mapping:Record<string,string>};
function requireThat(value:unknown,message:string):asserts value {if(!value)throw Error(message);}
function cents(value:number){requireThat(Number.isSafeInteger(value)&&value>=0&&value<=100_000_000_000,'Enter a valid amount in whole cents.');}
function evidenceExists(s:State,ref:Ref) { return ref.kind==='document'?s.documents.some(d=>d.id===ref.id):ref.kind==='invoice'?s.invoices.some(i=>i.id===ref.id):false; }
export function applyCommand(original:State,cmd:Command,role:Role='OWNER'):State {
  requireThat(role==='OWNER','An Owner must complete this action. Your view is read-only.');
  const s=structuredClone(original); const run='runId'in cmd?s.runs.find(r=>r.id===cmd.runId):undefined;
  if('runId'in cmd)requireThat(run,'Payroll run no longer exists.');
  const event=(title:string,detail:string,ref?:Ref)=>s.events.unshift({id:`event-${s.revision+1}-${s.events.length}`,on:s.today,title,detail,ref});
  if(cmd.type==='PAYROLL_CONFIRMATIONS'){
    const {items,mapping}=readPayrollConfirmations(s,run!,cmd.text);let result=s;
    for(const item of items)result=applyCommand(result,{type:'EVENT',kind:'PAYMENT',runId:run!.id,...item,description:`Fictional/local payroll confirmation ${cmd.filename}: ${item.reference}`},role);
    result.formats.payroll=mapping;return result;
  }
  if(cmd.type==='EVENT'){
    if(cmd.kind==='PAYMENT'){
      const existing=run!.payments.find(p=>p.employeeId===cmd.employeeId&&normalNumber(p.reference)===normalNumber(cmd.reference));
      if(existing){requireThat(existing.amount===cmd.amount&&existing.paidOn===cmd.date,'This payment reference is already recorded with different details.');return original;}
    }
    const id=`proof-${s.revision+1}`;requireThat(latest(run!),'Approve payroll before confirming an event.');
    const withProof=applyCommand(s,{type:'DOCUMENT',document:{id,name:cmd.reference,kind:cmd.kind,date:cmd.date,text:cmd.description,runId:run!.id,reportVersion:latest(run!)!.version,...cmd.kind==='PAYMENT'?{employeeId:cmd.employeeId,amount:cmd.amount}:{}}},role);
    return applyCommand(withProof,cmd.kind==='SUBMISSION'?{type:'SUBMIT',runId:run!.id,sentOn:cmd.date,evidence:{kind:'document',id}}:{type:'PAY',runId:run!.id,employeeId:cmd.employeeId||'',amount:cmd.amount||0,paidOn:cmd.date,reference:cmd.reference,evidence:{kind:'document',id}},role);
  }
  if(cmd.type==='PREPARE'){
    requireThat(run!.status==='OPEN','Add new receipts to an open run.');
    for(const id of cmd.ids){const st=s.statements.find(st=>st.id===id);requireThat(st,'Statement not found.');
      requireThat(!s.runs.some(r=>r.id!==run!.id&&r.status!=='OPEN'&&r.statementIds.includes(id)),'This statement is already included in an approved run. Create a reviewed supplement for new receipts.');
      if(!st.prepared){const start=st.preparedRows||0;const end=Math.min(st.rows.length,start+(cmd.chunkSize||1000));for(const row of st.rows.slice(start,end)){if(row.summary){row.exclusion='Recognized summary; preserved with the original';continue;}const matches=policyCandidates(s,st,row);if(matches.length===1)row.policyId=matches[0].id;}st.preparedRows=end;st.prepared=end===st.rows.length;}
      if(st.prepared&&!run!.statementIds.includes(id))run!.statementIds.push(id);
    }
    // Attach only a unique, complete saved receipt. Existing evidence was already verified.
    for(const receipt of s.receipts){if(!receipt.verified||Object.keys(receipt.portions).length)continue;const proposed=suggestions(s,receipt);if(Object.keys(proposed).every(id=>run!.statementIds.includes(id)))receipt.portions=proposed;}
    event('Statements prepared','Saved formats, exact policy matches, summary exclusions and verified receipt suggestions carried forward.');
  }else if(cmd.type==='POLICY'){
    const p=s.policies.find(p=>p.id===cmd.id);requireThat(p,'Policy not found.');requireThat(p.version===cmd.version,'Policy changed. Refresh the saved facts before confirming.');
    requireThat(cmd.note.trim()&&evidenceExists(s,cmd.evidence),'Select supporting evidence and explain the decision.');
    if(cmd.patch.recipient)requireThat(cmd.patch.recipient==='HOUSE'||s.employees.some(e=>e.id===cmd.patch.recipient&&!e.owner),'Choose an employee or house business.');
    if(cmd.patch.shares){requireThat(new Set(cmd.patch.shares.map(x=>x.employeeId)).size===cmd.patch.shares.length,'Each shared recipient must be unique.');requireThat(cmd.patch.shares.every(x=>x.bps>0&&Number.isInteger(x.bps)&&s.employees.some(e=>e.id===x.employeeId&&!e.owner))&&sum(cmd.patch.shares.map(x=>x.bps))===10000,'Shared allocations must total 100%.');}
    Object.assign(p,cmd.patch);p.version++;
    if(p.recipient==='HOUSE'){delete p.agreementId;delete p.shares;}
    if(p.status!=='QUOTED')p.status=policyProblems(s,p).length?'PENDING_SETUP':'TRACKED';
    for(const st of s.statements)for(const row of st.rows)if(row.policyId===p.id){row.deferred=undefined;if(cmd.patch.transaction)row.decision=cmd.note;}
    event('Policy facts confirmed',`${p.number}: ${cmd.note}. ${p.status==='TRACKED'?'Commission setup task completed automatically.':'Missing setup remains visible.'}`,{kind:'policy',id:p.id,version:p.version});
  }else if(cmd.type==='BIND'){
    const p=s.policies.find(p=>p.id===cmd.id);requireThat(p,'Policy not found.');if(p.status!=='QUOTED')return original;
    requireThat(p.authorized&&p.carrierConfirmed&&p.billingReady,'Client authorization, carrier confirmation and billing readiness are required to bind.');
    p.boundOn=s.today;p.status='PENDING_SETUP';p.version++;const account=s.accounts.find(a=>a.id===p.accountId)!;
    if(account.neverBound&&account.historyConfirmed&&!s.policies.some(other=>other.id!==p.id&&other.accountId===account.id&&other.status!=='QUOTED')){account.firstBoundOn=s.today;account.neverBound=false;}
    if(!policyProblems(s,p).length)p.status='TRACKED';
    event('Policy bound',p.status==='PENDING_SETUP'?'Binding completed; one commission setup task remains. No employee earnings created.':'Saved commission facts carried into the new policy.',{kind:'policy',id:p.id});
  }else if(cmd.type==='ACCOUNT'){
    const a=s.accounts.find(a=>a.id===cmd.id);requireThat(a,'Account not found.');
    if(cmd.patch.firstBoundOn){day(cmd.patch.firstBoundOn);requireThat(cmd.patch.firstBoundOn<=s.today,'Original binding must not be in the future.');}
    if(cmd.patch.neverBound)requireThat(!s.policies.some(p=>p.accountId===a.id&&p.status!=='QUOTED'),'Existing policy history conflicts with Never bound.');
    Object.assign(a,cmd.patch);event('Account updated','Work ownership and account facts saved. Existing policy recipients are unchanged.',{kind:'account',id:a.id});
  }else if(cmd.type==='ROW'){
    const st=s.statements.find(x=>x.id===cmd.statementId)!;const row=st?.rows.find(x=>x.id===cmd.rowId);requireThat(row,'Source row not found.');
    if(cmd.policyId){const p=s.policies.find(p=>p.id===cmd.policyId);requireThat(p&&p.carrierId===st.carrierId&&p.status!=='QUOTED','Choose a bound policy for this carrier.');
      for(const other of s.statements.filter(x=>x.carrierId===st.carrierId))for(const item of other.rows)if(!item.summary&&normalNumber(item.policyNumber)===normalNumber(row.policyNumber)&&item.effective===row.effective){item.policyId=p.id;item.deferred=undefined;}}
    if(cmd.exclusion!==undefined){requireThat(cmd.exclusion.trim(),'Explain the excluded source row.');row.exclusion=cmd.exclusion;}
    if(cmd.deferred!==undefined){requireThat(cmd.deferred.trim(),'Explain why this item is held.');row.deferred=cmd.deferred;}
    if(cmd.reference!==undefined){requireThat(cmd.reference.trim(),'Enter the reference from the source.');row.reference=cmd.reference;}
    if(cmd.resume)delete row.deferred;
    st.version++;event('Source decision saved','Matching rows refreshed; source evidence preserved.',{kind:'statement',id:st.id});
  }else if(cmd.type==='CONTROL'){
    const st=s.statements.find(x=>x.id===cmd.statementId);requireThat(st,'Statement not found.');cents(cmd.total);requireThat(cmd.evidence.trim(),'Explain the control-total correction.');st.total=cmd.total;st.version++;event('Statement total corrected',cmd.evidence,{kind:'statement',id:st.id});
  }else if(cmd.type==='CONNECT'){
    const receipt=s.receipts.find(r=>r.id===cmd.receiptId);requireThat(receipt&&receipt.verified,'Select verified actual receipt evidence.');
    for(const [id,amount]of Object.entries(cmd.portions)){cents(amount);const st=s.statements.find(x=>x.id===id);requireThat(st&&st.carrierId===receipt.carrierId,'Receipt and statement carriers must match.');requireThat(amount<=st.total-receivedFor(s,id)+(receipt.portions[id]||0),'Allocation exceeds the remaining statement amount.');}
    requireThat(sum(Object.values(cmd.portions))<=receipt.amount,'Allocation exceeds the actual receipt.');receipt.portions={...cmd.portions};event('Receipt linked','Saved amount, date and evidence reused across the selected statements.',{kind:'receipt',id:receipt.id});
  }else if(cmd.type==='RECEIPT'){
    const input=cmd.receipt;day(input.receivedOn);cents(input.amount);requireThat(input.amount>0&&input.reference.trim()&&input.receivedOn<=s.today&&input.verified&&evidenceExists(s,input.evidence),'Confirm actual receipt date, amount, reference and evidence.');
    const same=s.receipts.find(x=>x.id===input.id||(x.evidence.kind===input.evidence.kind&&x.evidence.id===input.evidence.id)||(x.carrierId===input.carrierId&&normalNumber(x.reference)===normalNumber(input.reference)));
    if(same){requireThat(same.amount===input.amount&&same.receivedOn===input.receivedOn,'This receipt reference already exists with different facts. Review the existing receipt.');return original;}
    s.receipts.push({...input,portions:{}});event('Actual receipt recorded','One receipt identity is shared by statement and payroll views.',{kind:'receipt',id:input.id});
  }else if(cmd.type==='RETENTION'){
    const invoice=s.invoices.find(i=>i.id===cmd.invoiceId);requireThat(invoice&&invoice.supplierDue!=null,'Confirm the supplier remittance before retained commission.');
    const amount=invoice.collected-invoice.supplierDue-invoice.credits;requireThat(amount>0,'No positive retained commission is supported by this invoice.');invoice.verifiedRetention=true;
    if(!s.receipts.some(r=>r.id===`retained-${invoice.id}`))s.receipts.push({id:`retained-${invoice.id}`,amount,carrierId:invoice.carrierId,receivedOn:invoice.receivedOn,reference:invoice.name,evidence:{kind:'invoice',id:invoice.id},verified:true,kind:'RETAINED',portions:{[invoice.statementId]:amount}});
    event('Retained commission confirmed','Invoice collection minus supplier remittance and credits reconciled.',{kind:'invoice',id:invoice.id});
  }else if(cmd.type==='SCHEDULE'){
    requireThat(run!.status==='OPEN','Approved payroll dates are preserved. Use a correction.');day(cmd.from);day(cmd.cutoff);day(cmd.payday);requireThat(cmd.from<=cmd.cutoff&&cmd.cutoff<=cmd.payday&&cmd.reason.trim(),'Use a valid receipt scope and explain the schedule change.');
    Object.assign(run!,{from:cmd.from,cutoff:cmd.cutoff,payday:cmd.payday});event('Payroll schedule changed',cmd.reason);
  }else if(cmd.type==='APPROVE'){
    requireThat(run!.status==='OPEN','This run has already been approved.');requireThat(cmd.expected===fingerprint(s,run!),'Facts changed since review. Refresh and review the updated amounts.');requireThat(!issues(s,run!).length,'Resolve the displayed decisions before approval.');
    const lines=calculations(s,run!);requireThat(lines.length&&lines.some(l=>!l.held),'Prepare at least one reviewed receipt.');
    run!.snapshots.push({version:run!.snapshots.length+1,fingerprint:cmd.expected,approvedOn:s.today,approvedBy:'Morgan Lee',lines:structuredClone(lines),total:sum(lines.map(l=>l.employee)),heldRows:[...new Set(lines.filter(l=>l.held).map(l=>l.rowId))],cutoff:run!.cutoff,payday:run!.payday});run!.status=latest(run!)!.total===0?'COMPLETE':'APPROVED';event('Payroll approved',`${money(latest(run!)!.total)}. Revision ${latest(run!)!.version} preserved.`,{kind:'report',id:run!.id,version:latest(run!)!.version});
  }else if(cmd.type==='SUBMIT'){
    requireThat(run!.status==='APPROVED'&&!issues(s,run!).length,'Review and approve the current facts before recording submission.');day(cmd.sentOn);
    const doc=s.documents.find(d=>d.id===cmd.evidence.id);requireThat(cmd.evidence.kind==='document'&&doc?.kind==='SUBMISSION'&&doc.runId===run!.id&&doc.reportVersion===latest(run!)!.version,'Select submission evidence for this approved report revision.');
    requireThat(cmd.sentOn===doc.date&&cmd.sentOn>=latest(run!)!.approvedOn&&cmd.sentOn<=s.today,'Use the actual sent date shown by the evidence.');
    run!.submitted={sentOn:cmd.sentOn,evidence:cmd.evidence,reportVersion:latest(run!)!.version};run!.status='SUBMITTED';event('Payroll submission confirmed',`Actual sent date ${cmd.sentOn}; revision ${latest(run!)!.version}.`,{kind:'report',id:run!.id});
  }else if(cmd.type==='PAY'){
    requireThat((run!.status==='SUBMITTED'||run!.status==='PAID')&&!run!.hold,'Submitted payroll must be clear of holds before payment confirmation.');day(cmd.paidOn);cents(cmd.amount);
    requireThat(cmd.amount>0&&cmd.paidOn>=run!.submitted!.sentOn&&cmd.paidOn<=s.today&&cmd.reference.trim(),'Confirm the actual payment amount, date and reference.');
    const document=s.documents.find(d=>d.id===cmd.evidence.id);
    requireThat(cmd.evidence.kind==='document'&&document?.kind==='PAYMENT'&&document.runId===run!.id&&document.reportVersion===latest(run!)!.version&&document.employeeId===cmd.employeeId&&document.amount===cmd.amount&&document.date===cmd.paidOn,'Payment evidence must match this employee, report revision, date and amount.');
    const identity=`${run!.id}|${cmd.employeeId}|${normalNumber(cmd.reference)}`;
    const duplicate=run!.payments.find(p=>p.identity===identity||p.evidence.id===cmd.evidence.id);
    if(duplicate){requireThat(duplicate.amount===cmd.amount&&duplicate.paidOn===cmd.paidOn,'That payment reference is already recorded with different details.');return original;}
    const owed=sum(latest(run!)!.lines.filter(l=>l.employeeId===cmd.employeeId).map(l=>l.employee))-sum(run!.payments.filter(p=>p.employeeId===cmd.employeeId).map(p=>p.amount));requireThat(cmd.amount<=owed,'Payment exceeds this employee’s approved unpaid amount.');
    run!.payments.push({id:`pay-${s.revision+1}`,identity,employeeId:cmd.employeeId,amount:cmd.amount,paidOn:cmd.paidOn,reference:cmd.reference,evidence:cmd.evidence});if(paid(run!)===latest(run!)!.total)run!.status='PAID';event('Employee payment confirmed',`${employeeName(s,cmd.employeeId)} · ${money(cmd.amount)} · ${cmd.paidOn}`,{kind:'report',id:run!.id});
  }else if(cmd.type==='HOLD'){
    requireThat(run!.status==='SUBMITTED'&&cmd.reason.trim(),'Only submitted unpaid payroll can be put on hold.');run!.hold=cmd.reason;event('Payroll hold recorded',cmd.reason);
  }else if(cmd.type==='RELEASE'){
    requireThat(run!.status==='SUBMITTED'&&run!.hold&&cmd.reason.trim(),'Explain the resolved hold before releasing.');
    const before=latest(run!)!.lines;const after=calculations(s,run!);
    requireThat(JSON.stringify(before)===JSON.stringify(after),'Amounts or entitlement changed. Preserve this submission and create a reviewed correction; do not release unchanged.');
    delete run!.hold;run!.reviewedFingerprint=fingerprint(s,run!);event('Submitted payroll hold released',cmd.reason+' Original report and hold history preserved.',{kind:'report',id:run!.id});
  }else if(cmd.type==='REOPEN'){
    requireThat(run!.status==='APPROVED'&&cmd.reason.trim(),'Only an unsubmitted approval can be revised here. Submitted reports require a supplemental correction.');run!.status='OPEN';event('Approval reopened for correction',cmd.reason+' Prior report revision preserved.');
  }else if(cmd.type==='WITHDRAW'){
    requireThat(run!.status==='SUBMITTED'&&run!.hold&&paid(run!)===0,'Only held, submitted payroll with no recorded payments can be withdrawn.');day(cmd.date);
    requireThat(cmd.date>=run!.submitted!.sentOn&&cmd.date<=s.today&&cmd.reference.trim()&&cmd.evidence.trim(),'Confirm actual withdrawal by payroll, its date, reference and evidence.');
    const proof={kind:'document' as const,id:`withdrawal-${s.revision+1}`,version:1};
    s.documents.push({id:proof.id,name:cmd.reference,kind:'SUBMISSION',date:cmd.date,text:'Confirmed withdrawal of the earlier payroll submission: '+cmd.evidence,runId:run!.id,reportVersion:run!.submitted!.reportVersion});
    (run!.submissionHistory??=[]).push({...run!.submitted!,withdrawnOn:cmd.date,withdrawalEvidence:proof});
    delete run!.submitted;delete run!.hold;run!.status='OPEN';event('Original payroll submission withdrawn',`${cmd.reference}. Prior sent date and approved report preserved. Review and approve the corrected amounts before resubmitting.`,{kind:'report',id:run!.id});
  }else if(cmd.type==='NEXT'){
    const exists=s.runs.find(r=>r.status==='OPEN'&&r.id!=='previous');if(exists)return original;
    const id=`run-${s.revision+1}`;s.runs.push({id,name:'Next payroll · fictional',from:s.today,cutoff:s.today,payday:s.today,statementIds:[],status:'OPEN',snapshots:[],payments:[]});event('Next payroll opened','Choose the receipt scope before approving.');
  }else if(cmd.type==='SETTINGS'){
    for(const value of [cmd.reviewDays,cmd.handoffDays,cmd.processingDays])requireThat(Number.isInteger(value)&&value>=0&&value<=30,'Use between 0 and 30 schedule days.');
    requireThat(s.employees.some(e=>e.id===cmd.setupOwner)&&s.employees.some(e=>e.id===cmd.backupOwner),'Select saved task owners.');
    s.settings={...s.settings,...cmd,reportEmailsEnabled:false};event('Workflow preferences saved','Schedule defaults and task ownership updated; financial approval authority unchanged.');
  }else if(cmd.type==='DOCUMENT'){
    requireThat(!s.documents.some(d=>d.id===cmd.document.id),'Evidence already exists.');requireThat(cmd.document.name.trim()&&cmd.document.text.trim(),'Provide an evidence name and description.');day(cmd.document.date);s.documents.push(cmd.document);event('Evidence saved',cmd.document.name,{kind:'document',id:cmd.document.id});
  }else if(cmd.type==='IMPORT'){
    requireThat(!s.statements.some(st=>st.fingerprint===cmd.statement.fingerprint),'This exact statement is already saved. Open the existing statement instead.');
    s.statements.push(cmd.statement);s.formats[cmd.statement.carrierId]=cmd.mapping;event('Statement saved locally','File contents and confirmed format retained for reuse.',{kind:'statement',id:cmd.statement.id});
  }
  s.revision++;
  // Never silently alter a submitted or paid report after editing a connected source.
  for(const r of s.runs)if(r.status==='SUBMITTED'&&(r.reviewedFingerprint||latest(r)?.fingerprint)!==fingerprint(s,r)&&!r.hold&&cmd.type!=='RELEASE')r.hold='Source facts changed after submission. Compare the preserved report before continuing.';
  return s;
}

export const expectedHeaders:Record<string,string[]>= {policy:['policy','policynumber','policy#'],reference:['reference','transactionreference','ref'],amount:['commission','agencycommission','amount'],effective:['effective','effectivedate'],transaction:['transaction','type']};
export function suggestMapping(text:string,saved?:Record<string,string>) {
  const headers=parseStatementCsv(text)[0];const result:Record<string,string>={};
  for(const [key,names]of Object.entries(expectedHeaders))result[key]=saved?.[key]&&headers.includes(saved[key])?saved[key]:headers.find(h=>names.includes(h.toLowerCase().replace(/[\s_-]/g,'')))||'';
  return {headers,mapping:result};
}
export function mappedStatement(text:string,mapping:Record<string,string>,carrierId:string,name:string,id:string,date:string):Statement {
  const grid=parseStatementCsv(text);const headers=grid[0];for(const required of ['policy','reference','amount'])requireThat(mapping[required]&&headers.includes(mapping[required]),`Select the ${required} column.`);
  requireThat(new Set(['policy','reference','amount'].map(k=>mapping[k])).size===3,'Policy, reference and amount need separate columns.');day(date);
  const get=(row:string[],key:string)=>row[headers.indexOf(mapping[key])]||'';
  const rows:SourceRow[]=grid.slice(1).filter(r=>r.some(x=>x.trim())).map((row,i)=>{
    const policyNumber=get(row,'policy').trim();const reference=get(row,'reference').trim();
    const summary=/^(?:grand\s+total|total(?:\s+commission)?|year\s+to\s+date\s+premium|subtotal)$/i.test(policyNumber)&&!reference;
    const effective=get(row,'effective').trim();if(effective)day(effective);const transaction=get(row,'transaction').toUpperCase().trim();
    requireThat(!transaction||['NEW','NEW BUSINESS','RENEWAL','RECEIPT'].includes(transaction),'An unrecognized transaction needs review before import.');
    return {id:`${id}-${i}`,policyNumber,reference,amount:importedMoney(get(row,'amount')),effective:effective||undefined,transaction:transaction==='RENEWAL'?'RENEWAL':transaction==='NEW'||transaction==='NEW BUSINESS'?'NEW':undefined,summary};
  });
  const controls=rows.filter(r=>r.summary&&/^(?:grand\s+total|total(?:\s+commission)?)$/i.test(r.policyNumber));
  return {id,name,carrierId,date,rows,total:controls.at(-1)?.amount??sum(rows.filter(r=>!r.summary).map(r=>r.amount)),prepared:false,version:1,sourceText:text,fingerprint:text.replace(/\r\n/g,'\n').trim()};
}
export function reportCsv(s:State,r:Run) {
  requireThat(latest(r),'Approve the report before export.');const snap=latest(r)!;
  const cell=(v:string)=>'"'+(/^[=+@-]/.test(v)?"'"+v:v).replace(/"/g,'""')+'"';
  const employees=[...new Set(snap.lines.filter(l=>l.employeeId!=='HOUSE'&&!l.held).map(l=>l.employeeId))];
  return ['TEST DATA - DO NOT PAY',`Approved revision,${snap.version}`,`Payday,${snap.payday}`,'Employee,Amount',...employees.map(id=>`${cell(employeeName(s,id))},${(sum(snap.lines.filter(l=>l.employeeId===id).map(l=>l.employee))/100).toFixed(2)}`)].join('\r\n');
}

export function readPayrollConfirmations(s:State,r:Run,text:string){
  const grid=parseStatementCsv(text),headers=grid[0];const saved=s.formats.payroll;
  const aliases:Record<string,string[]>={employee:['employee','employeename','name'],amount:['amount','paidamount','netcommission'],date:['date','paidon','paymentdate'],reference:['reference','confirmation','paymentid']};
  const mapping:Record<string,string>={};
  for(const [key,values]of Object.entries(aliases))mapping[key]=saved?.[key]&&headers.includes(saved[key])?saved[key]:headers.find(h=>values.includes(h.toLowerCase().replace(/[\s_-]/g,'')))||'';
  requireThat(Object.values(mapping).every(Boolean),'Use Employee, Amount, Paid On and Reference columns (provider aliases are supported).');
  const allowed=new Set(latest(r)?.lines.map(l=>l.employeeId)||[]);
  const items=grid.slice(1).filter(row=>row.some(x=>x.trim())).map(row=>{
    const get=(key:string)=>row[headers.indexOf(mapping[key])]?.trim()||'';
    const employees=s.employees.filter(e=>e.name.toLowerCase()===get('employee').toLowerCase());
    requireThat(employees.length===1&&allowed.has(employees[0].id),'A payment employee is not unambiguously in the approved report.');
    const amount=importedMoney(get('amount'));requireThat(amount>0&&get('reference'),'Confirm a positive amount and payment reference for every row.');day(get('date'));
    return {employeeId:employees[0].id,amount,date:get('date'),reference:get('reference')};
  });requireThat(items.length,'The confirmation has no payments.');return {items,mapping};
}
