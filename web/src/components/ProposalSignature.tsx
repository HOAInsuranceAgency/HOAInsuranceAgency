import {useRef,useState} from 'react';
import {SIGNATURE_WIDTH,SIGNATURE_HEIGHT,compactSignatureStrokes,type ProposalSignature,type SignaturePoint} from '../../../shared/proposalSignature';
/** Uses the internal pad's pointer-capture approach, with bounded vector ink for public signing. */
export default function ProposalSignatureInput({onChange,disabled}:{onChange:(value:ProposalSignature|null)=>void;disabled?:boolean}){
 const [mode,setMode]=useState<'TYPED'|'DRAWN'>('TYPED'),[typed,setTyped]=useState(''),[strokes,setStrokes]=useState<SignaturePoint[][]>([]);
 const ink=useRef<SignaturePoint[][]>([]),pointer=useRef<number|null>(null);
 const changeMode=(next:'TYPED'|'DRAWN')=>{setMode(next);setTyped('');setStrokes([]);ink.current=[];pointer.current=null;onChange(null);};
 const point=(e:React.PointerEvent<SVGSVGElement>)=>{const r=e.currentTarget.getBoundingClientRect();return {x:Math.max(0,Math.min(SIGNATURE_WIDTH,(e.clientX-r.left)*SIGNATURE_WIDTH/r.width)),y:Math.max(0,Math.min(SIGNATURE_HEIGHT,(e.clientY-r.top)*SIGNATURE_HEIGHT/r.height))};};
 const publish=()=>{setStrokes(ink.current.map(s=>[...s]));onChange(ink.current.some(s=>s.length>=2)?{kind:'DRAWN',strokes:compactSignatureStrokes(ink.current)}:null);};
 const clear=()=>{ink.current=[];setStrokes([]);pointer.current=null;onChange(null);};
 return <div className="proposal-signature-input">
  <div className="signature-methods" role="group" aria-label="Signature method"><button type="button" className={mode==='TYPED'?'selected':'secondary'} aria-pressed={mode==='TYPED'} disabled={disabled} onClick={()=>changeMode('TYPED')}>Type signature</button><button type="button" className={mode==='DRAWN'?'selected':'secondary'} aria-pressed={mode==='DRAWN'} disabled={disabled} onClick={()=>changeMode('DRAWN')}>Draw signature</button></div>
  {mode==='TYPED'?<><label>Type your full name to sign<input autoComplete="off" maxLength={160} disabled={disabled} value={typed} onChange={e=>{setTyped(e.target.value);onChange(e.target.value.trim()?{kind:'TYPED',text:e.target.value}:null);}}/></label><div className="signature-mark" aria-label="Signature preview">{typed||<span>Your signature will appear here</span>}</div></>:<>
   <svg className="signature-canvas" viewBox={`0 0 ${SIGNATURE_WIDTH} ${SIGNATURE_HEIGHT}`} role="img" aria-label="Draw your signature using a mouse, trackpad or finger. You can use Type signature instead." onPointerDown={e=>{if(disabled||pointer.current!==null||ink.current.length>=40)return;e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);pointer.current=e.pointerId;ink.current.push([point(e)]);}} onPointerMove={e=>{if(disabled||pointer.current!==e.pointerId||ink.current.flat().length>=2500)return;ink.current[ink.current.length-1].push(point(e));publish();}} onPointerUp={e=>{if(pointer.current===e.pointerId){pointer.current=null;publish();}}} onPointerCancel={()=>{pointer.current=null;publish();}}>
    {strokes.map((stroke,i)=><polyline key={i} points={stroke.map(p=>`${p.x},${p.y}`).join(' ')} fill="none" stroke="#142b49" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round"/>)}
   </svg><div className="signature-draw-help"><small>Use a mouse, trackpad, stylus or finger. Typing is also available.</small><button type="button" className="secondary" disabled={disabled||!strokes.length} onClick={clear}>Clear signature</button></div>
  </>}
 </div>;
}
