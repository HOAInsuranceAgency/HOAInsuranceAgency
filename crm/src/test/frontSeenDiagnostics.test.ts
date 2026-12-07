// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  fetch: vi.fn(), authorizationDelay: vi.fn(async () => 0),
  authorizationFailed: vi.fn(async () => 60), authorizationRestored: vi.fn(async () => {}),
}));
vi.mock("../../amplify/functions/communications/config", () => ({ credentials: async () => ({
  frontToken: "synthetic-private-token", dialpadToken: "synthetic-private-token",
}) }));
vi.mock("../../amplify/functions/communications/store", () => ({
  hash: () => "synthetic-private-fingerprint", get: vi.fn(), row: vi.fn(), put: vi.fn(), commit: vi.fn(),
}));
vi.mock("../../amplify/functions/communications/budget", () => ({
  remainingDelay: async () => 0, rememberBudget: async () => {}, authorizationDelay: h.authorizationDelay,
  authorizationFailed: h.authorizationFailed, authorizationRestored: h.authorizationRestored,
}));
import { front, providerRequest } from "../../amplify/functions/communications/providers";

beforeEach(() => {
  vi.clearAllMocks();
  h.authorizationDelay.mockResolvedValue(0);
  h.authorizationFailed.mockResolvedValue(60);
  vi.stubGlobal("fetch", h.fetch);
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it.each([401, 403])("records only an original Seen %s and preserves the existing auth hold", async status => {
  const response = new Response('{"detail":"synthetic-private-customer@example.invalid"}', { status });
  const bodyRead = vi.spyOn(response, "json");
  h.fetch.mockResolvedValue(response);
  await expect(providerRequest("front", "/messages/msg_private123/seen?private_token=synthetic-secret"))
    .rejects.toMatchObject({ status, uncertain: false, retryAfter: 60 });
  expect(console.warn).toHaveBeenCalledExactlyOnceWith(JSON.stringify({
    event: "front_seen_authorization_failure", provider_status: status,
  }));
  expect(bodyRead).not.toHaveBeenCalled();
  expect(h.authorizationFailed).toHaveBeenCalledExactlyOnceWith("front", "synthetic-private-fingerprint");
  expect(h.authorizationRestored).not.toHaveBeenCalled();
  expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toMatch(/private|secret|token|msg_|https?:|@|detail/);
});

it("does not relabel a shared cooldown as a new provider response", async () => {
  h.authorizationDelay.mockResolvedValue(120);
  await expect(providerRequest("front", "/messages/msg_private123/seen"))
    .rejects.toMatchObject({ status: 401, retryAfter: 120 });
  expect(h.fetch).not.toHaveBeenCalled();
  expect(h.authorizationFailed).not.toHaveBeenCalled();
  expect(console.warn).not.toHaveBeenCalled();
});

it("retains the original response even if saving the auth hold fails", async () => {
  h.fetch.mockResolvedValue(new Response('{}', { status: 403 }));
  h.authorizationFailed.mockRejectedValue(new Error("synthetic-private-storage-detail"));
  await expect(providerRequest("front", "/messages/msg_private123/seen"))
    .rejects.toMatchObject({ status: 403, retryAfter: 60 });
  expect(console.warn).toHaveBeenCalledExactlyOnceWith(JSON.stringify({
    event: "front_seen_authorization_failure", provider_status: 403,
  }));
});

it.each([
  ["front", "/messages/msg_private123/seen", "GET", 200, undefined],
  ["front", "/messages/msg_private123/seen", "GET", 404, undefined],
  ["front", "/messages/msg_private123/seen", "GET", 429, undefined],
  ["front", "/messages/msg_private123/seen", "GET", 502, undefined],
  ["front", "/messages/msg_private123/seen", "POST", 403, "front_other_authorization_failure"],
  ["front", "/messages/msg_private123", "GET", 403, "front_other_authorization_failure"],
  ["front", "/messages/search", "GET", 403, "front_other_authorization_failure"],
  ["front", "/messages/not-a-canonical-message/seen", "GET", 403, "front_other_authorization_failure"],
  ["dialpad", "/messages/msg_private123/seen", "GET", 403, undefined],
] as const)("retains only the bounded request category for %s %s %s %s", async (provider, path, method, status, event) => {
  h.fetch.mockResolvedValue(new Response('{}', { status }));
  if (status === 200) await expect(providerRequest(provider, path, method)).resolves.toEqual({});
  else await expect(providerRequest(provider, path, method)).rejects.toMatchObject({ status });
  if (event) expect(console.warn).toHaveBeenCalledExactlyOnceWith(JSON.stringify({ event, provider_status: status }));
  else expect(console.warn).not.toHaveBeenCalled();
});

it("does not log a scoped resource denial as a shared authorization failure", async () => {
  h.fetch.mockResolvedValue(new Response('{}', { status: 403 }));
  await expect(front("/messages/msg_private123", "GET", undefined, { resourceScoped: true }))
    .rejects.toThrow("Conversation is unavailable within the Front token's inbox scope");
  expect(h.authorizationFailed).not.toHaveBeenCalled();
  expect(console.warn).not.toHaveBeenCalled();
});

it("keeps an unconfirmed transport failure separate from an auth response", async () => {
  h.fetch.mockRejectedValue(new Error("synthetic-private-transport-detail"));
  await expect(providerRequest("front", "/messages/msg_private123/seen"))
    .rejects.toMatchObject({ status: 0, uncertain: false });
  expect(console.warn).not.toHaveBeenCalled();
  expect(h.authorizationFailed).not.toHaveBeenCalled();
});
