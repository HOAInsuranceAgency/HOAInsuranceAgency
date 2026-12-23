import { dataClient } from './data';

// Generated hasMany connections use the accountId indexes. An IAM model list
// with an account filter would paginate the agency's entire table first.
export async function accountRelations(accountId: string) {
  const { data, errors } = await (await dataClient()).models.Account.get({ id: accountId });
  if (errors?.length || !data || data.id !== accountId) {
    throw new Error("Could not verify this account's records.");
  }
  return data;
}
