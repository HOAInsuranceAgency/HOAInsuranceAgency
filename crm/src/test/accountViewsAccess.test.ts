// @vitest-environment node
import { expect, it } from 'vitest';
import { AccountAccess } from '../../amplify/functions/crm-access/access';
import { authorizeCustom } from '../../amplify/functions/crm-access/custom';
import { communicationOperationMode, PR229_COMMUNICATION_OPERATIONS } from '../../../shared/apiOperations';

it('allows reps to use their own preferences without requiring an account assignment', async () => {
  const access = new AccountAccess({sub:'rep',groups:['PRODUCER']},async()=>undefined);
  await expect(authorizeCustom(access,'communicationRead',{readOperation:'accountViews',input:{stage:'LEAD'}})).resolves.toBeUndefined();
  await expect(authorizeCustom(access,'communicationWrite',{operation:'saveAccountViews',input:{stage:'LEAD',version:0,views:[]}})).resolves.toBeUndefined();
  expect(communicationOperationMode('accountViews')).toBe('read');
  expect(communicationOperationMode('saveAccountViews')).toBe('write');
});
it('refuses the wrong transport and leaves record editing permissions intact',async()=>{
  const access = new AccountAccess({sub:'rep',groups:['PRODUCER']},async()=>undefined);
  await expect(authorizeCustom(access,'communicationRead',{readOperation:'saveAccountViews',input:{stage:'LEAD'}})).rejects.toThrow();
  await expect(authorizeCustom(access,'communicationWrite',{operation:'accountViews',input:{stage:'LEAD'}})).rejects.toThrow();
  await expect(access.write('Account','update',{id:'someone-elses-lead',name:'Changed'})).rejects.toThrow();
});

it.each([
  'accountPermissions', 'carrierWork', 'leadProgress', 'documentUploadLink',
  'proposalFormData', 'proposalDesign', 'proposalAcceptance', 'proposalAcceptanceHistory',
  'proposalAcceptanceDocument', 'paperProposalContext', 'handoffResources', 'bindingWorkflow',
  'saveProposalDesign', 'previewProposalPdf', 'publishProposalAcceptance', 'sendProposalInvitation',
  'revokeProposalAcceptance', 'recordBindingRequest', 'recordCarrierConfirmation',
])('keeps %s scoped to the assigned account on staging', async operation => {
  const access = new AccountAccess({sub:'rep',groups:['PRODUCER']},async (model, id) => {
    if (model === 'Account') return { id, stage: 'LEAD' };
    if (id.startsWith('workflow:')) return { data: { salespersonId: id === 'workflow:mine' ? 'rep' : 'someone-else' } };
    return undefined;
  });
  const read = communicationOperationMode(operation) === 'read';
  const field = read ? 'communicationRead' : 'communicationWrite';
  const check = (accountId:string) => authorizeCustom(access, field, {
    ...(read ? {readOperation:operation} : {operation}), input: {accountId},
  });
  await expect(check('mine')).resolves.toBeUndefined();
  await expect(check('theirs')).rejects.toThrow();
  await expect(check('')).rejects.toThrow();
});

it.each([...PR229_COMMUNICATION_OPERATIONS])('rejects the wrong transport for %s even for administrators', async operation => {
  for (const groups of [['PRODUCER'], ['ADMIN']]) {
    const access = new AccountAccess({sub:'rep',groups},async()=>undefined);
    const field = communicationOperationMode(operation) === 'read' ? 'communicationWrite' : 'communicationRead';
    await expect(authorizeCustom(access,field,{ operation, readOperation: operation, input:{accountId:'mine'} })).rejects.toThrow();
  }
});
