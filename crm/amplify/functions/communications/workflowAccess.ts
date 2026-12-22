import { AdminListGroupsForUserCommand, CognitoIdentityProviderClient, ListUsersCommand, ListUsersInGroupCommand } from '@aws-sdk/client-cognito-identity-provider';
import type { UserAccessStatus } from '../crm-access/user-status';
import { batchGetComplete } from '../storage/batchGet';
import { batchGet, db, get, type Row } from './store';

const directory = new CognitoIdentityProviderClient();

async function members(group: string) {
  const ids = new Set<string>(), seen = new Set<string>();
  let token: string | undefined;
  do {
    const page = await directory.send(new ListUsersInGroupCommand({
      UserPoolId: process.env.USER_POOL_ID, GroupName: group, NextToken: token, Limit: 60,
    }));
    for (const user of page.Users ?? []) {
      const id = user.Attributes?.find(a => a.Name === 'sub')?.Value;
      if (user.Enabled && id) ids.add(id);
    }
    token = page.NextToken;
    if (token && seen.has(token)) throw new Error('Could not verify the full agency directory.');
    if (token) seen.add(token);
  } while (token);
  return ids;
}

// On an account, check only the one non-global candidate. A stale workflow
// assignment is insufficient without a currently enabled CRM role.
async function assignedMember(id:string) {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id)) return false;
  const UserPoolId=process.env.USER_POOL_ID;
  const result=await directory.send(new ListUsersCommand({UserPoolId,Filter:'sub = "'+id+'"',Limit:1}));
  const user=result.Users?.find(u=>u.Enabled && u.Attributes?.some(a=>a.Name==='sub' && a.Value===id));
  if (!user?.Username) return false;
  const seen=new Set<string>();
  let token:string|undefined;
  do {
    const page=await directory.send(new AdminListGroupsForUserCommand({UserPoolId,Username:user.Username,NextToken:token}));
    if (page.Groups?.some(g=>g.GroupName==='PRODUCER'||g.GroupName==='STAFF')) return true;
    token=page.NextToken;
    if(token && seen.has(token)) throw new Error('Could not verify the assigned salesperson.');
    if(token)seen.add(token);
  } while(token);
  return false;
}

type Eligibility={userId:string;enabled:boolean};
async function eligibilityRows(ids:string[]) {
  const result=new Map<string,Row<Eligibility>>();
  for(let i=0;i<ids.length;i+=100){
    const page=await batchGet<Eligibility>(ids.slice(i,i+100).map(id=>'eligibility:'+id));
    for(const [key,entry] of page) result.set(key,entry);
  }
  return result;
}

async function disabledUsers(ids:string[]) {
  const table=process.env.USER_ACCESS_TABLE;
  if (!table) throw new Error('Team access controls are not configured.');
  const statuses=await batchGetComplete<UserAccessStatus>({
    table, keys:ids.map(userId=>({userId})), read:{ConsistentRead:true}, send:command=>db.send(command),
    attempts:4, maxKeys:ids.length,
    sizeError:()=>new Error('Too many team records.'),
    incompleteError:()=>new Error('Could not verify team access. Please retry.'),
  });
  return new Set(statuses.filter(r=>r.disabled).map(r=>r.userId));
}

// Only the agency settings editor needs all producers and staff. Account reads
// include global roles and the assigned rep, never unrelated salespeople.
export async function workflowAccess(accountId?: string, candidates?: string[]) {
  const [owners, admins, workflow] = await Promise.all([
    members('OWNER'), members('ADMIN'),
    accountId ? get<{salespersonId?: string}>(`workflow:${accountId}`) : undefined,
  ]);
  const roster=new Set([...owners,...admins]);
  const rep=workflow?.data.salespersonId;
  if (!accountId) {
    const agency=await Promise.all([members('PRODUCER'),members('STAFF')]);
    for(const group of agency) for(const id of group) roster.add(id);
  } else if (rep && !roster.has(rep) && (!candidates||candidates.includes(rep)) && await assignedMember(rep)) {
    roster.add(rep);
  }
  const ids=candidates ? [...new Set(candidates)].filter(id=>roster.has(id)) : [...roster];
  const [eligibility,disabled]=await Promise.all([eligibilityRows(ids),disabledUsers(ids)]);
  const enabled=new Set<string>(), globalIds=new Set<string>(), accountIds=new Set<string>();
  for (const id of ids) {
    const entry=eligibility.get('eligibility:'+id);
    if (!entry?.data.enabled || entry.data.userId!==id || disabled.has(id)) continue;
    enabled.add(id);
    if (admins.has(id) || owners.has(id)) globalIds.add(id);
    if (globalIds.has(id) || id===rep) accountIds.add(id);
  }
  return {enabled, globalIds, accountIds, workflow, eligibility, ownerIds:new Set([...owners].filter(id=>enabled.has(id)))};
}
