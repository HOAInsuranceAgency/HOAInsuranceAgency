import type { PublishedProposal } from './proposalClient';
import { formatProposalEffectiveTime } from './proposalTime';

const escapeHtml = (s:string) => s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
function messageBody(heading:string, greeting:string, body:string, footer:string, contact:PublishedProposal["design"]["contact"]){
  const esc = escapeHtml;
  return `<div style="background:#f2f5f9;padding:16px;font:15px/1.5 Arial,sans-serif;color:#203752">
    <div style="margin:auto;max-width:600px;background:white;border:1px solid #dae2eb;border-radius:8px;overflow:hidden">
      <div style="background:#142c4e;color:white;border-bottom:3px solid #dfad4a;padding:15px 22px;font-weight:bold;letter-spacing:1px">HOA INSURANCE AGENCY</div>
      <div style="padding:20px 22px"><div style="font-weight:bold;font-size:21px;margin-bottom:14px">${esc(heading)}</div>
      ${esc(greeting)}<br><br>${body}
      <div style="padding-top:16px">Questions? Reply to this email or call ${esc(contact?.phone || "508-233-2261")}.<br><strong>${esc(contact?.name || "HOA Insurance Agency")}</strong><br>${esc(contact?.email || "")}</div></div>
      <div style="background:#f6f8fb;color:#425977;font-size:12px;padding:12px 22px">${esc(footer)}</div>
    </div></div>`;
}
/** One message for the delivery service and the offline preview. Use only the frozen proposal. */
export function proposalInvitationContent(p: PublishedProposal, signerId: string, url: string) {
  const signer = p.snapshot.signers.find(s => s.id === signerId);
  if (!signer || p.withdrawnSignerIds.includes(signerId)) throw new Error('Choose an active designated signer.');
  if (p.signatures.some(s => s.signerId === signerId)) {
    throw new Error('This signer has already signed. Review signing status before contacting them again.');
  }
  const {reference, version, expiresAt, requestedTimezone} = p.snapshot;
  const contact = p.design.contact;
  const link = new URL(url);
  if(link.protocol !== 'https:' && !(link.protocol==='http:' && ['127.0.0.1','localhost'].includes(link.hostname))) throw new Error('Use the secure proposal link.');
  const subject = `Your insurance proposal for ${p.accountName}`;
  const greeting = `Hi ${signer.name},`;
  const single=p.snapshot.singleProgram;
  const intro = single?`We’ve prepared one insurance program for ${p.accountName}. The attached PDF includes the full program and total cost.`:`We’ve put together the coverage options for ${p.accountName}. The attached PDF is yours to keep.`;
  const elections=p.information?.program?.choiceMode==='POLICY_ELECTIONS';
  const marked=elections||p.information?.program?.choiceMode==='BIND_OR_DECLINE';
  const instructions=p.information?.program?.removableQuoteIds.length?' For each marked line, choose Request to bind or Decline.'+(elections?' Declining removes only that policy and its cost.':' A decline closes the entire proposal for all signers.'):'';
  const online = (marked?'Use your private link and email code to review the program.'+instructions+' Please keep your link private.':single?`Use your private link and email code to review the program and sign. If a policy is marked removable, you can request a revised proposal before signing. Please keep your link private.`:`Use the code we’ll email you to compare your options, choose coverage and sign online. Please keep your link private.`)+
    (p.applications?.some(f=>f.electronic?.signerId===signerId)?' You’ll review and sign any required carrier application separately in the same session.':'');
  const paper = marked?'Prefer paper? Print the attachment. '+(instructions&&elections?'Mark each response on the premium table and sign the acknowledgment for the remaining policies.':instructions?'Complete the marked lines on the premium table. If you decline, leave the signature blank and print your name, title, date and time. Otherwise, sign the acknowledgment.':'Sign the acknowledgment.')+' Return all pages to your representative.':single?'Prefer paper? Print the attached proposal, sign the acknowledgment and return all pages. For changes, contact your representative before signing. A revised proposal requires new signatures.':`Prefer paper? Print the attachment. ${(p.alternatives?.length??0)>1?'Choose one base option. ':''}Mark one checkbox per optional coverage and answer each review item. Sign and return all pages to us. You only need to sign the acknowledgment once.`;
  const note = single&&!elections?'Acknowledgment confirms you reviewed the complete program. A separate signature authorizes us to request binding. Coverage requires carrier confirmation.':'Acknowledgment records your choices. A separate signature authorizes us to request binding. Coverage requires carrier confirmation.';
  const footer = `Private link expires ${formatProposalEffectiveTime(expiresAt, requestedTimezone)} · ${reference} · Version ${version}`;
  const text = [greeting, intro, online, `Review and sign online: ${url}`,paper,note,
    `Questions? Reply to this email or call ${contact.phone}.\n${contact.name}\n${contact.email}`, footer].join('\n\n');
  const html = messageBody('Your proposal is ready',greeting,
    `${escapeHtml(intro)}<br><br>${escapeHtml(online)}
     <div style="margin:18px 0"><a href="${escapeHtml(url)}" style="background:#2364ab;border-radius:5px;color:#fff;font-weight:bold;display:inline-block;padding:11px 20px;text-decoration:none">Review and sign online</a></div>
     <div style="background:#f6f8fb;padding:12px;font-size:14px">${escapeHtml(paper)}</div>
     <div style="margin-top:12px;font-size:14px">${escapeHtml(note)}</div>`, footer, contact);
  return {
    from: 'noreply@protectmyhoa.com', to: signer.email, replyTo: contact.email, subject, text, html,
    filename: `HOA proposal ${reference} - paper acknowledgment.pdf`,
  };
}

