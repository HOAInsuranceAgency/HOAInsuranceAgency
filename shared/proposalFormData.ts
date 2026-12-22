import type { ExpiringCandidate, ProposalAddress } from './proposalPreparation';
import type { ClientChargeBreakdown } from './clientCharges';
import type { PublicProposalQuote } from './frontBusinessDelivery';
import type { ProposalDesign } from './proposalDesign';

/** Staff-only assembly view, not a published/signed proposal snapshot. */
export interface ProposalFormData {
  sources?: import('./proposalSources').ProposalSources;
  accountId: string;
  information: {
    firstNamedInsured: string;
    propertyAddress: { address: string | null; city: string | null; state: string | null; zip: string | null };
    mailingAddress: ProposalAddress | null;
    effectiveDate: string;
    expirationDate: string;
  };
  representative: ProposalDesign['contact'];
  alternatives: {
    id: string; name: string;
    policies: { quote: PublicProposalQuote; charges: ClientChargeBreakdown; paymentInstructions: string }[];
    charges: ClientChargeBreakdown;
  }[];
  buildingCandidates?: import("./proposalBuildings").ProposalBuilding[];
  expiringCandidates: ExpiringCandidate[];
  optionalCandidates: {currentMarket?:boolean;quote?:PublicProposalQuote;id:string;carrierName:string;lines:string[];premium:number|null;effectiveDate:string|null;expirationDate:string|null}[];
  /** Reviewed annual premium in cents for the first alternative; null means unknown. */
  expiringTotal: number | null;
  gaps: { field: string; message: string }[];
}
