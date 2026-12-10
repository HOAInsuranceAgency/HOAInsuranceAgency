import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { S3ClientConfig } from "@aws-sdk/client-s3";

const h = vi.hoisted(() => ({
  reply: vi.fn(), portal: vi.fn(), create: vi.fn(), update: vi.fn(), reserve: vi.fn(),
}));

vi.mock("aws-amplify", () => ({ Amplify: { configure: vi.fn() } }));
vi.mock("aws-amplify/data", () => ({ generateClient: () => ({ models: {
  LeadReply: { listLeadReplyByUploadToken: h.reply, update: h.update },
  UploadPortal: { listUploadPortalByToken: h.portal, update: h.update },
  Document: { create: h.create, update: h.update },
} }) }));
vi.mock("@aws-amplify/backend/function/runtime", () => ({
  getAmplifyDataClientConfig: async () => ({ resourceConfig: {}, libraryOptions: {} }),
}));
vi.mock("../../amplify/functions/uploadQuota", () => ({ reserveUploadSlot: h.reserve }));
vi.mock("@aws-sdk/client-s3", async original => {
  const sdk = await original<typeof import("@aws-sdk/client-s3")>();
  return { ...sdk, S3Client: class extends sdk.S3Client {
    constructor(config: S3ClientConfig = {}) {
      // Keep real signing middleware; use only synthetic credentials and no transport.
      super({
        region: "us-east-1",
        credentials: { accessKeyId: "test", secretAccessKey: "test" },
        requestHandler: { handle: async () => { throw new Error("Network is disabled in this test"); } },
        requestChecksumCalculation: "WHEN_SUPPORTED",
        ...config,
      });
    }
  } };
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("DOCUMENTS_BUCKET", "test-documents");
  h.reply.mockResolvedValue({ data: [{ id: "reply", accountId: "account", status: "WAITING" }] });
  h.portal.mockResolvedValue({ data: [{ id: "portal", accountId: "account", expiresAt: new Date(Date.now() + 86_400_000).toISOString() }] });
  h.create.mockResolvedValue({ data: { id: "document" } });
  h.update.mockResolvedValue({ data: {} });
  h.reserve.mockResolvedValue(1);
});
afterEach(() => vi.unstubAllEnvs());

it.each([
  { name: "post-submit upload", load: () => import("../../amplify/functions/lead-upload/handler"), args: { uploadToken: "synthetic-upload-token-for-test" } },
  { name: "document portal", load: () => import("../../amplify/functions/upload-portal/handler"), args: { token: "synthetic-upload-token-for-test", documentKey: "policies" } },
])("$name signs a nonempty browser upload without an empty-body checksum", async ({ load, args }) => {
  const { handler } = await load();
  const result = await handler({ arguments: { ...args, filename: "policy.pdf", contentType: "application/pdf", sizeBytes: 25 } });
  expect(result).toMatchObject({ ok: true, documentId: "document", uploadCount: 1 });
  if (!("uploadUrl" in result) || typeof result.uploadUrl !== "string") throw new Error("Expected an upload URL");
  const signed = new URL(result.uploadUrl);
  expect(signed.pathname).toBe("/documents/ACCOUNT/account/document/policy.pdf");
  expect(signed.searchParams.get("X-Amz-SignedHeaders")?.split(";")).toContain("content-length");
  expect(signed.searchParams.get("X-Amz-Expires")).toBe("900");
  expect([...signed.searchParams.keys()].filter(key => key.includes("checksum"))).toEqual([]);
});
