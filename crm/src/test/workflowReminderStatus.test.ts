// @vitest-environment node
import {it,expect,vi} from 'vitest';
const h=vi.hoisted(()=>({query:vi.fn()}));vi.mock('../../amplify/functions/communications/store',()=>({query:h.query}));
import {reminderStatus} from '../../amplify/functions/communications/reminderStatus';
it('denies nonadministrators before reading delivery records',async()=>{await expect(reminderStatus(false)).rejects.toThrow('administrator');expect(h.query).not.toHaveBeenCalled();});
it('returns bounded history with a continuation, without message bodies or addresses',async()=>{h.query.mockResolvedValue({items:[{id:'r',updatedAt:'2027-01-04',data:{state:'UNKNOWN',userId:'rep',recipient:'private@example.invalid',text:'Private content'}}],nextToken:'next'});const result=await reminderStatus(true,{nextToken:'cursor'});expect(result).toMatchObject({nextToken:'next',deliveries:[{id:'r',state:'UNKNOWN'}]});expect(JSON.stringify(result)).not.toContain('private');expect(JSON.stringify(result)).not.toContain('Private');expect(h.query).toHaveBeenCalledWith('kind','SALES_REMINDER_DELIVERY','cursor',30);});
