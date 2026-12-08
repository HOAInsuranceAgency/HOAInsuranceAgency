import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Same stubbing as ExtractionPanel.test.tsx: replace generateClient rather
// than ./client, so the actor proxy that stamps `lastWriteBy` stays real.
const models = vi.hoisted(() => ({
  Policy: { list: vi.fn() },
  Quote: { list: vi.fn() },
  Document: { create: vi.fn(), listDocumentByEntityId: vi.fn(), update: vi.fn(), delete: vi.fn() },
}));
vi.mock("aws-amplify/data", () => ({
  generateClient: () => ({ models, mutations: {}, queries: { communicationRead: vi.fn(async () => ({ data: { ok: true, portal: null, version: 0 } })) } }),
}));
vi.mock("aws-amplify/auth", () => ({
  getCurrentUser: vi.fn(async () => ({ userId: "u1" })),
}));
vi.mock("../lib/scopedStorage", () => ({
  uploadData: vi.fn(),
  getUrl: vi.fn(),
  remove: vi.fn(),
}));

import DocumentsPanel from "./DocumentsPanel";
import { remove, uploadData } from "../lib/scopedStorage";

/**
 * Renaming a document.
 *
 * The CRM is behind Cognito magic-link auth, so this panel cannot be driven
 * in a browser without a real sign-in. This is the substitute.
 *
 * What it is here to hold: the extension survives whatever the producer
 * types. `FilePreview.canPreview` reads the file type off `name`, so a
 * rename that drops ".pdf" takes the Preview button with it — and the row
 * would still look perfectly fine.
 */

const DOC = {
  id: "doc-1",
  name: "scan_0043.pdf",
  s3Key: "documents/ACCOUNT/acct-1/doc-1/scan_0043.pdf",
  contentType: "application/pdf",
  category: "BUDGET",
  ocrStatus: "COMPLETE",
  sizeBytes: 120_000,
  createdAt: "2026-08-01T10:00:00.000Z",
};

/** The `update` call that carried a `name`, if any. */
const renameCall = () =>
  models.Document.update.mock.calls.find(([arg]) => "name" in arg)?.[0];

function renderPanel(doc: Record<string, unknown> = DOC) {
  models.Document.listDocumentByEntityId.mockResolvedValue({ data: [doc] });
  render(<DocumentsPanel entityType="ACCOUNT" entityId="acct-1" />);
}

/** Click Rename, replace the box's contents with `text`. */
async function typeName(user: ReturnType<typeof userEvent.setup>, text: string) {
  await user.click(await screen.findByRole("button", { name: "Rename" }));
  const box = screen.getByRole("textbox", { name: "Document name" });
  await user.clear(box);
  if (text) await user.type(box, text);
  return box;
}

beforeEach(() => {
  vi.clearAllMocks();
  models.Policy.list.mockResolvedValue({ data: [] });
  models.Quote.list.mockResolvedValue({ data: [] });
  models.Document.update.mockImplementation(async input => ({ data: { ...input }, errors: undefined }));
  models.Document.delete.mockImplementation(async input => ({ data: { ...input }, errors: undefined }));
  vi.mocked(uploadData).mockReturnValue({ result: Promise.resolve({ path: "uploaded" }) });
  vi.mocked(remove).mockResolvedValue({ path: "removed" });
});

it("offers Front handoff for account documents but not carrier documents or pending uploads", async () => {
  models.Document.listDocumentByEntityId.mockResolvedValue({ data: [DOC] });
  const view = render(<DocumentsPanel entityType="ACCOUNT" entityId="acct-1" />);
  expect(await screen.findByRole("button", { name: "Prepare email in Front" })).toBeEnabled();
  view.rerender(<DocumentsPanel entityType="CARRIER" entityId="carrier-1" />);
  await screen.findByRole("button", { name: "Download" });
  expect(screen.queryByRole("button", { name: "Prepare email in Front" })).toBeNull();
  models.Document.listDocumentByEntityId.mockResolvedValue({ data: [{ ...DOC, s3Key: "pending" }] });
  view.rerender(<DocumentsPanel entityType="ACCOUNT" entityId="pending-account" />);
  await screen.findByRole("button", { name: "Download" });
  expect(screen.queryByRole("button", { name: "Prepare email in Front" })).toBeNull();
});

it.each(["PF_AGREEMENT", "PF_BOARD_RESOLUTION", "PF_RESOLUTION_EXECUTED", "IMAGE"])("omits customer delivery for %s documents", async category => {
  models.Document.listDocumentByEntityId.mockResolvedValue({ data: [{ ...DOC, category, contentType: category === "IMAGE" ? "image/jpeg" : "application/pdf" }] });
  render(<DocumentsPanel entityType="ACCOUNT" entityId="acct-1" />);
  await screen.findByRole("button", { name: "Download" });
  expect(screen.queryByRole("button", { name: "Prepare email in Front" })).toBeNull();
});

