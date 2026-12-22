import { parseSalesWorkflowSettings } from '../../../../shared/salesWorkflowSettings';
import type { ReminderPreview } from '../../../../shared/reminderRouting';
import { readWorkflowSettings } from './salesWorkflowSettings';
import { reviewRoutes } from '../sales-workflow-reminders/routes';

/** Never invoke the delivery handler. Return only the display fields, never mail,
 * message identifiers, raw source records, payroll or directory data. */
export async function reminderPreview(admin:boolean, input:Record<string,unknown>):Promise<ReminderPreview>{
  if(!admin)throw new Error('Only an administrator can preview reminder routing.');
  const {saved,settings}=await readWorkflowSettings();
  if(input.version!==(saved?.version??0))throw new Error('Reload the latest workflow settings before previewing.');
  const draft=input.settings===undefined?settings:parseSalesWorkflowSettings(input.settings);
  const asOf=new Date().toISOString();
  if(input.nextToken!==undefined && (typeof input.nextToken!=='string'||!input.nextToken))throw new Error('Refresh the reminder preview.');
  const {plan,rows,nextToken}=await reviewRoutes(asOf,draft,{nextToken:input.nextToken});
  return {asOf,timezone:draft.timezone,saved:!!saved&&input.settings===undefined,
    routine:plan.routine,staffed:plan.staffed,nextDigestAt:plan.nextDigestAt,rows,nextToken};
}
