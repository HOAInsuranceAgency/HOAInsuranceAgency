/** Display order for the journal's topic filters. */
export const TOPICS = [
  "Master Policies",
  "D&O and Crime",
  "Liability & Umbrella",
  "Property & Catastrophe",
  "Unit Owners (HO-6)",
  "Claims & Risk",
] as const;

export interface Article {
  slug: string;
  title: string;
  description: string;
  topic: (typeof TOPICS)[number];
  tags: string[];
  publishedAt: string;
  minutes: number;
}

/**
 * Curated links to published agency articles. The first entry is the featured
 * guide. Keep the original titles and dates, with short summaries for condo
 * boards here. Full articles and their source lists stay on ProtectMyHOA.com.
 */
export const ARTICLES: readonly Article[] = [
  {
    slug: "condo-master-policy-fannie-mae-2026",
    title: "Condo Master Policy Requirements: Fannie Mae's 2026 Changes",
    description: "See what a lender may ask your board about replacement cost, roof coverage, deductibles and endorsements when a unit owner applies for a mortgage.",
    topic: "Master Policies",
    tags: ["master policy", "fannie mae", "deductibles", "replacement cost", "lender requirements"],
    publishedAt: "2026-11-24T08:00:00-05:00",
    minutes: 8,
  },
  {
    slug: "hoa-umbrella-insurance-liability-limits",
    title: "HOA Umbrella Insurance: How Much Liability Is Enough?",
    description: "What could a serious injury on common property cost the association? Compare the building’s liability limits with its exposure before renewing an umbrella policy.",
    topic: "Liability & Umbrella",
    tags: ["umbrella", "general liability", "liability limits", "renewals"],
    publishedAt: "2026-12-10T10:00:00-05:00",
    minutes: 8,
  },
  {
    slug: "hoa-master-policy-replacement-cost",
    title: "HOA Master Policy Replacement Cost: Is Your Limit Too Low?",
    description: "Before your board carries last year’s limit into a new policy, check the appraisal, construction costs and coinsurance terms for the building.",
    topic: "Master Policies",
    tags: ["master policy", "replacement cost", "insurance to value", "appraisal", "renewals"],
    publishedAt: "2026-12-08T08:00:00-05:00",
    minutes: 7,
  },
  {
    slug: "illinois-condo-proof-of-loss-ruling",
    title: "Proof of Loss Mistake Sinks Illinois Condo's $4.3M Claim",
    description: "A reused notary page put an Illinois condominium’s storm claim at risk. Learn what to check before signing a sworn proof of loss.",
    topic: "Claims & Risk",
    tags: ["proof of loss", "claims", "illinois", "storm damage", "claim deadlines"],
    publishedAt: "2026-12-03T12:00:00-05:00",
    minutes: 8,
  },
  {
    slug: "hoa-crime-insurance-wire-fraud",
    title: "HOA Crime Insurance and Wire Fraud: Are You Covered?",
    description: "A vendor emails new payment instructions. See how crime, fidelity and social engineering coverage may apply if a condo manager sends money to an impostor.",
    topic: "D&O and Crime",
    tags: ["crime insurance", "fidelity", "social engineering", "wire fraud", "board liability"],
    publishedAt: "2026-12-02T12:00:00-05:00",
    minutes: 9,
  },
  {
    slug: "condo-loss-assessment-coverage",
    title: "Condo Loss Assessment Coverage: Is Your Limit Enough?",
    description: "When the board assesses owners after a loss, which expenses might an HO-6 policy cover? Share these questions about limits and master policy deductibles with owners.",
    topic: "Unit Owners (HO-6)",
    tags: ["ho-6", "loss assessment", "deductibles", "unit owners"],
    publishedAt: "2026-11-26T18:00:00-05:00",
    minutes: 8,
  },
  {
    slug: "maryland-condo-deductible-law",
    title: "Maryland Condo Insurance Deductible Law: $25,000 Owner Cap",
    description: "A guide for Maryland condo boards to the scheduled changes in owner deductible responsibility, HO-6 coverage and communications with unit owners.",
    topic: "Property & Catastrophe",
    tags: ["maryland", "deductibles", "water damage", "master policy", "ho-6"],
    publishedAt: "2026-11-25T10:00:00-05:00",
    minutes: 8,
  },
];
