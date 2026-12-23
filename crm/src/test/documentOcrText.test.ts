// @vitest-environment node
import {it,expect} from 'vitest';
import {documentOcrText,requireCompleteOcr,embeddedPdfTextRows} from '../../../shared/documentOcrText';
import {extractQuoteOffers,quotePrefill} from '../../../shared/quoteExtraction';
it('keeps table pairs together and on their original pages/offers without duplicate standalone values',()=>{
 const blocks:any[]=[];
 for(const page of [1,2]){
  const prefix=`p${page}`;
  blocks.push({Id:prefix,BlockType:'PAGE',Page:page},
   {Id:prefix+'head',BlockType:'LINE',Text:`Option ${page}`,Page:page,Geometry:{BoundingBox:{Top:.1}}},
   {Id:prefix+'label',BlockType:'LINE',Text:'Premium',Page:page,Geometry:{BoundingBox:{Top:.2}},Relationships:[{Type:'CHILD',Ids:[prefix+'w1']}]},
   {Id:prefix+'amount',BlockType:'LINE',Text:page===1?'$1,000':'$2,000',Page:page,Geometry:{BoundingBox:{Top:.2}},Relationships:[{Type:'CHILD',Ids:[prefix+'w2']}]},
   {Id:prefix+'w1',BlockType:'WORD',Text:'Premium',Page:page},
   {Id:prefix+'w2',BlockType:'WORD',Text:page===1?'$1,000':'$2,000',Page:page},
   {Id:prefix+'table',BlockType:'TABLE',Page:page,Geometry:{BoundingBox:{Top:.2}},Relationships:[{Type:'CHILD',Ids:[prefix+'c1',prefix+'c2']}]},
   {Id:prefix+'c1',BlockType:'CELL',RowIndex:1,ColumnIndex:1,Relationships:[{Type:'CHILD',Ids:[prefix+'w1']}]},
   {Id:prefix+'c2',BlockType:'CELL',RowIndex:1,ColumnIndex:2,Relationships:[{Type:'CHILD',Ids:[prefix+'w2']}]});
 }
 const text=documentOcrText(blocks),{offers}=extractQuoteOffers(text);
 expect(text.replace(/\n\n/g,'\n')).toBe('--- page 1 ---\nOption 1\nPremium | $1,000\n--- page 2 ---\nOption 2\nPremium | $2,000');
 expect(offers).toHaveLength(2);expect(quotePrefill(offers[0]).premium).toBe('1000');expect(offers[1].evidence[0]).toMatchObject({value:'2000',page:2});
});
it('preserves text-only pages and all explicit page numbers',()=>{
 expect(documentOcrText([{BlockType:'PAGE',Page:3},{BlockType:'LINE',Text:'Carrier conditions: inspection required',Page:3}])).toBe('--- page 3 ---\nCarrier conditions: inspection required');
});

it.each(["PARTIAL_SUCCESS","FAILED",undefined])("rejects incomplete OCR result %s",status=>{expect(()=>requireCompleteOcr(status)).toThrow("every page");});
it("accepts complete OCR",()=>{expect(()=>requireCompleteOcr("SUCCEEDED")).not.toThrow();});

it('keeps multiline conditions together while separating the footer in embedded PDFs',()=>{
 const items=[['Carrier conditions:',300],['No flat cancellation.',280],['Inspection before binding.',260],['Company footer',40]].map(([str,y])=>({str:String(str),transform:[10,0,0,10,42,Number(y)],height:10}));
 const text=embeddedPdfTextRows(items);expect(text).toBe('Carrier conditions:\nNo flat cancellation.\nInspection before binding.\n\nCompany footer');
 expect(quotePrefill(extractQuoteOffers(text).offers[0]).clientConditions).toBe('No flat cancellation.\nInspection before binding.');
});
