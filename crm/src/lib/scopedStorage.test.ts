import { afterEach, beforeEach, expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({ crmFile: vi.fn(), fetch: vi.fn() }));
vi.mock("./client", () => ({ client: { mutations: { crmFile: h.crmFile } } }));
import { getUrl, uploadData, remove, list, certificateUploadExists, downloadData } from "./scopedStorage";
import { getFileUrl } from "./storage";
beforeEach(() => {
  vi.clearAllMocks(); vi.stubGlobal("fetch", h.fetch);
  h.crmFile.mockResolvedValue({ data: JSON.stringify({ url: "https://files.example.test/authorized", expiresAt: "2026-09-25T12:00:00Z" }) });
  h.fetch.mockResolvedValue({ ok: true });
});
afterEach(() => vi.unstubAllGlobals());
it("obtains a fresh authorization for every download", async () => {
  expect((await getUrl({ path: "generated/a/form.pdf" })).url.href).toBe("https://files.example.test/authorized");
  await getUrl({ path: "generated/a/form.pdf" });
  expect(h.crmFile).toHaveBeenCalledTimes(2);
  expect(h.crmFile).toHaveBeenCalledWith({ operation: "read", path: "generated/a/form.pdf" });
});
it("preserves download filenames and existence validation through the real getFileUrl wrapper", async () => {
  expect(await getFileUrl("generated/a/form.pdf", { validate: true, downloadAs: "2026 budget.pdf" })).toBe("https://files.example.test/authorized");
  expect(h.crmFile).toHaveBeenCalledWith({ operation: "read", path: "generated/a/form.pdf", downloadAs: "2026 budget.pdf", validateObjectExistence: true });
});
it("keeps previews inline and skips optional existence checks by default", async () => {
  await getFileUrl("generated/a/form.pdf");
  expect(h.crmFile).toHaveBeenCalledWith({ operation: "read", path: "generated/a/form.pdf", validateObjectExistence: false });
});
it("surfaces missing-file errors instead of returning a signed URL", async () => {
  h.crmFile.mockResolvedValue({ errors: [{ message: "The file was not found" }] });
  await expect(getFileUrl("generated/a/missing.pdf", { validate: true, downloadAs: "Missing.pdf" })).rejects.toThrow("not found");
});
it("does not upload when the backend denies access", async () => {
  h.crmFile.mockResolvedValue({ errors: [{ message: "Access denied" }] });
  await expect(uploadData({ path: "generated/b/form.pdf", data: "test" }).result).rejects.toThrow("Access denied");
  expect(h.fetch).not.toHaveBeenCalled();
});
it("uploads only to the authorized URL with matching content type and size", async () => {
  await uploadData({ path: "generated/a/form.pdf", data: "test", options: { contentType: "application/pdf" } }).result;
  expect(h.crmFile).toHaveBeenCalledWith({ operation: "write", path: "generated/a/form.pdf", contentType: "application/pdf", sizeBytes: 4 });
  expect(h.fetch).toHaveBeenCalledWith("https://files.example.test/authorized", expect.objectContaining({ method: "PUT", headers: { "Content-Type": "application/pdf" } }));
});
it("surfaces upload failures and authorizes deletion on the server", async () => {
  h.fetch.mockResolvedValue({ ok: false });
  await expect(uploadData({ path: "generated/a/f.pdf", data: "test" }).result).rejects.toThrow("uploaded");
  await remove({ path: "generated/a/f.pdf" });
  expect(h.crmFile).toHaveBeenLastCalledWith({ operation: "delete", path: "generated/a/f.pdf" });
});
it("follows every authorized template-list page", async () => {
  h.crmFile.mockResolvedValueOnce({ data: { items: [{ path: "templates/a.pdf" }], nextToken: "second" } }).mockResolvedValueOnce({ data: { items: [{ path: "templates/b.pdf" }] } });
  expect((await list({ path: "templates/" })).items.map(i => i.path)).toEqual(["templates/a.pdf", "templates/b.pdf"]);
  expect(h.crmFile).toHaveBeenLastCalledWith({ operation: "list", path: "templates/", nextToken: "second" });
});
it('retains typed authorization errors and never returns a URL after a mixed GraphQL failure', async () => {
  h.crmFile.mockResolvedValue({ data: { url: 'https://files.example.test/old', expiresAt: '2030-01-01' }, errors: [{ message: 'Other lookup failed' }, { message: 'Inactive', errorType: 'Unauthorized' }] });
  await expect(getUrl({ path: 'generated/a/private.pdf' })).rejects.toMatchObject({ name: 'Unauthorized', errors: [{ message: 'Other lookup failed' }, { message: 'Inactive', errorType: 'Unauthorized' }] });
  expect(h.fetch).not.toHaveBeenCalled();
});
it('refuses malformed signed URLs and list cursors rather than fetching an invented location or looping', async () => {
  h.crmFile.mockResolvedValueOnce({ data: { url: 'javascript:alert(1)', expiresAt: '2030-01-01' } });
  await expect(uploadData({ path: 'generated/a/private.pdf', data: 'test' }).result).rejects.toThrow('File access');
  expect(h.fetch).not.toHaveBeenCalled();
  h.crmFile.mockResolvedValue({ data: { items: [], nextToken: 'repeated' } });
  await expect(list({ path: 'templates/' })).rejects.toThrow('could not finish');
  expect(h.crmFile).toHaveBeenCalledTimes(3);
});

it("sends the create-only condition the certificate upload was signed for", async () => {
  const path = "certificates/a/c.pdf";
  h.crmFile.mockResolvedValueOnce({ data: { url: "https://files.example.test/c", expiresAt: "2027-01-10T10:00:00Z", createOnly: true } });
  await uploadData({ path, data: new Blob(["pdf"], { type: "application/pdf" }) }).result;
  expect(h.fetch).toHaveBeenCalledWith("https://files.example.test/c", expect.objectContaining({
    headers: { "Content-Type": "application/pdf", "If-None-Match": "*" },
  }));
  h.crmFile.mockResolvedValueOnce({ data: '{"exists":true}' });
  expect(await certificateUploadExists(path)).toBe(true);
  await expect(certificateUploadExists(path)).rejects.toThrow("verify");
});
it("bypasses cached signature images on a fresh review", async () => {
  await downloadData({ path: "signatures/issuer.png", options: { cache: "no-store" } }).result;
  expect(h.fetch).toHaveBeenCalledWith(expect.any(URL), { cache: "no-store" });
});
