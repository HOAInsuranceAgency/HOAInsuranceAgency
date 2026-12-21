import { client, unavailable } from './fixtures';
import { user, role } from './service';

export const generateClient = () => client;
export const getCurrentUser = async () => ({ userId: user, username: user });
export const fetchAuthSession = async () => ({
  tokens: { idToken: { payload: { 'cognito:groups': [role] } } },
});
export const Hub = { listen: () => () => {} };
export const Authenticator = {};
export const useAuthenticator = unavailable;
export default function Unavailable() {
  return 'This module is disconnected in the local CRM.';
}
