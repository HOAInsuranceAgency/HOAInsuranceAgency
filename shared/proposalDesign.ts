import { parseProposalPreparation, type ProposalPreparation } from './proposalPreparation';
export interface ProposalTemplate {
  title: string;
  introduction: string;
  requiredWording: string;
  aboutAgency: string;
  nextSteps: string;
  allowPersonalMessage: boolean;
  allowContactOverride?: boolean;
  optionalSections: ('aboutAgency' | 'nextSteps')[];
  contentTemplates?: ProposalContentTemplate[];
}
export interface ProposalContentTemplate { id:string; name:string; title:string; introduction:string; aboutAgency:string; nextSteps:string }
export interface ProposalContactOverride { name: string; email: string; phone: string; reason: string }
export interface ProposalCustomization { preparation?: ProposalPreparation; personalMessage: string; sections: ('aboutAgency' | 'nextSteps')[]; contactOverride?: ProposalContactOverride; contentTemplateId?:string }
export interface ProposalContact { name: string; email: string; phone: string; source: 'ASSIGNED_REP' | 'AGENCY' | 'OVERRIDE' }
export interface ProposalDesign {
  template: ProposalTemplate; templateVersion: number;
  customization: ProposalCustomization; version: number;
  contact: ProposalContact;
  defaultContact?: ProposalContact;
  contentTemplateUnavailable?:boolean;
}
export const DEFAULT_PROPOSAL_TEMPLATE: ProposalTemplate = {
  title: 'Insurance proposal',
  introduction: 'Prepared for your association. Review the proposed coverage, recorded terms and total costs with your HOA Insurance Agency representative.',
  requiredWording: 'This proposal does not bind insurance. Coverage is subject to the carrier quotations, terms, exclusions and conditions. Client acknowledgment, authorization to request binding, and carrier confirmation are separate steps.',
  aboutAgency: 'Insurance built for associations. Your HOA Insurance Agency representative is your contact for coverage questions, documentation and next steps.',
  nextSteps: 'Review the proposed coverage and conditions. Tell your representative about any questions or requested changes. Confirm your choices and provide separate authorization before the agency requests binding. Coverage begins only after carrier confirmation.',
  allowPersonalMessage: true, allowContactOverride: false, optionalSections: ['aboutAgency','nextSteps'],
};
function prose(value:unknown,max:number,label:string) {
  if(typeof value!=='string' || value.length>max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) throw new Error(`Review ${label}.`);
  return value.trim();
}
export function parseProposalTemplate(value:unknown):ProposalTemplate {
  if(!value || typeof value!=='object')throw new Error('Review the proposal template.');
  const raw=value as Record<string,unknown>;
  const template={title:prose(raw.title,100,'proposal title'),introduction:prose(raw.introduction,1800,'introduction'),requiredWording:prose(raw.requiredWording,4000,'required wording'),aboutAgency:prose(raw.aboutAgency,1800,'agency section'),nextSteps:prose(raw.nextSteps,1800,'next steps'),allowPersonalMessage:raw.allowPersonalMessage===true,optionalSections:sections(raw.optionalSections)};
  if(!template.title || !template.requiredWording)throw new Error('The title and required wording cannot be blank.');
  const options=raw.contentTemplates ?? [];
  if(!Array.isArray(options)||options.length>6)throw new Error('Use up to six approved content templates.');
  const contentTemplates=options.map((entry:unknown)=>{
    if(!entry||typeof entry!=='object')throw new Error('Review the content template.');
    const c=entry as Record<string,unknown>;
    if(typeof c.id!=='string'||!/^[a-zA-Z0-9_-]{1,80}$/.test(c.id))throw new Error('Review the content template identifier.');
    const name=prose(c.name,80,'template name'),title=prose(c.title,100,'template title');
    if(!name||!title)throw new Error('Each content template needs a name and title.');
    return {id:c.id,name,title,introduction:prose(c.introduction,1800,'introduction'),aboutAgency:prose(c.aboutAgency,1800,'agency section'),nextSteps:prose(c.nextSteps,1800,'next steps')};
  });
  if(new Set(contentTemplates.map(c=>c.id)).size!==contentTemplates.length||new Set(contentTemplates.map(c=>c.name.toLowerCase())).size!==contentTemplates.length)throw new Error('Give each content template a unique name and identifier.');
  return {...template,allowContactOverride:raw.allowContactOverride===true,...(contentTemplates.length?{contentTemplates}:{})};
}
function sections(value:unknown):('aboutAgency'|'nextSteps')[] {
  if(!Array.isArray(value) || value.length>2 || value.some(item=>!['aboutAgency','nextSteps'].includes(item)))throw new Error('Choose approved proposal sections.');
  return [...new Set(value)] as ('aboutAgency'|'nextSteps')[];
}
export function parseProposalCustomization(value:unknown,template:ProposalTemplate):ProposalCustomization {
  if(!value || typeof value!=='object')throw new Error('Review the proposal choices.');
  const raw=value as Record<string,unknown>, personalMessage=prose(raw.personalMessage,1800,'client message'), chosen=sections(raw.sections);
  const contentTemplateId=raw.contentTemplateId;
  if(contentTemplateId!==undefined&&(typeof contentTemplateId!=='string'||!template.contentTemplates?.some(c=>c.id===contentTemplateId)))throw new Error('Choose a currently approved content template.');
  if(personalMessage && !template.allowPersonalMessage)throw new Error('Personal messages are disabled by the administrator.');
  if(chosen.some(section=>!template.optionalSections.includes(section)))throw new Error('An optional section is no longer permitted. Review the current template.');
  let contactOverride: ProposalContactOverride | undefined;
  if (raw.contactOverride != null) {
    if (!template.allowContactOverride) throw new Error('Contact overrides are disabled by the administrator.');
    if (typeof raw.contactOverride !== 'object' || Array.isArray(raw.contactOverride)) throw new Error('Review the proposal contact.');
    const c = raw.contactOverride as Record<string, unknown>;
    const name = prose(c.name, 160, 'contact name'), email = prose(c.email, 254, 'contact email'), phone = prose(c.phone, 80, 'contact phone'), reason = prose(c.reason, 600, 'override reason');
    if (!name || !reason || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^[+\d() .x-]{7,80}$/i.test(phone) || phone.replace(/\D/g, '').length < 7) throw new Error('Enter the contact name, valid email and phone, and a reason for the override.');
    contactOverride = { name, email, phone, reason };
  }
  return {...(raw.preparation !== undefined ? {preparation:parseProposalPreparation(raw.preparation)} : {}),personalMessage,sections:chosen,...(contactOverride?{contactOverride}:{}),...(contentTemplateId?{contentTemplateId:contentTemplateId as string}:{})};
}

