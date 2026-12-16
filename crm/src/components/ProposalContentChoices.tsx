import type {ProposalTemplate,ProposalContentTemplate} from '../../../shared/proposalDesign';
import {Button} from './ui/Button';
import {Input} from './ui/Input';
import {Textarea} from './ui/Textarea';
import './ProposalTemplateSettings.css';
export default function ProposalContentChoices({template,onChange}:{template:ProposalTemplate;onChange:(value:ProposalTemplate)=>void}){
 const choices=template.contentTemplates??[];
 const change=(id:string,patch:Partial<ProposalContentTemplate>)=>onChange({...template,contentTemplates:choices.map(c=>c.id===id?{...c,...patch}:c)});
 return <details className="template-choices"><summary>Approved content templates <span className="small muted">{choices.length} choices</span></summary><div className="template-choice-heading"><p className="small muted">Reps can choose these named options in the proposal preview. Branding, required wording and reviewed coverage remain controlled by the agency.</p><Button type="button" disabled={choices.length>=6} onClick={()=>onChange({...template,contentTemplates:[...choices,{id:crypto.randomUUID(),name:`Proposal option ${choices.length+1}`,title:template.title,introduction:template.introduction,aboutAgency:template.aboutAgency,nextSteps:template.nextSteps}]})}>Add content template</Button></div>
 {!choices.length&&<p className="small muted">Your team currently uses the standard agency proposal.</p>}
 {choices.map(c=><details key={c.id} className="template-choice"><summary>{c.name||'Name this template'}</summary><div className="template-copy-grid">{(['name','title'] as const).map(key=><label className="field" key={key}>{key==='name'?'Template name':'Proposal title'}<Input value={c[key]} maxLength={key==='name'?80:100} onChange={e=>change(c.id,{[key]:e.target.value})}/></label>)}</div><label className="field">Introduction<Textarea value={c.introduction} rows={3} maxLength={1800} onChange={e=>change(c.id,{introduction:e.target.value})}/></label><div className="template-copy-grid">{(['aboutAgency','nextSteps'] as const).map(key=><label className="field" key={key}>{key==='aboutAgency'?'About the agency':'Next steps'}<Textarea value={c[key]} rows={4} maxLength={1800} onChange={e=>change(c.id,{[key]:e.target.value})}/></label>)}</div><Button type="button" variant="link" onClick={()=>onChange({...template,contentTemplates:choices.filter(t=>t.id!==c.id)})}>Remove this choice</Button><p className="small muted">After publishing, drafts using a removed choice must select an approved option again. Issued documents stay unchanged.</p></details>)}
 </details>;
}
