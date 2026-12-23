import type {WorkflowReminderStatus} from '../../../../shared/workflowReminders';
import {query} from './store';
/** Operational history is administrator-only, and never returns recipient addresses or message bodies. */
export async function reminderStatus(admin:boolean,input:Record<string,unknown>={}):Promise<WorkflowReminderStatus>{
 if(!admin)throw new Error('Only an administrator can review reminder delivery.');
 if(input.nextToken!==undefined&&(typeof input.nextToken!=='string'||input.nextToken.length>4096))throw new Error('Choose a valid delivery history page.');
 const page=await query<{state:string;userId:string}>('kind','SALES_REMINDER_DELIVERY',input.nextToken as string|undefined,30);
 return {nextToken:page.nextToken,releaseEnabled:process.env.SALES_REMINDERS_ENABLED==='true',deliveries:page.items.map(r=>({id:r.id,state:r.data.state,userId:r.data.userId,updatedAt:r.updatedAt})).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt))};
}
