import { createWebLeadSubmission } from "../../../shared/webLead";
import { buildLead, roles, sources, validPhone } from "./intake";

const form = document.querySelector<HTMLFormElement>("#review-form")!;
const property = form.querySelector<HTMLFieldSetElement>("#property")!;
const contact = form.querySelector<HTMLFieldSetElement>("#contact")!;
const error = form.querySelector<HTMLElement>("#error")!;
const next = form.querySelector<HTMLButtonElement>("#continue")!;
const back = form.querySelector<HTMLButtonElement>("#back")!;
const send = form.querySelector<HTMLButtonElement>("#send")!;
const audience = form.dataset.audience;
if (audience !== "board" && audience !== "owner") throw new Error("Unexpected review form.");
if (audience === "board" && new URLSearchParams(location.search).get("role") === "manager") {
  form.querySelector<HTMLSelectElement>('[name="role"]')!.value = roles[1];
}
const submission = createWebLeadSubmission({
  source: sources[audience],
  url: import.meta.env.PUBLIC_CRM_API_URL,
  key: import.meta.env.PUBLIC_CRM_API_KEY,
}, window);

function showStep(second: boolean) {
  property.hidden = second;
  contact.disabled = contact.hidden = !second;
  form.dataset.step = second ? "2" : "1";
  form.querySelector("#step-label")!.textContent = "Step " + form.dataset.step + " of 2";
  error.hidden = true;
  (second ? contact : property).querySelector("legend")!.focus({preventScroll:true});
  form.scrollIntoView({ block: "start" });
}

function validate(fields: HTMLFieldSetElement) {
  for (const field of fields.querySelectorAll<HTMLInputElement | HTMLSelectElement>("input, select")) {
    const value = field.value.trim();
    let message = field.required && !value ? "Please complete this field." : "";
    if (field.name === "phone" && value && !validPhone(value)) {
      message = "Enter a 10-digit phone number or leave this field empty.";
    }
    field.setCustomValidity(message);
    if (!field.reportValidity()) return false;
  }
  return true;
}
next.disabled = false;

back.addEventListener("click", () => showStep(false));
form.addEventListener("submit", async event => {
  event.preventDefault();
  if (send.disabled) return;
  if (contact.hidden) {
    if (validate(property)) showStep(true);
    return;
  }
  if (!validate(contact)) return;
  const data = new FormData(form);
  error.hidden = true;
  contact.disabled = true;
  send.disabled = true;
  send.textContent = "Sending…";
  try {
    await submission.submit(buildLead(audience, data));
    form.reset();
    form.hidden = true;
    const receipt = document.querySelector<HTMLElement>("#receipt")!;
    receipt.hidden = false;
    receipt.focus();
  } catch {
    contact.disabled = send.disabled = false;
    send.textContent = "Try again";
    error.hidden = false;
  }
});
