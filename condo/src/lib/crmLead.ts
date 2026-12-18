import { useRef } from "react";
import { createWebLeadSubmission, type CrmLeadInput } from "./webLead";
import { fetchEstimate } from "./publicApi";

export type { CrmLeadInput, Receipt as CrmLeadResult } from "./webLead";

const endpoint = {
  url: import.meta.env.PUBLIC_CRM_API_URL,
  key: import.meta.env.PUBLIC_CRM_API_KEY,
};

/** Each React island keeps its own controller. The browser is resolved only
 * when a visitor submits, so the same components can also render statically. */
export function useLeadSubmission() {
  const ref = useRef<ReturnType<typeof createWebLeadSubmission>>();
  return {
    submit(input: CrmLeadInput) {
      ref.current ??= createWebLeadSubmission(endpoint, window);
      return ref.current.submit(input);
    },
    reset() { ref.current?.reset(); },
  };
}

export const readEstimate = (token: string, signal: AbortSignal) =>
  fetchEstimate(window, endpoint, token, signal);
