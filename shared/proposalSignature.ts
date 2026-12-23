import type {ProposalSignedRecord} from './proposalAcceptance';
/** Bounded vector ink avoids accepting arbitrary images or executable markup. */
export type SignaturePoint = {x:number;y:number};
export type ProposalSignature = {kind:'TYPED';text:string}|{kind:'DRAWN';strokes:SignaturePoint[][]};
export const SIGNATURE_WIDTH=640, SIGNATURE_HEIGHT=180;
export const normalizedSignatureName=(name:string)=>name.trim().replace(/\s+/g,' ').normalize('NFKC').toLocaleLowerCase('en-US');
export function parseProposalSignature(value:unknown,name:string):ProposalSignature {
  if(!value||typeof value!=='object')throw new Error('Type or draw your signature before signing.');
  const raw=value as Record<string,unknown>;
  if(raw.kind==='TYPED'){
    if(typeof raw.text!=='string'||raw.text.length>160||/[\x00-\x1f]/.test(raw.text)||!raw.text.trim()||normalizedSignatureName(raw.text)!==normalizedSignatureName(name))throw new Error('Type your full name exactly as shown in the signer details.');
    return {kind:'TYPED',text:raw.text.trim()};
  }
  if(raw.kind!=='DRAWN'||!Array.isArray(raw.strokes)||!raw.strokes.length||raw.strokes.length>40)throw new Error('Draw your signature in the signing area.');
  let points=0,length=0;
  const strokes=raw.strokes.map(stroke=>{
    if(!Array.isArray(stroke)||stroke.length<2||(points+=stroke.length)>256)throw new Error('Clear the drawing and sign again using a few continuous strokes.');
    return stroke.map((p,index)=>{
      if(!p||typeof p!=='object'||typeof p.x!=='number'||typeof p.y!=='number'||!Number.isFinite(p.x)||!Number.isFinite(p.y)||p.x<0||p.x>SIGNATURE_WIDTH||p.y<0||p.y>SIGNATURE_HEIGHT)throw new Error('Keep your signature inside the signing area.');
      if(index)length+=Math.hypot(p.x-stroke[index-1].x,p.y-stroke[index-1].y);
      return {x:Math.round(p.x*100)/100,y:Math.round(p.y*100)/100};
    });
  });
  if(length<25)throw new Error('Draw a complete signature, or choose the typed option.');
  return {kind:'DRAWN',strokes};
}

/** Preserve each stroke's endpoints while bounding stored ink for multi-signer records. */
export function compactSignatureStrokes(strokes:SignaturePoint[][]):SignaturePoint[][] {
 const usable=strokes.filter(s=>s.length>=2),total=usable.reduce((sum,s)=>sum+s.length,0);
 if(total<=256)return usable.map(s=>s.map(p=>({...p})));
 const remaining=256-usable.length*2,interior=total-usable.length*2;
 return usable.map(stroke=>{const count=2+Math.floor(remaining*(stroke.length-2)/interior);return Array.from({length:count},(_,i)=>({...stroke[Math.round(i*(stroke.length-1)/(count-1))]}));});
}

/** UTF-8 SHA-256 is applied by the runtime to this stable record representation. */
export function signatureRecordEvidence(record:ProposalSignedRecord):string {
 function canonical(value:unknown):string {
  if(Array.isArray(value))return `[${value.map(canonical).join(',')}]`;
  if(value&&typeof value==='object')return `{${Object.entries(value).filter(([,v])=>v!==undefined).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>`${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  return JSON.stringify(value)??'null';
 }
 return canonical({...record,audit:record.audit?{...record.audit,recordSha256:undefined}:undefined});
}
