import { useEffect, useId, useRef, useState, type PointerEvent } from "react";
import { ACCOUNT_LIST_FIELDS } from "../../../shared/accountListFields";
import { Button } from "./ui/Button";

type Drag = {
  key: string;
  pointerId: number;
  startX: number;
  startY: number;
  x: number;
  y: number;
  active: boolean;
  valid: boolean;
  before: string | null;
};
/** Pointer sorting also supports touch; arrow keys provide the same ordering without dragging. */
export default function AccountColumnOrder({
  columns,
  onChange,
}: {
  columns: string[];
  onChange: (columns: string[]) => void;
}) {
  const list = useRef<HTMLOListElement>(null),
    drag = useRef<Drag | null>(null),
    frame = useRef(0);
  const [preview, setPreview] = useState<{
    key: string;
    before: string | null;
  } | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const helpId = useId();
  useEffect(
    () => () => {
      cancelAnimationFrame(frame.current);
      drag.current = null;
    },
    [],
  );
  function cancel() {
    cancelAnimationFrame(frame.current);
    drag.current = null;
    setPreview(null);
  }
  function locate() {
    const current = drag.current,
      element = list.current;
    if (!current || !element || !current.active) return;
    const rect = element.getBoundingClientRect();
    current.valid =
      current.x >= rect.left &&
      current.x <= rect.right &&
      current.y >= rect.top &&
      current.y <= rect.bottom;
    if (!current.valid) {
      setPreview(null);
      return;
    }
    const rows = Array.from(
      element.querySelectorAll<HTMLElement>("[data-column]"),
    );
    current.before =
      rows.find((row) => {
        if (row.dataset.column === "name" || row.dataset.column === current.key)
          return false;
        const bounds = row.getBoundingClientRect();
        return current.y < bounds.top + bounds.height / 2;
      })?.dataset.column ?? null;
    const before = current.before;
    setPreview((previous) =>
      previous?.key === current.key && previous.before === before
        ? previous
        : { key: current.key, before },
    );
  }
  function autoScroll() {
    const current = drag.current,
      element = list.current;
    if (!current || !element) return;
    if (current.active) {
      const bounds = element.getBoundingClientRect();
      if (
        current.x >= bounds.left &&
        current.x <= bounds.right &&
        current.y >= bounds.top &&
        current.y <= bounds.bottom
      ) {
        const distance =
          current.y < bounds.top + 36
            ? -8
            : current.y > bounds.bottom - 36
              ? 8
              : 0;
        if (distance) {
          element.scrollTop += distance;
          locate();
        }
      }
    }
    frame.current = requestAnimationFrame(autoScroll);
  }
  function start(event: PointerEvent<HTMLButtonElement>, key: string) {
    if (event.button !== 0 || !event.isPrimary || drag.current) return;
    event.currentTarget.focus();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      key,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      x: event.clientX,
      y: event.clientY,
      active: false,
      valid: false,
      before: null,
    };
    frame.current = requestAnimationFrame(autoScroll);
  }
  function move(event: PointerEvent<HTMLOListElement>) {
    const current = drag.current;
    if (!current || event.pointerId !== current.pointerId) return;
    current.x = event.clientX;
    current.y = event.clientY;
    if (
      !current.active &&
      Math.hypot(current.x - current.startX, current.y - current.startY) < 4
    )
      return;
    current.active = true;
    locate();
  }
  function finish(event: PointerEvent<HTMLOListElement>) {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    if (current.active) {
      current.x = event.clientX;
      current.y = event.clientY;
      locate();
      if (current.valid) {
        const next = columns.filter((key) => key !== current.key);
        const index = current.before
          ? next.indexOf(current.before)
          : next.length;
        next.splice(Math.max(1, index), 0, current.key);
        onChange(next);
        setAnnouncement(
          `${ACCOUNT_LIST_FIELDS[current.key].label} moved to position ${next.indexOf(current.key) + 1} of ${next.length}.`,
        );
      } else setAnnouncement("Move canceled. Column order unchanged.");
    }
    cancel();
  }
  function keyboardMove(key: string, target: number) {
    const next = columns.filter((value) => value !== key);
    next.splice(Math.max(1, Math.min(target, next.length)), 0, key);
    onChange(next);
    setAnnouncement(
      `${ACCOUNT_LIST_FIELDS[key].label} moved to position ${next.indexOf(key) + 1} of ${next.length}.`,
    );
  }
  return (
    <>
      <p className="account-column-help" id={helpId}>
        Drag the grip to reorder. With a grip focused, use ↑ or ↓. Name stays
        first.
      </p>
      <ol
        ref={list}
        className="account-selected-columns"
        aria-label="Selected columns"
        onPointerMove={move}
        onPointerUp={finish}
        onPointerCancel={cancel}
        onLostPointerCapture={cancel}
        onKeyDown={(event) => {
          if (event.key === "Escape" && drag.current) {
            event.preventDefault();
            event.stopPropagation();
            cancel();
            setAnnouncement("Move canceled. Column order unchanged.");
          }
        }}
      >
        {columns.map((key, index) => (
          <li
            key={key}
            data-column={key}
            className={[
              preview?.key === key ? "is-dragging" : "",
              preview && preview.before === key ? "drop-before" : "",
              preview && preview.before === null && index === columns.length - 1
                ? "drop-after"
                : "",
            ]
              .filter(Boolean)
              .join(" ")}
          >
            {key === "name" ? (
              <>
                <span>{ACCOUNT_LIST_FIELDS[key].label}</span>
                <small>Always first</small>
              </>
            ) : (
              <>
                <Button
                  variant="ghost"
                  controlSize="compact"
                  iconOnly
                  className="account-column-grip"
                  aria-label={`Reorder ${ACCOUNT_LIST_FIELDS[key].label}`}
                  aria-describedby={helpId}
                  title="Drag to reorder, or use arrow keys"
                  onPointerDown={(event) => start(event, key)}
                  onKeyDown={(event) => {
                    if (
                      drag.current ||
                      !["ArrowUp", "ArrowDown", "Home", "End"].includes(
                        event.key,
                      )
                    )
                      return;
                    event.preventDefault();
                    event.stopPropagation();
                    keyboardMove(
                      key,
                      event.key === "Home"
                        ? 1
                        : event.key === "End"
                          ? columns.length - 1
                          : index + (event.key === "ArrowUp" ? -1 : 1),
                    );
                    const handle = event.currentTarget;
                    requestAnimationFrame(() =>
                      handle.scrollIntoView?.({
                        block: "nearest",
                        inline: "nearest",
                      }),
                    );
                  }}
                >
                  <svg
                    aria-hidden="true"
                    width="16"
                    height="20"
                    viewBox="0 0 16 20"
                    fill="currentColor"
                  >
                    {[5, 10, 15].flatMap((y) =>
                      [5, 11].map((x) => (
                        <circle key={`${x}-${y}`} cx={x} cy={y} r="1.4" />
                      )),
                    )}
                  </svg>
                </Button>
                <span className="account-column-label">
                  {ACCOUNT_LIST_FIELDS[key].label}
                </span>
                <Button
                  variant="ghost"
                  controlSize="compact"
                  iconOnly
                  aria-label={`Remove ${ACCOUNT_LIST_FIELDS[key].label} column`}
                  disabled={!!preview}
                  onClick={() =>
                    onChange(columns.filter((value) => value !== key))
                  }
                >
                  ×
                </Button>
              </>
            )}
          </li>
        ))}
      </ol>
      <span
        className="account-column-announcement"
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        {announcement}
      </span>
    </>
  );
}
