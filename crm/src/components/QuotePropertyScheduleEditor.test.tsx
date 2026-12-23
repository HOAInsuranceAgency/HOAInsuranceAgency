import {useState} from 'react';
import {render,screen,within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {beforeEach,it,expect,vi} from 'vitest';
const h=vi.hoisted(()=>({list:vi.fn()}));
vi.mock('../lib/client',()=>({client:{models:{Building:{list:h.list}}},friendlyError:(e:Error)=>e.message}));
import QuotePropertyScheduleEditor from './QuotePropertyScheduleEditor';
import type {QuotePropertySchedule} from '../../../shared/quotePropertySchedule';
beforeEach(()=>h.list.mockResolvedValue({data:[{id:'a',accountId:'lead',updatedAt:'v1',label:'Building A',streetAddress:'1 Maple Drive',individualBuildingValue:99999999},{id:'b',accountId:'lead',updatedAt:'v1',label:'Building B',streetAddress:'2 Maple Drive'}]}));
function Harness({workspace=false}:{workspace?:boolean}){const [value,setValue]=useState<QuotePropertySchedule>();return <><QuotePropertyScheduleEditor workspace={workspace} accountId="lead" value={value} onChange={setValue} showErrors/><output aria-label="Saved mapping">{JSON.stringify(value)}</output></>;}
it('links two buildings to one shared limit, hides duplicate limit inputs and resets review on changes',async()=>{
 render(<Harness/>);await userEvent.click(screen.getByText('Buildings & blankets'));
 await screen.findByRole('option',{name:'Building A · 1 Maple Drive'});
 await userEvent.selectOptions(screen.getByLabelText('Add a covered building'),'a');
 expect(screen.getByLabelText(/Quoted limit for Building A/)).toHaveValue('');
 expect(screen.queryByDisplayValue('99999999')).toBeNull();
 await userEvent.selectOptions(screen.getByLabelText('Add a covered building'),'b');
 await userEvent.click(screen.getByRole('button',{name:'Add shared blanket'}));
 await userEvent.type(screen.getByLabelText(/Shared quoted limit/),'$24,000,000');
 await userEvent.selectOptions(screen.getByLabelText('Limit arrangement for Building A'),within(screen.getByLabelText('Limit arrangement for Building A')).getByRole('option',{name:'Blanket 1'}));
 await userEvent.selectOptions(screen.getByLabelText('Limit arrangement for Building B'),within(screen.getByLabelText('Limit arrangement for Building B')).getByRole('option',{name:'Blanket 1'}));
 expect(screen.queryByLabelText(/Quoted limit for Building A/)).toBeNull();
 expect(screen.getByRole('button',{name:'Remove blanket'})).toBeDisabled();
 await userEvent.click(screen.getByRole('checkbox',{name:/I reviewed the building/}));
 const value=JSON.parse(screen.getByLabelText('Saved mapping').textContent!);
 expect(value.buildings.map((b:{blanketId:string})=>b.blanketId)).toEqual([value.blankets[0].id,value.blankets[0].id]);expect(value.reviewed).toBe(true);
 await userEvent.type(screen.getByLabelText(/Shared quoted limit/),' total');
 expect(screen.getByRole('checkbox',{name:/I reviewed the building/})).not.toBeChecked();
 await userEvent.selectOptions(screen.getByLabelText('Limit arrangement for Building A'),'');
 expect(screen.getByLabelText(/Quoted limit for Building A/)).toHaveValue('');
});

it('opens incomplete mappings after a save error and marks the required quoted limit',async()=>{
 const value:QuotePropertySchedule={reviewed:false,source:'',page:null,blankets:[],buildings:[{buildingId:'a',buildingVersion:'v1',label:'Building A',address:'1 Maple Drive',blanketId:'',limit:'',deductible:'',windHail:''}]};
 const {rerender}=render(<QuotePropertyScheduleEditor accountId="lead" value={value} onChange={()=>{}}/>);
 expect(screen.queryByLabelText(/Quoted limit for Building A/)).toBeNull();
 rerender(<QuotePropertyScheduleEditor accountId="lead" value={value} onChange={()=>{}} showErrors/>);
 expect(await screen.findByLabelText(/Quoted limit for Building A/)).toHaveAttribute('aria-invalid','true');
 expect(screen.getByLabelText(/Quoted limit for Building A/)).toHaveAttribute('aria-required','true');
});

it('edits blanket membership and building exceptions in the workspace without nested disclosures',async()=>{
 const view=render(<Harness workspace/>);
 await screen.findByRole('option',{name:'Building A · 1 Maple Drive'});
 await userEvent.selectOptions(screen.getByLabelText('Add a covered building'),'a');
 await userEvent.selectOptions(screen.getByLabelText('Add a covered building'),'b');
 await userEvent.click(screen.getByRole('button',{name:'Add shared blanket'}));
 await userEvent.type(screen.getByLabelText(/Shared quoted limit/),'$24,000,000');
 await userEvent.type(screen.getByLabelText('Blanket deductible / basis'),'$10,000 per occurrence');
 await userEvent.click(screen.getByRole('checkbox',{name:'Building A 1 Maple Drive'}));
 await userEvent.click(screen.getByRole('checkbox',{name:'Building B 2 Maple Drive'}));
 expect(screen.getByRole('button',{name:'Remove blanket'})).toBeDisabled();
 await userEvent.click(screen.getByRole('button',{name:'Edit building: Building B'}));
 expect(screen.queryByLabelText(/Quoted limit for/)).toBeNull();
 expect(screen.getByLabelText('Deductible for Building B')).toHaveAccessibleDescription('Blanket: $10,000 per occurrence');
 await userEvent.type(screen.getByLabelText('Deductible for Building B'),'$15,000 per occurrence');
 await userEvent.click(screen.getByRole('checkbox',{name:/I reviewed the building/}));
 const result=JSON.parse(screen.getByLabelText('Saved mapping').textContent!);
 expect(result.buildings.map((row:{blanketId:string})=>row.blanketId)).toEqual([result.blankets[0].id,result.blankets[0].id]);
 expect(result.buildings[1].deductible).toBe('$15,000 per occurrence');
 expect(result.reviewed).toBe(true);
 expect(view.container.querySelector('details')).toBeNull();
 await userEvent.click(screen.getByRole('button',{name:'Edit blanket: Blanket 1'}));
 await userEvent.type(screen.getByLabelText(/Shared quoted limit/),' total');
 expect(screen.getByRole('checkbox',{name:/I reviewed the building/})).not.toBeChecked();
});

it('requires explicit confirmation before replacing an individual limit with a blanket',async()=>{
 render(<Harness workspace/>);
 await screen.findByRole('option',{name:'Building A · 1 Maple Drive'});
 await userEvent.selectOptions(screen.getByLabelText('Add a covered building'),'a');
 await userEvent.type(screen.getByLabelText(/Quoted limit for Building A/),'$12,000,000');
 await userEvent.type(screen.getByLabelText('Deductible for Building A'),'$5,000');
 await userEvent.click(screen.getByRole('button',{name:'Add shared blanket'}));
 await userEvent.type(screen.getByLabelText(/Shared quoted limit/),'$24,000,000');
 await userEvent.click(screen.getByRole('checkbox',{name:'Building A 1 Maple Drive'}));
 await userEvent.click(screen.getByRole('button',{name:'Keep individual limit'}));
 let result=JSON.parse(screen.getByLabelText('Saved mapping').textContent!);
 expect(result.buildings[0]).toMatchObject({limit:'$12,000,000',blanketId:'',deductible:'$5,000'});
 await userEvent.click(screen.getByRole('checkbox',{name:'Building A 1 Maple Drive'}));
 await userEvent.click(screen.getByRole('button',{name:'Use shared limit'}));
 result=JSON.parse(screen.getByLabelText('Saved mapping').textContent!);
 expect(result.buildings[0]).toMatchObject({limit:'',blanketId:result.blankets[0].id,deductible:'$5,000'});
});
