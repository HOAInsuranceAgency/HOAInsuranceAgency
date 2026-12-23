// @vitest-environment node
import {describe,it,expect} from 'vitest';
import {PDFDocument,degrees} from 'pdf-lib';
import {createHash} from 'node:crypto';
import {applicationLayout,forApplicationSigner,clientApplications} from '../../../shared/carrierApplication';
import type {PublishedProposal} from '../../../shared/proposalClient';
import {checkApplicationPdf} from '../../amplify/functions/proposal-client/applicationPdf';

const sha256='a'.repeat(64);
const field={kind:'SIGNATURE' as const,x:.3,y:.8,width:.25,height:.055,page:1};
const layout={sha256,fields:[field]};
describe('carrier application setup',()=>{
  it('requires at least one signature and keeps placements on the page and separated',()=>{
    expect(applicationLayout(layout)).toEqual(layout);
    for(const fields of [[],[{...field,kind:'DATE'}],[field,field],[{...field,x:.98}],[{...field,page:0}],[{...field,height:NaN}]]){
      expect(()=>applicationLayout({sha256,fields})).toThrow();
    }
  });
  it('only shows the separate electronic file to one assigned and authorized signer',()=>{
    const signers=['a','b'].map(id=>({id,name:id,email:id+'@example.invalid',required:true,authorityBasis:'Board'}));
    expect(()=>forApplicationSigner(layout,'q',signers,undefined)).toThrow();
    expect(()=>forApplicationSigner(layout,'q',signers,{q:'other@example.invalid'})).toThrow();
    const assigned=forApplicationSigner(layout,'q',signers,{q:signers[1].email});
    const p={quotes:[{id:'q'}],optionalQuotes:[{id:'x'}],applications:[{...assigned,quoteId:'q',sha256},{...assigned,quoteId:'x',sha256}],
      signatures:signers.map(s=>({signerId:s.id,intent:'BINDING_AUTHORIZATION',decision:{elections:[{optionId:'x',choice:'DECLINE'}]}}))} as unknown as PublishedProposal;
    expect(clientApplications(p,'a').applicationQuoteIds).toEqual([]);
    expect(clientApplications(p,'b').applicationQuoteIds).toEqual(['q']);
  });
  it('validates the frozen PDF and page numbers before inviting a client',async()=>{
    const pdf=await PDFDocument.create();const pg=pdf.addPage([612,792]);pg.setRotation(degrees(90));
    const source=await pdf.save(),digest=createHash('sha256').update(source).digest('hex');
    await expect(checkApplicationPdf(source,{...layout,sha256:digest})).resolves.toBeInstanceOf(PDFDocument);
    await expect(checkApplicationPdf(source,layout)).rejects.toThrow('changed');
    await expect(checkApplicationPdf(source,{sha256:digest,fields:[{...field,page:2}]})).rejects.toThrow('existing');
  });
});
