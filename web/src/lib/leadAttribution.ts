import { captureLeadAttribution as capture } from "../../../shared/webLead";

export function captureLeadAttribution() {
  return typeof window === "undefined" ? {} : capture(window);
}
