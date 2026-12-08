import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Same stubbing as DocumentsPanel.test.tsx: replace generateClient rather
// than ./client, so the actor proxy stays real.
const models = vi.hoisted(() => ({
  Party: { list: vi.fn() },
  Account: { list: vi.fn() },
  Contact: { list: vi.fn() },
  Policy: { list: vi.fn() },
  Invoice: { list: vi.fn() },
  Certificate: { list: vi.fn() },
  Carrier: { list: vi.fn() },
  Document: { list: vi.fn() },
}));
vi.mock("aws-amplify/data", () => ({
  generateClient: () => ({ models, mutations: {} }),
}));
vi.mock("aws-amplify/auth", () => ({
  getCurrentUser: vi.fn(async () => ({ userId: "u1" })),
}));

import UniversalSearch from "./UniversalSearch";

const page = (data: unknown[]) => ({ data, nextToken: null });

/** Match a hit label by its full text — the query's occurrence is wrapped
 * in <mark>, so plain text queries see the label split across elements. */
const hitLabel = (text: string) => (_: string, el: Element | null) =>
  (el?.classList.contains("hit-label") ?? false) && el?.textContent === text;

function LocationSpy() {
  const loc = useLocation();
  return <div data-testid="loc">{loc.pathname + loc.search}</div>;
}

function renderBar() {
  render(
    <MemoryRouter>
      <UniversalSearch />
      <LocationSpy />
    </MemoryRouter>
  );
  return screen.getByRole("combobox");
}

beforeEach(() => {
  vi.clearAllMocks();
  models.Account.list.mockResolvedValue(
    page([
      { id: "a1", name: "Harbor Pointe COA", legalName: null, city: "Boston", state: "MA", stage: "CLIENT" },
    ])
  );
  models.Contact.list.mockResolvedValue(
    page([{ id: "ct1", accountId: "a1", name: "Dana Reyes", email: "dana@harborpointe.org" }])
  );
  models.Party.list.mockResolvedValue(page([]));
  models.Policy.list.mockResolvedValue(page([]));
  models.Invoice.list.mockResolvedValue(page([]));
  models.Certificate.list.mockResolvedValue(page([]));
  models.Carrier.list.mockResolvedValue(page([]));
  models.Document.list.mockResolvedValue(
    page([{ id: "d1", name: "harbor-budget.pdf", entityType: "ACCOUNT", entityId: "a1" }])
  );
});

