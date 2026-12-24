// @vitest-environment node
import { expect, it } from 'vitest';
import { checkCommunicationsEnvironment as check } from '../../scripts/check-communications-environment';

it('counts UTF-8, environment keys and escaped JSON in the aggregate size', () => {
  const values = { ACCESS_INDEXES: JSON.stringify({ 'Contact.accountId': 'contacts' }), TITLE: 'Café' };
  const size = Buffer.byteLength(JSON.stringify(values));
  expect(check(values)).toBe(size);
  const exact = { ...values, TITLE: values.TITLE + 'x'.repeat(4096 - size) };
  expect(check(exact)).toBe(4096);
  expect(() => check({ ...exact, TITLE: exact.TITLE + 'x' })).toThrow(/4097 bytes/);
});

it('counts generated names and catches an oversized deployment without logging values', () => {
  const env = { COMMUNICATION_TABLE: { Ref: 'Table' }, ACCESS_API_ID: { 'Fn::GetAtt': ['Api', 'ApiId'] } };
  const before = check(env);
  const withIndexes = { ...env, ACCESS_INDEXES: 'x'.repeat(4000) };
  expect(before).toBeGreaterThan(Buffer.byteLength(JSON.stringify(env)));
  expect(() => check(withIndexes)).toThrow(/exceeds 4096 bytes/);
  expect(() => check(withIndexes)).not.toThrow(/xxxxx/);
});

it('only applies the Amplify naming convention to known model tables', () => {
  const selected = { 'Fn::Select': [1, { 'Fn::Split': ['/', { Ref: 'TableArn' }] }] };
  expect(check({ UPLOAD_PORTAL_TABLE: selected })).toBe(
    check({ UPLOAD_PORTAL_TABLE: 'UploadPortal-' + 'x'.repeat(26) + '-NONE' }),
  );
  expect(() => check({ CUSTOM_TABLE: selected })).toThrow(/CUSTOM_TABLE/);
});

it('requires an estimate for new CloudFormation references', () => {
  expect(() => check({ OTHER_URL: { Ref: 'NewEndpoint' } })).toThrow(/OTHER_URL/);
  expect(() => check({})).toThrow(/Missing/);
});

it('budgets the generated CommissionLedger table name for the read-only payroll calendar preview', () => {
  const calendar = { COMMISSION_TABLE: { Ref: 'CommissionLedger' } };
  expect(check(calendar)).toBe(check({ COMMISSION_TABLE: 'x'.repeat(180) }));
  expect(() => check({ ...calendar, OTHER: 'x'.repeat(3915) })).toThrow(/exceeds 4096 bytes/);
});
