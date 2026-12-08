import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import AccountColumnOrder from "./AccountColumnOrder";
const initial = ["name", "status", "city", "units"];
function Harness() {
  const [columns, setColumns] = useState(initial);
  return <AccountColumnOrder columns={columns} onChange={setColumns} />;
}
function order() {
  return within(screen.getByRole("list", { name: "Selected columns" }))
    .getAllByRole("listitem")
    .map((row) => row.getAttribute("data-column"));
}
beforeEach(() => {
  class TestPointerEvent extends MouseEvent {
    pointerId = 1;
    isPrimary = true;
  }
  vi.stubGlobal("PointerEvent", TestPointerEvent);
  Element.prototype.setPointerCapture = vi.fn();
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    function (this: Element) {
      const position = Array.from(this.parentElement?.children ?? []).indexOf(
        this,
      );
      return {
        x: 0,
        y: 0,
        left: 0,
        right: 300,
        width: 300,
        top: this.tagName === "LI" ? position * 40 : 0,
        bottom: this.tagName === "LI" ? (position + 1) * 40 : 160,
        height: this.tagName === "LI" ? 40 : 160,
        toJSON() {
          return {};
        },
      };
    },
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it("moves with arrow keys and keeps Name pinned at both keyboard boundaries", () => {
  render(<Harness />);
  const handle = screen.getByRole("button", { name: "Reorder Units" });
  fireEvent.keyDown(handle, { key: "Home" });
  expect(order()).toEqual(["name", "units", "status", "city"]);
  fireEvent.keyDown(handle, { key: "ArrowUp" });
  expect(order()[0]).toBe("name");
  fireEvent.keyDown(handle, { key: "End" });
  expect(order()).toEqual(initial);
  expect(
    screen.queryByRole("button", { name: "Reorder Name" }),
  ).not.toBeInTheDocument();
});
it("drops a dragged column before the indicated row without displacing Name", () => {
  render(<Harness />);
  const handle = screen.getByRole("button", { name: "Reorder Units" });
  fireEvent.pointerDown(handle, { button: 0, clientX: 20, clientY: 140 });
  fireEvent.pointerMove(handle, { clientX: 20, clientY: 10 });
  expect(
    screen.getByRole("list").querySelector('[data-column="status"]'),
  ).toHaveClass("drop-before");
  fireEvent.pointerUp(handle, { clientX: 20, clientY: 10 });
  expect(order()).toEqual(["name", "units", "status", "city"]);
  expect(screen.getByRole("status")).toHaveTextContent(
    "Units moved to position 2 of 4",
  );
});
it("supports dropping at the end and cancels outside drops and Escape", () => {
  render(<Harness />);
  const handle = screen.getByRole("button", { name: "Reorder Status" });
  fireEvent.pointerDown(handle, { button: 0, clientX: 20, clientY: 60 });
  fireEvent.pointerMove(handle, { clientX: 20, clientY: 155 });
  fireEvent.pointerUp(handle, { clientX: 20, clientY: 155 });
  expect(order()).toEqual(["name", "city", "units", "status"]);
  fireEvent.pointerDown(handle, { button: 0, clientX: 20, clientY: 140 });
  fireEvent.pointerMove(handle, { clientX: 400, clientY: 10 });
  fireEvent.pointerUp(handle, { clientX: 400, clientY: 10 });
  expect(order()).toEqual(["name", "city", "units", "status"]);
  fireEvent.pointerDown(handle, { button: 0, clientX: 20, clientY: 140 });
  fireEvent.pointerMove(handle, { clientX: 20, clientY: 10 });
  fireEvent.keyDown(handle, { key: "Escape" });
  fireEvent.pointerUp(handle, { clientX: 20, clientY: 10 });
  expect(order()).toEqual(["name", "city", "units", "status"]);
});
