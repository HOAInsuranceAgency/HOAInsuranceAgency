import {expect,it} from 'vitest';
import {quoteReference} from './quoteDisplay';

it('reads structured and serialized references without breaking older quote rows',()=>{
 expect(quoteReference({coverageDetails:{quoteReference:'Q-123'}})).toBe('Q-123');
 expect(quoteReference({coverageDetails:'{"quoteReference":"Q-456"}'})).toBe('Q-456');
 expect(quoteReference({})).toBe('');
 expect(quoteReference({coverageDetails:'incomplete legacy text'})).toBe('');
});
