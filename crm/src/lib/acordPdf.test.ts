// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PDFDocument, PDFName, PDFDict } from "pdf-lib";

const api = vi.hoisted(() => ({ get: vi.fn(), download: vi.fn(), url: vi.fn() }));
vi.mock("./client", () => ({ client: { models: { UserProfile: { get: api.get } } } }));
vi.mock("./scopedStorage", () => ({ downloadData: api.download, getUrl: api.url }));
import { hasVisibleInk } from "./signatureImage";
import { applySuggestions, fillTemplate, signatureFor } from "./acordPdf";

const signatureField = "Producer_AuthorizedRepresentative_Signature_A";
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1sAAAAASUVORK5CYII=", "base64");

beforeEach(async () => {
  vi.resetAllMocks();
  const template = await PDFDocument.create();
  const page = template.addPage();
  template.getForm().createTextField(signatureField).addToPage(page, { x: 50, y: 50, width: 200, height: 40 });
  template.getForm().createTextField("Remark").addToPage(page, { x: 50, y: 100, width: 200, height: 40 });
  const bytes = await template.save();
  api.url.mockResolvedValue({ url: "https://example.test/template.pdf" });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, arrayBuffer: async () => bytes }));
  api.download.mockReturnValue({ result: Promise.resolve({ body: { blob: async () => new Blob([png]) } }) });
});

describe("issuer signature", () => {
  it("reads the latest configured signature for the requested profile", async () => {
    api.get.mockResolvedValueOnce({ data: { signatureKey: "signatures/issuer.png", firstName: "Pat", lastName: "Lee" } });
    expect(await signatureFor("issuer")).toEqual(expect.objectContaining({ key: "signatures/issuer.png", name: "Pat Lee", bytes: expect.any(Uint8Array), fingerprint: expect.stringMatching(/^[a-f0-9]{64}$/) }));
    expect(api.get).toHaveBeenCalledWith({ id: "issuer" });
    api.get.mockResolvedValueOnce({ data: { signatureKey: "signatures/issuer.jpg", firstName: "Pat", lastName: "Lee" } });
    expect((await signatureFor("issuer"))?.key).toBe("signatures/issuer.jpg");
  });
  it("distinguishes missing configuration from a failed profile lookup", async () => {
    api.get.mockResolvedValueOnce({ data: {} });
    expect(await signatureFor("issuer")).toBeNull();
    api.get.mockResolvedValueOnce({ data: null, errors: [{ message: "Access denied" }] });
    expect((await signatureFor("issuer"))?.error).toBe("Access denied");
    api.get.mockResolvedValueOnce({ data: null });
    expect((await signatureFor("issuer"))?.error).toContain("could not be loaded");
  });
  it("embeds the configured signature and preserves it after the AI save pass", async () => {
    const result = await fillTemplate("template", {}, { key: "signatures/issuer.png", name: "Pat Lee" });
    expect(result.unsigned).toBeUndefined();
    expect(result.filled).toContain("signature");
    expect(api.download).toHaveBeenCalledWith({ path: "signatures/issuer.png", options: { cache: "no-store" } });
    expect(result.empty.map(f => f.name)).not.toContain(signatureField);
    const final = await applySuggestions(result.pdf, [{ field: "Remark", value: "TEST ONLY" }]);
    const reloaded = await PDFDocument.load(final.bytes);
    expect(reloaded.getForm().getFields().map(f => f.getName())).not.toContain(signatureField);
    const images = reloaded.getPages()[0].node.Resources()!.lookup(PDFName.of("XObject"), PDFDict);
    expect(images.keys()).toHaveLength(1);
    expect(reloaded.getForm().getTextField("Remark").getText()).toBe("TEST ONLY");
  });
  it("reports absent or unreadable signatures and never lets AI invent one", async () => {
    const result = await fillTemplate("template", {}, null);
    expect(result.unsigned).toContain("Settings → My signature");
    expect(result.empty.map(f => f.name)).not.toContain(signatureField);
    const suggestion = await applySuggestions(result.pdf, [{ field: signatureField, value: "Invented signature" }]);
    expect(suggestion.applied).toEqual([]);
    api.download.mockReturnValue({ result: Promise.reject(new Error("Image unavailable")) });
    expect((await fillTemplate("template", {}, { key: "signatures/issuer.png", name: "Pat Lee" })).unsigned).toBe("Image unavailable");
  });
});

it('fingerprints actual image contents and embeds the reviewed bytes without downloading them again', async () => {
  api.get.mockResolvedValue({ data: { signatureKey: 'signatures/issuer.png', firstName: 'Pat', lastName: 'Lee' } });
  const first = await signatureFor('issuer');
  const filled = await fillTemplate('template', {}, first);
  expect(filled.unsigned).toBeUndefined();
  expect(api.download).toHaveBeenCalledTimes(1);
  api.download.mockReturnValue({ result: Promise.resolve({ body: { blob: async () => new Blob([png, 'changed']) } }) });
  const second = await signatureFor('issuer');
  expect(second?.key).toBe(first?.key);
  expect(second?.fingerprint).not.toBe(first?.fingerprint);
});

it("rejects a different profile’s image even when the user can read it", async () => {
  api.get.mockResolvedValue({ data: { signatureKey: "signatures/other.png" } });
  expect((await signatureFor("issuer"))?.error).toContain("issuing profile");
  expect(api.download).not.toHaveBeenCalled();
});

it("flags transparent and white marks that would disappear on the printed page", () => {
  expect(hasVisibleInk(new Uint8ClampedArray([0, 0, 0, 0, 255, 255, 255, 255]))).toBe(false);
  expect(hasVisibleInk(new Uint8ClampedArray([21, 44, 82, 255]))).toBe(true);
});
