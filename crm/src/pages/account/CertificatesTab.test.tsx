import { PDFDocument } from 'pdf-lib';
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
const api = vi.hoisted(() => ({
  models: {
    Account: { get: vi.fn() },
    Certificate: { get: vi.fn(), list: vi.fn(), create: vi.fn(), update: vi.fn() },
    Policy: { list: vi.fn(), get: vi.fn() }, Carrier: { list: vi.fn(), get: vi.fn() },
  },
  mutations: { reserveCertificateNumber: vi.fn() },
  fill: vi.fn(), signature: vi.fn(), ai: vi.fn(), upload: vi.fn(), exists: vi.fn(),
}));
vi.mock("aws-amplify/data", () => ({ generateClient: () => api }));
vi.mock("../../lib/acord", () => ({ fillAcord25: api.fill, signatureFor: api.signature, aiFillGaps: api.ai, savePdf: (pdf:PDFDocument)=>pdf.save() }));
vi.mock("../../lib/scopedStorage", () => ({ uploadData: api.upload, certificateUploadExists: api.exists }));
vi.mock("../../lib/storage", () => ({ downloadFile: vi.fn() }));
vi.mock("../../components/PdfPreview",()=>({default:()=> <div>PDF review</div>}));
vi.mock("../../components/FilePreview", () => ({ default: () => null }));
import { CertificatesTab } from "./CertificatesTab";
import type { Account, UserProfile } from "../../lib/client";
import { liveUpdates } from '../../lib/liveUpdates';
const account = { id: "a1", stage: "CLIENT" } as Account;
const profile = { id: "u1", userId:"u1", firstName: "Test", lastName: "Agent" } as UserProfile;
const cert = { id: "cert1", accountId: "a1", holderName: "Holder", certificateNumber: "C-1", policyIds: ["p"], issuedByUserId: "u1" };
beforeEach(async () => {
  vi.resetAllMocks();
  URL.createObjectURL=vi.fn(()=>'blob:review');URL.revokeObjectURL=vi.fn();
  api.models.Account.get.mockResolvedValue({ data: account });
  api.models.Certificate.get.mockResolvedValue({ data: cert });
  api.models.Certificate.list.mockResolvedValue({ data: [] });
  api.models.Policy.list.mockResolvedValue({ data: [{ id: "p", accountId: "a1", policyNumber: "POL-1", lines: ["General Liability"], issuingCompanyName: "Example" }] });
  api.models.Carrier.list.mockResolvedValue({ data: [] });
  api.models.Policy.get.mockResolvedValue({ data: {id:"p",accountId:"a1",policyNumber:"POL-1",lines:["General Liability"],issuingCompanyName:"Example"} });
  api.mutations.reserveCertificateNumber.mockResolvedValue({ data: { certificateNumber: "C-1" } });
  api.models.Certificate.create.mockResolvedValue({ data: cert });
  api.fill.mockImplementation(async (_account, certificate) => {
    const pdf = await PDFDocument.create();
    pdf.addPage();
    pdf.getForm().createTextField("Certificate_Number_A").setText(certificate.certificateNumber);
    pdf.getForm().createTextField("Remark").setText("REVIEW ONLY");
    return { bytes: await pdf.save(), missing: [], filled: ["signature"], pdf, empty: [] };
  });
  api.signature.mockResolvedValue({ key: "signatures/u1.png", name: "Test Agent", fingerprint: "original-image" });
  api.ai.mockImplementation(async (_pdf,bytes)=>({bytes,applied:[]}));
  api.exists.mockResolvedValue(false);
  api.upload.mockReturnValue({ result: Promise.resolve({}) });
  api.models.Certificate.update.mockResolvedValue({ data: { ...cert, s3Key: "certificates/a1/cert1.pdf" } });
});
it("offers certificate handoff only after the generated PDF exists", async () => {
  api.models.Certificate.list.mockResolvedValue({ data: [cert, { ...cert, id: "generated-cert", holderName: "Bank", s3Key: "certificates/a1/generated-cert.pdf" }] });
  render(<CertificatesTab account={account} profile={profile} />);
  expect(await screen.findByRole("button", { name: "Prepare email in Front" })).toBeEnabled();
  expect(screen.getAllByRole("button", { name: "Prepare email in Front" })).toHaveLength(1);
  expect(screen.getByRole("button", { name: "Resume" })).toBeInTheDocument();
  expect(api.models.Certificate.create).not.toHaveBeenCalled();
});
async function form() {
  render(<CertificatesTab account={account} profile={profile} />);
  await screen.findByText("No certificates issued.");
  await userEvent.click(screen.getByRole("button", { name: "+ New certificate" }));
  await userEvent.type(screen.getAllByRole("textbox")[0], "Holder");
  await userEvent.click(screen.getByRole("checkbox",{name:/POL-1/}));
}
async function review(){await userEvent.click(screen.getByRole('button',{name:'Review signed PDF'}));await screen.findByRole('button',{name:'Issue reviewed certificate'});await userEvent.click(screen.getByRole('checkbox',{name:/I reviewed the holder/}));}
describe("certificate reliability", () => {
  it("preserves the draft and reserves no number until the issuing user configures a signature", async () => {
    api.signature.mockResolvedValueOnce({ name: "Test Agent" });
    await form();
    await userEvent.click(screen.getByRole("button", { name: "Review signed PDF" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Add your signature");
    expect(screen.getAllByRole("textbox")[0]).toHaveValue("Holder");
    expect(api.mutations.reserveCertificateNumber).not.toHaveBeenCalled();
    expect(api.models.Certificate.create).not.toHaveBeenCalled();
    await review();
    await userEvent.click(screen.getByRole("button",{name:"Issue reviewed certificate"}));
    expect(await screen.findByRole("button", { name: "Preview" })).toBeInTheDocument();
    expect(api.signature).toHaveBeenCalledWith("u1");
    expect(api.ai).toHaveBeenCalledTimes(1);
  });
  it("does not reserve a number when signature lookup fails", async () => {
    api.signature.mockResolvedValue({ error: "Signature lookup unavailable" });
    await form();
    await userEvent.click(screen.getByRole("button", { name: "Review signed PDF" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Signature lookup unavailable");
    expect(api.mutations.reserveCertificateNumber).not.toHaveBeenCalled();
  });
  it("does not upload or attach an unsigned generated PDF", async () => {
    api.models.Certificate.list.mockResolvedValue({ data: [cert] });
    api.fill.mockResolvedValue({ bytes: new Uint8Array(), unsigned: "Signature could not be embedded", missing: [], empty: [] });
    render(<CertificatesTab account={account} profile={profile} />);
    await userEvent.click(await screen.findByRole("button", { name: "Resume" }));
    await userEvent.click(await screen.findByRole('button',{name:'Review signed PDF'}));
    expect(await screen.findByRole("alert")).toHaveTextContent("Cannot issue an unsigned");
    expect(api.upload).not.toHaveBeenCalled();
    expect(api.models.Certificate.update).not.toHaveBeenCalled();
  });
  it('releases a cancelled issuance draft so queued live reads resume, then reopens blank', async () => {
    const stop = liveUpdates.start('certificate-cancel-test');
    try {
      const edits = liveUpdates.getSnapshot().edits;
      await form();
      expect(liveUpdates.getSnapshot().edits).toBeGreaterThan(edits);
      const reads = api.models.Certificate.list.mock.calls.length;
      liveUpdates.invalidate(['CRM']);
      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(liveUpdates.getSnapshot().edits).toBe(edits);
      await waitFor(() => expect(api.models.Certificate.list.mock.calls.length).toBeGreaterThan(reads));
      await userEvent.click(screen.getByRole('button', { name: '+ New certificate' }));
      expect(screen.getAllByRole('textbox')[0]).toHaveValue('');
      expect(api.models.Certificate.create).not.toHaveBeenCalled();
    } finally { stop(); }
  });
  it('releases a cancelled issuance draft so queued live reads resume, then reopens blank', async () => {
    const stop = liveUpdates.start('certificate-cancel-test');
    try {
      const edits = liveUpdates.getSnapshot().edits;
      await form();
      expect(liveUpdates.getSnapshot().edits).toBeGreaterThan(edits);
      const reads = api.models.Certificate.list.mock.calls.length;
      liveUpdates.invalidate(['CRM']);
      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(liveUpdates.getSnapshot().edits).toBe(edits);
      await waitFor(() => expect(api.models.Certificate.list.mock.calls.length).toBeGreaterThan(reads));
      await userEvent.click(screen.getByRole('button', { name: '+ New certificate' }));
      expect(screen.getAllByRole('textbox')[0]).toHaveValue('');
      expect(api.models.Certificate.create).not.toHaveBeenCalled();
    } finally { stop(); }
  });
  it("keeps entries and enables retry after a resolved GraphQL create failure", async () => {
    api.models.Certificate.get.mockResolvedValueOnce({ data: null });
    api.models.Certificate.create.mockResolvedValueOnce({ data: null, errors: [{ message: "Certificate rejected" }] });
    await form();
    await review();
    await userEvent.click(screen.getByRole("button", { name: "Issue reviewed certificate" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Certificate rejected");
    expect(screen.getByRole("heading", { name: "Holder" })).toBeVisible();
    expect(api.fill).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole("button", { name: "Issue reviewed certificate" }));
    expect(await screen.findByRole("button", { name: "Preview" })).toBeInTheDocument();
    expect(api.models.Certificate.create).toHaveBeenCalledTimes(2);
    expect(api.mutations.reserveCertificateNumber).toHaveBeenCalledTimes(1);
  });
  it("recovers from a rejected create and blocks duplicate submissions and edits while saving", async () => {
    let reject!: (e: Error) => void;
    api.models.Certificate.create.mockImplementationOnce(() => new Promise((_, bad) => { reject = bad; }));
    await form();
    await review();
    const button = screen.getByRole("button", { name: "Issue reviewed certificate" });
    act(() => { fireEvent.click(button); fireEvent.click(button); });
    await waitFor(() => expect(api.models.Certificate.create).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("button", { name: "Edit details" })).toBeDisabled();
    await act(async () => reject(new Error("Network unavailable")));
    expect(await screen.findByRole("alert")).toHaveTextContent("Network unavailable");
    expect(screen.getByRole("button", { name: "Issue reviewed certificate" })).toBeEnabled();
    expect(screen.getByRole("heading", { name: "Holder" })).toBeVisible();
  });
  async function loseCreateResponse() {
    api.models.Certificate.create.mockRejectedValueOnce(new Error("Save response lost"));
    await form();
    await review();
    await userEvent.click(screen.getByRole("button", { name: "Issue reviewed certificate" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Save response lost");
    const [record] = api.models.Certificate.create.mock.calls[0];
    api.models.Certificate.get.mockResolvedValue({ data: { ...record, holderAddress: null } });
    api.models.Certificate.list.mockResolvedValue({ data: [record] });
    api.models.Certificate.update.mockImplementation(async changes => ({ data: { ...record, ...changes } }));
    return record;
  }
  it.each(["Edit details", "changed signature"])("keeps the saved reservation across a fresh review after %s", async path => {
    const record = await loseCreateResponse();
    if (path === "Edit details") {
      await userEvent.click(screen.getByRole("button", { name: "Edit details" }));
    } else {
      api.signature.mockResolvedValue({ key: "signatures/u1.png", name: "Test Agent", fingerprint: "new-mark" });
      await userEvent.click(screen.getByRole("button", { name: "Issue reviewed certificate" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("Your signature changed");
    }
    await review();
    await userEvent.click(screen.getByRole("button", { name: "Issue reviewed certificate" }));
    await screen.findByRole("button", { name: "Preview" });
    expect(api.models.Certificate.get).toHaveBeenCalledWith({ id: record.id });
    expect(api.mutations.reserveCertificateNumber).toHaveBeenCalledTimes(1);
    expect(api.models.Certificate.create).toHaveBeenCalledTimes(1);
    expect(api.upload).toHaveBeenCalledTimes(1);
    const [upload] = api.upload.mock.calls[0];
    expect(upload.path).toBe(`certificates/a1/${record.id}.pdf`);
    const pdf = await PDFDocument.load(await upload.data.arrayBuffer());
    expect(pdf.getForm().getTextField("Certificate_Number_A").getText()).toBe(record.certificateNumber);
  });
  it("does not attach an edited PDF to the saved holder after an interrupted response", async () => {
    await loseCreateResponse();
    await userEvent.click(screen.getByRole("button", { name: "Edit details" }));
    await userEvent.type(screen.getByRole("textbox", { name: /Certificate holder/ }), " changed");
    await review();
    await userEvent.click(screen.getByRole("button", { name: "Issue reviewed certificate" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/C-1.*different details/);
    expect(api.mutations.reserveCertificateNumber).toHaveBeenCalledTimes(1);
    expect(api.models.Certificate.create).toHaveBeenCalledTimes(1);
    expect(api.upload).not.toHaveBeenCalled();
    expect(api.models.Certificate.update).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("button", { name: "Resume" })).toBeEnabled();
  });
  it("retries an unsaved edit with the original ID and number only after confirming no record exists", async () => {
    const record = await loseCreateResponse();
    api.models.Certificate.get.mockResolvedValueOnce({ data: null, errors: [{ message: "Lookup failed" }] })
      .mockResolvedValueOnce({ data: null });
    await userEvent.click(screen.getByRole("button", { name: "Edit details" }));
    await userEvent.type(screen.getByRole("textbox", { name: /Certificate holder/ }), " updated");
    await review();
    await userEvent.click(screen.getByRole("button", { name: "Issue reviewed certificate" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Lookup failed");
    expect(api.models.Certificate.create).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole("button", { name: "Issue reviewed certificate" }));
    await screen.findByRole("button", { name: "Preview" });
    expect(api.mutations.reserveCertificateNumber).toHaveBeenCalledTimes(1);
    expect(api.models.Certificate.create).toHaveBeenLastCalledWith(expect.objectContaining({
      id: record.id, certificateNumber: record.certificateNumber, holderName: "Holder updated",
    }));
  });
  it("shows a recovered record after cancellation and starts the next draft with a new reservation", async () => {
    const first = await loseCreateResponse();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("button", { name: "Resume" })).toBeEnabled();
    expect(api.upload).not.toHaveBeenCalled();
    api.mutations.reserveCertificateNumber.mockResolvedValueOnce({ data: { certificateNumber: "C-2" } });
    api.models.Certificate.create.mockImplementationOnce(async record => ({ data: record }));
    api.models.Certificate.update.mockImplementationOnce(async changes => ({
      data: { ...api.models.Certificate.create.mock.calls[1][0], ...changes },
    }));
    await userEvent.click(screen.getByRole("button", { name: "+ New certificate" }));
    await userEvent.type(screen.getByRole("textbox", { name: /Certificate holder/ }), "Second holder");
    await userEvent.click(screen.getByRole("checkbox", { name: /POL-1/ }));
    await review();
    await userEvent.click(screen.getByRole("button", { name: "Issue reviewed certificate" }));
    await screen.findByRole("button", { name: "Preview" });
    expect(screen.getByRole("button", { name: "Resume" })).toBeEnabled();
    expect(api.mutations.reserveCertificateNumber).toHaveBeenCalledTimes(2);
    expect(api.models.Certificate.create).toHaveBeenLastCalledWith(expect.objectContaining({
      id: expect.not.stringMatching(first.id), certificateNumber: "C-2", holderName: "Second holder",
    }));
  });
  it("blocks issuance until failed carrier pages can be retried successfully", async () => {
    api.models.Carrier.list.mockResolvedValueOnce({ data: [], errors: [{ message: "Carriers unavailable" }] });
    await form();
    expect(screen.getByRole("button", { name: "Review signed PDF" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Retry carriers" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Review signed PDF" })).toBeEnabled());
  });
  it("keeps one pending certificate review open across different rows", async () => {
    api.models.Certificate.list.mockResolvedValue({ data: [cert, { ...cert, id: "cert2", holderName: "Other" }] });
    api.fill.mockImplementation(() => new Promise(() => {}));
    render(<CertificatesTab account={account} profile={profile} />);
    const buttons = await screen.findAllByRole("button", { name: "Resume" });
    act(() => { fireEvent.click(buttons[0]); fireEvent.click(buttons[1]); });
    await userEvent.click(await screen.findByRole('button',{name:'Review signed PDF'}));
    await waitFor(() => expect(api.fill).toHaveBeenCalledTimes(1));
    for(const button of screen.getAllByRole("button", { name: "Resume" }))expect(button).toBeDisabled();
  });
  it("clears the previous account's issuance draft when the account changes", async () => {
    const view = render(<CertificatesTab account={account} profile={profile} sourceCommunicationId="comm1" />);
    await userEvent.type(screen.getAllByRole("textbox")[0], "First account holder");
    view.rerender(<CertificatesTab account={{ ...account, id: "a2" }} profile={profile} sourceCommunicationId="comm2" />);
    expect(screen.getAllByRole("textbox")[0]).toHaveValue("");
  });
});

it('recovers an uploaded original after attachment failure without regenerating or uploading again',async()=>{
  api.models.Certificate.list.mockResolvedValue({data:[{...cert,issuedByUserId:'u1'}]});api.exists.mockResolvedValue(true);
  render(<CertificatesTab account={account} profile={profile}/>);
  await userEvent.click(await screen.findByRole('button',{name:'Resume'}));
  expect(await screen.findByRole('button',{name:'Preview'})).toBeInTheDocument();
  expect(api.fill).not.toHaveBeenCalled();expect(api.upload).not.toHaveBeenCalled();expect(api.mutations.reserveCertificateNumber).not.toHaveBeenCalled();
});
it('requires a new review after reload if the recorded certificate has no uploaded PDF',async()=>{
  api.models.Certificate.list.mockResolvedValue({data:[{...cert,issuedByUserId:'u1',policyIds:['p']}]});
  render(<CertificatesTab account={account} profile={profile}/>);
  await userEvent.click(await screen.findByRole('button',{name:'Resume'}));
  await review();await userEvent.click(screen.getByRole('button',{name:'Issue reviewed certificate'}));
  expect(await screen.findByRole('button',{name:'Preview'})).toBeInTheDocument();
  expect(api.mutations.reserveCertificateNumber).not.toHaveBeenCalled();expect(api.models.Certificate.create).not.toHaveBeenCalled();
});

it('requires another review when the signature image is replaced at the same storage key', async () => {
  await form(); await review();
  api.signature.mockResolvedValue({ key: 'signatures/u1.png', name: 'Test Agent', fingerprint: 'replacement-image' });
  await userEvent.click(screen.getByRole('button', { name: 'Issue reviewed certificate' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Your signature changed');
  expect(api.mutations.reserveCertificateNumber).not.toHaveBeenCalled();
  expect(api.models.Certificate.create).not.toHaveBeenCalled();
  expect(api.upload).not.toHaveBeenCalled();
  await review();
  await userEvent.click(screen.getByRole('button', { name: 'Issue reviewed certificate' }));
  expect(await screen.findByRole('button', { name: 'Preview' })).toBeInTheDocument();
  expect(api.fill).toHaveBeenCalledTimes(2);
});
it('reserves no number when the signature cannot be rechecked after review', async () => {
  await form(); await review();
  api.signature.mockResolvedValue({ key: '', name: '', error: 'Signature image unavailable' });
  await userEvent.click(screen.getByRole('button', { name: 'Issue reviewed certificate' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Signature image unavailable');
  expect(api.mutations.reserveCertificateNumber).not.toHaveBeenCalled();
  expect(api.upload).not.toHaveBeenCalled();
});

it("keeps unsupported OTHER rows editable and makes the required change clear before review", async () => {
  api.models.Policy.list.mockResolvedValue({ data: [
    { id: "property", accountId: "a1", issuingCompanyName: "Example", policyNumber: "PROP-1", lines: ["Commercial Property"] },
    { id: "eo", accountId: "a1", issuingCompanyName: "Example", policyNumber: "EO-2", lines: ["Professional Liability"] },
  ] });
  render(<CertificatesTab account={account} profile={profile} />);
  await userEvent.click(screen.getByRole("button", { name: "+ New certificate" }));
  await userEvent.type(screen.getByRole("textbox", { name: /Certificate holder/ }), "Holder");
  await userEvent.click(await screen.findByRole("checkbox", { name: /PROP-1/ }));
  await userEvent.click(screen.getByRole("checkbox", { name: /EO-2/ }));
  expect(screen.getByRole("alert")).toHaveTextContent("Choose one OTHER policy");
  expect(screen.getByRole("button", { name: "Review signed PDF" })).toBeDisabled();
  expect(api.mutations.reserveCertificateNumber).not.toHaveBeenCalled();
  expect(api.fill).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("checkbox", { name: /PROP-1/ }));
  api.models.Policy.get.mockResolvedValue({data:{id:"eo",accountId:"a1",issuingCompanyName:"Example",policyNumber:"EO-2",lines:["Professional Liability"]}});
  await review();
  await userEvent.click(screen.getByRole("button", { name: "Issue reviewed certificate" }));
  await screen.findByRole("button", { name: "Preview" });
  expect(api.models.Certificate.create).toHaveBeenCalledWith(expect.objectContaining({ policyIds: ["eo"] }));
});

it("requires signed review, preserves matching remark text and links replacements without overwriting the original", async () => {
  api.models.Certificate.list.mockResolvedValue({ data: [{ ...cert, id: "prior", certificateNumber: "C-0", s3Key: "certificates/a1/prior.pdf" }] });
  render(<CertificatesTab account={account} profile={profile} />);
  await userEvent.click(await screen.findByRole("button", { name: "Reuse details" }));
  expect(screen.getByRole("textbox", { name: /Certificate holder/ })).toHaveValue("Holder");
  expect(screen.queryByRole("textbox", { name: /Replacement/ })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await userEvent.click(screen.getByRole("button", { name: "Create replacement" }));
  expect(screen.getByRole("button", { name: "Review signed PDF" })).toBeDisabled();
  await userEvent.type(screen.getByRole("textbox", { name: /Replacement reason/ }), "Corrected location");
  await userEvent.click(screen.getByRole("button", { name: "Review signed PDF" }));
  const issue = await screen.findByRole("button", { name: "Issue reviewed certificate" });
  expect(issue).toBeDisabled();
  expect(api.mutations.reserveCertificateNumber).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("checkbox", { name: /I reviewed/ }));
  await userEvent.click(issue);
  await screen.findByText("C-1");
  expect(api.models.Certificate.create).toHaveBeenCalledWith(expect.objectContaining({
    replacesCertificateId: "prior", replacementReason: "Corrected location", issuedByUserId: "u1", issuedByProfileId: "u1", issuedBy: "Test Agent",
  }));
  expect(api.models.Certificate.update).toHaveBeenCalledTimes(1);
  expect(api.upload.mock.calls[0][0].path).toBe("certificates/a1/cert1.pdf");
  const pdf = await PDFDocument.load(await api.upload.mock.calls[0][0].data.arrayBuffer());
  expect(pdf.getForm().getTextField("Certificate_Number_A").getText()).toBe("C-1");
  expect(pdf.getForm().getTextField("Remark").getText()).toBe("REVIEW ONLY");
  expect(screen.getByText("C-0")).toBeVisible();
});

it("stops issuance when the policy was cancelled after review with unchanged dates and number", async () => {
  const policy = { id: "p", accountId: "a1", policyNumber: "POL-1", lines: ["General Liability"],
    issuingCompanyName: "Example", status: "ACTIVE", effectiveDate: "2026-07-01", expirationDate: "2027-07-01" };
  api.models.Policy.list.mockResolvedValue({ data: [policy] });
  api.models.Policy.get.mockResolvedValue({ data: policy });
  await form();
  await review();
  api.models.Policy.get.mockResolvedValue({ data: { ...policy, status: "CANCELLED" } });
  await userEvent.click(screen.getByRole("button", { name: "Issue reviewed certificate" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("cancelled");
  expect(screen.queryByRole("button", { name: "Issue reviewed certificate" })).not.toBeInTheDocument();
  expect(api.mutations.reserveCertificateNumber).not.toHaveBeenCalled();
  expect(api.models.Certificate.create).not.toHaveBeenCalled();
  expect(api.upload).not.toHaveBeenCalled();
});

it("invalidates review if the underlying policy changed and blocks placeholder numbers", async () => {
  await form();
  await review();
  api.models.Policy.get.mockResolvedValue({ data:
    { id: "p", accountId: "a1", issuingCompanyName: "Example", policyNumber: "POL-2", lines: ["General Liability"] }
  });
  await userEvent.click(screen.getByRole("button", { name: "Issue reviewed certificate" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("policy details");
  expect(api.models.Certificate.create).not.toHaveBeenCalled();
  api.models.Policy.get.mockResolvedValue({ data: { id: "p", accountId: "a1", policyNumber: "bound-123" } });
  await userEvent.click(screen.getByRole("button", { name: "Review signed PDF" }));
  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("final policy number"));
  expect(api.mutations.reserveCertificateNumber).not.toHaveBeenCalled();
});

it("keeps a handoff placeholder unavailable while other policies stay selectable", async () => {
  api.models.Policy.list.mockResolvedValue({ data: [
    { id: "bound-123", accountId: "a1", policyNumber: " Policy  number   pending ", lines: ["Crime"] },
    { id: "bound-456", accountId: "a1", policyNumber: "GL-204", lines: ["General Liability"] },
    { id: "cancelled", accountId: "a1", policyNumber: "GL-205", status: "CANCELLED", lines: ["General Liability"] },
  ] });
  render(<CertificatesTab account={account} profile={profile} />);
  await userEvent.click(await screen.findByRole("button", { name: /New certificate/ }));
  expect(await screen.findByRole("checkbox", { name: /Number pending.*Crime/ })).toBeDisabled();
  expect(screen.getByRole("checkbox", { name: /GL-204/ })).toBeEnabled();
  expect(screen.getByRole("checkbox", { name: /GL-205/ })).toBeDisabled();
  expect(api.mutations.reserveCertificateNumber).not.toHaveBeenCalled();
});

it("keeps other issuers' unfinished rows and leads read-only", async () => {
  api.models.Certificate.list.mockResolvedValue({ data: [{ ...cert, issuedByUserId: "other" }] });
  const view = render(<CertificatesTab account={account} profile={profile} />);
  await screen.findByText("C-1");
  expect(screen.queryByRole("button", { name: "Resume" })).toBeNull();
  view.rerender(<CertificatesTab account={{ ...account, stage: "LEAD" }} profile={profile} />);
  expect(screen.queryByRole("button", { name: "+ New certificate" })).toBeNull();
});

it('finishes a legacy holder-only reservation with one locked policy choice, without reserving again', async () => {
  const legacy = {...cert, issuedByUserId:null, policyIds:[]};
  api.models.Certificate.list.mockResolvedValue({data:[legacy]});
  api.models.Certificate.get.mockResolvedValue({data:legacy});
  api.models.Certificate.update.mockResolvedValueOnce({data:cert});
  render(<CertificatesTab account={account} profile={profile}/>);
  await userEvent.click(await screen.findByRole("button", {name:"Resume"}));
  expect(await screen.findByRole("textbox",{name:/Certificate holder/})).toBeDisabled();
  expect(screen.getByRole("button",{name:"Review signed PDF"})).toBeDisabled();
  await userEvent.click(screen.getByRole("checkbox",{name:/POL-1/}));
  await review();
  await userEvent.click(screen.getByRole("button",{name:"Issue reviewed certificate"}));
  await screen.findByRole("button",{name:"Preview"});
  expect(api.models.Certificate.update.mock.calls[0][0]).toMatchObject({id:cert.id,policyIds:["p"],issuedByUserId:"u1"});
  expect(api.mutations.reserveCertificateNumber).not.toHaveBeenCalled();
  expect(api.models.Certificate.create).not.toHaveBeenCalled();
});

it("reads only selected records and their issuing carriers during preview and final review",async()=>{
  await form();
  api.models.Policy.get.mockResolvedValue({data:{id:"p",accountId:"a1",policyNumber:"POL-1",lines:["General Liability"],carrierId:"insurer"}});
  api.models.Carrier.get.mockResolvedValue({data:{id:"insurer",name:"Example"}});
  await review();
  expect(api.models.Policy.get.mock.calls[0][0]).toEqual({id:"p"});
  expect(api.models.Carrier.get.mock.calls[0][0]).toEqual({id:"insurer"});
  expect(api.models.Policy.list).toHaveBeenCalledTimes(1);
  expect(api.models.Carrier.list).toHaveBeenCalledTimes(1);
  await userEvent.click(screen.getByRole("button",{name:"Issue reviewed certificate"}));
  await screen.findByRole("button",{name:"Preview"});
  expect(api.models.Policy.get).toHaveBeenCalledTimes(2);
  expect(api.models.Carrier.get).toHaveBeenCalledTimes(2);
  expect(api.models.Policy.list).toHaveBeenCalledTimes(1);
  expect(api.models.Carrier.list).toHaveBeenCalledTimes(1);
});

it("invalidates the review and refreshes the picker when a policy changes accounts", async () => {
  await form();
  await review();
  api.models.Policy.get.mockResolvedValue({data:{id:"p",accountId:"other",policyNumber:"POL-1"}});
  await userEvent.click(screen.getByRole("button",{name:"Issue reviewed certificate"}));
  expect(await screen.findByRole("alert")).toHaveTextContent("no longer available");
  expect(api.models.Policy.get).toHaveBeenCalledTimes(2);
  expect(api.models.Policy.list).toHaveBeenCalledTimes(2);
  expect(api.models.Carrier.get).not.toHaveBeenCalled();
  expect(api.mutations.reserveCertificateNumber).not.toHaveBeenCalled();
});
