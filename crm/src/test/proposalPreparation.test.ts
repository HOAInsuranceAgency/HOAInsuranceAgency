import { expect,it } from 'vitest';
import { assembleProposalInformation, defaultProposalPreparation, parseProposalPreparation, proposalRequestOptions, expiringPremiumCents, type ExpiringCandidate } from '../../../shared/proposalPreparation';
import { parseProposalCustomization, DEFAULT_PROPOSAL_TEMPLATE } from '../../../shared/proposalDesign';
import { parseProposalDecision, type ProposalAcceptanceSnapshot } from '../../../shared/proposalAcceptance';
const account={name:'Maple Grove',address:'1 Property Road',city:'Boston',state:'MA',zip:'02101',notes:'PRIVATE'};
const term={effectiveDate:'2027-02-01',expirationDate:'2028-02-01',commissionPct:15,notes:'PRIVATE'};
const prior:ExpiringCandidate={source:'PRIOR_CARRIER',id:'old',updatedAt:'version-1',carrierName:'Old Carrier',lineOfBusiness:'Property',premium:30000,effectiveDate:'2024-02-01',expirationDate:'2027-02-01'};
it('persists explicit mailing choices without inferring or leaking account and quote internals',()=>{
 const draft=defaultProposalPreparation();
 expect(assembleProposalInformation(account,term,draft,[],['one']).mailingAddress).toBeNull();
 draft.mailing={mode:'PROPERTY'};
 const saved=parseProposalCustomization({personalMessage:'',sections:[],preparation:draft},DEFAULT_PROPOSAL_TEMPLATE);
 const info=assembleProposalInformation(account,term,saved.preparation!,[],['one']);
 expect(info.mailingAddress?.address).toBe('1 Property Road');expect(JSON.stringify(info)).not.toContain('PRIVATE');expect(info).not.toHaveProperty('commissionPct');
 draft.mailing={mode:'OTHER',address:{address:'2 Mailing Lane',city:'Worcester',state:'MA',zip:'01608'}};
 expect(assembleProposalInformation(account,term,draft,[],['one']).mailingAddress?.address).toBe('2 Mailing Lane');
 draft.mailing.address!.city='';expect(()=>parseProposalPreparation(draft)).toThrow('every mailing');
});
it('requires reviewed annual premiums and scope, matches alternatives explicitly and rejects changed sources',()=>{
 const draft=defaultProposalPreparation();
 expect(expiringPremiumCents(assembleProposalInformation(account,term,draft,[prior],['one']),'one')).toBeNull();
 draft.expiring=[{source:'PRIOR_CARRIER',id:'old',updatedAt:'version-1',annualPremium:10000.01,scope:'Reviewed annual property premium; excludes fees',optionIds:['one']}];
 const info=assembleProposalInformation(account,term,draft,[prior],['one','two']);
 expect(expiringPremiumCents(info,'one')).toBe(1000001);expect(expiringPremiumCents(info,'two')).toBeNull();
 expect(info.expiring[0].premium).toBe(30000);
 expect(()=>assembleProposalInformation(account,term,draft,[{...prior,updatedAt:'version-2'}],['one'])).toThrow('changed');
 expect(()=>assembleProposalInformation(account,term,draft,[],['one'])).toThrow('unavailable');
 expect(()=>assembleProposalInformation(account,term,draft,[prior],['other'])).toThrow('outside');
 draft.expiring[0].annualPremium=Number.NaN;expect(()=>parseProposalPreparation(draft)).toThrow('annual premium');
});
it('retains all nine stable coverage IDs across reordering; blanks remain undecided and unquoted coverage cannot be selected',()=>{
 const draft=defaultProposalPreparation(),first=proposalRequestOptions(draft);
 expect(first).toHaveLength(9);expect(new Set(first.map(o=>o.id)).size).toBe(9);
 expect(JSON.stringify(first)).not.toMatch(/Environmental Impairment|Volunteer Accident/);
 draft.coverageRequests.reverse();expect(proposalRequestOptions(draft).map(o=>o.id).sort()).toEqual(first.map(o=>o.id).sort());
 const snapshot={packageIds:['one'],options:first} as ProposalAcceptanceSnapshot;
 const decision={packageId:'one',questions:'',elections:first.map(o=>({optionId:o.id,choice:'UNDECIDED'}))};
 expect(parseProposalDecision(decision,snapshot).elections.every(e=>e.choice==='UNDECIDED')).toBe(true);
 expect(()=>parseProposalDecision({...decision,elections:decision.elections.slice(1)},snapshot)).toThrow();
 expect(()=>parseProposalDecision({...decision,elections:decision.elections.map((e,i)=>i?e:{...e,choice:'SELECT'})},snapshot)).toThrow();
});

it('validates and freezes explicit advice without electing coverage',()=>{
 const p={...defaultProposalPreparation(),optionalQuoteIds:['crime'],recommendation:{optionId:'one',optionalQuoteIds:['crime'],rationale:'Coverage fit and deductible tradeoff.'}};
 const info=assembleProposalInformation(account,term,p,[],['one','two']);
 expect(info.recommendation).toEqual(p.recommendation);expect(info).not.toHaveProperty('decision');
 p.recommendation.rationale='Changed';expect(info.recommendation!.rationale).toBe('Coverage fit and deductible tradeoff.');
 expect(()=>assembleProposalInformation(account,term,p,[],['two'])).toThrow('outside');
 expect(()=>parseProposalPreparation({...p,optionalQuoteIds:[]})).toThrow('included');
 expect(()=>parseProposalPreparation({...p,recommendation:{...p.recommendation,rationale:''}})).toThrow('Explain');
 expect(()=>parseProposalPreparation({...p,recommendation:{...p.recommendation,optionalQuoteIds:['crime','crime']}})).toThrow('once');
});
