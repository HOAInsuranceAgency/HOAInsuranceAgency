import { client } from './client';
import { privateApiCall, isRecord } from './apiResponse';
import type { ApiRecord } from '../../../shared/apiResponse';
import type { PackageFeeView } from '../../../shared/packageBrokerFees';

export async function packageFeeRequest(input: Record<string,unknown>): Promise<{packages:PackageFeeView[]}> {
  return privateApiCall(client.mutations.brokerFeeAction({input:JSON.stringify(input)}),
    (v):v is ApiRecord & {packages:PackageFeeView[]} => Array.isArray(v.packages) && v.packages.every(p=>isRecord(p)&&p.kind==='PACKAGE_FEE'&&typeof p.booked==='boolean'),
    {fallback:'Could not load package fees.'});
}
export async function savePackageFee(input:Record<string,unknown>):Promise<PackageFeeView> {
  const result=await privateApiCall(client.mutations.brokerFeeAction({input:JSON.stringify(input)}),
    (v):v is ApiRecord & {package:PackageFeeView} => isRecord(v.package)&&v.package.kind==='PACKAGE_FEE',
    {fallback:'Could not save package fee.'});
  return result.package;
}
