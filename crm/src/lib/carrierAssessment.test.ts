import { expect, it } from 'vitest';
import { assessCarrier, savedLossRisk } from './carrierAssessment';
const guide = {states:['MA'],linesWritten:['Property'],maxValue:30000000,maxLosses:1};
it('keeps an absent loss history unknown instead of claiming a clean match',()=>{
  const result=assessCarrier(guide,{}, {state:'MA',lines:['Property'],totalInsuredValue:20000000,...savedLossRisk([],'2026-12-01')});
  expect(result.status).toBe('REVIEW');expect(result.missing).toContain('Complete five-year loss history');
});
it('flags a known loss-count breach even when the history is incomplete',()=>{
  const result=assessCarrier(guide,{}, {state:'MA',lines:['Property'],totalInsuredValue:20000000,...savedLossRisk([{dateOfLoss:'2025-01-01'},{dateOfLoss:'2026-01-01'}],'2026-12-01')});
  expect(result.status).toBe('MISMATCH');expect(result.mismatches.join()).toContain('loss count');
});
it('does not count future losses or turn absent dates into zero losses',()=>{
  expect(savedLossRisk([{dateOfLoss:'2027-01-01',amountPaid:30000}],'2026-12-01').lossCount).toBeUndefined();
});
it('shows unknown property values and does not confuse zero with absent',()=>{
  expect(assessCarrier({...guide,maxRentalPct:20},{},{state:'MA',lines:['Property'],rentalPct:0}).missing).not.toContain('Rental percentage');
  expect(assessCarrier({...guide,maxRentalPct:20},{},{state:'MA',lines:['Property']}).missing).toContain('Rental percentage');
});

it('matches saved property facts with reasons and normalizes reversed bounds', () => {
  const result=assessCarrier({states:['MA'],linesWritten:['Property'],minValue:30000000,maxValue:1000000,minConstructionYear:1980,maxConstructionYear:2020,minMilesToCoast:2,maxRentalPct:30,writesCoastal:false},{},{state:'MA',lines:['Property'],totalInsuredValue:24000000,yearBuilt:1998,milesToCoast:30,rentalPct:0,coastal:false});
  expect(result.status).toBe('MATCH');expect(result.reasons).toContain('Non-coastal property');expect(result.missing).toEqual([]);
});
it('keeps blank guides, absent risk fields and partial coverage fits out of the clean matches', () => {
  expect(assessCarrier({}, {}, {}).status).toBe('REVIEW');
  const partial=assessCarrier({states:['MA'],linesWritten:['Property']},{},{state:'MA',lines:['Property','General Liability']});
  expect(partial.status).toBe('REVIEW');expect(partial.missing.join()).toContain('General Liability');
  expect(assessCarrier({states:['RI'],linesWritten:['Property']},{},{state:'MA',lines:['Property']}).status).toBe('MISMATCH');
});
it('uses carrier footprint only when the guide has no states and respects zero loss limits', () => {
  expect(assessCarrier({linesWritten:['Property']},{states:['MA']},{state:'MA',lines:['Property']}).status).toBe('MATCH');
  const risk=savedLossRisk([{dateOfLoss:'2026-01-01',amountPaid:1,amountReserved:10}],'2026-12-01');
  const result=assessCarrier({...guide,maxLosses:0,maxLossIncurred:0},{},{state:'MA',lines:['Property'],...risk});
  expect(result.status).toBe('MISMATCH');expect(result.mismatches.join()).toContain('11');
});

it('keeps known recent loss breaches visible when another loss has an invalid or missing date', () => {
  const losses=savedLossRisk([{dateOfLoss:'2026-02-30',amountPaid:10000},{amountPaid:1000},{dateOfLoss:'2026-01-01',amountPaid:5000}], '2026-12-07');
  expect(losses).toEqual({lossHistoryComplete:false,lossCount:1,lossIncurred:5000});
});
