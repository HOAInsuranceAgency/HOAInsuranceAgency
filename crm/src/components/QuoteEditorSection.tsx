import type {ReactNode} from 'react';

/** Flat sections in the focused quote workspace; legacy inline forms retain disclosures. */
export default function QuoteEditorSection({title,children,flat=false,open=true}:{title:ReactNode;children:ReactNode;flat?:boolean;open?:boolean}){
  return flat?<section className="quote-editor-section"><h3>{title}</h3>{children}</section>
    :<details className="coverage-entry-section" open={open||undefined}><summary>{title}</summary>{children}</details>;
}
