import { normalizeCoverageDetails } from './coverageDetails';
import { normalizePassThroughCharges, type PassThroughChargeKind } from './passThroughCharges';
import { validCalendarDate } from './renewalPolicy';

export interface QuoteIdentityEvidence { field:'carrier'|'coverage'; value:string; page:number; excerpt:string }
export interface QuoteExtraCandidate {
  id:string; kind:'ENDORSEMENT'|'REQUIREMENT'|'CHARGE'; label:string; page:number; excerpt:string;
  status?:'INCLUDED'|'OPTIONAL'|'EXCLUDED'|'CONFIRM'; form?:string; edition?:string;
  chargeKind?:PassThroughChargeKind; amountCents?:number;
  dueDate?:string; responsibleParty?:string;
}
const coverageAliases:Record<string,string> = {
  property:'Commercial Property', 'commercial property':'Commercial Property', 'residential property':'Residential Property',
  'general liability':'General Liability', 'commercial general liability':'General Liability', cgl:'General Liability',
  'd&o':'D&O', 'directors & officers':'D&O', 'directors and officers':'D&O',
  crime:'Crime/Fidelity', fidelity:'Crime/Fidelity', 'crime / fidelity':'Crime/Fidelity', 'crime/fidelity':'Crime/Fidelity',
  umbrella:'Umbrella', 'excess liability':'Umbrella', flood:'Flood', earthquake:'Earthquake',
  'workers compensation':'Workers Comp', 'workers comp':'Workers Comp', 'ho-6':'HO-6',
};
export function coverageIdentity(value:string):string|undefined { return coverageAliases[value.trim().toLowerCase()]; }
export function quoteIdentityPrefill(offer:{identityEvidence?:QuoteIdentityEvidence[]},carriers:readonly {id:string;name?:string|null}[],available:readonly string[]) {
  const evidence=offer.identityEvidence??[],names=[...new Set(evidence.filter(e=>e.field==='carrier').map(e=>e.value.trim().toLowerCase()))];
  const matches=names.length===1?carriers.filter(c=>c.name?.trim().toLowerCase()===names[0]):[];
  return {carrierId:matches.length===1?matches[0].id:'',lines:[...new Set(evidence.filter(e=>e.field==='coverage').map(e=>coverageIdentity(e.value)).filter((v):v is string=>!!v&&available.includes(v)))]};
}

