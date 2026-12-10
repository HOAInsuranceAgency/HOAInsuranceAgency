import type { State, Role } from './types';
import { applyCommand, type Command } from './workflow';

/** UI port: all local views use the same revisioned records and command gateway.
 * A live implementation must enforce this contract on the existing CRM services;
 * this adapter deliberately has no network, mail or posting capabilities. */
export interface CommissionRepository {
  read():State;
  execute(command:Command,expectedRevision:number,role:Role):State;
}
export function normalizePreview(input:State):State{
  const s=structuredClone(input);s.settings.reportEmailsEnabled=false;
  s.settings.paydayDay??=11;s.settings.cutoffDay??=9;
  for(const d of s.documents){const r=s.receipts.find(r=>r.evidence.kind==='document'&&r.evidence.id===d.id);if(r){d.carrierId??=r.carrierId;d.reference??=r.reference;}if(d.kind==='SUBMISSION')d.sentOn??=s.runs.find(r=>r.submitted?.evidence.id===d.id)?.submitted?.sentOn||d.date;}
  return s;
}
export class LocalCommissionRepository implements CommissionRepository {
  constructor(private load:()=>State,private save:(state:State)=>void){}
  read(){return normalizePreview(this.load());}
  execute(command:Command,expectedRevision:number,role:Role){
    const before=this.read();
    if(before.revision!==expectedRevision)throw Error('Saved records changed in another view. Refresh saved records, then review your preserved draft before confirming.');
    const after=applyCommand(before,command,role);
    // Persist the entire validated result once; a failed command/save exposes no partial state.
    if(after!==before)this.save(after);
    return after;
  }
}
