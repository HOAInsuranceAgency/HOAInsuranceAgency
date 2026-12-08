// @vitest-environment node
import { expect, it } from 'vitest';
import { AccountAccess } from '../../amplify/functions/crm-access/access';
import { authorizeCustom } from '../../amplify/functions/crm-access/custom';
import { communicationOperationMode } from '../../../shared/apiOperations';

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
