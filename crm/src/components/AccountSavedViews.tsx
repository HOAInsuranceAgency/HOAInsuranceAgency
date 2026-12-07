import AccountListCustomize from "./AccountListCustomize";
import {
  normalizeAccountView,
  parseSavedAccountViews,
} from "../../../shared/accountViews";
import "./AccountSavedViews.css";
import { readNamedAccountViews } from "../lib/namedAccountViews";
import { useRef, useState } from "react";
import {
  type AccountListView,
  type AccountListStage,
  type SavedAccountView,
} from "../../../shared/accountViews";
import { communicationRequest } from "../lib/communications";
import { useAsyncResource } from "../lib/useAsyncResource";
import { useLiveUpdateBlock } from "../lib/useLiveUpdates";
import { Button } from "./ui/Button";
import { Input } from "./ui/Input";
import { Select } from "./ui/Select";

export default function AccountSavedViews({
  current,
  stage,
  admin,
  onApply,
  onReset,
  legacyKey,
}: {
  current: AccountListView;
  stage: AccountListStage;
  admin: boolean;
  onApply: (view: AccountListView) => void;
  onReset: () => void;
  legacyKey?: string | null;
}) {
  const resource = useAsyncResource(
    () => communicationRequest("accountViews", { stage }),
    [stage],
    {
      initialData: null,
      errorMessage: "Could not load your saved views.",
      live: true,
      clearDataOnError: () => true,
    },
  );
  const [selected, setSelected] = useState(""),
    [naming, setNaming] = useState<"new" | "rename" | "">(""),
    [name, setName] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [legacy, setLegacy] = useState(
    () => readNamedAccountViews(legacyKey ?? null, stage, admin).views,
  );
  const lock = useRef(false);
  useLiveUpdateBlock(busy || !!naming);
  const views = resource.data?.views ?? [],
    selectedView = views.find((view) => view.id === selected);
  async function save(next: SavedAccountView[], selectId?: string) {
    if (lock.current || !resource.data) return false;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      next = parseSavedAccountViews(next, stage, admin);
      const result = await communicationRequest(
        "saveAccountViews",
        { stage, version: resource.data.version, views: next },
        true,
      );
      resource.setData(result);
      setNaming("");
      if (selectId) setSelected(selectId);
      else if (selected && !next.some((view) => view.id === selected))
        setSelected("");
      return true;
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Could not save your view.",
      );
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <section
      className="workflow-surface account-saved-views"
      aria-label="Saved account views"
    >
      <div className="toolbar">
        <label className="field">
          Saved view
          <Select
            value={selectedView?.id ?? ""}
            disabled={busy || !resource.data}
            onChange={(event) => {
              const view = views.find((v) => v.id === event.target.value);
              setSelected(event.target.value);
              if (view) onApply(view.view);
            }}
          >
            <option value="">Current view</option>
            {views.map((view) => (
              <option value={view.id} key={view.id}>
                {view.name}
              </option>
            ))}
          </Select>
        </label>
        <Button
          variant="secondary"
          disabled={busy || !resource.data || views.length >= 20}
          onClick={() => {
            setName("");
            setNaming("new");
          }}
        >
          Save current view
        </Button>
        {selectedView && (
          <>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() =>
                void save(
                  views.map((view) =>
                    view.id === selected ? { ...view, view: current } : view,
                  ),
                )
              }
            >
              Update saved view
            </Button>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => {
                setName(selectedView.name);
                setNaming("rename");
              }}
            >
              Rename view
            </Button>
            <Button
              variant="link"
              disabled={busy}
              onClick={() =>
                void save(views.filter((view) => view.id !== selected))
              }
            >
              Delete view
            </Button>
          </>
        )}

        {legacy.length > 0 && (
          <Button
            variant="secondary"
            disabled={busy || !resource.data}
            onClick={() => {
              void save([
                ...views,
                ...legacy.filter(
                  (old) => !views.some((view) => view.id === old.id),
                ),
              ]).then((saved) => {
                if (saved) setLegacy([]);
              });
            }}
          >
            Import browser views ({legacy.length})
          </Button>
        )}
        <Button
          variant="link"
          onClick={() => {
            setSelected("");
            setNaming("");
            onReset();
          }}
        >
          Reset view
        </Button>
      </div>
      {naming && (
        <form
          className="toolbar"
          onSubmit={(event) => {
            event.preventDefault();
            const id = crypto.randomUUID();
            const rename = naming === "rename" && !!selectedView;
            const next = rename
              ? views.map((view) =>
                  view.id === selected ? { ...view, name } : view,
                )
              : [...views, { id, name, view: current }];
            void save(next, rename ? selected : id);
          }}
        >
          <label className="field">
            View name
            <Input
              value={name}
              maxLength={80}
              onChange={(event) => setName(event.target.value)}
              autoFocus
              required
            />
          </label>
          <Button type="submit" disabled={busy}>
            Save view
          </Button>
          <Button variant="link" onClick={() => setNaming("")}>
            Cancel naming
          </Button>
        </form>
      )}
      <div className="account-view-caption">
        <span className="muted small">
          Private to you · Saved across devices for this role
        </span>
        {selectedView &&
          JSON.stringify(
            normalizeAccountView(selectedView.view, stage, admin),
          ) !== JSON.stringify(normalizeAccountView(current, stage, admin)) && (
            <span className="account-view-unsaved">Unsaved view changes</span>
          )}
      </div>
      <AccountListCustomize
        current={current}
        stage={stage}
        admin={admin}
        onApply={onApply}
      />
      {(error || resource.error) && (
        <p role="alert">
          {error || resource.error}{" "}
          <Button variant="link" onClick={() => void resource.refetch()}>
            Refresh saved views
          </Button>
        </p>
      )}
    </section>
  );
}
