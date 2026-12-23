import { expect, it } from 'vitest';
import { DEFAULT_PROPOSAL_TEMPLATE, parseProposalCustomization, parseProposalTemplate, resolveProposalContact,proposalTemplateContent } from '../../../shared/proposalDesign';
const custom = { personalMessage: '', sections: ['nextSteps'], contactOverride: { name: 'Alternate Rep', email: 'rep@example.invalid', phone: '508-233-2261', reason: 'Assigned rep vacation coverage' } };
const fallback = { name: 'Assigned Rep', email: 'assigned@example.invalid', phone: '508-233-2261', source: 'ASSIGNED_REP' as const };
const option={id:'renewal',name:'Renewal review',title:'Renewal proposal',introduction:'Review the renewal choices.',aboutAgency:'Agency overview',nextSteps:'Discuss the renewal.'};
it('allows only published content choices and preserves required wording and permissions',()=>{
 const template=parseProposalTemplate({...DEFAULT_PROPOSAL_TEMPLATE,contentTemplates:[{...option,requiredWording:'forged'}]});
 const customization=parseProposalCustomization({personalMessage:'',sections:[],contentTemplateId:'renewal',requiredWording:'forged'},template);
 expect(proposalTemplateContent(template,customization)).toMatchObject({title:'Renewal proposal',requiredWording:DEFAULT_PROPOSAL_TEMPLATE.requiredWording,allowContactOverride:false});
 expect(()=>parseProposalCustomization({...customization,contentTemplateId:'unknown'},template)).toThrow('approved');
 expect(()=>parseProposalTemplate({...template,contentTemplates:[option,option]})).toThrow('unique');
 expect(()=>proposalTemplateContent(DEFAULT_PROPOSAL_TEMPLATE,customization)).toThrow('approved');
});
it('defaults to the assigned rep and denies contact overrides unless administrators permit them', () => {
  expect(resolveProposalContact({ personalMessage: '', sections: [] }, fallback)).toEqual(fallback);
  expect(() => parseProposalCustomization(custom, DEFAULT_PROPOSAL_TEMPLATE)).toThrow('disabled');
  expect(parseProposalTemplate({ ...DEFAULT_PROPOSAL_TEMPLATE, allowContactOverride: undefined }).allowContactOverride).toBe(false);
});
it('requires a valid contact and recorded internal reason without exporting the reason as contact text', () => {
  const template = { ...DEFAULT_PROPOSAL_TEMPLATE, allowContactOverride: true };
  const selected = parseProposalCustomization(custom, template);
  expect(resolveProposalContact(selected, fallback)).toEqual({ name: 'Alternate Rep', email: 'rep@example.invalid', phone: '508-233-2261', source: 'OVERRIDE' });
  for (const patch of [{ reason: '' }, { email: 'not-email' }, { phone: 'bad' }]) expect(() => parseProposalCustomization({ ...custom, contactOverride: { ...custom.contactOverride, ...patch } }, template)).toThrow();
});
