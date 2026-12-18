import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import QuoteApp from "../../../web/src/components/QuoteApp";
import { getFlow } from "../../../web/src/components/quote/schema";
import { clearState, loadState, saveState } from "../../../web/src/components/quote/session";

beforeEach(() => {
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
});

afterEach(() => {
  clearState();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function resume(role: string, step: string, propertyKind = "") {
  saveState({
    role, stepIndex: getFlow(role).indexOf(step), inputVal: "", multiVal: [],
    data: { role, associationName: "Maple Ridge", unitCount: "12", city: "Boston", propertyKind },
  });
  render(<QuoteApp />);
}

it.each(["board", "manager"])("requires a property type for %s, even when resuming an older draft", role => {
  resume(role, "contact");
  const select = screen.getByRole("combobox", { name: "Property type" });
  expect(select).toBeRequired();
  expect(select).toHaveValue("");
  expect(screen.getByLabelText("Association name")).toHaveValue("Maple Ridge");
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  expect(select).toHaveAccessibleDescription("Please choose an option.");
  fireEvent.change(select, { target: { value: "condominium" } });
  fireEvent.keyDown(screen.getByLabelText("Association name"), { key: "Enter" });
  expect(screen.getByLabelText("City or town")).toHaveValue("Boston");
  expect(loadState()?.data.propertyKind).toBe("condominium");
});

it.each(["condominium", "other", "unknown"])("keeps a saved %s choice", propertyKind => {
  resume("manager", "contact", propertyKind);
  expect(screen.getByLabelText("Email")).toBeInTheDocument();
});

it("does not ask individual unit owners for an association property type", () => {
  resume("owner", "where");
  expect(screen.getByLabelText("City or town")).toHaveValue("Boston");
  expect(screen.queryByLabelText(/Property type/)).toBeNull();
});

it("cannot skip the property question by clicking a role twice", () => {
  vi.useFakeTimers();
  render(<QuoteApp />);
  fireEvent.click(screen.getByRole("button", { name: "Get Started" }));
  const board = screen.getByRole("button", { name: /Board member or trustee/ });
  fireEvent.click(board);
  fireEvent.click(board);
  act(() => { vi.advanceTimersByTime(300); });
  expect(screen.getByLabelText("Property type")).toBeRequired();
});
