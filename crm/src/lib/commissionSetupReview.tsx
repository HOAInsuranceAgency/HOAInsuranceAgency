import {createContext,useContext,useEffect,useId,useMemo,useRef,useState,type RefObject} from 'react';
import {isAuthorizationError} from '../../../shared/authorizationError';
type Step={title:string;validate:()=>boolean;fingerprint:()=>string;save:()=>Promise<unknown>;lock:(locked:boolean)=>void};
type Coordinator={register:(id:string,read:()=>Step)=>()=>void;run:()=>Promise<void>};
export const CommissionSetupReviewContext=createContext<Coordinator|null>(null);
export const CommissionSetupRequirementsContext=createContext<{boundOn:string;rateDate:string}|null>(null);
export function setupHistoryProblem(requirements:{boundOn:string;rateDate:string}|null,history:string,firstBoundOn:string,periods:{from:string;to?:string}[]) {
  if(!requirements)return '';
  if(history!=='BOUND'||!firstBoundOn||firstBoundOn>requirements.boundOn)return 'Confirm a first bind date on or before the selected policy bind date.';
  if(!periods.some(p=>p.from&&p.from<=requirements.rateDate&&(!p.to||p.to>=requirements.rateDate)))return 'Account classification must cover '+requirements.rateDate+'.';
  return '';
}
export function CommissionSetupLoading() {
  const form=useRef<HTMLFormElement>(null);
  useCommissionSetupStep('account facts (wait for loading or retry)',async()=>{},form,true);
  return null;
}
/** Existing scoped writers retain their own permissions and version checks.
 * Successful steps survive a retry; partial work is never reported as complete. */
export function useCommissionSetupReview() {
  return useMemo<Coordinator>(()=> {
    const steps=new Map<string,()=>Step>(),done=new Map<string,string>();
    return {
      register(id,read){steps.set(id,read);return ()=>{steps.delete(id);};},
      async run(){
        const current=[...steps].map(([id,read])=>({id,...read()}));
        let invalid:Step|undefined;
        for(const step of current) {
          if (!step.validate()) { done.delete(step.id);step.lock(false);invalid??=step; }
          else if (done.get(step.id)!==step.fingerprint()) done.delete(step.id);
        }
        if(invalid)throw new Error('Complete the highlighted '+invalid.title+' fields before confirming.');
        current.forEach(step=>step.lock(true));
        try {
          for(const step of current) {
            if(done.has(step.id))continue;
            await step.save();done.set(step.id,step.fingerprint());
          }
        } catch(error) {
          if(isAuthorizationError(error))throw error;
          throw new Error((error instanceof Error?error.message:'Could not save setup.')+(done.size?' Earlier completed setup is saved and locked. Retry the remaining work; no payroll was posted.':''),{cause:error});
        } finally {current.filter(step=>!done.has(step.id)).forEach(step=>step.lock(false));}
      }
    };
  },[]);
}
export function useCommissionSetupStep(title:string,save:()=>Promise<unknown>,form:RefObject<HTMLFormElement>,disabled=false) {
  const coordinator=useContext(CommissionSetupReviewContext),id=useId(),latest=useRef<Step>(null!);
  const [locked,setLocked]=useState(false);
  latest.current={title,save,lock:setLocked,validate:()=>!disabled&&!!form.current?.reportValidity(),
    fingerprint:()=>JSON.stringify(Array.from(form.current?.querySelectorAll('input,select,textarea')??[]).map(el=> {
      const input=el as HTMLInputElement;return [input.type,input.value,input.checked];
    }))};
  useEffect(()=>coordinator?.register(id,()=>latest.current),[coordinator,id]);
  // Changed policy requirements must let the user correct a previously saved step.
  useEffect(()=>{if(disabled)setLocked(false);},[disabled]);
  return {deferred:!!coordinator,locked};
}
