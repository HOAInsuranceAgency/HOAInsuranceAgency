import {expect,it} from 'vitest';
import {proposalEffectiveInstant,formatProposalEffectiveTime} from '../../../shared/proposalTime';
import {acceptanceExpiry} from '../../../shared/proposalAcceptance';

it('converts the reviewed timezone, including half-hour offsets',()=>{
  expect(proposalEffectiveInstant('2027-02-01','00:01','America/Los_Angeles')).toBe('2027-02-01T08:01:00.000Z');
  expect(proposalEffectiveInstant('2027-02-01','00:01','Asia/Kolkata')).toBe('2027-01-31T18:31:00.000Z');
});
it('rejects missing and repeated local times instead of choosing an offset',()=>{
  expect(()=>proposalEffectiveInstant('2027-03-14','02:30','America/New_York')).toThrow('does not exist');
  expect(()=>proposalEffectiveInstant('2027-11-07','01:30','America/New_York')).toThrow('occurs twice');
  expect(()=>proposalEffectiveInstant('2027-04-04','01:45','Australia/Lord_Howe')).toThrow('occurs twice');
  expect(proposalEffectiveInstant('2027-11-07','03:30','America/New_York')).toBe('2027-11-07T08:30:00.000Z');
});
it('uses the configured day boundary for offers and retains UTC for legacy snapshots',()=>{
  expect(acceptanceExpiry('2027-01-14T12:00:00Z',['2027-01-15'],'America/Los_Angeles')).toBe('2027-01-16T08:00:00.000Z');
  expect(acceptanceExpiry('2027-01-14T12:00:00Z',['2027-01-15'],'America/New_York')).toBe('2027-01-16T05:00:00.000Z');
  expect(formatProposalEffectiveTime('2027-02-01T08:01:00.000Z')).toBe('2027-02-01T08:01:00.000Z (UTC)');
  expect(formatProposalEffectiveTime('2027-02-01T08:01:00.000Z','America/Los_Angeles')).toMatch(/12:01 AM PST.*America\/Los_Angeles/);
});