/** Only the signer associated with the retained record can receive its attachment. */
export function signedCopyContent(p:PublishedProposal, record:PublishedProposal['signatures'][number]){
  const signer = p.snapshot.signers.find(s=>s.id===record.signerId);
  if (!signer || p.withdrawnSignerIds.includes(signer.id) || record.proposalId!==p.snapshot.id || record.method!=='EMAIL_CODE') throw new Error('Signed copy unavailable.');
  return signedRecordMessage(p,signer,record.intent==='ACKNOWLEDGMENT'?'acknowledgment':'authorization');
}

export function signedApplicationContent(p:PublishedProposal,form:import('./carrierApplication').FrozenApplication){
  const signer=p.snapshot.signers.find(s=>s.id===form.signed?.signerId);
  if(!signer||form.electronic?.signerId!==signer.id||p.withdrawnSignerIds.includes(signer.id)||
     form.signed?.proposalId!==p.snapshot.id||form.signed.sourceSha256!==form.sha256)throw new Error('Signed copy unavailable.');
  return signedRecordMessage(p,signer,'application');
}
function signedRecordMessage(p:PublishedProposal,signer:PublishedProposal['snapshot']['signers'][number],kind:'acknowledgment'|'authorization'|'application'){
  const ack=kind==='acknowledgment';
  const documentName = kind==='application'?'carrier application':ack?'proposal acknowledgment':'binding request authorization';
  const greeting = `Hi ${signer.name},`;
  const body = `Thanks for signing. Your signed ${documentName} for ${p.accountName} is attached for your records.`;
  const note = ack ? (p.snapshot.singleProgram&&p.information?.program?.choiceMode!=='POLICY_ELECTIONS'?'You acknowledged the full program. Authorization to request binding is a separate step.':'This acknowledgment records your choices. Authorization to request binding is a separate step.') : 'Your representative will coordinate the next steps. Coverage requires carrier confirmation.';
  const footer = `${p.snapshot.reference} · Version ${p.snapshot.version}`;
  const contact=p.design.contact;
  return {from:'noreply@protectmyhoa.com',to:signer.email,replyTo:contact?.email,subject:`Your signed ${documentName}`,
    text:[greeting,body,note,contact?.name,contact?.email,contact?.phone,footer].filter(Boolean).join('\n\n'),
    html:messageBody("Your signed copy",greeting,escapeHtml(body)+"<br><br>"+escapeHtml(note),footer,contact),
    filename:`HOA ${p.snapshot.reference} - signed ${kind}.pdf`};
}
