// The work index follows state transitions in the same write as the source.
// Billing and commission completion are derived from live records and can reopen.
export const reminderWork = 'WORKFLOW_REMINDER';
export type ReminderSource = {state?: string; tasks?: {id:string;status:string}[]};
export function isReminderSource(kind:string) {
  return kind==='BINDING_WORKFLOW' || kind==='POLICY_HANDOFF';
}
export function requiresReminderReview(kind:string, data:ReminderSource) {
  if(kind==='BINDING_WORKFLOW') return data.state==='REQUESTED';
  return kind==='POLICY_HANDOFF' && !!data.tasks?.some(t=>
    t.status!=='DONE' || t.id==='invoicePreparation' || t.id==='commissionSetup');
}
