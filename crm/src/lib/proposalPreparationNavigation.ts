import type {ProposalPreparation} from '../../../shared/proposalPreparation';

export function preparationIssueTarget(id:string):string|undefined {

 if(id==='mailing')return 'proposal-mailing';

 if(id==='recommendation')return 'proposal-recommendation';

 if(id==='prior'||id.startsWith('prior:'))return 'proposal-expiring';

 if(id.startsWith('optional:'))return 'proposal-additions';

 return undefined;

}

export function preparationIssueKind(id:string,draft:ProposalPreparation):string {

 if(id==='prior')return 'Optional comparison';

 if(id==='mailing')return draft.mailing.mode==='OTHER'?'Complete selected fields':'Information to confirm';

 if(id==='recommendation')return draft.recommendation?'Complete selected fields':'Recommendation guidance';

 if(id.startsWith('prior:')||id.startsWith('optional:')||id.startsWith('schedule'))return 'Correction needed';

 return 'Check recorded quote information';

}

export function focusPreparationSection(id:string) {

 const section=document.getElementById(id);

 if(!section)return;

 if(section instanceof HTMLDetailsElement)section.open=true;

 section.scrollIntoView?.({block:'center',behavior:'smooth'});

 (section.querySelector<HTMLElement>('[aria-invalid="true"]:not([disabled])')??section.querySelector<HTMLElement>('input:not([disabled]),select:not([disabled]),textarea:not([disabled])')??section).focus();

}