/** Named options change approved prose only; branding, permissions and required wording remain shared. */
export function proposalTemplateContent(template:ProposalTemplate,customization:ProposalCustomization):ProposalTemplate {
  if(!customization.contentTemplateId)return template;
  const selected=template.contentTemplates?.find(c=>c.id===customization.contentTemplateId);
  if(!selected)throw new Error('Choose a currently approved content template.');
  return {...template,title:selected.title,introduction:selected.introduction,aboutAgency:selected.aboutAgency,nextSteps:selected.nextSteps};
}

export function resolveProposalContact(customization: ProposalCustomization, fallback: ProposalContact): ProposalContact {
  const c = customization.contactOverride;
  return c ? { name: c.name, email: c.email, phone: c.phone, source: 'OVERRIDE' } : fallback;
}

/** Reapply the current agency rules to a saved draft. Published snapshots are never reinterpreted. */
export function currentProposalDraft(template: ProposalTemplate, stored?: ProposalCustomization) {
  const selected = stored?.contentTemplateId;
  const unavailable = !!selected && !template.contentTemplates?.some(c => c.id === selected);
  const customization = parseProposalCustomization({
    preparation: stored?.preparation,
    personalMessage: template.allowPersonalMessage ? stored?.personalMessage ?? '' : '',
    sections: (stored?.sections ?? template.optionalSections).filter(s => template.optionalSections.includes(s)),
    contactOverride: template.allowContactOverride ? stored?.contactOverride : undefined,
    contentTemplateId: unavailable ? undefined : selected,
  }, template);
  return { customization, ...(unavailable ? {contentTemplateUnavailable: true} : {}) };
}

export function assignedProposalContact(profile?: {name?: string; email?: string}): ProposalContact {
  const name = profile?.name?.trim(), email = profile?.email?.trim();
  const phone = '508-233-2261';
  return name && email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    ? {name, email, phone, source: 'ASSIGNED_REP'}
    : {name: 'HOA Insurance Agency', email: 'insurance@ProtectMyHOA.com', phone, source: 'AGENCY'};
}

/** Assignment can change independently of template and customization revisions. */
export function assertProposalContactCurrent(reviewed: unknown, design: ProposalDesign) {
  if (reviewed === undefined) return; // Older clients predate contact review.
  const current = design.defaultContact ?? design.contact;
  if (!reviewed || typeof reviewed !== 'object' || !current ||
    (['name','email','phone','source'] as const).some(k => (reviewed as ProposalContact)[k] !== current[k])) {
    throw new Error('The assigned proposal contact changed. Refresh and review the contact before continuing.');
  }
}
