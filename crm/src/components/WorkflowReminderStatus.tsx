import {useState} from 'react';
import {communicationRequest} from '../lib/communications';
import {useAsyncResource} from '../lib/useAsyncResource';
import {Button} from './ui/Button';
export default function WorkflowReminderStatus(){
 const [opened,setOpened]=useState(false);
 return <details className="workflow-reminder-status" onToggle={e=>{if(e.currentTarget.open)setOpened(true);}}><summary>Scheduled reminder delivery <span>Release status &amp; history</span></summary>{opened&&<History/>}</details>;
}
function History(){
 const [page,setPage]=useState<string|undefined>();
 const result=useAsyncResource(()=>communicationRequest('salesWorkflowReminderStatus',{nextToken:page}),[page],{clearDataOnError:()=>true});
 if(result.error)return <p role="alert">{result.error} <Button variant="link" onClick={()=>void result.refetch()}>Retry history</Button></p>;
 if(!result.data)return <p className="small muted">Checking delivery history…</p>;
 const labels:Record<string,string>={SENT:'Accepted for delivery',SENDING:'Awaiting confirmation',FAILED:'Not sent — review needed',UNKNOWN:'Acceptance uncertain — review needed'};
 return <div><div className="toolbar"><strong>{result.data.releaseEnabled?'Reminders released':'Reminders held for release'}</strong><Button variant="link" onClick={()=>void result.refetch()}>Refresh history</Button></div><p className="small muted">Uses the saved business calendar and current account access. No staffed after-hours coverage. Uncertain deliveries are retained for review and are never automatically resent.</p>{!result.data.deliveries.length?<p className="small muted">No workflow reminder delivery records.</p>:<ul>{result.data.deliveries.map(d=><li key={d.id}><span>{labels[d.state]||d.state}</span><time>{new Date(d.updatedAt).toLocaleString()}</time><details><summary>Delivery reference</summary><code>{d.id}</code></details></li>)}</ul>}<div className="toolbar">{page&&<Button variant="link" onClick={()=>setPage(undefined)}>First page</Button>}{result.data.nextToken&&<Button onClick={()=>setPage(result.data!.nextToken)}>Next page</Button>}</div></div>;
}
