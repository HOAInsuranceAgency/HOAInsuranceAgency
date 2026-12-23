/** The access check precedes Amplify's write. Repeat the original-file guard
 * in the native condition so a competing attachment cannot slip through. */
export const CERTIFICATE_IMMUTABILITY_FENCE = `#set($certificateMutable = $ctx.info.fieldName == "deleteCertificate")
#foreach($key in $ctx.args.input.keySet())
#if(!$util.equals($key,"id") && !$util.equals($key,"lastWriteBy") && !$util.equals($key,"deliveredAt"))
#set($certificateMutable = true)
#end
#end
#if($certificateMutable)
$util.qr($ctx.stash.conditions.add({"or":[{"s3Key":{"attributeExists":false}},{"s3Key":{"attributeType":"NULL"}}]}))
#if($ctx.args.input.issuedByUserId)
$util.qr($ctx.stash.conditions.add({"or":[{"issuedByUserId":{"attributeExists":false}},{"issuedByUserId":{"attributeType":"NULL"}}]}))
#if($ctx.args.input.containsKey("policyIds"))
$util.qr($ctx.stash.conditions.add({"or":[{"policyIds":{"attributeExists":false}},{"policyIds":{"attributeType":"NULL"}},{"policyIds":{"eq":[]}}]}))
#end
#end
#end
`;
