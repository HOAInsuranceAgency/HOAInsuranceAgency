import { useState } from "react";
import ProposalContentChoices from "./ProposalContentChoices";
import { useLiveUpdateBlock } from "../lib/useLiveUpdates";
import type { ProposalTemplate } from "../../../shared/proposalDesign";
import { communicationRequest } from "../lib/communications";
import { useAsyncResource } from "../lib/useAsyncResource";
import { useSaveStatus, SaveStatus } from "./SaveStatus";
import { Button } from "./ui/Button";
import { Input } from "./ui/Input";
import { Textarea } from "./ui/Textarea";
export default function ProposalTemplateSettings({
  initiallyOpen = false,
}: { initiallyOpen?: boolean } = {}) {
  const resource = useAsyncResource(
    () => communicationRequest("proposalTemplate"),
    [],
    {
      initialData: null,
      errorMessage: "Could not load the proposal template.",
    },
  );
  return (
    <details
      open={initiallyOpen}
      className="card workflow-surface proposal-template-settings"
    >
      <summary>
        <strong>Proposal template</strong>
      </summary>
      <p className="muted small">
        Administrators publish required wording and permitted sections. Each
        publication retains an immutable version. Reps customize only the
        options enabled here.
      </p>
      {resource.loading && !resource.data && (
        <p className="muted small" role="status">
          Loading proposal template…
        </p>
      )}
      {resource.error && (
        <p role="alert">
          {resource.error}{" "}
          <Button onClick={() => void resource.refetch()}>
            Retry template
          </Button>
        </p>
      )}
      {resource.data && (
        <TemplateEditor
          key={resource.data.version}
          initial={resource.data}
          onSaved={resource.setData}
        />
      )}
    </details>
  );
}
function TemplateEditor({
  initial,
  onSaved,
}: {
  initial: { template: ProposalTemplate; version: number };
  onSaved: (next: { template: ProposalTemplate; version: number }) => void;
}) {
  const [template, setTemplate] = useState(initial.template),
    status = useSaveStatus({ singleFlight: true });
  useLiveUpdateBlock(
    status.busy ||
      JSON.stringify(template) !== JSON.stringify(initial.template),
  );
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void status.run(
          async () =>
            onSaved(
              await communicationRequest(
                "publishProposalTemplate",
                { version: initial.version, template },
                true,
              ),
            ),
          { errorMessage: "Could not publish template." },
        );
      }}
    >
      <fieldset disabled={status.busy} style={{ border: 0, padding: 0 }}>
        <div className="form-grid">
          <label className="field">
            Proposal title
            <Input
              value={template.title}
              maxLength={100}
              onChange={(event) =>
                setTemplate({ ...template, title: event.target.value })
              }
            />
          </label>
          <label className="proposal-section-choice">
            <Input
              type="checkbox"
              checked={template.allowPersonalMessage}
              onChange={(event) =>
                setTemplate({
                  ...template,
                  allowPersonalMessage: event.target.checked,
                })
              }
            />
            Allow a rep’s client message
          </label>
        </div>
        <label className="proposal-section-choice">
          <Input
            type="checkbox"
            checked={template.allowContactOverride === true}
            onChange={(event) =>
              setTemplate({
                ...template,
                allowContactOverride: event.target.checked,
              })
            }
          />
          Allow reps to override the proposal contact with a recorded reason
        </label>
        {(
          [
            "introduction",
            "requiredWording",
            "aboutAgency",
            "nextSteps",
          ] as const
        ).map((key, index) => (
          <label className="field" key={key}>
            {
              [
                "Introduction",
                "Required wording",
                "About the agency",
                "Next steps",
              ][index]
            }
            <Textarea
              value={template[key]}
              rows={3}
              maxLength={key === "requiredWording" ? 4000 : 1800}
              onChange={(event) =>
                setTemplate({ ...template, [key]: event.target.value })
              }
            />
          </label>
        ))}
        {(["aboutAgency", "nextSteps"] as const).map((section) => (
          <label className="proposal-section-choice" key={section}>
            <Input
              type="checkbox"
              checked={template.optionalSections.includes(section)}
              onChange={(event) =>
                setTemplate({
                  ...template,
                  optionalSections: event.target.checked
                    ? [...template.optionalSections, section]
                    : template.optionalSections.filter(
                        (value) => value !== section,
                      ),
                })
              }
            />
            Allow optional{" "}
            {section === "aboutAgency" ? "agency overview" : "next steps"}{" "}
            section
          </label>
        ))}
        <ProposalContentChoices template={template} onChange={setTemplate} />
        <Button type="submit" variant="primary">
          Publish template version {initial.version + 1}
        </Button>
        <SaveStatus {...status.status} />
      </fieldset>
    </form>
  );
}
