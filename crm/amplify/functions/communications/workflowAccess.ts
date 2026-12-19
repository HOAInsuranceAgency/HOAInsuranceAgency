import { CognitoIdentityProviderClient, ListUsersInGroupCommand } from '@aws-sdk/client-cognito-identity-provider';
import { teamUserDisabled } from '../crm-access/user-status';
import { get } from './store';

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

// Check the live roles and both disable controls. A team profile alone never confers access.
// Global defaults can see every account. Only the assigned rep is also eligible on one account.
export async function workflowAccess(accountId?: string, candidates?: string[]) {
  const [owners, admins, producers, staff, workflow] = await Promise.all([
    members('OWNER'), members('ADMIN'), members('PRODUCER'), members('STAFF'),
    accountId ? get<{salespersonId?: string}>(`workflow:${accountId}`) : undefined,
  ]);
  const enabled = new Set<string>(), globalIds = new Set<string>(), accountIds = new Set<string>();
  const roster = new Set([...owners, ...admins, ...producers, ...staff]);
  const ids = candidates ? [...new Set(candidates)].filter(id => roster.has(id)) : [...roster];
  const rep = workflow?.data.salespersonId;
  for (let i = 0; i < ids.length; i += 8) {
    await Promise.all(ids.slice(i, i + 8).map(async id => {
      const eligibility = await get<{userId:string;enabled:boolean}>(`eligibility:${id}`);
      if (!eligibility?.data.enabled || eligibility.data.userId !== id || await teamUserDisabled(id)) return;
      enabled.add(id);
      if (admins.has(id) || owners.has(id)) globalIds.add(id);
      if (globalIds.has(id) || id === rep) accountIds.add(id);
    }));
  }
  return {enabled, globalIds, accountIds, workflow, ownerIds: new Set([...owners].filter(id => enabled.has(id)))};
}
