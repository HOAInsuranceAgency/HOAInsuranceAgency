import {createHash} from 'node:crypto';
import type {PublishedProposal} from '../../../../shared/proposalClient';
import type {ProposalSignedRecord} from '../../../../shared/proposalAcceptance';
import {signatureRecordEvidence} from '../../../../shared/proposalSignature';
import {proposalPdfBytes} from './store';
import {renderSignedRecordPdf} from './renderRecordPdf';
export async function signedRecordPdf(proposal:PublishedProposal,record:ProposalSignedRecord){
 const original=await proposalPdfBytes(proposal.pdfKey);
 if(record.audit){
  record.audit.documentSha256=createHash('sha256').update(original).digest('hex');
  record.audit.recordSha256=createHash('sha256').update(signatureRecordEvidence(record)).digest('hex');
 }
 return renderSignedRecordPdf(proposal,record,original);
}
