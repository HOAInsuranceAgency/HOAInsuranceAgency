import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { Account } from "../lib/client";
import QuotesPanel from "./QuotesPanel";

const h = vi.hoisted(() => ({ quotes: vi.fn(), update: vi.fn() }));
vi.mock("aws-amplify/data", () => ({ generateClient: () => ({ models: {
  Carrier: { list: async () => ({ data: [{ id: "c", name: "Test Underwriters" }] }) },
  Quote: { list: h.quotes, update: h.update },
  Policy: { list: async () => ({ data: [] }) },
} }) }));
vi.mock("./AccountPermissions", () => ({ useAccountPermissions: () => ({ assigned: true, edit: true }) }));
vi.mock("./SuggestedCarriers", () => ({ default: () => null }));
vi.mock("./QuotePackages", () => ({ default: () => null }));

// Direct writes of JSON text get a second JSON envelope when AppSync returns the record.
const wrapped = (value: unknown) => JSON.stringify(JSON.stringify(value));
const details = {
  quoteReference: "SAMPLE-1024", program: "Package", revisionDate: "",
  terms: { property: { otherDeductibles: "See schedule" }, directors: { limit: "$1,000,000", basis: "Claims made", retroactiveDate: "Full" } },
  endorsements: [], requirements: [],
};
const draft = {
  id: "quote", accountId: "account", carrierId: "c", status: "DRAFT",
  lines: ["Workers Comp", "D&O", "Earthquake", "Flood"], premium: 16117,
  effectiveDate: "2026-05-15", expirationDate: "2027-05-15",
  coverageDetails: wrapped(details),
};
const charges = [{ id: "fee", kind: "CARRIER_FEE", description: "Carrier fee", amountCents: 2500 }];

beforeEach(() => {
  h.quotes.mockReset().mockResolvedValue({ data: [draft] });
  h.update.mockReset().mockResolvedValue({ data: draft });
});

async function openRow() {
  render(<QuotesPanel account={{ id: "account", stage: "LEAD" } as Account} onAccountChange={vi.fn()} />);
  return screen.findByRole("button", { name: "Edit" });
}

it("opens a multi-line imported draft from the quotes table, preserves all terms and saves the edit", async () => {
  fireEvent.click(await openRow());
  const modal = within(screen.getByRole("dialog", { name: "Edit carrier quote" }));
  for (const line of draft.lines) expect(modal.getByLabelText(line)).toBeChecked();
  expect(modal.getByLabelText("Carrier quote reference")).toHaveValue(details.quoteReference);
  fireEvent.click(modal.getByRole("tab", { name: "Coverage terms" }));
  expect(modal.getByLabelText("D&O limit")).toHaveValue("$1,000,000");
  expect(modal.getByLabelText("Other deductibles and basis")).toHaveValue("See schedule");
  fireEvent.change(modal.getByLabelText("D&O limit"), { target: { value: "$2,000,000" } });
  fireEvent.click(modal.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(h.update).toHaveBeenCalledOnce());
  const update = h.update.mock.calls[0][0];
  expect(update).toMatchObject({ id: draft.id, premium: draft.premium, status: "DRAFT", lines: draft.lines });
  expect(JSON.parse(update.coverageDetails)).toEqual({
    ...details, terms: { ...details.terms, directors: { ...details.terms.directors, limit: "$2,000,000" } },
  });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.getByText("Ref SAMPLE-1024")).toBeInTheDocument();
});

it("shows imported fees and retains them when editing via the status shortcut", async () => {
  h.quotes.mockResolvedValue({ data: [{ ...draft, passThroughCharges: wrapped(charges) }] });
  await openRow();
  expect(screen.getByText(/Carrier fee:/)).toHaveTextContent("$25");
  fireEvent.change(screen.getByLabelText("Quote status"), { target: { value: "QUOTED" } });
  const modal = within(screen.getByRole("dialog", { name: "Edit carrier quote" }));
  fireEvent.click(modal.getByRole("tab", { name: "Pricing & billing" }));
  expect(modal.getByLabelText("Charge 1 description")).toHaveValue("Carrier fee");
  fireEvent.click(modal.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(h.update).not.toHaveBeenCalled();
});

it.each([{ coverageDetails: "unreadable" }, { passThroughCharges: wrapped([{ ...charges[0], amountCents: -1 }]) }])(
  "keeps the quote list usable and refuses to overwrite unreadable stored data %j", async fields => {
    h.quotes.mockResolvedValue({ data: [{ ...draft, ...fields }] });
    fireEvent.click(await openRow());
    const modal = within(screen.getByRole("dialog", { name: "Edit carrier quote" }));
    expect(modal.getByRole("alert")).toHaveTextContent("No changes were made");
    expect(modal.queryByRole("button", { name: "Save changes" })).toBeNull();
    fireEvent.click(modal.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("table", { name: "Carrier quotes" })).toBeVisible();
    expect(screen.getByLabelText("Quote status")).toBeDisabled();
    expect(h.update).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /New quote/ }));
    expect(screen.getByRole("dialog", { name: "Add carrier quote" })).toBeVisible();
  },
);
