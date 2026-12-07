import {expect,it} from 'vitest';
import {normalizeAccountView,parseSavedAccountViews} from '../../../shared/accountViews';
import {normalizeAccountFilters,matchesAccountFilters} from '../../../shared/accountListFields';
import {accountViewFromParams,accountViewParams} from './accountListView';
it('round trips ordered columns, rich filters, search, density and sorting',()=>{
 const view=normalizeAccountView({columns:['name','tiv','status','contactEmail'],filters:[{field:'tiv',operator:'gte',value:'1000000'},{field:'renewal',operator:'nextDays',value:'60'}],filterLogic:'all',search:'Maple',density:'compact',sortKey:'contactEmail',dir:'desc'},'LEAD',true);
 expect(accountViewFromParams(accountViewParams(new URLSearchParams(),view,'LEAD'),'LEAD',true)).toEqual(view);
 expect(parseSavedAccountViews([{id:'private',name:'My renewals',view}],'LEAD',true)[0].view).toEqual(view);
});
it('drops inaccessible and invalid rules without admitting arbitrary fields',()=>{
 expect(normalizeAccountFilters([{field:'salary',operator:'eq',value:'1'},{field:'salesperson',operator:'eq',value:'Bob'},{field:'tiv',operator:'contains',value:'9'},{field:'renewal',operator:'eq',value:'2027-02-30'}],'LEAD',false)).toEqual([]);
 expect(normalizeAccountView({columns:['notes','name','notes','salary'],filters:[]},'LEAD',false).columns).toEqual(['name','notes']);
 expect(normalizeAccountView({filters:[]},'LEAD',false).filters).toBeUndefined();
});
it('matches numeric amounts, all/any, and blank values without treating missing numbers as zero',()=>{
 const data:Record<string,unknown>={units:12,tiv:1500000,county:null};
 const rules=normalizeAccountFilters([{field:'units',operator:'gte',value:'10'},{field:'tiv',operator:'lte',value:'1000000'}],'LEAD',true);
 expect(matchesAccountFilters(k=>data[k],rules,'all','2026-12-03')).toBe(false);
 expect(matchesAccountFilters(k=>data[k],rules,'any','2026-12-03')).toBe(true);
 expect(matchesAccountFilters(()=>null,[{field:'units',operator:'lte',value:'10'}],'all','2026-12-03')).toBe(false);
 expect(matchesAccountFilters(k=>data[k],[{field:'county',operator:'empty',value:''}],'all','2026-12-03')).toBe(true);
});
it('keeps relative date ranges inclusive and excludes past dates',()=>{
 const rules=normalizeAccountFilters([{field:'renewal',operator:'nextDays',value:'30'}],'LEAD',true);
 expect(matchesAccountFilters(()=>'2027-01-02',rules,'all','2026-12-03')).toBe(true);
 expect(matchesAccountFilters(()=>'2026-12-02',rules,'all','2026-12-03')).toBe(false);
 expect(matchesAccountFilters(()=>'2027-01-03',rules,'all','2026-12-03')).toBe(false);
});

it('falls back to a visible column when a saved sort field is hidden',()=>{
 expect(normalizeAccountView({columns:['name','city'],sortKey:'units'},'LEAD',true).sortKey).toBe('name');
});
