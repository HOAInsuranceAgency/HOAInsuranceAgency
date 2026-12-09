import { EXTRACTION_FIELDS, QUOTE_EXTRACT_FIELDS, validateQuoteExtractionValues } from '../../../shared/quoteExtraction';
export const REQUIRED_QUOTE_IMPORT_FIELDS = ['premium','effectiveDate','expirationDate'] as const;
/** Mirrors server validation while identifying every field that needs attention. */
export function quoteImportErrors(values:Record<string,string>,carrierId:string,lines:string[],confirmed:boolean):Record<string,string>{
 const errors:Record<string,string>={};
 if(!carrierId)errors.carrierId='Choose the carrier.';
 if(!lines.length)errors.lines='Choose at least one coverage line.';
 const validBase={carrierId:carrierId||'validation',lines:lines.length?lines:['validation'],premium:'1',effectiveDate:'2027-01-01',expirationDate:'2028-01-01'};
 for(const field of Object.keys(QUOTE_EXTRACT_FIELDS) as (keyof typeof QUOTE_EXTRACT_FIELDS)[]){
  const value=values[field]??'';
  if(!value && REQUIRED_QUOTE_IMPORT_FIELDS.includes(field as typeof REQUIRED_QUOTE_IMPORT_FIELDS[number])){errors[field]=`Enter ${QUOTE_EXTRACT_FIELDS[field].toLowerCase()}.`;continue;}
  if(!value)continue;
  try{validateQuoteExtractionValues({...validBase,[field]:value,...(field==='effectiveDate'?{expirationDate:'9999-12-31'}:{}),...(field==='expirationDate'?{effectiveDate:'0001-01-01'}:{})});}
  catch{errors[field]=`Enter a valid ${QUOTE_EXTRACT_FIELDS[field].toLowerCase()}${EXTRACTION_FIELDS[field][1]==='money'?' (numbers only, without commas or a dollar sign)':''}.`;}
 }
 if(values.effectiveDate&&values.expirationDate&&values.expirationDate<=values.effectiveDate)errors.expirationDate='Expiration date must be after the effective date.';
 if(!confirmed)errors.confirmed='Confirm that you reviewed the offer against the source PDF.';
 return errors;
}
