// @vitest-environment node
import {beforeEach,it,expect,vi} from 'vitest';
import {DEFAULT_SALES_WORKFLOW_SETTINGS,SALES_WORKFLOW_SETTINGS_KEY} from '../../../shared/salesWorkflowSettings';
const h=vi.hoisted(()=>({rows:new Map<string,any>(),ledger:new Map<string,any>(),policy:vi.fn(),send:vi.fn(),commit:vi.fn()}));
vi.mock('../../amplify/functions/communications/store',async original=>({...await original<typeof import('../../amplify/functions/communications/store')>(),get:async(id:string)=>h.rows.get(id)}));
vi.mock('../../amplify/functions/commissions/store',()=>({get:async(kind:string,id:string)=>h.ledger.get(`${kind}:${id}`),commit:h.commit,table:()=> 'Commission',db:{send:h.send}}));
vi.mock('../../amplify/functions/crm-access/access',()=>({tableName:(n:string)=>n,AccountAccess:class{requireRecord=h.policy;async capabilityChecks(){return [];}}}));
vi.mock('../../amplify/functions/live-write',()=>({sendCrmWrite:async(p:Promise<unknown>)=>p}));
import {row} from '../../amplify/functions/communications/store';
import {reviewPolicyNumber} from '../../amplify/functions/commissions/policy-number';
const input={accountId:'a',policyId:'p',version:1,requestId:'r',decision:'APPROVE',evidence:'Verified issued carrier PDF'};
const event=(role='ADMIN',id='approver')=>({identity:{sub:id,groups:[role]}} as any);
beforeEach(()=>{vi.clearAllMocks();h.rows.clear();h.ledger.clear();process.env.COMMUNICATION_TABLE='Communications';process.env.ACTIVITY_TABLE='Activity';process.env.COMMISSION_POLICY_ACCOUNT_INDEX='byAccount';
 const settings=structuredClone(DEFAULT_SALES_WORKFLOW_SETTINGS);settings.policyNumberApproverIds=['approver'];h.rows.set(SALES_WORKFLOW_SETTINGS_KEY,row('SETTINGS',SALES_WORKFLOW_SETTINGS_KEY,{settings,updatedBy:'owner'}));
 h.rows.set('handoff:p',row('POLICY_HANDOFF','handoff:p',{accountId:'a',policyId:'p',ownerId:'rep',tasks:[{id:'policyReview',status:'DONE'},{id:'policyDelivery',status:'DONE'}],policyNumberChange:{id:'r',previousNumber:'TEMP',proposedNumber:'FINAL-123',policyVersion:'v1',status:'PENDING',requestedBy:'rep',evidence:'Issued document'}}));
 h.policy.mockResolvedValue({id:'p',accountId:'a',updatedAt:'v1',policyNumber:'TEMP',commissionSnapshotId:'p',carrierId:'c',effectiveDate:'2027-01-01'});h.ledger.set('POLICY:p',{id:'p',version:7,accountId:'a',policyNumber:'TEMP',entries:[{amount:123}],premiumCents:10000,producerBps:5000});h.send.mockResolvedValue({Items:[]});h.commit.mockResolvedValue(undefined);
});
it('updates only policy references and preserves financial entries in one transaction',async()=>{
 await reviewPolicyNumber(event(),input);const [changes,actor,writes]=h.commit.mock.calls[0];expect(actor).toBe('approver');expect(changes).toEqual([{kind:'POLICY',previous:h.ledger.get('POLICY:p'),value:{...h.ledger.get('POLICY:p'),policyNumber:'FINAL-123'}}]);
 const update=writes.find((w:any)=>w.Update);expect(update.Update.UpdateExpression).toBe('SET policyNumber = :number, updatedAt = :at, lastWriteBy = :actor');
 expect(writes.find((w:any)=>w.Put?.Item.id==='handoff:p').Put.Item.data).toMatchObject({policyNumberChange:{status:'APPLIED',previousNumber:'TEMP',reviewedBy:'approver'},tasks:[{id:'policyReview',status:'OPEN'},{id:'policyDelivery',status:'OPEN'}]});
});
it.each([['PRODUCER','approver'],['ADMIN','other']])('rejects %s / %s before reading financial records',async(role,id)=>{await expect(reviewPolicyNumber(event(role,id),input)).rejects.toThrow('configured');expect(h.policy).not.toHaveBeenCalled();expect(h.commit).not.toHaveBeenCalled();});
it('allows the active Owner exception but still requires evidence and current source',async()=>{await expect(reviewPolicyNumber(event('OWNER','owner'),{...input,evidence:''})).rejects.toThrow('evidence');h.policy.mockResolvedValue({id:'p',accountId:'a',updatedAt:'new',policyNumber:'TEMP'});await expect(reviewPolicyNumber(event('OWNER','owner'),input)).rejects.toThrow('policy changed');expect(h.commit).not.toHaveBeenCalled();});
it('rejects duplicate policy references and stale requests',async()=>{h.send.mockResolvedValue({Items:[{id:'other',carrierId:'c',effectiveDate:'2027-01-01',policyNumber:' final-123 '}]});await expect(reviewPolicyNumber(event(),input)).rejects.toThrow('already uses');await expect(reviewPolicyNumber(event(),{...input,version:0})).rejects.toThrow('Refresh');expect(h.commit).not.toHaveBeenCalled();});
it('synchronizes pending setup without creating earnings or approving payroll',async()=>{h.ledger.delete('POLICY:p');h.ledger.set('PENDING_SETUP:p',{id:'p',version:2,status:'PENDING',premiumCents:10000});h.policy.mockResolvedValue({id:'p',accountId:'a',updatedAt:'v1',policyNumber:'TEMP'});await reviewPolicyNumber(event(),input);expect(h.commit.mock.calls[0][0]).toEqual([{kind:'PENDING_SETUP',previous:h.ledger.get('PENDING_SETUP:p'),value:{...h.ledger.get('PENDING_SETUP:p'),policyNumber:'FINAL-123'}}]);});
it('returns a proposal without touching policy or financial values',async()=>{await reviewPolicyNumber(event(),{...input,decision:'REJECT'});expect(h.commit.mock.calls[0][0]).toEqual([]);expect(h.commit.mock.calls[0][2].some((w:any)=>w.Update)).toBe(false);});

it.each(['Policy number pending', ' Pending ', 'tBd'])('returns the legacy placeholder "%s" without permitting approval',async(number)=>{
  h.rows.get('handoff:p').data.policyNumberChange.proposedNumber=number;
  await expect(reviewPolicyNumber(event(),input)).rejects.toThrow('Return this proposal');
  expect(h.commit).not.toHaveBeenCalled();
  await reviewPolicyNumber(event(),{...input,decision:'REJECT'});
  const [changes,,writes]=h.commit.mock.calls[0];
  expect(changes).toEqual([]);
  expect(writes.find((w:any)=>w.Put?.Item.id==='handoff:p').Put.Item.data.policyNumberChange.status).toBe('REJECTED');
});
