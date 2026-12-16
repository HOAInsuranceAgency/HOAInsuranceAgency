import {expect,it} from 'vitest';
import {projectProposalBuildings} from '../../../shared/proposalBuildings';
import {assembleProposalInformation,defaultProposalPreparation,parseProposalPreparation} from '../../../shared/proposalPreparation';

const building={id:'b',accountId:'a',updatedAt:'v1',label:'Building A',streetAddress:'1 Maple Drive',individualBuildingValue:0,stories:3,notes:'PRIVATE',deductibleAmount:2500,blanketNumber:1};
const account={name:'Maple Grove'},term={effectiveDate:'2027-02-01',expirationDate:'2028-02-01'};
it('requires explicit selections, preserves zero, excludes private fields and does not infer quote allocations',()=>{
  const candidates=projectProposalBuildings([building],'a'),p=defaultProposalPreparation();
  expect(assembleProposalInformation(account,term,p,[],[],candidates).buildings).toBeUndefined();
  p.buildingSchedule=[{id:'b',updatedAt:'v1'}];
  const info=assembleProposalInformation(account,term,p,[],[],candidates);
  expect(info.buildings?.[0]).toMatchObject({individualBuildingValue:0,yearBuilt:null});
  expect(JSON.stringify(info)).not.toMatch(/PRIVATE|blanketNumber|deductibleAmount/);
  candidates[0].individualBuildingValue=900;
  expect(info.buildings?.[0].individualBuildingValue).toBe(0);
});
it('rejects stale, missing, foreign and duplicate building selections',()=>{
  const p={...defaultProposalPreparation(),buildingSchedule:[{id:'b',updatedAt:'v0'}]};
  expect(()=>assembleProposalInformation(account,term,p,[],[],projectProposalBuildings([building],'a'))).toThrow('changed');
  expect(()=>assembleProposalInformation(account,term,p,[],[])).toThrow('unavailable');
  expect(()=>projectProposalBuildings([building],'foreign')).toThrow('this account');
  expect(()=>parseProposalPreparation({...p,buildingSchedule:[...p.buildingSchedule,...p.buildingSchedule]})).toThrow('once');
  expect(()=>parseProposalPreparation({...p,buildingSchedule:Array.from({length:21},(_,i)=>({id:`b${i}`,updatedAt:'v1'}))})).toThrow('20');
});
