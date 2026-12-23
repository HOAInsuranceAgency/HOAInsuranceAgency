import { ACORD25_TEMPLATE_PATH } from "../../src/lib/acordRegistry";
import type { Account, Carrier, Certificate, Policy, UserProfile } from "../../src/lib/client";
export { listAllPages } from "../../../shared/pagination";

export const account = {
  id: "maple", stage: "CLIENT", name: "Maple Grove Condominium Association (TEST ONLY)",
  address: "125 Maple Drive", city: "Worcester", state: "MA", zip: "01608",
} as Account;
const carriers = [
  { id: "harbor", name: "Harbor Mutual (fictional)", naicCode: "11111" },
  { id: "coastal", name: "Coastal Markets (fictional)", naicCode: "22222" },
  { id: "north", name: "Northfield Specialty (fictional)", naicCode: "33333" },
] as Carrier[];
const term = { accountId: account.id, effectiveDate: "2026-02-01", expirationDate: "2027-02-01" };
const policies = [
  { ...term, id: "gl", carrierId: "harbor", lines: ["General Liability"], policyNumber: "TEST-GL-102",
    issuingCompanyName: "Harbor Casualty Company (fictional)", issuingCompanyNaicCode: "10001",
    glEachOccurrence: 1000000, glGeneralAggregate: 2000000 },
  { ...term, id: "umb", carrierId: "coastal", lines: ["Umbrella"], policyNumber: "TEST-UMB-202" },
  { ...term, id: "property", carrierId: "north", lines: ["Commercial Property"], policyNumber: "TEST-PROP-303", blanketLimit: 24000000 },
  { ...term, id: "do", carrierId: "coastal", lines: ["Directors & Officers"], policyNumber: "TEST-DO-404" },
  { ...term, id: "crime", carrierId: "coastal", lines: ["Crime"], policyNumber: "bound-demo" },
] as Policy[];
const prefix = "hoa-acord25-rehearsal:";
const key = "signatures/demo-profile.png";
const initial = { id: "demo-profile", userId: "demo-user", firstName: "Alex", lastName: "Sales", signatureKey: key } as UserProfile;
const read = <T>(name: string, fallback: T): T => JSON.parse(localStorage.getItem(prefix + name) ?? "null") ?? fallback;
const write = (name: string, value: unknown) => localStorage.setItem(prefix + name, JSON.stringify(value));
export const profile = () => read("profile", initial);
const history = () => read<Certificate[]>("records", []);
export const mode = () => read<string>("test", "normal");
export function simulate(value: string) {
  write("test", value);
  window.dispatchEvent(new Event("certificate-test-mode"));
}

export function sampleMark() {
  const c = document.createElement("canvas");
  c.width = 480; c.height = 100;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#142a4c"; ctx.font = "italic 58px Georgia"; ctx.fillText("Alex Sales", 12, 68);
  ctx.font = "bold 18px Arial"; ctx.fillText("TEST ONLY", 352, 67);
  write(key, c.toDataURL());
  write("profile", initial);
}
export function reset() {
  for (const item of Object.keys(localStorage)) if (item.startsWith(prefix)) localStorage.removeItem(item);
  sampleMark();
}
if (!localStorage.getItem(prefix + "profile")) sampleMark();

export const fmtDate = (d?: string) => d ? new Date(d + "T12:00:00").toLocaleDateString("en-US") : "—";
export const fmtNum = (n: number) => n.toLocaleString("en-US");
export const friendlyError = (e: unknown, fallback: string) => e instanceof Error ? e.message : fallback;
export const client = {
  models: {
    Account: { get: async () => ({ data: account }) },
    UserProfile: {
      get: async () => ({ data: profile() }),
      update: async (value: Partial<UserProfile>) => {
        write("profile", { ...profile(), ...value });
        return { data: profile() };
      },
    },
    Certificate: {
      list: async () => ({ data: history() }),
      get: async ({ id }: { id: string }) => ({ data: history().find(c => c.id === id) ?? null }),
      create: async (record: Certificate) => {
        if (history().some(c => c.id === record.id)) throw new Error("Already recorded");
        write("records", [record, ...history()]);
        return { data: record };
      },
      update: async (changes: Partial<Certificate>) => {
        const previous = history().find(c => c.id === changes.id);
        if (!previous || previous.s3Key) throw new Error("Original PDFs stay in history.");
        if (changes.s3Key && mode() === "attach") {
          simulate("normal");
          throw new Error("Test interruption after upload.");
        }
        const data = { ...previous, ...changes };
        write("records", history().map(c => c.id === changes.id ? data : c));
        return { data };
      },
    },
    Policy: { get: async ({id}: {id:string}) => ({data:policies.find(item => item.id === id) ?? null}), list: async () => ({ data: policies }) },
    Carrier: { get: async ({id}: {id:string}) => ({data:carriers.find(item => item.id === id) ?? null}), list: async () => ({ data: carriers }) },
  },
  mutations: {
    reserveCertificateNumber: async () => {
      const next = read("next", 0) + 1;
      write("next", next);
      return { data: { certificateNumber: "TEST-" + String(next).padStart(4, "0") } };
    },
    suggestFormFields: async () => ({ data: { ok: true, values: [] } }),
  },
};

async function file(path: string): Promise<Blob> {
  const url = read(path, "");
  if (!url.startsWith("data:")) throw new Error("Test file unavailable.");
  return (await fetch(url)).blob();
}
const urls = new Map<string, string>();
export async function getUrl({ path }: { path: string }) {
  if (path === ACORD25_TEMPLATE_PATH) return { url: new URL("/" + path, location.origin) };
  const last = urls.get(path);
  if (last) URL.revokeObjectURL(last);
  const url = URL.createObjectURL(await file(path));
  urls.set(path, url);
  return { url: new URL(url) };
}
export const downloadData = ({ path }: { path: string }) => ({
  result: Promise.resolve({ body: { blob: () => file(path) } }),
});
export async function remove({ path }: { path: string }) {
  if (path.startsWith("signatures/")) localStorage.removeItem(prefix + path);
}
export function uploadData({ path, data }: { path: string; data: Blob }) {
  return { result: (async () => {
    if (path.startsWith("certificates/")) {
      if (mode() === "upload") {
        simulate("normal");
        throw new Error("Test interruption before upload.");
      }
      if (await certificateUploadExists(path)) throw new Error("Original already saved.");
    }
    const value = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(data);
    });
    write(path, value);
  })() };
}
export async function certificateUploadExists(path: string) { return !!read(path, ""); }
export async function downloadFile(path: string, options: { filename: string }) {
  const a = document.createElement("a");
  a.href = (await getUrl({ path })).url.href;
  a.download = "TEST ONLY - ACORD 25 - " + options.filename;
  a.click();
}
