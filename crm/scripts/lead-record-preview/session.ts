import { client } from './fixtures';
export const generateClient = () => client;
export const getCurrentUser = async () => ({ userId: 'rep-alex', username: 'fictional-rep' });
export const fetchAuthSession = async () => ({ tokens: { idToken: { payload: { 'cognito:groups': ['OWNER'] } } } });
export const Hub = { listen: () => () => {} };
