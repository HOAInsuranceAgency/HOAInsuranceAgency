import {beforeEach,afterEach,it,expect,vi} from 'vitest';
import {webcrypto} from 'node:crypto';
import {createLocalQuoteImport} from '../../scripts/integrated-preview/localQuoteImport';
let rows:Record<string,any[]>,operation:ReturnType<typeof createLocalQuoteImport>;
const text='Premium: $1250\nEffective date: 02/01/2027\nExpiration date: 02/01/2028\n--- page 2 ---\nCrime deductible: $5000';
beforeEach(()=>{vi.stubGlobal('crypto',webcrypto);rows={Document:[{id:'doc',entityId:'a',entityType:'ACCOUNT',contentType:'application/pdf',s3Key:'local'}],Carrier:[{id:'carrier'}],Quote:[],LocalQuoteReview:[]};operation=createLocalQuoteImport({rows:name=>rows[name]??(rows[name]=[]),source:async()=> 'blob:local',text:async()=>text,changed:vi.fn()});});
afterEach(()=>vi.unstubAllGlobals());
it('reads the actual uploaded source and saves a reviewed draft once with evidence',async()=>{
 const {extraction}=await operation('quoteExtraction',{accountId:'a',documentId:'doc'}) as any;
 expect(extraction.offers[0].evidence.some((e:any)=>e.page===2)).toBe(true);
 const input={accountId:'a',documentId:'doc',sourceVersion:extraction.sourceVersion,offerId:'offer-1',confirmed:true,values:{carrierId:'carrier',lines:['Crime/Fidelity'],premium:'1250',effectiveDate:'2027-02-01',expirationDate:'2028-02-01'}};
 const saved=await operation('confirmQuoteExtraction',input);expect(rows.Quote[0]).toMatchObject({premium:1250,status:'DRAFT',accountId:'a'});expect(rows.LocalQuoteReview).toHaveLength(1);
 expect(rows.Document[0]).toMatchObject({category:'QUOTE_DOC',quoteId:rows.Quote[0].id,ocrStatus:'COMPLETE',ocrText:text});
 expect(await operation('confirmQuoteExtraction',input)).toEqual(saved);expect(rows.Quote).toHaveLength(1);
 await expect(operation('confirmQuoteExtraction',{...input,values:{...input.values,premium:'1400'}})).rejects.toThrow('already saved');
});
it('rejects another account and stale source confirmation',async()=>{
 await expect(operation('quoteExtraction',{accountId:'b',documentId:'doc'})).rejects.toThrow('on this account');
 await expect(operation('confirmQuoteExtraction',{accountId:'a',documentId:'doc',confirmed:true,sourceVersion:'stale'})).rejects.toThrow('changed');expect(rows.Quote).toHaveLength(0);
});