it.each([
  ["photo.jpg", "image/jpeg"],
  ["schedule.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
])("offers standalone account delivery for %s", async (name, contentType) => {
  models.Document.listDocumentByEntityId.mockResolvedValue({ data: [{ ...DOC, name, contentType }] });
  render(<DocumentsPanel entityType="ACCOUNT" entityId="acct-1" />);
  expect(await screen.findByRole("button", { name: "Prepare email in Front" })).toBeEnabled();
});

it.each([
  ["script.svg", "image/svg+xml"], ["macro.xlsm", "application/vnd.ms-excel.sheet.macroEnabled.12"],
  ["program.exe", "application/octet-stream"], ["fake.pdf", "image/jpeg"],
])("omits customer delivery for unsupported or mismatched %s", async (name, contentType) => {
  models.Document.listDocumentByEntityId.mockResolvedValue({ data: [{ ...DOC, name, contentType }] });
  render(<DocumentsPanel entityType="ACCOUNT" entityId="acct-1" />);
  await screen.findByRole("button", { name: "Download" });
  expect(screen.queryByRole("button", { name: "Prepare email in Front" })).toBeNull();
});

describe("DocumentsPanel rename", () => {
  it("saves the typed name with the file's extension restored", async () => {
    const user = userEvent.setup();
    renderPanel();

    // No extension typed — the producer should not have to remember one.
    await typeName(user, "2024 Operating Budget");
    await user.click(screen.getByRole("button", { name: "Save name" }));

    await waitFor(() =>
      expect(renameCall()).toEqual({
        id: "doc-1",
        name: "2024 Operating Budget.pdf",
        lastWriteBy: "u1",
      })
    );
  });

  it("takes the extension from the stored object, not the name being replaced", async () => {
    const user = userEvent.setup();
    // A row already renamed once, to something with no extension at all.
    renderPanel({ ...DOC, name: "Budget" });

    await typeName(user, "2024 Operating Budget");
    await user.click(screen.getByRole("button", { name: "Save name" }));

    await waitFor(() =>
      expect(renameCall()?.name).toBe("2024 Operating Budget.pdf")
    );
  });

  it("saves on Enter", async () => {
    const user = userEvent.setup();
    renderPanel();

    await typeName(user, "Loss Runs 2021-2024{Enter}");

    await waitFor(() => expect(renameCall()?.name).toBe("Loss Runs 2021-2024.pdf"));
  });

  it("writes nothing on Escape", async () => {
    const user = userEvent.setup();
    renderPanel();

    await typeName(user, "Half-typed thought{Escape}");

    expect(models.Document.update).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Rename" })).toBeTruthy();
  });

  it("writes nothing on Cancel", async () => {
    const user = userEvent.setup();
    renderPanel();

    await typeName(user, "Half-typed thought");
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(models.Document.update).not.toHaveBeenCalled();
  });

  it("refuses an empty name instead of writing a blank cell", async () => {
    const user = userEvent.setup();
    renderPanel();

    await typeName(user, "");
    await user.click(screen.getByRole("button", { name: "Save name" }));

    expect(models.Document.update).not.toHaveBeenCalled();
    // Still editing, with the reason on screen — not silently dismissed.
    expect(screen.getByRole("alert").textContent).toMatch(/needs a name/i);
    expect(screen.getByRole("textbox", { name: "Document name" })).toBeTruthy();
  });

  it("skips the write when the name is unchanged", async () => {
    const user = userEvent.setup();
    renderPanel();

    await user.click(await screen.findByRole("button", { name: "Rename" }));
    await user.click(screen.getByRole("button", { name: "Save name" }));

    expect(models.Document.update).not.toHaveBeenCalled();
  });

  it("reports a failed rename", async () => {
    const user = userEvent.setup();
    renderPanel();
    models.Document.update.mockResolvedValue({
      errors: [{ message: "Not authorized" }],
    });

    await typeName(user, "2024 Operating Budget");
    await user.click(screen.getByRole("button", { name: "Save name" }));

    // `errors` on an Amplify write does not throw; dropping it would leave
    // the row reading as renamed until the next subscription push. The copy
    // is `friendlyError`'s, not the raw "Not authorized" from AppSync.
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toMatch(/permission/i)
    );
  });

  it("hides the row's other actions while it is being renamed", async () => {
    const user = userEvent.setup();
    renderPanel();

    const row = await screen.findByRole("row", { name: /scan_0043/ });
    expect(within(row).getByRole("button", { name: "Download" })).toBeTruthy();

    await user.click(await screen.findByRole("button", { name: "Rename" }));

    // A Download click mid-edit would discard the typing without saying so.
    expect(screen.queryByRole("button", { name: "Download" })).toBeNull();
  });
});