/** Explicit labels only. No inference of inclusion, completion, agency revenue or fee totals. */
export function quoteExtraCandidate(line:string,page:number,index:number):QuoteExtraCandidate|undefined {
  const base={id:`source-${index}`,page,excerpt:line};
  const charge=/^(carrier fee|policy fee|wholesaler fee|surplus lines tax|surplus lines fee|stamping fee|tax)\s*[:|=]\s*(?:USD\s*|\$\s*)?((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)(?:\s*USD)?$/i.exec(line);
  if(charge){const cents=Math.round(Number(charge[2].replaceAll(',',''))*100);if(!Number.isSafeInteger(cents)||cents<=0||cents>1_000_000_000)return;
    const kinds:Record<string,PassThroughChargeKind>={'carrier fee':'CARRIER_FEE','policy fee':'CARRIER_FEE','wholesaler fee':'WHOLESALER_FEE','surplus lines tax':'SURPLUS_LINES','surplus lines fee':'SURPLUS_LINES','stamping fee':'STAMPING_FEE',tax:'TAX'};
    return {...base,kind:'CHARGE',label:charge[1],chargeKind:kinds[charge[1].toLowerCase()],amountCents:cents};}
  const requirement=/^(?:binding requirement|subjectivity|subjectivities|carrier requirement|bind subject to)\s*[:|=]\s*(.+)$/i.exec(line);
  if(requirement&&requirement[1].length<=600){
    const cells=requirement[1].split(/\s*\|\s*/);let dueDate='',responsibleParty='';
    // Only explicit date/party columns become structured fields; preserve other wording verbatim.
    for(const cell of cells.slice(1)){
      const due=/^(?:due|deadline):\s*(.+)$/i.exec(cell),party=/^responsible(?: party)?:\s*(.{1,160})$/i.exec(cell);
      if(due){const m=/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(due[1]);const value=m?`${m[3]}-${m[1].padStart(2,'0')}-${m[2].padStart(2,'0')}`:due[1];if(validCalendarDate(value)&&!dueDate)dueDate=value;else return {...base,kind:'REQUIREMENT',label:requirement[1]};}
      else if(party&&!responsibleParty)responsibleParty=party[1];else return {...base,kind:'REQUIREMENT',label:requirement[1]};
    }
    return {...base,kind:'REQUIREMENT',label:cells[0],dueDate,responsibleParty};
  }
  const form=/^(included endorsement|excluded endorsement|exclusion|endorsement|form)\s*[:|=]\s*(.+)$/i.exec(line);
  if(form){
    // Pipe-separated form number, edition, title. Otherwise preserve the entire title for review.
    const cells=form[2].split(/\s*\|\s*/),structured=cells.length===3&&/^\d{2}[/-]\d{2,4}$/.test(cells[1]);
    const title=structured?cells[2]:form[2];if(title.length>200)return;
    return {...base,kind:'ENDORSEMENT',label:title,form:structured?cells[0]:'',edition:structured?cells[1]:'',status:/^included/i.test(form[1])?'INCLUDED':/^excl/i.test(form[1])?'EXCLUDED':'CONFIRM'};
  }
}

/** Recompute candidates on the server; callers can select IDs, not supply invented terms. */
export function applyQuoteExtraCandidates(fields:Record<string,unknown>,candidates:readonly QuoteExtraCandidate[],selected:unknown,original?:Record<string,unknown>) {
  if(selected===undefined)return fields;
  if(!Array.isArray(selected)||selected.length>100||new Set(selected).size!==selected.length)throw new Error('Review the additional quote details.');
  const chosen=selected.map(id=>{const c=candidates.find(c=>c.id===id);if(!c)throw new Error('Choose details belonging to this offer.');return c;});
  if(!chosen.length)return fields;
  const details=normalizeCoverageDetails(fields.coverageDetails),charges=normalizePassThroughCharges(original?.passThroughCharges);
  for(const c of chosen){
    if(c.kind==='ENDORSEMENT'){
      const row={title:c.label,form:c.form??'',edition:c.edition??'',status:c.status??'CONFIRM',explanation:'',source:'Reviewed carrier PDF',page:c.page};
      const prior=details.endorsements.find(e=>e.title===row.title&&e.form===row.form);
      if(prior&&JSON.stringify([prior.edition,prior.status])!==JSON.stringify([row.edition,row.status]))throw new Error('An endorsement changed. Review the existing endorsement in quote details before importing its replacement.');
      if(!prior)details.endorsements.push(row);
    }else if(c.kind==='REQUIREMENT'){
      const prior=details.requirements.find(r=>r.description===c.label);
      if(prior&&(c.dueDate&&c.dueDate!==prior.dueDate||c.responsibleParty&&c.responsibleParty!==prior.responsibleParty))throw new Error('A carrier requirement changed. Review the existing requirement before importing its replacement.');
      if(!prior)details.requirements.push({description:c.label,dueDate:c.dueDate??'',responsibleParty:c.responsibleParty??'',status:'OPEN'});
    }else{
      const prior=charges.find(r=>r.kind===c.chargeKind&&r.description.toLowerCase()===c.label.toLowerCase());
      if(prior&&prior.amountCents!==c.amountCents)throw new Error('A carrier charge changed. Review existing charges in quote details before importing its replacement.');
      if(!prior){let suffix=charges.length+1;while(charges.some(c=>c.id===`import-${suffix}`))suffix++;charges.push({id:`import-${suffix}`,kind:c.chargeKind!,description:c.label,amountCents:c.amountCents!});}
    }
  }
  return {...fields,coverageDetails:JSON.stringify(normalizeCoverageDetails(details)),...(chosen.some(c=>c.kind==='CHARGE')?{passThroughCharges:JSON.stringify(normalizePassThroughCharges(charges))}:{})};
}
