import { useRowInteraction, type InteractionChange } from "../lib/useRefreshOnReturn";
import { useRef, useState, type ReactNode } from "react";
import { ACCOUNT_LIST_FIELDS } from "../../../shared/accountListFields";
import { US_STATE_NAMES } from "../../../shared/usStates";
import { validCalendarDate } from "../../../shared/renewalPolicy";
import { client } from "../lib/client";
import { assertGraphqlErrors } from "../lib/apiResponse";
import { communicationRequest } from "../lib/communications";
import { validateAccountFields } from "../lib/accountValidation";
import { useLiveUpdateBlock } from "../lib/useLiveUpdates";
import { useDuplicates } from "../features/duplicates/integration";
import LeadProgressSelect from "./LeadProgressSelect";
import { Button } from "./ui/Button";
import { Input } from "./ui/Input";
import { Select } from "./ui/Select";
export default function AccountInlineField({
  accountId,
  accountName,
  fieldKey,
  children,
  onSaved,
  onInteractionChange,
}: {
  accountId: string;
  accountName: string;
  fieldKey: string;
  children: ReactNode;
  onSaved: () => Promise<void>;
  onInteractionChange?: InteractionChange;
}) {
  const duplicates = useDuplicates();
  const field = ACCOUNT_LIST_FIELDS[fieldKey],
    source = fieldKey === "renewal" ? "currentPolicyExpiration" : field.source;
  const [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false),
    [ready, setReady] = useState(false),
    [value, setValue] = useState(""),
    [error, setError] = useState("");
  const original = useRef<unknown>(),
    lock = useRef(false);
  useLiveUpdateBlock(open || busy);
  useRowInteraction(`inline:${accountId}:${fieldKey}`, open || busy, onInteractionChange);
  async function edit() {
    if (lock.current) return;
    lock.current = true;
    setOpen(true);
    setBusy(true);
    setReady(false);
    setError("");
    try {
      const access = await communicationRequest("accountPermissions", {
        accountId,
      });
      if (!access.edit)
        throw new Error("You have read-only access to this account.");
      if (source) {
        const result = await client.models.Account.get({ id: accountId });
        assertGraphqlErrors(result);
        if (!result.data) throw new Error("Account unavailable.");
        const stored = (result.data as unknown as Record<string, unknown>)[
          source
        ];
        original.current = stored;
        setValue(stored == null ? "" : String(stored));
      }
      setReady(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not open this field.");
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  async function save() {
    if (lock.current || !source || !ready) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const text = value.trim();
      let next: string | number | null = text || null;
      if (fieldKey === "name" && !text)
        throw new Error("Enter the account name.");
      if (text.length > 4000) throw new Error("Use 4,000 characters or fewer.");
      if (field.kind === "number" || field.kind === "money") {
        if (
          text &&
          (!/^\d+(?:\.\d+)?$/.test(text) || !Number.isFinite(Number(text)))
        )
          throw new Error("Enter a nonnegative number.");
        next = text ? Number(text) : null;
      }
      const problems = validateAccountFields({ [source]: text });
      if (problems.length) throw new Error(problems.join(" "));
      if (fieldKey === "state" && text && !US_STATE_NAMES[text])
        throw new Error("Choose a state.");
      if (fieldKey === "renewal" && text && !validCalendarDate(text))
        throw new Error("Choose a valid renewal date.");
      const access = await communicationRequest("accountPermissions", {
        accountId,
      });
      if (!access.edit) throw new Error("Your editing access has changed.");
      const latest = await client.models.Account.get({ id: accountId });
      assertGraphqlErrors(latest);
      if (!latest.data) throw new Error("Account unavailable.");
      if (
        (latest.data as unknown as Record<string, unknown>)[source] !==
        original.current
      )
        throw new Error(
          "This field changed while you were editing. Cancel and reopen it to review the latest value.",
        );
      const changes = {
        id: accountId,
        ...duplicates?.version(latest.data),
        [source]: next,
      };
      const result = duplicates?.update ? await duplicates.update(changes) : await client.models.Account.update(changes);
      assertGraphqlErrors(result);
      if (!result.data)
        throw new Error(
          "The saved field could not be confirmed. Refresh before retrying.",
        );
      setOpen(false);
      await onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save this field.");
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  return (
    <div
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      {!open ? (
        <div className="account-inline-trigger">
          <div className="account-cell-value">{children}</div>
          <Button
            variant="ghost"
            controlSize="compact"
            iconOnly
            aria-label={`Edit ${field.label} for ${accountName}`}
            title={`Edit ${field.label}`}
            onClick={() => void edit()}
          >
            <svg
              aria-hidden="true"
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
            >
              <path d="m15 5 4 4M4 20l4-1L20 7a2.8 2.8 0 0 0-4-4L4 15z" />
            </svg>
          </Button>
        </div>
      ) : (
        <div
          className="account-inline-editor"
          aria-label={`Edit ${field.label}`}
        >
          {busy && !ready && <p>Checking access…</p>}
          {ready &&
            (fieldKey === "status" ? (
              <LeadProgressSelect accountId={accountId} />
            ) : (
              <label className="field">
                {field.label}
                {fieldKey === "state" ? (
                  <Select
                    value={value}
                    disabled={busy}
                    onChange={(e) => setValue(e.target.value)}
                  >
                    <option value="">Not recorded</option>
                    {Object.entries(US_STATE_NAMES).map(([code, name]) => (
                      <option key={code} value={code}>
                        {name}
                      </option>
                    ))}
                  </Select>
                ) : (
                  <Input
                    autoFocus
                    disabled={busy}
                    value={value}
                    type={
                      fieldKey === "renewal"
                        ? "date"
                        : field.kind === "money" || field.kind === "number"
                          ? "number"
                          : "text"
                    }
                    maxLength={4000}
                    onChange={(e) => setValue(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void save();
                      }
                      if (e.key === "Escape" && !busy) setOpen(false);
                    }}
                  />
                )}
              </label>
            ))}
          {error && (
            <p role="alert" className="error-text">
              {error}
            </p>
          )}
          <div className="toolbar">
            {ready && fieldKey !== "status" && (
              <Button
                variant="primary"
                controlSize="compact"
                disabled={busy}
                onClick={() => void save()}
              >
                Save
              </Button>
            )}
            <Button
              controlSize="compact"
              disabled={busy}
              onClick={() => {
                setOpen(false);
                if (fieldKey === "status") void onSaved();
              }}
            >
              {fieldKey === "status" ? "Done" : "Cancel"}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
