// @vitest-environment node
import { expect, it } from 'vitest';
import { configureCommunicationTables } from '../../amplify/functions/communications/modelTables';

it('restores the interactive API table bindings before handling a request', () => {
  const env: NodeJS.ProcessEnv = { ACCESS_API_ID:'testApi', SITE_URL:'https://staging.example.invalid',
    COMMUNICATION_TABLE:'communications', USER_ACCESS_TABLE:'users', BROKER_FEE_TABLE:'fees' };
  configureCommunicationTables(env);
  expect(env).toMatchObject({
    ACCOUNT_TABLE:'Account-testApi-NONE', ACCOUNT_RELATIONSHIP_TABLE:'AccountRelationship-testApi-NONE',
    CONTACT_TABLE:'Contact-testApi-NONE', PRIOR_CARRIER_TABLE:'PriorCarrier-testApi-NONE',
    PARTY_AFFILIATION_TABLE:'PartyAffiliation-testApi-NONE', LEAD_REPLY_TABLE:'LeadReply-testApi-NONE',
    PARTY_TABLE:'Party-testApi-NONE', UPLOAD_PORTAL_TABLE:'UploadPortal-testApi-NONE',
    QUOTE_TABLE:'Quote-testApi-NONE', CERTIFICATE_TABLE:'Certificate-testApi-NONE',
    DOCUMENT_TABLE:'Document-testApi-NONE', ACTIVITY_TABLE:'Activity-testApi-NONE',
    CARRIER_TABLE:'Carrier-testApi-NONE', USER_PROFILE_TABLE:'UserProfile-testApi-NONE',
    BUILDING_TABLE:'Building-testApi-NONE', POLICY_TABLE:'Policy-testApi-NONE',
    COMMUNICATION_TABLE:'communications', USER_ACCESS_TABLE:'users', BROKER_FEE_TABLE:'fees',
    SITE_BASE_URL:env.SITE_URL,
  });
});

it('rejects a missing API binding and respects explicit aliases during a rollout', () => {
  expect(()=>configureCommunicationTables({})).toThrow('not configured');
  const env = { ACCESS_API_ID:'testApi', DOCUMENT_TABLE:'bound-document', SITE_URL:'legacy', SITE_BASE_URL:'site' };
  configureCommunicationTables(env);
  expect(env.DOCUMENT_TABLE).toBe('bound-document');
  expect(env.SITE_BASE_URL).toBe('site');
});
