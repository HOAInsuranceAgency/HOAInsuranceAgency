import type { Claim, Run, SourceRow, State, Statement } from './types';

const sum=(values:number[])=>values.reduce((a,b)=>a+b,0);
export const sourceIdentity=(st:Statement,row:SourceRow)=>{const core=row.policyNumber.toUpperCase().match(/D0*(\d{6,})/);return [st.carrierId,core?`D${core[1]}`:row.policyNumber.toUpperCase().replace(/[^A-Z0-9]/g,''),row.effective||'',row.reference.toUpperCase().replace(/[^A-Z0-9]/g,'')].join('|');};
export const claimIdentity=(claim:Claim)=>`${claim.receiptId}|${claim.statementId}|${claim.rowId}`;
export function savedClaims(s:State,exceptRun?:string):Claim[]{
  return s.runs.filter(r=>r.id!==exceptRun&&r.status!=='OPEN').flatMap(r=>{
    const snap=r.snapshots.at(-1);if(!snap)return [];
    if(snap.claims)return snap.claims;
    // Upgrade old local approvals conservatively. Multiple-receipt legacy claims
    // reserve their source on every contributing receipt until explicitly reviewed.
    const groups=new Map<string,Claim>();
    for(const line of snap.lines.filter(l=>!l.held)){
      const st=s.statements.find(st=>st.id===line.statementId),row=st?.rows.find(row=>row.id===line.rowId);if(!st||!row)continue;
      for(const receiptId of line.receiptIds){const key=`${line.statementId}|${line.rowId}|${receiptId}`;const previous=groups.get(key);groups.set(key,{statementId:st.id,rowId:row.id,receiptId,sourceKey:sourceIdentity(st,row),agency:(previous?.agency||0)+line.agency});}
    }
    return [...groups.values()];
  });
}

export function statementLedger(s:State,st:Statement){
  const rows=st.rows.filter(r=>!r.summary&&!r.exclusion), assigned:Record<string,number>={},claims:Claim[]=[],unresolved:string[]=[];
  const receipts=s.receipts.filter(r=>r.verified&&r.portions[st.id]>0).sort((a,b)=>a.receivedOn.localeCompare(b.receivedOn)||a.id.localeCompare(b.id));
  for(const receipt of receipts){
    const amount=receipt.portions[st.id];const left=Object.fromEntries(rows.map(row=>[row.id,Math.max(0,row.amount-(assigned[row.id]||0))]));
    const explicit=receipt.rowPortions?.[st.id];
    const portions=explicit|| (sum(Object.values(left))===amount?left:undefined);
    if(!portions||sum(Object.values(portions))!==amount||Object.entries(portions).some(([id,n])=>!Number.isSafeInteger(n)||n<0||!(id in left)||n>left[id])){unresolved.push(receipt.id);continue;}
    for(const row of rows){const n=portions[row.id]||0;if(!n)continue;assigned[row.id]=(assigned[row.id]||0)+n;claims.push({statementId:st.id,rowId:row.id,sourceKey:sourceIdentity(st,row),receiptId:receipt.id,agency:n});}
  }
  return {claims,unresolved};
}
export function inReceiptScope(s:State,st:Statement,receiptId:string,run:Run){
  const receipt=s.receipts.find(r=>r.id===receiptId)!;
  return receipt.receivedOn<=run.cutoff&&(receipt.receivedOn>=run.from||s.runs.some(r=>r.id!==run.id&&r.status!=='OPEN'&&r.statementIds.includes(st.id)));
}
export function availableClaims(s:State,st:Statement,run:Run):Claim[]{
  const taken=savedClaims(s,run.id);
  return statementLedger(s,st).claims.filter(c=>inReceiptScope(s,st,c.receiptId,run)).map(c=>({...c,agency:Math.max(0,c.agency-sum(taken.filter(t=>claimIdentity(t)===claimIdentity(c)).map(t=>t.agency)))})).filter(c=>c.agency>0);
}
export function pendingStatements(s:State,run:Run){
  return s.statements.filter(st=>st.prepared&&availableClaims(s,st,run).length>0);
}
