import {describe,it,expect} from 'vitest';
import {quoteImportErrors} from './quoteImportValidation';
const values={premium:'1250',effectiveDate:'2027-02-01',expirationDate:'2028-02-01'};
describe('quote import field feedback',()=>{
 it('identifies every required omission together',()=>expect(Object.keys(quoteImportErrors({},'',[],false))).toEqual(expect.arrayContaining(['carrierId','lines','premium','effectiveDate','expirationDate','confirmed'])));
 it('accepts a reviewed offer without commission or optional dates',()=>expect(quoteImportErrors(values,'carrier',['Crime/Fidelity'],true)).toEqual({}));
 it('identifies nonpositive premium, backwards dates and invalid optional amounts',()=>expect(quoteImportErrors({...values,premium:'0',expirationDate:'2027-01-01',blanketLimit:'bad'},'carrier',['Property'],true)).toEqual(expect.objectContaining({premium:expect.any(String),expirationDate:expect.any(String),blanketLimit:expect.any(String)})));
});
