import { deleteQuoteAtomically } from './quote-atomic-delete';
import { assertPreviewRead } from "../migration-readonly";
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, DeleteObjectCommand, ListObjectsV2Command } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { updateFeeQuoteAtomically } from "./quote-fee-update";
import { AccountAccess } from "./access";
import { authorizeCustom, filterCustom } from "./custom";
import { AccessDenied, id, object, RETIRED_MODELS, type Identity, type RecordData } from "./policy";
import { downloadContentDisposition, fileClient, fileSigningOptions } from "./file-signing";
import { listAssigned } from "./listing";
import { isActiveOwner, type RoleRequest } from "./active-role";
import { assertUserSession } from "./user-status";
const s3 = fileClient();
type Event = { identity?: Identity; request?: RoleRequest; fieldName?: string; info?: { fieldName?: string }; arguments?: RecordData; nativeConditions?: unknown; nativeAuthFilter?: unknown; mode?: "quote-delete" | "quote-financial" | "session" | "read" | "write" | "list" | "admin" | "owner" | "custom-pre" | "custom-post"; model?: string; field?: string; operation?: string; previous?: unknown };
export async function handler(event: Event) {
  assertPreviewRead(!["write", "quote-delete", "quote-financial"].includes(event.mode ?? "") && (event.mode !== undefined || (event.fieldName ?? event.info?.fieldName) === "crmAccess"));
  if (event.mode === "session") { await assertUserSession(event.identity); return event.previous; }
  const access = new AccountAccess(event.identity, undefined, event.request), args = object(event.arguments);
  // These custom entry points are also guarded when invoked directly, before
  // signing files or looking up any assignment records.
  if (!event.mode) await assertUserSession(event.identity);
  if (RETIRED_MODELS.includes(id(event.model))) throw new AccessDenied();
  if (event.mode === "owner") { if (!isActiveOwner(event.identity, event.request)) throw new AccessDenied(); return event.previous; }
  if (event.mode === "admin") { if (!access.admin) throw new AccessDenied(); return event.previous; }
  if (event.mode === "list") return listAssigned(access, id(event.model), args);
  if (event.mode === "read") {
    if (access.admin || event.previous == null) return event.previous;
    const connection = object(event.previous);
    if (Array.isArray(connection.items)) {
      await access.prefetchRecordAccess(id(event.model), connection.items.map(object));
      const items = await Promise.all(connection.items.map(async row => await access.canRecord(id(event.model), object(row)) ? row : null));
      return { ...connection, items: items.filter(Boolean) };
    }
    if (!await access.canRecord(id(event.model), connection)) throw new AccessDenied();
    return event.previous;
  }
  if (event.mode === "quote-delete") { await assertUserSession(event.identity); return deleteQuoteAtomically(access, event); }
  if (event.mode === "quote-financial") { await assertUserSession(event.identity); return updateFeeQuoteAtomically(access, event); }
  if (event.mode === "write") {
    const input = object(args.input);
    await access.write(id(event.model), id(event.operation), input);
    if (event.model === "Certificate" && event.operation === "update" && input.issuedByUserId) {
      // Legacy rows have no trusted issuing identity. Never adopt an old
      // orphaned file as the newly reviewed and signed document.
      const prior = await access.requireRecord("Certificate", id(input.id));
      if (await certificateExists(process.env.STORAGE_BUCKET, `certificates/${prior.accountId}/${prior.id}.pdf`)) {
        throw new Error("A legacy file already exists for this number. Keep it for review and start a new certificate.");
      }
    }
    if (event.model === "Certificate" && input.s3Key) {
      await checkCertificateFile(process.env.STORAGE_BUCKET, id(input.s3Key));
    }
    return event.previous;
  }
  if (event.mode === "custom-pre") { await authorizeCustom(access, id(event.field), args); return event.previous; }
  if (event.mode === "custom-post") return filterCustom(access, id(event.field), args, event.previous);
  // Amplify's generated @function payload places fieldName at the top level.
  const field = id(event.fieldName) || id(event.info?.fieldName);
  if (field === "crmAccess") return { actorId: access.actor, admin: access.admin, salespersonIds: [...await access.salespeople()] };
  if (field !== "crmFile") throw new AccessDenied();
  const path = typeof args.path === "string" ? args.path : "", operation = id(args.operation);
  const Bucket = process.env.STORAGE_BUCKET; if (!Bucket) throw new Error("File access is not configured");
  if (operation === "list") {
    if (path !== "templates/") throw new AccessDenied();
    const page = await s3.send(new ListObjectsV2Command({ Bucket, Prefix: path, ContinuationToken: typeof args.nextToken === "string" && args.nextToken.length <= 16384 ? args.nextToken : undefined, MaxKeys: 100 }));
    return { items: page.Contents?.map(o => ({ path: o.Key, size: o.Size, lastModified: o.LastModified?.toISOString() })) ?? [], nextToken: page.NextContinuationToken };
  }
  const certificate = path.startsWith("certificates/");
  if (operation === "certificate-status" && certificate) {
    await access.path(path, "write");
    return { exists: await certificateExists(Bucket, path) };
  }
  if (operation === "write" && certificate && args.contentType !== "application/pdf") throw new Error("Upload the reviewed certificate PDF.");
  if (!["read", "write", "delete"].includes(operation)) throw new AccessDenied();
  await access.path(path, operation as "read" | "write" | "delete");
  if (operation === "delete") { await s3.send(new DeleteObjectCommand({ Bucket, Key: path })); return { ok: true }; }
  if (operation === "write" && (!Number.isSafeInteger(args.sizeBytes) || Number(args.sizeBytes) <= 0 || Number(args.sizeBytes) > 100 * 1024 * 1024)) throw new Error("Upload a file between 1 byte and 100 MB");
  // Authorize before probing S3 so existence checks cannot reveal other accounts' files.
  if (operation === "read" && args.validateObjectExistence === true) await s3.send(new HeadObjectCommand({ Bucket, Key: path }));
  const createOnly = certificate && operation === "write";
  const command = operation === "read" ? new GetObjectCommand({ Bucket, Key: path, ResponseContentDisposition: downloadContentDisposition(args.downloadAs) }) : new PutObjectCommand({ Bucket, Key: path, ...(createOnly ? { IfNoneMatch: "*" } : {}), ContentLength: Number(args.sizeBytes), ContentType: id(args.contentType) || "application/octet-stream" });
  const signing = createOnly
    ? { ...fileSigningOptions, signableHeaders: new Set([...fileSigningOptions.signableHeaders, "if-none-match"]) }
    : fileSigningOptions;
  return { url: await getSignedUrl(s3, command, signing), ...(createOnly ? { createOnly } : {}), expiresAt: new Date(Date.now() + 60_000).toISOString() };
}

async function checkCertificateFile(Bucket: string | undefined, Key: string) {
  const file = await s3.send(new HeadObjectCommand({ Bucket, Key }));
  if (file.ContentType !== "application/pdf" || !file.ContentLength) {
    throw new Error("The certificate PDF must finish uploading before it can be attached.");
  }
}

async function certificateExists(bucket: string | undefined, path: string) {
  try {
    await checkCertificateFile(bucket, path);
    return true;
  } catch (error) {
    const failure = error as { name?: string; $metadata?: { httpStatusCode?: number } };
    if (failure.name === "NotFound" || failure.name === "NoSuchKey" || failure.$metadata?.httpStatusCode === 404) return false;
    throw error;
  }
}
