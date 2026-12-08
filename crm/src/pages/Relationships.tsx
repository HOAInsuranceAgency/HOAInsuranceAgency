import "../components/RecordWorkspace.css";
import { relationshipPath } from "../../../shared/crmRoutes";
import { LiveStatus } from "../components/LiveStatus";
import { Button } from "../components/ui/Button";
import { Input } from "../components/ui/Input";
import { Select } from "../components/ui/Select";
import { Table } from "../components/ui/Table";
import LegacyManagerReview from "../components/LegacyManagerReview";
import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { searchParties } from "../lib/relationships";
import { usePagedList } from "../lib/usePagedList";
import PartyForm from "../components/PartyForm";
import "./Relationships.css";
export default function Relationships() {
  const [params, setParams] = useSearchParams();
  const query = params.get("q") ?? "";
  function setQuery(value: string) {
    setParams(
      (old) => {
        const next = new URLSearchParams(old);
        if (value) next.set("q", value);
        else next.delete("q");
        return next;
      },
      { replace: true },
    );
  }
  const [kind, setKind] = useState(""),
    [archived, setArchived] = useState(false),
    [adding, setAdding] = useState(false);
  const navigate = useNavigate();
  const [reviewing, setReviewing] = useState(false);
  const resource = usePagedList(
    (token) => searchParties(query, { kind, archived }, token),
    [query, kind, archived],
  );
  const items = [...resource.items].sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  return (
    <div className="relationships-page">
      <div className="relationship-directory-head">
        <div className="relationship-heading">
          <div>
            <p className="crm-eyebrow">People & organizations</p>
            <h1>Relationships</h1>
            <p className="muted">
              People and organizations you work with, whether or not they have
              insurance with us.
            </p>
          </div>
          <Button variant="primary" onClick={() => setAdding(true)}>
            + New relationship
          </Button>
        </div>
        <div className="toolbar relationship-toolbar">
          <label className="field">
            Find a relationship
            <Input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Name, email, phone or category"
            />
          </label>
          <label className="field">
            Type
            <Select value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="">All</option>
              <option value="ORGANIZATION">Organizations</option>
              <option value="PERSON">People</option>
            </Select>
          </label>
          <label>
            <Input
              type="checkbox"
              checked={archived}
              onChange={(e) => setArchived(e.target.checked)}
            />{" "}
            Include archived
          </label>
        </div>
      </div>
      <LiveStatus resource={resource} />
      <section
        className="card relationship-directory"
        aria-label="Relationship directory"
      >
        <div className="relationship-results-head">
          <div>
            <h2>Relationship directory</h2>
            <p className="muted small">
              Open a profile to review contacts, linked accounts and
              relationship history.
            </p>
          </div>
          {(query || kind || archived) && (
            <Button
              variant="link"
              onClick={() => {
                setQuery("");
                setKind("");
                setArchived(false);
              }}
            >
              Clear filters
            </Button>
          )}
        </div>
        {!resource.loading && !resource.error && (
          <p className="muted small relationship-result-count">
            {resource.refreshError ? "Last loaded results" : "Showing"} ·{" "}
            {items.length}{" "}
            {items.length === 1 ? "relationship" : "relationships"}
            {resource.nextToken ? " loaded · More available" : ""}
          </p>
        )}
        {resource.error ? (
          <p role="alert" className="error-text">
            {resource.error}{" "}
            <Button variant="secondary" onClick={() => void resource.more()}>
              Retry relationships
            </Button>
          </p>
        ) : resource.loading ? (
          <p>Loading relationships…</p>
        ) : !items.length ? (
          <p>
            {resource.nextToken
              ? "More profiles remain to search."
              : query || kind || archived
                ? "No relationships match these filters. Adjust your search or clear filters."
                : "No relationships found. Add a company or person to get started."}
          </p>
        ) : (
          <div className="table-wrap">
            <Table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Type / category</th>
                  <th>Email</th>
                  <th>Phone</th>
                </tr>
              </thead>
              <tbody>
                {items.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <Link to={relationshipPath(p.id)}>{p.name}</Link>
                      {p.archived && (
                        <span className="badge gray">Archived</span>
                      )}
                    </td>
                    <td>
                      {p.kind === "PERSON" ? "Person" : "Organization"}
                      {p.category && (
                        <div className="muted small">{p.category}</div>
                      )}
                    </td>
                    <td>{p.email || "—"}</td>
                    <td>{p.phone || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
        )}
      </section>
      {resource.nextToken && (
        <Button
          variant="secondary"
          disabled={resource.loading}
          onClick={() => void resource.more()}
        >
          Load more relationships
        </Button>
      )}
      <p>
        <Button variant="link" onClick={() => setReviewing((v) => !v)}>
          {reviewing
            ? "Hide manager review"
            : "Review existing manager contacts"}
        </Button>
      </p>
      {reviewing && <LegacyManagerReview />}
      {adding && (
        <PartyForm
          onClose={() => setAdding(false)}
          onSaved={(p) => navigate(relationshipPath(p.id))}
        />
      )}
    </div>
  );
}
