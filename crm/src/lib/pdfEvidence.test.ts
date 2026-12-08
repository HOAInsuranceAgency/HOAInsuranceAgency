import {expect,it} from 'vitest';
import {evidenceItemIndexes} from './pdfEvidence';
it('matches a unique line split into PDF text items',()=>{expect(evidenceItemIndexes(['Header','Each occurrence:', '$1,000,000','Footer'],'Each occurrence: $1,000,000')).toEqual([1,2]);});
it('does not guess a rectangle from an amount alone, a repeated line, or an OCR mismatch',()=>{
 expect(evidenceItemIndexes(['Each occurrence: $1,000,000'],'$1,000,000')).toEqual([]);
 expect(evidenceItemIndexes(['Premium: $100','Premium: $100'],'Premium: $100')).toEqual([]);
 expect(evidenceItemIndexes(['Premium: $100'],'Premium: $1000')).toEqual([]);
});