describe("UniversalSearch", () => {
  it('rechecks documents when reopening the same query and ignores the closed search response', async () => {
    let resolveOld!: (value: unknown) => void;
    models.Document.list.mockReturnValueOnce(new Promise(resolve => { resolveOld = resolve; }));
    const input = renderBar();
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'harbor' } });
    await waitFor(() => expect(models.Document.list).toHaveBeenCalledTimes(1));
    fireEvent.keyDown(input, { key: 'Escape' });
    models.Document.list.mockResolvedValue(page([{ id: 'fresh', name: 'harbor-new.pdf', entityType: 'ACCOUNT', entityId: 'a1' }]));
    fireEvent.focus(input);
    expect(await screen.findByText(hitLabel('harbor-new.pdf'))).toBeInTheDocument();
    await act(async () => resolveOld(page([{ id: 'old', name: 'harbor-old.pdf', entityType: 'ACCOUNT', entityId: 'a1' }])));
    expect(screen.queryByText(hitLabel('harbor-old.pdf'))).not.toBeInTheDocument();
    expect(screen.getByText(hitLabel('harbor-new.pdf'))).toBeInTheDocument();
  });

  it('removes old document choices immediately when the query changes', async () => {
    const input = renderBar();
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'harbor' } });
    await screen.findByText(hitLabel('harbor-budget.pdf'));
    models.Document.list.mockReturnValue(new Promise(() => {}));
    fireEvent.change(input, { target: { value: 'other' } });
    expect(screen.queryByText(hitLabel('harbor-budget.pdf'))).not.toBeInTheDocument();
  });

  it("builds the index lazily on focus and answers keystrokes from it", async () => {
    const input = renderBar();
    expect(models.Account.list).not.toHaveBeenCalled();

    fireEvent.focus(input);
    expect(models.Account.list).toHaveBeenCalledTimes(1);

    fireEvent.change(input, { target: { value: "har" } });
    expect(await screen.findByText(hitLabel("Harbor Pointe COA"))).toBeTruthy();
    // The joined context line: stage plus place, from the index alone.
    expect(screen.getByText("Client · Boston, MA")).toBeTruthy();
    expect(screen.getByText(hitLabel("Dana Reyes"))).toBeTruthy();
  });

  it("fills the Documents section in after the debounce, from a narrow server query", async () => {
    const input = renderBar();
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "harbor" } });

    // The document lane is slower than the index on purpose — its section
    // header says so until the debounced query lands.
    expect(screen.getByText("searching…")).toBeTruthy();
    expect(await screen.findByText(hitLabel("harbor-budget.pdf"))).toBeTruthy();

    const call = models.Document.list.mock.calls.at(-1)?.[0];
    expect(call.filter).toEqual({
      or: [{ name: { contains: "harbor" } }, { ocrText: { contains: "harbor" } }],
    });
    // Never ocrText into the typeahead — the dropdown shows no snippet and
    // full Textract text per keystroke is the weight the old page avoided.
    expect(call.selectionSet).toEqual(["id", "name", "entityType", "entityId"]);
  });

  it("Enter opens the selected hit; the top hit is selected by default", async () => {
    const input = renderBar();
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "har" } });
    await screen.findByText(hitLabel("Harbor Pointe COA"));

    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByTestId("loc").textContent).toBe("/accounts/a1");
  });

  it("keeps shared suggestions tied to the combobox while keyboard and pointer selection agree", async () => {
    const input = renderBar();
    act(() => input.focus());
    fireEvent.change(input, { target: { value: "har" } });
    const account = (await screen.findByText(hitLabel("Harbor Pointe COA"))).closest('[role="option"]')!;
    const list = screen.getByRole("listbox");

    expect(list).toHaveClass("ui-suggestion-list");
    expect(input).toHaveAttribute("aria-controls", list.id);
    expect(account).toHaveClass("ui-suggestion-option");
    expect(account).toHaveAttribute("aria-selected", "true");
    expect(input).toHaveAttribute("aria-activedescendant", account.id);

    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(account).toHaveAttribute("aria-selected", "false");
    fireEvent.mouseEnter(account);
    expect(account).toHaveAttribute("aria-selected", "true");
    expect(input).toHaveAttribute("aria-activedescendant", account.id);

    fireEvent.mouseDown(account, { button: 2 });
    expect(screen.getByTestId("loc").textContent).toBe("/");
    expect(document.activeElement).toBe(input);
    fireEvent.mouseDown(account, { button: 0 });
    expect(screen.getByTestId("loc").textContent).toBe("/accounts/a1");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("arrows walk every hit across sections and end on the footer, clamped", async () => {
    const input = renderBar();
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "har" } });
    await screen.findByText(hitLabel("Harbor Pointe COA"));
    await screen.findByText(hitLabel("harbor-budget.pdf"));

    // account hit → contact hit → document hit → footer, then clamp.
    for (let i = 0; i < 5; i++) fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByTestId("loc").textContent).toBe("/search?q=har");
  });

  it("with no quick matches, Enter lands on the full results page", async () => {
    const input = renderBar();
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "zzz" } });
    await screen.findByText(/See all results/);

    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByTestId("loc").textContent).toBe("/search?q=zzz");
  });

  it("one character only asks for more instead of matching everything", () => {
    const input = renderBar();
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "h" } });
    expect(screen.getByText(/two characters minimum/)).toBeTruthy();
    expect(models.Document.list).not.toHaveBeenCalled();
  });

  it("the / shortcut selects what the box holds, so typing starts a new search", async () => {
    const input = renderBar() as HTMLInputElement;
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "harbor" } });
    input.blur();

    fireEvent.keyDown(window, { key: "/" });
    expect(document.activeElement).toBe(input);
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe("harbor".length);
  });

  it.each([undefined, null, 42, {}])("ignores a keydown event with non-string key %j", (key) => {
    const input = renderBar();
    const errors: unknown[] = [];
    const onError = (event: ErrorEvent) => {
      errors.push(event.error);
      event.preventDefault();
    };
    window.addEventListener('error', onError);
    try {
      const event = new Event('keydown', { cancelable: true });
      // A generic event has no KeyboardEvent key guarantee at runtime.
      if (key !== undefined) Object.defineProperty(event, 'key', { value: key });
      window.dispatchEvent(event);
      expect(errors).toEqual([]);
      expect(event.defaultPrevented).toBe(false);
      expect(document.activeElement).not.toBe(input);
      expect(models.Account.list).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('error', onError);
    }
  });

  it.each([
    { key: 'k', metaKey: true },
    { key: 'K', metaKey: true },
    { key: 'k', ctrlKey: true },
    { key: 'K', ctrlKey: true },
  ])("keeps the search shortcut for %j", (shortcut) => {
    const input = renderBar() as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'harbor' } });
    const event = new KeyboardEvent('keydown', { ...shortcut, cancelable: true });
    fireEvent(window, event);
    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(input);
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe('harbor'.length);
  });

  it.each(['input', 'textarea', 'select', 'editable', 'dialog'])("leaves %s keyboard input alone", (kind) => {
    const input = renderBar();
    const target = document.createElement(['editable', 'dialog'].includes(kind) ? 'div' : kind);
    if (kind === 'editable') Object.defineProperty(target, 'isContentEditable', { value: true });
    if (kind === 'dialog') target.setAttribute('role', 'dialog');
    document.body.append(target);
    try {
      const event = new KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true });
      fireEvent(kind === 'dialog' ? window : target, event);
      expect(event.defaultPrevented).toBe(false);
      expect(document.activeElement).not.toBe(input);
      expect(models.Account.list).not.toHaveBeenCalled();
    } finally {
      target.remove();
    }
  });

  it("a sent /search link seeds the box — including Amplify's trailing-slash form", () => {
    render(
      <MemoryRouter initialEntries={["/search/?q=deductible"]}>
        <UniversalSearch />
      </MemoryRouter>
    );
    expect(screen.getByRole<HTMLInputElement>("combobox").value).toBe("deductible");
  });
});