describe("DocumentsPanel authorized reads", () => {
  it("holds the table until every authorized page has loaded", async () => {
    let finish!: (value: unknown) => void;
    models.Document.listDocumentByEntityId.mockResolvedValueOnce({ data: [DOC], nextToken: "page2" })
      .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    render(<DocumentsPanel entityType="ACCOUNT" entityId="acct-1" />);
    await waitFor(() => expect(models.Document.listDocumentByEntityId).toHaveBeenCalledTimes(2));
    expect(screen.getByText("Loading…")).toBeTruthy();
    expect(screen.queryByText("scan_0043.pdf")).toBeNull();
    await act(async () => finish({ data: [{ ...DOC, id: "doc-2", name: "bylaws.pdf" }] }));
    expect(screen.getByText("scan_0043.pdf")).toBeTruthy();
    expect(screen.getByText("bylaws.pdf")).toBeTruthy();
  });
  it("shows an empty state only after an authorized read completes", async () => {
    models.Document.listDocumentByEntityId.mockResolvedValue({ data: [] });
    render(<DocumentsPanel entityType="ACCOUNT" entityId="acct-1" />);
    expect(await screen.findByText("No documents attached.")).toBeTruthy();
  });
  it("clears cached documents when a later read loses access", async () => {
    renderPanel();
    await screen.findByText("scan_0043.pdf");
    models.Document.listDocumentByEntityId.mockResolvedValue({ data: null, errors: [{ message: "Not authorized" }] });
    await act(async () => window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(screen.queryByText("scan_0043.pdf")).toBeNull());
    expect(screen.getByRole("alert")).toBeTruthy();
  });
});


describe("document recovery", () => {
  it.each([
    ["policy:policy-1", { policyId: "policy-1", quoteId: null }],
    ["quote:quote-1", { policyId: null, quoteId: "quote-1" }],
  ])("keeps %s upload metadata while withholding the key until PUT completes", async (initialLink, link) => {
    let finish!: () => void;
    const result = new Promise<{ path: string }>(resolve => {
      finish = () => resolve({ path: "documents/ACCOUNT/acct-1/new-doc/budget.pdf" });
    });
    vi.mocked(uploadData).mockReturnValue({ result });
    models.Document.listDocumentByEntityId.mockResolvedValue({ data: [] });
    models.Document.create.mockResolvedValue({ data: { id: "new-doc" } });
    const view = render(<DocumentsPanel entityType="ACCOUNT" entityId="acct-1" initialLink={initialLink} sourceCommunicationId="comm-1" />);
    await userEvent.setup().upload(view.container.querySelector('input[type="file"]')!, new File(["pdf"], "budget.pdf", { type: "application/pdf" }));
    await waitFor(() => expect(uploadData).toHaveBeenCalledOnce());
    expect(models.Document.create).toHaveBeenCalledWith(expect.objectContaining({
      entityType: "ACCOUNT", entityId: "acct-1", sourceCommunicationId: "comm-1", s3Key: "pending", ...link,
    }));
    expect(models.Document.update).not.toHaveBeenCalled();
    await act(async () => finish());
    await waitFor(() => expect(models.Document.update).toHaveBeenCalledOnce());
    expect(models.Document.update.mock.calls[0][0]).toEqual(expect.objectContaining({ id: "new-doc", s3Key: "documents/ACCOUNT/acct-1/new-doc/budget.pdf" }));
    expect(models.Document.update.mock.calls[0][0]).not.toHaveProperty("ocrStatus");
    expect(models.Document.update.mock.calls[0][0]).not.toHaveProperty("name");
  });

  it("keeps a failed rename editable and retries the same typed name", async () => {
    const user = userEvent.setup();
    renderPanel();
    models.Document.update.mockResolvedValueOnce({ errors: [{ message: "Network temporarily unavailable" }] });
    await typeName(user, "Reviewed budget");
    await user.click(screen.getByRole("button", { name: "Save name" }));
    await screen.findByRole("alert");
    expect(screen.getByRole("textbox", { name: "Document name" })).toHaveValue("Reviewed budget");
    await user.click(screen.getByRole("button", { name: "Save name" }));
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Document name" })).toBeNull());
    expect(models.Document.update.mock.calls.filter(([arg]) => arg.name === "Reviewed budget.pdf")).toHaveLength(2);
  });

  it("retains a rename draft through a transient background read failure", async () => {
    const user = userEvent.setup();
    renderPanel();
    await typeName(user, "Keep my title");
    models.Document.listDocumentByEntityId.mockRejectedValueOnce(new Error("Network unavailable"));
    await act(async () => window.dispatchEvent(new Event("focus")));
    await screen.findByRole("alert");
    expect(screen.getByRole("textbox", { name: "Document name" })).toHaveValue("Keep my title");
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(screen.getByRole("textbox", { name: "Document name" })).toHaveValue("Keep my title");
  });

  it("cleans the uploaded object after removing its row when publishing the document path failed", async () => {
    const user = userEvent.setup();
    models.Document.listDocumentByEntityId.mockResolvedValue({ data: [] });
    models.Document.create.mockResolvedValue({ data: { id: "new-doc" } });
    models.Document.update.mockResolvedValue({ errors: [{ message: "Could not save document path" }] });
    models.Document.delete.mockResolvedValue({ data: { id: "new-doc" } });
    const view = render(<DocumentsPanel entityType="ACCOUNT" entityId="acct-1" />);
    await user.upload(view.container.querySelector('input[type="file"]')!, new File(["pdf"], "budget.pdf", { type: "application/pdf" }));
    await screen.findByRole("alert");
    expect(uploadData).toHaveBeenCalledOnce();
    expect(models.Document.delete).toHaveBeenCalledWith({ id: "new-doc" });
    expect(remove).toHaveBeenCalledExactlyOnceWith({ path: "documents/ACCOUNT/acct-1/new-doc/budget.pdf" });
    expect(models.Document.delete.mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(remove).mock.invocationCallOrder[0]);
  });

  it("resets document drafts immediately when the entity changes", async () => {
    const user = userEvent.setup();
    models.Document.listDocumentByEntityId.mockResolvedValue({ data: [DOC] });
    const view = render(<DocumentsPanel entityType="ACCOUNT" entityId="acct-1" />);
    await typeName(user, "Old account draft");
    models.Document.listDocumentByEntityId.mockReturnValue(new Promise(() => {}));
    view.rerender(<DocumentsPanel entityType="ACCOUNT" entityId="acct-2" />);
    expect(screen.queryByRole("textbox", { name: "Document name" })).toBeNull();
    expect(screen.queryByText("scan_0043.pdf")).toBeNull();
  });
});

