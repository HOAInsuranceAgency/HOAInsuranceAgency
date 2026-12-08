export const LEAD_PROGRESS_LABELS = {
  NEW:'New', CONTACTED:'Contacted', SUBMITTED:'Submitted', QUOTED:'Quoted', PRESENTED:'Presented', PENDING_SIGNATURE:'Pending signature', BOUND:'Bound', DECLINED:'Declined', FOLLOW_UP:'Follow Up', ZOMBIE:'Zombie',
} as const;
export type LeadProgress=keyof typeof LEAD_PROGRESS_LABELS;
export type LegacyLeadProgress='AWAITING_DOCUMENTS'|'OBTAINING_QUOTES'|'PROPOSAL_SENT';
export function parseLeadProgress(value:unknown):LeadProgress {
 if(typeof value!=='string'||!Object.hasOwn(LEAD_PROGRESS_LABELS,value))throw new Error('Choose a valid lead status.');
 return value as LeadProgress;
}
/** Read older saved values without rewriting the record or its audit history. */
export function displayedLeadProgress(value:unknown,disposition?:string):LeadProgress {
 if(disposition==='BOUND')return 'BOUND';
 if(value==='AWAITING_DOCUMENTS')return 'CONTACTED';
 if(value==='OBTAINING_QUOTES')return 'SUBMITTED';
 if(value==='PROPOSAL_SENT')return 'PRESENTED';
 return typeof value==='string'&&Object.hasOwn(LEAD_PROGRESS_LABELS,value)?value as LeadProgress:'NEW';
}
export const leadProgressRequiresFollowUp=(value:unknown)=>value==='DECLINED'||value==='FOLLOW_UP';
