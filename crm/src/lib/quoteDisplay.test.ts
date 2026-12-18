import {expect,it} from 'vitest';
import {quoteReference, readStoredTerms} from './quoteDisplay';

it('reads structured and serialized references without breaking older quote rows',()=>{
 expect(quoteReference({coverageDetails:{quoteReference:'Q-123'}})).toBe('Q-123');
 expect(quoteReference({coverageDetails:'{"quoteReference":"Q-456"}'})).toBe('Q-456');
 expect(quoteReference({})).toBe('');
 expect(quoteReference({coverageDetails:'incomplete legacy text'})).toBe('');
});

it('separates absent terms from unreadable saved values', () => {
 expect(readStoredTerms(null)).toMatchObject({ok:true,charges:[]});
 expect(readStoredTerms(undefined)).toMatchObject({ok:true,charges:[]});
 expect(readStoredTerms({coverageDetails:'null'})).toMatchObject({ok:false});
 expect(readStoredTerms({passThroughCharges:'null'})).toMatchObject({ok:false});
});

it('reads retained coverage and charges together without mutating the record', () => {
 const source={coverageDetails:JSON.stringify(JSON.stringify({quoteReference:'LOCAL-RETAINED'})),passThroughCharges:JSON.stringify(JSON.stringify([{id:'fee',kind:'CARRIER_FEE',description:'Carrier fee',amountCents:2500}]))};
 const before=JSON.stringify(source);
 expect(readStoredTerms(source)).toMatchObject({ok:true,coverageDetails:{quoteReference:'LOCAL-RETAINED'},charges:[{id:'fee',amountCents:2500}]});
 expect(JSON.stringify(source)).toBe(before);
});
