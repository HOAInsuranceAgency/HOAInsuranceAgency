import {beforeEach,expect,it,vi} from 'vitest';
import {fireEvent,render,screen,waitFor} from '@testing-library/react';
const h=vi.hoisted(()=>({request:vi.fn(),get:vi.fn(),update:vi.fn()}));
vi.mock('../lib/communications',()=>({communicationRequest:h.request}));
vi.mock('../lib/client',()=>({client:{models:{Account:{get:h.get,update:h.update}}}}));
vi.mock('./LeadProgressSelect',()=>({default:()=>null}));
import AccountInlineField from './AccountInlineField';
beforeEach(()=>{vi.clearAllMocks();h.request.mockResolvedValue({edit:true});h.get.mockResolvedValue({data:{id:'a',city:'Boston',unitCount:12}});h.update.mockResolvedValue({data:{id:'a'}});});
function page(fieldKey='city'){const saved=vi.fn(async()=>{});render(<AccountInlineField accountId="a" accountName="Maple" fieldKey={fieldKey} onSaved={saved}>Boston</AccountInlineField>);return saved;}
it('checks access and saves only the edited field before refreshing',async()=>{
 const saved=page();fireEvent.click(screen.getByRole('button',{name:'Edit City for Maple'}));fireEvent.change(await screen.findByRole('textbox',{name:'City'}),{target:{value:'Worcester'}});fireEvent.click(screen.getByRole('button',{name:'Save'}));await waitFor(()=>expect(saved).toHaveBeenCalled());expect(h.update).toHaveBeenCalledWith({id:'a',city:'Worcester'});expect(h.request).toHaveBeenCalledTimes(2);
});
it('does not expose an editor or write after an access denial',async()=>{
 h.request.mockResolvedValue({edit:false});page();fireEvent.click(screen.getByRole('button',{name:'Edit City for Maple'}));expect(await screen.findByRole('alert')).toHaveTextContent('read-only');expect(h.get).not.toHaveBeenCalled();expect(h.update).not.toHaveBeenCalled();
});
it('preserves another update made while the cell was open',async()=>{
 page();fireEvent.click(screen.getByRole('button',{name:'Edit City for Maple'}));fireEvent.change(await screen.findByRole('textbox',{name:'City'}),{target:{value:'Worcester'}});h.get.mockResolvedValue({data:{id:'a',city:'Cambridge'}});fireEvent.click(screen.getByRole('button',{name:'Save'}));expect(await screen.findByRole('alert')).toHaveTextContent('changed while');expect(h.update).not.toHaveBeenCalled();
});
it('rejects fractional unit counts without writing',async()=>{
 page('units');fireEvent.click(screen.getByRole('button',{name:'Edit Units for Maple'}));fireEvent.change(await screen.findByRole('spinbutton',{name:'Units'}),{target:{value:'12.5'}});fireEvent.click(screen.getByRole('button',{name:'Save'}));expect(await screen.findByRole('alert')).toHaveTextContent('whole number');expect(h.update).not.toHaveBeenCalled();
});

it('defers staging focus refresh while a cell is open and releases it when cancelled', async () => {
 const interaction=vi.fn();
 const mounted=render(<AccountInlineField accountId="a" accountName="Maple" fieldKey="city" onSaved={async()=>{}} onInteractionChange={interaction}>Boston</AccountInlineField>);
 fireEvent.click(screen.getByRole('button',{name:'Edit City for Maple'}));
 await screen.findByRole('textbox',{name:'City'});
 expect(interaction).toHaveBeenLastCalledWith('inline:a:city',true);
 fireEvent.click(screen.getByRole('button',{name:'Cancel'}));
 expect(interaction).toHaveBeenLastCalledWith('inline:a:city',false);
 fireEvent.click(screen.getByRole('button',{name:'Edit City for Maple'}));
 await screen.findByRole('textbox',{name:'City'});
 mounted.unmount();
 expect(interaction).toHaveBeenLastCalledWith('inline:a:city',false);
});
