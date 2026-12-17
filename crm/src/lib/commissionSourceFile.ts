/** Shared transport boundary for the mapping and original-statement views. */
export async function fetchStatementFile(url:string, failure:string):Promise<Response> {
  const response=await fetch(url);
  if (!response.ok) throw new Error(failure);
  return response;
}