it("keeps row actions locked until a rename settles and reports failed link reads", async () => {
  const user = userEvent.setup();
  models.Document.listDocumentByEntityId.mockResolvedValue({ data: [DOC, { ...DOC, id: "doc-2", name: "bylaws.pdf" }] });
  models.Policy.list.mockResolvedValueOnce({ data: [], errors: [{ message: "Policy links unavailable" }] });
  let finish!: (value: unknown) => void;
  models.Document.update.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  render(<DocumentsPanel entityType="ACCOUNT" entityId="acct-1" linkAccountId="acct-1" />);
  await screen.findByRole("button", { name: "Retry links" });
  expect(screen.getByLabelText("Link bylaws.pdf")).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "Retry links" }));
  await waitFor(() => expect(screen.getByLabelText("Link bylaws.pdf")).toBeEnabled());
  await user.click(screen.getAllByRole("button", { name: "Rename" })[0]);
  const box = screen.getByRole("textbox", { name: "Document name" });
  await user.clear(box); await user.type(box, "New title");
  await user.click(screen.getByRole("button", { name: "Save name" }));
  expect(screen.getByRole("button", { name: "Rename" })).toBeDisabled();
  expect(screen.getByLabelText("Link bylaws.pdf")).toBeDisabled();
  expect(screen.getByRole("button", { name: "Save name" })).toBeDisabled();
  for (const button of screen.getAllByRole("button", { name: "Delete" })) expect(button).toBeDisabled();
  await act(async () => finish({ data: {} }));
});


it('summarizes all account files and flags unavailable files without claiming they are ready', async () => {
  models.Document.listDocumentByEntityId.mockResolvedValue({data:[DOC,{...DOC,id:'pending',name:'Pending.pdf',s3Key:'pending',ocrStatus:'PENDING'},{...DOC,id:'failed',name:'Failed.pdf',ocrStatus:'FAILED'}]});
  render(<DocumentsPanel entityType="ACCOUNT" entityId="acct-1" linkAccountId="acct-1" />);
  const summary=await screen.findByRole('region',{name:'Document work summary'});
  expect(within(summary).getByText('Files on account').parentElement).toHaveTextContent('3');
  expect(within(summary).getByText('Needs review').parentElement).toHaveTextContent('2');
  expect(summary).toHaveTextContent('Confirm their upload or generation completed before sharing');
});
it('does not show document progress when the file list could not load', async () => {
  models.Document.listDocumentByEntityId.mockResolvedValue({data:[],errors:[{message:'File list unavailable'}]});
  render(<DocumentsPanel entityType="ACCOUNT" entityId="acct-1" linkAccountId="acct-1" />);
  await screen.findByText('File list unavailable');
  expect(screen.queryByRole('region',{name:'Document work summary'})).toBeNull();
});
