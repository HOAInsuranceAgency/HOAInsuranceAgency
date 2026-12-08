import { Profiler } from "react";
import { invalidateLiveUpdates } from "../test/liveUpdates";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import type { Account } from "../lib/client";
const h = vi.hoisted(() => ({ list: vi.fn(), estimates: vi.fn(), settings: vi.fn(), start: vi.fn(), resolve: vi.fn() }));
vi.mock("../lib/client", () => ({ client: { models: { HoneycombSubmission: { listHoneycombSubmissionByAccountId: h.list }, HoneycombEstimate: { listHoneycombEstimateByAccountId: h.estimates } }, queries: { honeycombSubmissionSettings: h.settings }, mutations: { startHoneycombSubmission: h.start, resolveHoneycombSubmission: h.resolve } }, friendlyError: (e: Error) => e.message }));
import SubmissionsPanel, { initialDetails } from "./SubmissionsPanel";
import { businessDate } from "../../amplify/functions/honeycomb/submission-contract";
const account = { id: "account", name: "Example Association", type: "ASSOCIATION", stage: "LEAD", address: "9 Changed St", city: "Chicago", state: "IL", zip: "60601", unitCount: 12, totalInsuredValue: 9000000, currentPolicyExpiration: businessDate() } as Account;
const estimate = { id: "estimate", accountId: "account", status: "READY", price: 1234, estimationId: "carrier-id", createdAt: "2026-09-23T12:00:00Z", input: JSON.stringify({ address: "1 Original St, Chicago, IL", submissionData: { buildingType: "condominium", grossSQFeet: 15000, replacementValue: 2500000, numUnits: 12 } }), result: '{"isOkToSubmit":true}' };
const job = { id: "job", accountId: "account", effectiveDate: businessDate(), status: "PENDING", attempt: 1, input: JSON.stringify({ address: "Address", submissionData: { effectiveDate: businessDate(), nameInsured: "Example Association" } }), requestedAt: new Date().toISOString(), createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
beforeEach(() => {
  vi.clearAllMocks(); h.list.mockResolvedValue({ data: [] }); h.estimates.mockResolvedValue({ data: [estimate] }); h.settings.mockResolvedValue({ data: { enabled: true, environment: "staging" } });
  h.start.mockImplementation(async () => { h.list.mockResolvedValue({ data: [job] }); return { data: JSON.stringify({ ok: true, id: "job", status: "PENDING" }) }; }); h.resolve.mockResolvedValue({ data: { ok: true } });
});
afterEach(() => vi.useRealTimers());
it('shows the review step for an unconfirmed submission instead of suggesting a new request', async () => {
  h.list.mockResolvedValue({ data: [{ ...job, status: 'UNKNOWN' }] });
  render(<SubmissionsPanel account={account} />);
  const summary = await screen.findByRole('region', { name: 'Submission work summary' });
  expect(within(summary).getByText('Check Honeycomb before retrying requests with an unconfirmed outcome.')).toBeVisible();
  expect(within(summary).getByText('Need review').parentElement).toHaveTextContent('1');
});
it('withholds summary counts when the history read fails', async () => {
  h.list.mockRejectedValue(new Error('History unavailable'));
  render(<SubmissionsPanel account={account} />);
  await screen.findByRole('alert');
  expect(screen.queryByRole('region', { name: 'Submission work summary' })).not.toBeInTheDocument();
  expect(screen.queryByText('No submission requests recorded yet.')).not.toBeInTheDocument();
});
it('hides the empty history message after a failed live refresh and restores it after retry', async () => {
  render(<SubmissionsPanel account={account} />);
  expect(await screen.findByText('No submission requests recorded yet.')).toBeVisible();
  expect(screen.getByRole('region', { name: 'Submission work summary' })).toBeVisible();

  h.list.mockRejectedValueOnce(new Error('Temporary history failure'));
  await invalidateLiveUpdates();
  expect(await screen.findByRole('alert')).toHaveTextContent('Temporary history failure');
  expect(screen.queryByText('No submission requests recorded yet.')).not.toBeInTheDocument();
  expect(screen.queryByRole('region', { name: 'Submission work summary' })).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Retry submissions' }));
  expect(await screen.findByText('No submission requests recorded yet.')).toBeVisible();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(screen.getByRole('region', { name: 'Submission work summary' })).toBeVisible();
  expect(h.start).not.toHaveBeenCalled();
});
it('preserves an explicit open made before the initial history effect finishes', async () => {
  h.list.mockResolvedValue({ data: [{ ...job, status: 'CREATED', submissionId: 'existing' }] });
  let opened = false;
  render(<Profiler id="initial-history" onRender={() => {
    const button = [...document.querySelectorAll('button')].find(button => button.textContent === 'New submission');
    if (button && !opened) { opened = true; button.click(); }
  }}><SubmissionsPanel account={account} /></Profiler>);
  expect(await screen.findByRole('form', { name: 'Review Honeycomb submission' })).toBeVisible();
  expect(opened).toBe(true);
  expect(screen.getByRole('checkbox')).toBeVisible();
  expect(h.start).not.toHaveBeenCalled();
});
it("uses production portal links and removes staging language for production", async () => {
  h.settings.mockResolvedValue({ data: { enabled: true, environment: "production" } });
  h.list.mockResolvedValue({ data: [{ ...job, status: "CREATED", submissionId: "live", portalUrl: "https://evil.test", submissionStatus: "incomplete" }] });
  render(<SubmissionsPanel account={account} />);
  expect(await screen.findByRole("link", { name: /Open in Honeycomb/ })).toHaveAttribute("href", "https://app.honeycombinsurance.com/quotes/live");
  fireEvent.click(screen.getByRole("button", { name: "New submission" }));
  expect(screen.getByRole("checkbox")).toHaveAccessibleName("I reviewed these details and want to create a partial submission in Honeycomb.");
  expect(screen.queryByText(/Staging · For testing/)).toBeNull();
});
it("prefills account fields while leaving replacement cost unconfirmed", () => {
  expect(initialDetails(account)).toMatchObject({ nameInsured: "Example Association", address: "9 Changed St, Chicago, IL, 60601", numUnits: 12 });
  expect(initialDetails(account).replacementValue).toBeUndefined(); expect(initialDetails(account).buildingType).toBeUndefined();
});
it("converts a website estimate with locked original inputs and explicit agent review", async () => {
  render(<SubmissionsPanel account={account} initialEstimateId="estimate" />);
  await screen.findByRole("form", { name: "Review Honeycomb submission" });
  expect(screen.getByLabelText("Full property address *")).toHaveValue("1 Original St, Chicago, IL"); expect(screen.getByLabelText("Full property address *")).toHaveAttribute("readonly");
  expect(screen.getByLabelText("Building replacement cost ($)")).toHaveValue("2,500,000"); expect(screen.getByLabelText("Total building area (sq ft)")).toHaveAttribute("readonly");
  expect(screen.getByRole("button", { name: "Create partial submission" })).toBeDisabled();
  fireEvent.click(screen.getByRole("checkbox")); fireEvent.submit(screen.getByRole("form")); fireEvent.submit(screen.getByRole("form"));
  await screen.findByText("Queued"); expect(h.start).toHaveBeenCalledTimes(1);
  const sent = h.start.mock.calls[0][0]; expect(sent).toMatchObject({ accountId: "account", sourceEstimateId: "estimate", reviewed: true }); expect(JSON.parse(sent.details)).toMatchObject({ address: "1 Original St, Chicago, IL", replacementValue: 2500000 });
});
it("pages through estimates and excludes ineligible ones", async () => {
  h.estimates.mockResolvedValueOnce({ data: [{ ...estimate, id: "declined", status: "DECLINED" }], nextToken: "page2" }).mockResolvedValue({ data: [estimate] });
  render(<SubmissionsPanel account={account} />); await screen.findByLabelText("Start from");
  expect(h.estimates).toHaveBeenCalledWith({ accountId: "account" }, { nextToken: "page2" }); expect(screen.getAllByRole("option").map(o => (o as HTMLOptionElement).value)).not.toContain("declined");
});
it("submits unlinked property details and removes review confirmation after an edit", async () => {
  render(<SubmissionsPanel account={account} />); await screen.findByLabelText("Start from");
  fireEvent.click(screen.getByRole("checkbox")); fireEvent.change(screen.getByLabelText("Legal insured name *"), { target: { value: "Revised Association" } }); expect(screen.getByRole("checkbox")).not.toBeChecked();
  fireEvent.click(screen.getByRole("checkbox")); fireEvent.submit(screen.getByRole("form")); await screen.findByText("Queued");
  expect(h.start.mock.calls[0][0].sourceEstimateId).toBeUndefined(); expect(JSON.parse(h.start.mock.calls[0][0].details).replacementValue).toBeUndefined();
});
it("closes an empty composer when canceled", async () => {
  render(<SubmissionsPanel account={account} />); await screen.findByRole("form"); fireEvent.click(screen.getByRole("button", { name: "Cancel" })); expect(screen.queryByRole("form")).toBeNull();
});
it("does not allow creation when lists fail or the integration is disabled", async () => {
  h.list.mockResolvedValue({ data: [], errors: [{ message: "denied" }] }); const view = render(<SubmissionsPanel account={account} />); await screen.findByRole("alert"); expect(screen.queryByRole("form")).toBeNull(); view.unmount();
  h.list.mockResolvedValue({ data: [] }); h.settings.mockResolvedValue({ data: { enabled: false } }); render(<SubmissionsPanel account={account} />); await screen.findByText("Honeycomb submissions are not enabled in this environment."); expect(screen.queryByRole("form")).toBeNull();
});
it("shows a timeout review path rather than an automatic retry", async () => {
  h.list.mockResolvedValue({ data: [{ ...job, status: "RUNNING", updatedAt: new Date(Date.now()-130000).toISOString() }] }); render(<SubmissionsPanel account={account} />);
  await screen.findByText("Check Honeycomb before retrying"); expect(screen.queryByRole("button", { name: "Review and retry" })).toBeNull();
  fireEvent.click(screen.getByText("Record portal review")); fireEvent.change(screen.getByLabelText("Submission ID from Honeycomb portal URL"), { target: { value: "found" } }); fireEvent.change(screen.getByLabelText("Review note"), { target: { value: "Found in portal" } });
  fireEvent.click(screen.getByRole("checkbox")); fireEvent.click(screen.getByRole("button", { name: "Save review outcome" })); await waitFor(() => expect(h.resolve).toHaveBeenCalledWith({ id: "job", outcome: "LINK_EXISTING", submissionId: "found", note: "Found in portal", reviewed: true })); expect(h.start).not.toHaveBeenCalled();
});
it("loads rejected input for explicit retry and preserves the term", async () => {
  h.list.mockResolvedValue({ data: [{ ...job, status: "REJECTED", issue: "HTTP_400" }] }); render(<SubmissionsPanel account={account} />); fireEvent.click(await screen.findByRole("button", { name: "Review and retry" }));
  expect(screen.getByLabelText("Effective date *")).toHaveAttribute("readonly"); fireEvent.click(screen.getByRole("checkbox")); fireEvent.submit(screen.getByRole("form")); await waitFor(() => expect(h.start).toHaveBeenCalledTimes(1)); expect(h.start.mock.calls[0][0].retryVersion).toBe(job.updatedAt);
});
it("polls queued submissions to a portal link and stops on unmount", async () => {
  vi.useFakeTimers(); h.list.mockResolvedValue({ data: [job] }); const view = render(<SubmissionsPanel account={account} />); await act(async () => {}); expect(screen.getByText("Queued")).toBeTruthy();
  h.list.mockResolvedValue({ data: [{ ...job, status: "CREATED", submissionId: "created", submissionStatus: "incomplete" }] }); await act(async () => { await vi.advanceTimersByTimeAsync(5000); }); expect(screen.getByRole("link", { name: /Open in Honeycomb/ })).toHaveAttribute("href", "https://staging-falcon.honeycombinsurance.com/quotes/created");
  const count = h.list.mock.calls.length; view.unmount(); await vi.advanceTimersByTimeAsync(15000); expect(h.list).toHaveBeenCalledTimes(count);
});

it("keeps edited submission details through failed refresh and blocks creation until retry succeeds", async () => {
  render(<SubmissionsPanel account={account} />);
  await screen.findByRole("form");
  fireEvent.change(screen.getByLabelText("Legal insured name *"), { target: { value: "Unsaved legal name" } });
  fireEvent.click(screen.getByRole("checkbox"));
  h.list.mockRejectedValueOnce(new Error("Temporary history failure"));
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  await screen.findByRole("alert");
  expect(screen.getByLabelText("Legal insured name *")).toHaveValue("Unsaved legal name");
  expect(screen.getByRole("button", { name: "Create partial submission" })).toBeDisabled();
  fireEvent.submit(screen.getByRole("form"));
  expect(h.start).not.toHaveBeenCalled();
  fireEvent.click(screen.getAllByRole("button", { name: "Refresh" })[0]);
  await waitFor(() => expect(screen.getByRole("button", { name: "Create partial submission" })).toBeEnabled());
  expect(screen.getByLabelText("Legal insured name *")).toHaveValue("Unsaved legal name");
});
it("resets submission drafts when the account changes", async () => {
  const view = render(<SubmissionsPanel account={account} />);
  await screen.findByRole("form");
  fireEvent.change(screen.getByLabelText("Legal insured name *"), { target: { value: "Old account draft" } });
  view.rerender(<SubmissionsPanel account={{ ...account, id: "account-2", name: "Other Association" }} />);
  await screen.findByRole("form");
  expect(screen.getByLabelText("Legal insured name *")).toHaveValue("Other Association");
});

it("clears cached submission details when a refreshed read denies access", async () => {
  render(<SubmissionsPanel account={account} />);
  await screen.findByRole("form");
  h.list.mockResolvedValue({ data: [], errors: [{ errorType: "Unauthorized", message: "Not authorized" }] });
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  await screen.findByRole("alert");
  expect(screen.queryByRole("form")).toBeNull();
  expect(screen.queryByLabelText("Legal insured name *")).toBeNull();
});
it("lets a slow status refresh finish instead of replacing it with overlapping polls", async () => {
  vi.useFakeTimers();
  h.list.mockResolvedValueOnce({ data: [job] });
  let finish!: (value: unknown) => void;
  h.list.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  render(<SubmissionsPanel account={account} />);
  await act(async () => {});
  await act(async () => { await vi.advanceTimersByTimeAsync(20000); });
  expect(h.list).toHaveBeenCalledTimes(2);
  await act(async () => finish({ data: [{ ...job, status: "CREATED", submissionId: "created", submissionStatus: "incomplete" }] }));
  expect(screen.getByRole("link", { name: /Open in Honeycomb/ })).toHaveAttribute("href", "https://staging-falcon.honeycombinsurance.com/quotes/created");
});

it("keeps the draft open when a refresh discovers another submission", async () => {
  render(<SubmissionsPanel account={account} />);
  await screen.findByRole("form");
  fireEvent.change(screen.getByLabelText("Legal insured name *"), { target: { value: "Draft being reviewed" } });
  h.list.mockResolvedValue({ data: [{ ...job, status: "CREATED", submissionId: "other" }] });
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  await screen.findByText(/A submission already exists for this effective date/);
  expect(screen.getByLabelText("Legal insured name *")).toHaveValue("Draft being reviewed");
  expect(screen.getByRole("button", { name: "Create partial submission" })).toBeDisabled();
});


it.each(['CREATED', 'EXISTING'])('flags a carrier-declined %s submission for review', async status => {
  h.list.mockResolvedValue({ data: [{ ...job, status, submissionId: 'declined', submissionStatus: ' Declined ' }] });
  render(<SubmissionsPanel account={account} />);
  const summary = await screen.findByRole('region', { name: 'Submission work summary' });
  expect(within(summary).getByText('Need review').parentElement).toHaveTextContent('1');
  expect(within(summary).getByText('Review Honeycomb’s declined response before revising the application or choosing another carrier.')).toBeVisible();
  expect(within(summary).queryByText(/Record the carrier's quote/)).not.toBeInTheDocument();
  const card = screen.getByRole('article', { name: `Submission effective ${job.effectiveDate}` });
  expect(within(card).getByText('Declined by Honeycomb')).toBeVisible();
  expect(within(card).queryByText(/Complete and review the remaining application/)).not.toBeInTheDocument();
  expect(within(card).getByText(/Review Honeycomb’s declined response/)).toBeVisible();
  expect(within(card).getByRole('link', { name: /Open in Honeycomb/ })).toHaveAttribute('href', 'https://staging-falcon.honeycombinsurance.com/quotes/declined');
  expect(h.start).not.toHaveBeenCalled();
});

it('counts each request needing review once and prioritizes unconfirmed outcomes', async () => {
  h.list.mockResolvedValue({ data: [
    { ...job, id: 'declined', status: 'CREATED', submissionStatus: 'declined' },
    { ...job, id: 'rejected', status: 'REJECTED', submissionStatus: 'declined' },
    { ...job, id: 'unknown', status: 'UNKNOWN' },
    { ...job, id: 'incomplete', status: 'CREATED', submissionStatus: 'incomplete' },
  ] });
  render(<SubmissionsPanel account={account} />);
  const summary = await screen.findByRole('region', { name: 'Submission work summary' });
  expect(within(summary).getByText('Saved requests').parentElement).toHaveTextContent('4');
  expect(within(summary).getByText('Need review').parentElement).toHaveTextContent('3');
  expect(within(summary).getByText('Check Honeycomb before retrying requests with an unconfirmed outcome.')).toBeVisible();
  expect(h.start).not.toHaveBeenCalled();
});
