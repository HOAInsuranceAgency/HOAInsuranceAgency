import { afterEach, beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  models: {
    LeadReply: { listLeadReplyByUploadToken: vi.fn(), update: vi.fn() },
    UploadPortal: { listUploadPortalByToken: vi.fn(), update: vi.fn() },
    Document: { create: vi.fn(), update: vi.fn() },
  },
}));
vi.mock("aws-amplify", () => ({ Amplify: { configure: vi.fn() } }));
vi.mock("aws-amplify/data", () => ({ generateClient: () => ({ models: h.models }) }));
vi.mock("@aws-amplify/backend/function/runtime", () => ({
  getAmplifyDataClientConfig: async () => ({ resourceConfig: {}, libraryOptions: {} }),
}));
vi.mock("../../amplify/functions/uploadQuota", () => ({ reserveUploadSlot: async () => 1 }));
vi.mock("@aws-sdk/client-s3", async original => {
  const sdk = await original<typeof import("@aws-sdk/client-s3")>();
  return {
    ...sdk,
    S3Client: class extends sdk.S3Client {
      constructor(config: import("@aws-sdk/client-s3").S3ClientConfig = {}) {
        // Keep the real signing middleware; explicit fake credentials avoid discovery.
        super({ ...config, region: "us-east-1", credentials: { accessKeyId: "test", secretAccessKey: "test" } });
      }
    },
  };
});

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.stubEnv("DOCUMENTS_BUCKET", "test-bucket");
  h.models.LeadReply.listLeadReplyByUploadToken.mockResolvedValue({ data: [{ id: "reply", accountId: "account", status: "WAITING" }] });
  h.models.UploadPortal.listUploadPortalByToken.mockResolvedValue({ data: [{ id: "portal", accountId: "account", expiresAt: "2099-01-01T00:00:00.000Z" }] });
  h.models.Document.create.mockResolvedValue({ data: { id: "document" } });
});
afterEach(() => { vi.unstubAllEnvs(); });

it.each([
  ["post-submit lead", () => import("../../amplify/functions/lead-upload/handler"), { uploadToken: "synthetic-upload-token-for-tests" }],
  ["document portal", () => import("../../amplify/functions/upload-portal/handler"), { token: "synthetic-upload-token-for-tests", documentKey: "loss-runs" }],
] as const)("%s signs a nonempty browser upload without requiring an empty-body checksum", async (_name, load, token) => {
  const { handler } = await load();
  const result = await handler({ arguments: { ...token, filename: "fixture.pdf", contentType: "application/pdf", sizeBytes: 25 } });
  expect(result).toMatchObject({ ok: true, documentId: "document", uploadCount: 1 });
  if (!("uploadUrl" in result) || typeof result.uploadUrl !== "string") throw new Error("Expected an upload URL");
  const url = new URL(result.uploadUrl);
  expect(url.pathname).toBe("/documents/ACCOUNT/account/document/fixture.pdf");
  expect(url.searchParams.get("X-Amz-Expires")).toBe("900");
  expect(url.searchParams.get("X-Amz-SignedHeaders")?.split(";")).toContain("content-length");
  expect([...url.searchParams.keys()].filter(key => key.includes("checksum"))).toEqual([]);
});
