/** Display placeholders and generated policy keys are never carrier numbers. */
export function carrierPolicyNumber(value?: string | null, id?: string): string {
  const number = value?.trim();
  return !number || /^bound-/i.test(number) || /^policy\s+number\s+pending$/i.test(number) || number === id
    ? '' : number;
}
