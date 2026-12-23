import type {ButtonHTMLAttributes} from 'react';
import {Button} from './Button';
import './PdfFieldMarker.css';

interface PdfFieldMarkerProps extends ButtonHTMLAttributes<HTMLButtonElement>{
  box:{x:number;y:number;width:number;height:number};
}
/** A draggable field must occupy the same relative rectangle at any page scale. */
export function PdfFieldMarker({box, ...props}:PdfFieldMarkerProps){
  return <Button {...props} type="button" variant="plain" className="pdf-field-marker"
    style={{left:box.x*100+'%',top:box.y*100+'%',width:box.width*100+'%',height:box.height*100+'%'}}/>;
}
