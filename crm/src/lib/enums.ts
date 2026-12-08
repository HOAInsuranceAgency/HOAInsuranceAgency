/** Shared enum tables are canonical; this adapter checks every exported union
 * against the CRM schema without importing backend runtime code. */
export * from '../../../shared/enums';
import type * as Shared from '../../../shared/enums';
import type { Schema } from '../../amplify/data/resource';
type SameMembers<A, B> = [A] extends [B] ? [B] extends [A] ? true : never : never;
const schemaMatches: {
  AccountStage: SameMembers<Shared.AccountStage, NonNullable<Schema["AccountStage"]["type"]>>;
  PolicyStatus: SameMembers<Shared.PolicyStatus, NonNullable<Schema["PolicyStatus"]["type"]>>;
  InvoiceStatus: SameMembers<Shared.InvoiceStatus, NonNullable<Schema["InvoiceStatus"]["type"]>>;
  BillType: SameMembers<Shared.BillType, NonNullable<Schema["BillType"]["type"]>>;
  DocumentCategory: SameMembers<Shared.DocumentCategory, NonNullable<Schema["DocumentCategory"]["type"]>>;
  OcrStatus: SameMembers<Shared.OcrStatus, NonNullable<Schema["OcrStatus"]["type"]>>;
  UserRole: SameMembers<Shared.UserRole, NonNullable<Schema["UserRole"]["type"]>>;
  MarketingTaskResolution: SameMembers<Shared.MarketingTaskResolution, NonNullable<Schema["MarketingTaskResolution"]["type"]>>;
  MarketingTaskSource: SameMembers<Shared.MarketingTaskSource, NonNullable<Schema["MarketingTaskSource"]["type"]>>;
  LicenseHolderType: SameMembers<Shared.LicenseHolderType, NonNullable<Schema["LicenseHolderType"]["type"]>>;
  LicenseClass: SameMembers<Shared.LicenseClass, NonNullable<Schema["LicenseClass"]["type"]>>;
  LicenseResidency: SameMembers<Shared.LicenseResidency, NonNullable<Schema["LicenseResidency"]["type"]>>;
  LicenseStatus: SameMembers<Shared.LicenseStatus, NonNullable<Schema["LicenseStatus"]["type"]>>;
  ConstructionType: SameMembers<Shared.ConstructionType, NonNullable<Schema["ConstructionType"]["type"]>>;
  ReplacementCostType: SameMembers<Shared.ReplacementCostType, NonNullable<Schema["ReplacementCostType"]["type"]>>;
  BuildingDeductibleType: SameMembers<Shared.BuildingDeductibleType, NonNullable<Schema["BuildingDeductibleType"]["type"]>>;
  CauseOfLoss: SameMembers<Shared.CauseOfLoss, NonNullable<Schema["CauseOfLoss"]["type"]>>;
  AggregateAppliesTo: SameMembers<Shared.AggregateAppliesTo, NonNullable<Schema["AggregateAppliesTo"]["type"]>>;
  ContactType: SameMembers<Shared.ContactType, NonNullable<Schema["ContactType"]["type"]>>;
  LegalEntityType: SameMembers<Shared.LegalEntityType, NonNullable<Schema["LegalEntityType"]["type"]>>;
  GlDeductibleType: SameMembers<Shared.GlDeductibleType, NonNullable<Schema["GlDeductibleType"]["type"]>>;
  GlPremiumBasis: SameMembers<Shared.GlPremiumBasis, NonNullable<Schema["GlPremiumBasis"]["type"]>>;
  DoPart: SameMembers<Shared.DoPart, NonNullable<Schema["DoPart"]["type"]>>;
  DoCoverageType: SameMembers<Shared.DoCoverageType, NonNullable<Schema["DoCoverageType"]["type"]>>;
  DefenseLimitPosition: SameMembers<Shared.DefenseLimitPosition, NonNullable<Schema["DefenseLimitPosition"]["type"]>>;
  MarketType: SameMembers<Shared.MarketType, NonNullable<Schema["MarketType"]["type"]>>;
  PaperType: SameMembers<Shared.PaperType, NonNullable<Schema["PaperType"]["type"]>>;
  AccountType: SameMembers<Shared.AccountType, NonNullable<Schema["AccountType"]["type"]>>;
  PropertyType: SameMembers<Shared.PropertyType, NonNullable<Schema["PropertyType"]["type"]>>;
} = {
  AccountStage: true,
  PolicyStatus: true,
  InvoiceStatus: true,
  BillType: true,
  DocumentCategory: true,
  OcrStatus: true,
  UserRole: true,
  MarketingTaskResolution: true,
  MarketingTaskSource: true,
  LicenseHolderType: true,
  LicenseClass: true,
  LicenseResidency: true,
  LicenseStatus: true,
  ConstructionType: true,
  ReplacementCostType: true,
  BuildingDeductibleType: true,
  CauseOfLoss: true,
  AggregateAppliesTo: true,
  ContactType: true,
  LegalEntityType: true,
  GlDeductibleType: true,
  GlPremiumBasis: true,
  DoPart: true,
  DoCoverageType: true,
  DefenseLimitPosition: true,
  MarketType: true,
  PaperType: true,
  AccountType: true,
  PropertyType: true,
};
void schemaMatches;
