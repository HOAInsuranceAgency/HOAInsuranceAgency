import {it,expect} from 'vitest';
import {addComparisonExamples} from '../../scripts/integrated-preview/comparisonExamples';
import {emptyCommercialPlan,packageAssessment} from '../../../shared/quotePackages';
import {quoteDeletionReason} from '../../../shared/quoteDeletion';
it('adds complete alternatives and optional policies without replacing existing work',()=>{
 const original={id:'sample',premium:43123,accountId:'demo'};const quotes:any[]=[original];const plan=emptyCommercialPlan('demo');plan.requiredLines=['Property','General Liability'];
 addComparisonExamples(quotes,plan);addComparisonExamples(quotes,plan);
 expect(quotes[0]).toBe(original);expect(quotes).toHaveLength(6);expect(plan.options).toHaveLength(2);
 for(const option of plan.options)expect(packageAssessment(plan,option,quotes,'2026-12-04').complete).toBe(true);
 expect(quotes.filter(q=>q.id.startsWith('compare-')&&q.lines.length===1).map(q=>q.premium)).toEqual([1250,2400,3200]);
});
it('allows an unused mistaken quote and retains connected records',()=>{
 expect(quoteDeletionReason({status:'DRAFT'})).toBeUndefined();
 for(const link of ['package','proposal','binding','policy','billing','document'])expect(quoteDeletionReason({status:'QUOTED'},{[link]:true})).toBeTruthy();
 expect(quoteDeletionReason({status:'BOUND'})).toMatch(/policy/);
});
