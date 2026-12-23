// @vitest-environment node
import { expect, it } from 'vitest';
import { carrierPolicyNumber } from '../../../shared/policyNumber';
import { finalPolicyNumber } from '../../../shared/certificatePolicy';

it.each([
  [null, ''], ['', ''], ['  ', ''], ['pending', ''], [' tBd ', ''],
  ['Policy   number pending', ''], ['bOuNd-test', ''], ['internal-id', ''],
  [' 00014-B ', '00014-B'], ['TBD-021', 'TBD-021'], ['PENDING-2027-A', 'PENDING-2027-A'],
])('agrees on carrier number %j from bind through certificate issuance', (value, expected) => {
  const id = 'internal-id';
  expect(carrierPolicyNumber(value, id)).toBe(expected);
  expect(finalPolicyNumber({ id, policyNumber: value })).toBe(expected || null);
});
