import { batchGet, get, hash, put, row, type Row } from '../communications/store';

type Delivery = {state: 'SENT'|'SENDING'|'FAILED'|'UNKNOWN'; itemKeys?: string[]};
type Item = {key: string};
type Group<T> = {key: string; items: T[]};

function receiptId(user: string, day: string, item: string) {
  return 'sales-reminder:item:' + hash(JSON.stringify([user, day, item]));
}

async function readMany<T>(keys: string[]) {
  const result = new Map<string, Row<T>>();
  for (let i=0; i<keys.length; i+=100) {
    const records = await batchGet<T>(keys.slice(i,i+100));
    for (const [id, record] of records) result.set(id,record);
  }
  return result;
}

// A page can change shape between runs. Reserve the exact items atomically
// with the delivery, so retries and overlapping pages cannot resend an item.
export function digestReceipts(user: string, day: string, deliveryId: string, items: Item[]) {
  return items.map(item => put(row('SALES_REMINDER_ITEM',receiptId(user,day,item.key),{deliveryId})));
}

export async function dailyHistory(user: string, day: string, items: Item[]) {
  const keys = [...new Set(items.map(item=>item.key))];
  const [legacy, receipts] = await Promise.all([
    get<Delivery>('sales-reminder:'+hash(user+':digest:'+day)),
    readMany<{deliveryId:string}>(keys.map(key=>receiptId(user,day,key))),
  ]);
  const deliveries = await readMany<Delivery>([...new Set([...receipts.values()].map(r=>r.data.deliveryId))]);
  const matches = new Map<string,Delivery>();
  for (const key of keys) {
    const receipt = receipts.get(receiptId(user,day,key));
    if (receipt) {
      const delivery = deliveries.get(receipt.data.deliveryId)?.data;
      // Never infer that a missing or mismatched delivery is safe to repeat.
      matches.set(key, delivery?.itemKeys?.includes(key) ? delivery : {state:'UNKNOWN',itemKeys:[key]});
    } else if (legacy?.data.itemKeys?.includes(key)) matches.set(key,legacy.data);
  }
  return {matches, legacy:legacy?.data};
}

// Reserve at most forty item receipts plus forty source guards and three
// delivery/settings/user records in a single DynamoDB transaction.
export function digestChunks<T extends Item, G extends Group<T>>(group: G) {
  if (!group.key.startsWith('digest:')) return [group];
  const items = [...new Map(group.items.map(i=>[i.key,i])).values()];
  const chunks: G[] = [];
  for (let i=0; i<items.length; i+=40) {
    const part = items.slice(i, i+40);
    const suffix = hash(JSON.stringify(part.map(item=>item.key).sort()));
    chunks.push({...group, key:group.key+':'+suffix, items:part});
  }
  return chunks;
}
