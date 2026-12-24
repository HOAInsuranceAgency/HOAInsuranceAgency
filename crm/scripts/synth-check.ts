/**
 * Synthesise the backend locally, the way Amplify's pipeline does.
 *
 *   npm run synth:check
 *
 * ## Why this exists
 *
 * W7 shipped this line in `amplify/backend.ts`:
 *
 *   (table.node.defaultChild as CfnTable).streamSpecification = { … }
 *
 * `npm run typecheck` passed, every test passed, and the staging build failed
 * with `Cannot set properties of undefined (setting 'streamSpecification')` —
 * because an Amplify data table is a `Custom::AmplifyDynamoDBTable` custom
 * resource with no CfnTable default child, and the `as CfnTable` cast asserted
 * away the only evidence a compiler had. Nine commits sat unbuilt behind it.
 *
 * The gap is structural, not a lapse: `tsc` checks types and CDK constructs
 * fail at *construction*, which only happens during synth. So the check is a
 * synth. It needs no AWS credentials and touches nothing — it builds the
 * CloudFormation assembly in a temp directory and throws it away.
 *
 * ## What it does and does not catch
 *
 * Catches: anything that throws while constructing the backend, plus anything
 * CloudFormation-invalid enough to fail assembly — a bad ARN shape, a
 * dangling reference, a construct given a property it does not have.
 *
 * Does not catch: whether the deploy succeeds. A stack can synthesise
 * perfectly and still be rejected — a resource limit, an IAM policy the
 * account will not accept, a DynamoDB table property that cannot be changed on
 * an existing table. Those need a real deploy. This is the cheap gate that
 * removes the class of failure that cost this workstream a week.
 *
 * ## Also does not catch: module resolution
 *
 * This runs under `tsx`, which transpiles any TypeScript it is pointed at.
 * `ampx pipeline-deploy` loads `amplify/backend.ts` with a loader scoped to
 * `amplify/`, so an import reaching OUTSIDE that directory resolves to a
 * module with no exports and the deploy fails with "does not provide an
 * export named 'X'". Deployment 59 died that way on a
 * `../../shared/agency` import that `tsc`, the tests and this script all
 * passed. Lambda handlers are exempt — esbuild bundles those, which is why
 * `renewal-tasks/handler.ts` imports `src/lib/pagination` and always has.
 *
 * So: keep `backend.ts` and everything it imports at synth time inside
 * `amplify/`. If a value has to be shared with the app, read it in the
 * handler rather than passing it down from here. `assertNoEscapingImports`
 * below enforces that, because a note in a comment would not have.
 */
import { verifyCommunicationLayer } from "./check-communications-layer";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { AssetStaging, CfnResource, Stack, type App } from "aws-cdk-lib";
import { CfnFunctionConfiguration } from "aws-cdk-lib/aws-appsync";
import { Asset } from "aws-cdk-lib/aws-s3-assets";
import type { CfnFunction, CfnEventInvokeConfig } from "aws-cdk-lib/aws-lambda";
import type { CfnSchedule } from "aws-cdk-lib/aws-scheduler";

const AMPLIFY = resolve(process.cwd(), "amplify");

/**
 * Walk the synth-time import graph from `backend.ts` and reject any relative
 * import that leaves `amplify/`.
 *
 * Handlers are absent from this graph for free: `defineFunction` names its
 * entry as a path *string* (`entry: "./handler.ts"`), so nothing imports a
 * handler at synth time and the walk never reaches one. That is the
 * distinction that matters — handlers are esbuild-bundled at deploy and may
 * import from `src/` and `shared/`, as `renewal-tasks` does.
 */
function assertNoEscapingImports(): void {
  const seen = new Set<string>();
  const bad: string[] = [];

  const resolveFile = (spec: string, from: string): string | null => {
    const base = resolve(dirname(from), spec);
    for (const c of [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts")]) {
      if (existsSync(c) && !c.endsWith("/")) return c;
    }
    return null;
  };

  const walk = (file: string): void => {
    if (seen.has(file)) return;
    seen.add(file);
    const src = readFileSync(file, "utf8");
    // Bare specifiers are packages — node_modules is not the concern here.
    for (const m of src.matchAll(/^\s*import\s[^'"]*?['"](\.[^'"]+)['"]/gm)) {
      const target = resolveFile(m[1], file);
      if (!target) continue;
      if (relative(AMPLIFY, target).startsWith("..")) {
        bad.push(`${relative(process.cwd(), file)} → ${m[1]}`);
        continue;
      }
      walk(target);
    }
  };

  walk(join(AMPLIFY, "backend.ts"));

  if (bad.length) {
    console.error(
      "✘ Synth-time import escapes amplify/ — this deploys fine locally and " +
        "fails in the pipeline with \"does not provide an export named …\":\n" +
        bad.map((b) => `    ${b}`).join("\n") +
        "\n\n  Read the value in the Lambda handler instead; handlers are " +
        "bundled by esbuild and have no such limit."
    );
    process.exit(1);
  }
}

assertNoEscapingImports();

// `defineBackend` reads these three from CDK context. The pipeline supplies
// them; a local run has to. The values only name the assembly — nothing is
// contacted and nothing is deployed, so they need to be well-formed rather
// than real. Use the pipeline identity when available so generated template
// sizes match deployment; longer names consume more of the template limit.
const outdir = mkdtempSync(join(tmpdir(), "amplify-synth-"));
process.env.CDK_CONTEXT_JSON = JSON.stringify({
  "amplify-backend-namespace": process.env.AWS_APP_ID ?? "synth-check",
  "amplify-backend-name": process.env.AWS_BRANCH === "codex-hoa-account-migration" ? "main" : process.env.AWS_BRANCH === "codex-hoa-staging-migration" ? "staging" : process.env.AWS_BRANCH ?? "local",
  "amplify-backend-type": "branch",
  // Toolkit.fromAssemblyBuilder supplies these defaults during pipeline-deploy.
  // Include its resource metadata so this byte-size gate measures the same output.
  "aws:cdk:enable-path-metadata": true,
  "aws:cdk:enable-asset-metadata": true,
  "aws:cdk:version-reporting": true,
  "aws:cdk:bundling-stacks": ["**"],
});
process.env.CDK_OUTDIR = outdir;

try {
  // Imported for its side effects first: this is where construct constructors
  // run, and where the W7 bug threw.
  const { backend } = await import("../amplify/backend");
  const { migrationDestination, migrationPreview, migrationExecution, providerBranch, businessBranch, steadyStateDeployment } = await import("../amplify/migration-config");

  // Then the assembly itself, which is the half an import alone would miss.
  const app = backend.stack.node.root as App;
  const assembly = app.synth();
  if (migrationDestination && !backend.stack.terminationProtection) throw new Error("Destination backend root must retain termination protection");
  const { checkGoogleSignIn } = await import("./check-google-sign-in");
  checkGoogleSignIn(backend);
  // Retirement must remove both deployment registration and scheduled delivery.
  // Historical tables remain available, but no old daily mail job is deployed.
  const retiredJobs = ["taskDigest", "opsRollup", "licenseAlerts", "communicationReports", "renewalTasks"];
  if (retiredJobs.some(name => name in backend)) throw new Error("Retired task and daily staff email jobs must not be registered");
  const retiredPaths = retiredJobs.map(name => name.toLowerCase());
  for (const node of app.node.findAll()) {
    const type = (node as { cfnResourceType?: string }).cfnResourceType;
    if (!["AWS::Lambda::Function", "AWS::Events::Rule", "AWS::Scheduler::Schedule"].includes(type ?? "")) continue;
    const path = node.node.path.toLowerCase().replace(/[^a-z]/g, "");
    if (retiredPaths.some(name => path.includes(name))) throw new Error(`Retired job still has deployed infrastructure: ${node.node.path}`);
  }
  const defaultSweepEnv = Stack.of(backend.pfDefaultSweep.resources.lambda).resolve((backend.pfDefaultSweep.resources.lambda.node.defaultChild as CfnFunction).environment);
  if (defaultSweepEnv.variables.ACCOUNTING_MAILBOX || defaultSweepEnv.variables.AGENCY_MAILBOX) throw new Error("Default detection must not configure daily staff email recipients");
  for (const node of backend.pfDefaultSweep.resources.lambda.role!.node.findAll()) {
    const resource = node as unknown as { cfnResourceType?: string; policyDocument?: unknown };
    if (resource.cfnResourceType === "AWS::IAM::Policy" && (Stack.of(node).resolve(resource.policyDocument).Statement ?? []).some((statement: { Effect?: string; Action?: string | string[] }) => statement.Effect === "Allow" && JSON.stringify(statement.Action).includes("ses:Send"))) throw new Error("Default detection must not retain staff-email send permissions");
  }
  for (const fn of [backend.teamAdmin, backend.communicationWorker, backend.leadReply, backend.portalSweep, backend.marketingReportWorker]) {
    const resource = fn.resources.lambda.node.defaultChild as CfnFunction;
    if (Stack.of(resource).resolve(resource.reservedConcurrentExecutions) !== (migrationExecution.holdBusinessExecution ? (migrationExecution.streamProbeEnabled && fn === backend.communicationWorker ? 1 : 0) : 1)) throw new Error(`${resource.node.path} must retain reserved concurrency 1`);
  }
  const intakeEnv = Stack.of(backend.leadIntake.resources.lambda).resolve((backend.leadIntake.resources.lambda.node.defaultChild as CfnFunction).environment);
  const environment = providerBranch === "main" ? "production" : providerBranch === "staging" ? "staging" : "disabled";
  const enabled = environment !== "disabled";
  if (intakeEnv.variables.HONEYCOMB_ENABLED !== String(enabled)) throw new Error("Honeycomb intake enablement does not match the release branch");
  for (const fn of [backend.honeycombWorker, backend.honeycombSubmissions, backend.honeycombSubmissionWorker]) {
    const env = Stack.of(fn.resources.lambda).resolve((fn.resources.lambda.node.defaultChild as CfnFunction).environment);
    if (env.variables.HONEYCOMB_ENABLED !== String(enabled) || env.variables.HONEYCOMB_ENVIRONMENT !== environment) throw new Error("Honeycomb worker/resolver environment does not match the release branch");
    if (!enabled && JSON.stringify(env).includes("HONEYCOMB_API_SECRET_KEY")) throw new Error("Preview deployments must not resolve Honeycomb secrets");
  }
  const statusEnv = Stack.of(backend.honeycombStatus.resources.lambda).resolve((backend.honeycombStatus.resources.lambda.node.defaultChild as CfnFunction).environment);
  if (statusEnv.variables.HONEYCOMB_ENVIRONMENT !== environment) throw new Error("Honeycomb public status must label the correct environment");
  const retiredFinancingFields = new Set(["createPfLoan", "issueFinanceQuote", "createGroupedInvoice",
    "financeElectionTerms", "acceptFinanceElection", "setPremiumFinanceEnabled", "generatePfAgreement"]);
  for (const resolver of Object.values(backend.data.resources.cfnResources.cfnResolvers)) {
    if (retiredFinancingFields.has(resolver.fieldName)) throw new Error(`Retired financing API is still published: ${resolver.fieldName}`);
  }
  const { checkAccountAccess } = await import("./check-account-access");
  checkAccountAccess(backend, outdir);
  const { checkLiveChanges } = await import('./check-live-changes');
  checkLiveChanges(backend);
  const { checkOwnerProfitability } = await import("./check-owner-profitability");
  checkOwnerProfitability(backend);
  const { checkBrokerFeeCallerAccess } = await import('./check-broker-fee-access');
  checkBrokerFeeCallerAccess(backend.stack.node.root, {
    voidInvoice: backend.voidInvoice.resources.lambda.role!,
  });
  // Field-level read-only rules can silently remove every browser role from
  // deleteAccount even though the model permits administrator deletion. Check
  // the generated native authorization, not the TypeScript schema declaration.
  const accountFunctions = app.node.findAll().filter((node): node is CfnFunctionConfiguration => node instanceof CfnFunctionConfiguration);
  const certificateGuards = accountFunctions.filter(fn =>
    ["access_write_Certificate__update", "access_write_Certificate__delete"].includes(String(fn.name)));
  if (certificateGuards.length !== 2 || certificateGuards.some(fn =>
    !fn.responseMappingTemplate?.includes('"s3Key":{"attributeExists":false}') ||
    !fn.responseMappingTemplate.includes('"issuedByUserId":{"attributeExists":false}') ||
    fn.responseMappingTemplate.includes('"issuedByUserId":{"eq":') ||
    !fn.responseMappingTemplate.includes('"policyIds":{"eq":[]}'))) {
    throw new Error("Certificate updates and deletes must protect issued originals and issuer identity.");
  }
  const accountTemplate = (fn: CfnFunctionConfiguration, side: "request" | "response") => {
    const inline = side === "request" ? fn.requestMappingTemplate : fn.responseMappingTemplate;
    if (inline) return inline;
    const location = side === "request" ? fn.requestMappingTemplateS3Location : fn.responseMappingTemplateS3Location;
    if (!location) return "";
    const resolved = JSON.stringify(Stack.of(fn).resolve(location));
    const asset = fn.node.scope!.node.findAll().find((node): node is Asset => node instanceof Asset && JSON.stringify(Stack.of(node).resolve(node.s3ObjectUrl)) === resolved);
    if (!asset) throw new Error(`Missing generated account authorization template: ${fn.name}`);
    return readFileSync((asset.node.findChild("Stage") as AssetStaging).absoluteStagedPath, "utf8");
  };
  const accountPipeline = (field: string) => {
    const resolver = Object.values(backend.data.resources.cfnResources.cfnResolvers).find(item => item.typeName === "Mutation" && item.fieldName === field);
    const ids = (resolver?.pipelineConfig as { functions?: string[] } | undefined)?.functions;
    if (!ids?.length) throw new Error(`Missing generated account mutation pipeline: ${field}`);
    return ids.map(id => {
      const fn = accountFunctions.find(item => item.attrFunctionId === id);
      if (!fn) throw new Error(`Unknown pipeline stage in ${field}`);
      return fn;
    });
  };
  const deleteStages = accountPipeline("deleteAccount");
  const deleteAuth = deleteStages.find(fn => !fn.name.startsWith("access_") && accountTemplate(fn, "response").includes("Authorization Steps"));
  if (!deleteAuth) throw new Error("Missing native deleteAccount authorization");
  const deleteAuthTemplate = accountTemplate(deleteAuth, "response");
  const cognitoStart = deleteAuthTemplate.search(/#if\s*\(\s*\$util\.authType\(\)\s*==\s*"User Pool Authorization"\s*\)/);
  let cognitoBlock = "", depth = 0;
  if (cognitoStart >= 0) for (const directive of deleteAuthTemplate.slice(cognitoStart).matchAll(/#(if|foreach|end)\b/g)) {
    depth += directive[1] === "end" ? -1 : 1;
    if (depth === 0) { cognitoBlock = deleteAuthTemplate.slice(cognitoStart, cognitoStart + directive.index! + directive[0].length); break; }
  }
  const groupJson = cognitoBlock.match(/#set\s*\(\s*\$staticGroupRoles\s*=\s*(\[[^\n]*\])\s*\)/)?.[1];
  const deleteGroups = groupJson ? JSON.parse(groupJson) as { claim: string; entity: string }[] : [];
  if (deleteGroups.length !== 2 || deleteGroups.some(role => role.claim !== "cognito:groups") || ["ADMIN", "OWNER"].some(role => !deleteGroups.some(group => group.entity === role))) {
    throw new Error("Native deleteAccount authorization must permit exactly ADMIN and OWNER Cognito groups");
  }
  // A private/authenticated rule would grant access before the group check.
  // Require the only successful Cognito grant to be conditional on membership.
  if ([...cognitoBlock.matchAll(/#set\s*\(\s*\$isAuthorized\s*=\s*true\s*\)/g)].length !== 1 ||
      !/#if\s*\(\s*\$groupsInToken\.contains\(\$groupRole\.entity\)\s*\)\s*#set\s*\(\s*\$isAuthorized\s*=\s*true\s*\)/.test(cognitoBlock) ||
      !/#if\s*\(\s*!\$isAuthorized\s*\)\s*\$util\.unauthorized\(\)/.test(deleteAuthTemplate)) {
    throw new Error("Native deleteAccount authorization must reject callers outside the administrator groups");
  }
  const deleteAdminAt = deleteStages.findIndex(fn => fn.name === "access_admin___");
  if (deleteAdminAt < 0 || deleteAdminAt >= deleteStages.findIndex(fn => !fn.name.startsWith("access_"))) throw new Error("deleteAccount must check the active administrator role before native authorization and deletion");
  const updateStages = accountPipeline("updateAccount");
  if (updateStages[0].name !== "access_session___" || updateStages[1].name !== "access_write_Account__update") throw new Error("updateAccount must check the live session and protect acquisition fields before native authorization and writes");
  // Dashboard interest must use a backfilled time index without dropping the
  // loan relation or account-access indexes already on the payment table.
  const paymentTable = app.node.findAll().find((node): node is CfnResource =>
    node instanceof CfnResource && node.cfnResourceType === "Custom::AmplifyDynamoDBTable" &&
    node.node.path.endsWith("/PfLoanPayment/PfLoanPaymentTable/Default/Default"));
  if (!paymentTable) throw new Error("Missing dashboard payment table");
  const paymentTemplate = Stack.of(paymentTable).resolve(paymentTable._toCloudFormation());
  const paymentProperties = Object.values(paymentTemplate.Resources as Record<string, { Properties: { globalSecondaryIndexes: { indexName: string; keySchema: { attributeName: string; keyType: string }[]; projection: { projectionType: string; nonKeyAttributes?: string[] } }[] } }>)[0].Properties;
  const paymentIndexes = paymentProperties.globalSecondaryIndexes;
  const receiptIndex = paymentIndexes.find(index => index.indexName === "dashboardPaymentsByDate");
  if (!receiptIndex || JSON.stringify(receiptIndex.keySchema) !== JSON.stringify([{ attributeName: "__typename", keyType: "HASH" }, { attributeName: "postedAt", keyType: "RANGE" }]) || receiptIndex.projection.projectionType !== "INCLUDE" || !["accountId", "interest"].every(field => receiptIndex.projection.nonKeyAttributes?.includes(field))) throw new Error("Dashboard receipts must have a projected date index");
  if (!paymentIndexes.some(index => index.indexName === "crmBy_loanId") || !paymentIndexes.some(index => index.indexName !== "crmBy_loanId" && index.keySchema.some(key => key.attributeName === "loanId"))) throw new Error("Dashboard index must preserve existing payment relation and access indexes");
  const communications = backend.communications.resources.lambda.node.defaultChild as CfnFunction;
  const communicationStack = Stack.of(communications);
  const template = JSON.parse(readFileSync(join(outdir, communicationStack.templateFile), "utf8"));
  const variables = template.Resources[communicationStack.getLogicalId(communications)]?.Properties?.Environment?.Variables;
  verifyCommunicationLayer(communications, template.Resources);
  const reportEnv = communicationStack.resolve(communications.environment);
  if (reportEnv.variables.DASHBOARD_PAYMENT_INDEX !== "dashboardPaymentsByDate" ||
      JSON.stringify(reportEnv.variables.ACCESS_API_ID) !== JSON.stringify(Stack.of(backend.communications.resources.lambda).resolve(backend.data.resources.graphqlApi.apiId))) throw new Error("Dashboard reads must use the configured payment index and canonical API model tables");
  for (const alias of [
    "DASHBOARD_PAYMENT_TABLE", "DASHBOARD_POLICY_TABLE", "DASHBOARD_QUOTE_TABLE", "DASHBOARD_INVOICE_LINE_TABLE",
    "LEAD_DELETION_POLICY_TABLE", "LEAD_DELETION_INVOICE_TABLE", "CARRIER_LOSS_TABLE",
    "PARTY_TABLE", "PARTY_AFFILIATION_TABLE", "ACCOUNT_RELATIONSHIP_TABLE", "CONTACT_TABLE", "PRIOR_CARRIER_TABLE", "LEAD_REPLY_TABLE",
  ]) {
    if (variables[alias] !== undefined) throw new Error(`Redundant communications table alias exceeds the environment budget: ${alias}`);
  }
  for (const [model, expectedIndex, hash, range] of [["Quote", "dashboardQuotesByStatus", "status", ""], ["Policy", "dashboardPoliciesByBindDate", "__typename", "datePolicyBound"]]) {
    const table = app.node.findAll().find((node): node is CfnResource => node instanceof CfnResource && node.cfnResourceType === "Custom::AmplifyDynamoDBTable" && node.node.path.endsWith(`/${model}/${model}Table/Default/Default`));
    if (!table) throw new Error(`Missing dashboard ${model} table`);
    const template = Stack.of(table).resolve(table._toCloudFormation());
    const props = Object.values(template.Resources as Record<string, { Properties: typeof paymentProperties }>)[0].Properties;
    const index = props.globalSecondaryIndexes.find(item => item.indexName === expectedIndex);
    if (!index || index.keySchema[0]?.attributeName !== hash || (range && index.keySchema[1]?.attributeName !== range) || !index.projection.nonKeyAttributes?.includes("accountId")) throw new Error(`Missing scoped ${model} dashboard index`);
    if (!props.globalSecondaryIndexes.some(item => item.keySchema[0]?.attributeName === "accountId" && item.projection.projectionType === "ALL")) throw new Error(`Dashboard must preserve ${model} account relation`);
  }
  if (!reportEnv.variables.DASHBOARD_QUOTE_ACCOUNT_INDEX || !reportEnv.variables.DASHBOARD_INVOICE_LINE_INDEX) throw new Error("Batched dashboard joins need configured relation indexes");
  // Inspect what will deploy, scoped to each execution role.
  // CDK can emit inline Role policies, AWS::IAM::Policy, or the newer
  // AWS::IAM::RolePolicy. Inspecting only CfnPolicy constructs misses the
  // latter even when its Deny is present in the synthesized template.
  type IamStatement = { Effect?: string; Action?: string | string[]; Resource?: unknown | unknown[]; Condition?: { Bool?: Record<string, unknown> } };
  type IamDocument = { Statement?: IamStatement[] };
  type IamResource = { Type: string; Properties?: {
    Policies?: { PolicyDocument?: IamDocument }[];
    PolicyDocument?: IamDocument; Roles?: unknown[]; RoleName?: unknown;
  } };
  const roleDocuments = (fn: typeof backend.communications) => {
    const role = fn.resources.lambda.role!.node.defaultChild as CfnResource;
    const stack = Stack.of(role);
    const roleId = stack.getLogicalId(role);
    const template = JSON.parse(readFileSync(join(outdir, stack.templateFile), "utf8")) as { Resources: Record<string, IamResource> };
    const resource = template.Resources[roleId];
    if (resource?.Type !== "AWS::IAM::Role") throw new Error(`Missing synthesized execution role for ${roleId}`);
    const referencesRole = (value: unknown) => JSON.stringify(value) === JSON.stringify({ Ref: roleId });
    return [
      ...(resource.Properties?.Policies ?? []).flatMap(policy => policy.PolicyDocument ? [policy.PolicyDocument] : []),
      ...Object.values(template.Resources).flatMap(policy => {
        const props = policy.Properties;
        const attached = policy.Type === "AWS::IAM::RolePolicy"
          ? referencesRole(props?.RoleName)
          : ["AWS::IAM::Policy", "AWS::IAM::ManagedPolicy"].includes(policy.Type) && props?.Roles?.some(referencesRole);
        return attached && props?.PolicyDocument ? [props.PolicyDocument] : [];
      }),
    ];
  };
  const reportDocuments = roleDocuments(backend.communications);
  const queryResourcesFor = (documents: IamDocument[]) => documents.flatMap(document => document.Statement ?? [])
    .filter(statement => statement.Effect === "Allow" && [statement.Action].flat().includes("dynamodb:Query"))
    .flatMap(statement => [statement.Resource].flat()).map(resource => JSON.stringify(resource));
  const queryResources = queryResourcesFor(reportDocuments);
  const worker = backend.assignmentIndexWorker.resources.lambda;
  const workerEnv = Stack.of(worker).resolve((worker.node.defaultChild as CfnFunction).environment);
  const api = backend.data.resources.graphqlApi;
  const dataStack = Stack.of(api);
  for (const [name, env, grants, keys] of [
    ["communications", reportEnv, queryResources, ["Contact.accountId", "Document.entityId", "Quote.accountId"]],
    ["assignment index worker", workerEnv, queryResourcesFor(roleDocuments(backend.assignmentIndexWorker)), ["Contact.accountId"]],
  ] as const) {
    const indexes = JSON.parse(env.variables.ACCESS_INDEXES ?? "{}");
    for (const key of keys) {
      const [model] = key.split(".");
      const indexArn = dataStack.formatArn({ service: "dynamodb", resource: "table", resourceName: `${model}-${api.apiId}-NONE/index/${indexes[key]}` });
      if (!indexes[key] || !grants.includes(JSON.stringify(dataStack.resolve(indexArn)))) {
        throw new Error(`Duplicate review needs an exact Query grant for ${name} on ${key}`);
      }
    }
  }
  for (const model of ["Policy", "Invoice", "UploadPortal", "Loss", "Contact", "Quote"]) {
    const table = app.node.findAll().find((node): node is CfnResource => node instanceof CfnResource && node.cfnResourceType === "Custom::AmplifyDynamoDBTable" && node.node.path.endsWith(`/${model}/${model}Table/Default/Default`));
    if (!table) throw new Error(`Missing ${model} table for account lookup`);
    const template = Stack.of(table).resolve(table._toCloudFormation());
    const props = Object.values(template.Resources as Record<string, { Properties: typeof paymentProperties }>)[0].Properties;
    const indexName = model === 'Contact' || model === 'Quote'
      ? JSON.parse(reportEnv.variables.ACCESS_INDEXES)[model + '.accountId']
      : reportEnv.variables[model === 'Loss' ? 'CARRIER_LOSS_ACCOUNT_INDEX' : model === 'UploadPortal' ? 'UPLOAD_PORTAL_ACCOUNT_INDEX' : `LEAD_DELETION_${model.toUpperCase()}_INDEX`];
    const index = props.globalSecondaryIndexes.find(item => item.indexName === indexName);
    if (!index || index.keySchema.length !== 1 || index.keySchema[0].attributeName !== "accountId" || index.keySchema[0].keyType !== "HASH" || index.projection.projectionType !== "ALL") throw new Error(`Account lookup must use the existing ${model} account relation index`);
    if (model === 'UploadPortal' && !props.globalSecondaryIndexes.some(item => item.keySchema[0]?.attributeName === 'token')) throw new Error('Upload portal token lookup must be preserved');
    if (!queryResources.some(resource => resource?.includes(`table/${model}-`) && resource.includes(`/index/${indexName}`) && !resource.includes("*"))) throw new Error(`Account lookup needs an exact Query grant on the ${model} account relation index`);
  }
  const reportDenyResources = reportDocuments.flatMap(document => document.Statement ?? []).filter(statement =>
    statement.Effect === "Deny" && [statement.Action].flat().includes("dynamodb:PartiQLSelect") &&
    [statement.Condition?.Bool?.["dynamodb:FullTableScan"]].flat().some(value => String(value) === "true")
  ).flatMap(statement => [statement.Resource].flat()).map(resource => JSON.stringify(resource));
  for (const [model, index] of [["Quote", reportEnv.variables.DASHBOARD_QUOTE_ACCOUNT_INDEX], ["InvoiceLine", reportEnv.variables.DASHBOARD_INVOICE_LINE_INDEX]]) {
    for (const indexed of [false, true]) {
      if (!reportDenyResources.some(resource => resource?.includes(`table/${model}-`) && (indexed ? resource.includes(`/index/${index}`) : !resource.includes("/index/")))) {
        throw new Error(`Indexed report joins must deny PartiQL full scans on the communications role: ${model}${indexed ? `/${index}` : ""}`);
      }
    }
  }
  const marketingWorker = backend.marketingReportWorker.resources.lambda;
  const marketingEnv = Stack.of(marketingWorker).resolve((marketingWorker.node.defaultChild as CfnFunction).environment);
  if (Stack.of(marketingWorker) === Stack.of(backend.marketingReportApi.resources.lambda)) throw new Error("Marketing worker infrastructure must stay outside the crowded data stack");
  const apiEnv = Stack.of(backend.marketingReportApi.resources.lambda).resolve((backend.marketingReportApi.resources.lambda.node.defaultChild as CfnFunction).environment);
  const workerName = (marketingWorker.node.defaultChild as CfnFunction).functionName;
  if (typeof workerName !== "string" || workerName.length > 64 || apiEnv.variables.MARKETING_REPORT_WORKER !== workerName) throw new Error("Marketing API must invoke the exact named worker without a cross-stack reference");
  const payrollWorker = backend.commissionPayrollWorker.resources.lambda;
  const payrollStack = Stack.of(payrollWorker);
  const payrollSchedule = payrollStack.node.findChild("CommissionPayrollSchedule").node.defaultChild as CfnSchedule;
  const payrollEnv = payrollStack.resolve((payrollWorker.node.defaultChild as CfnFunction).environment).variables;
  const payrollReleased = steadyStateDeployment && businessBranch === "main";
  const payrollStart = payrollStack.resolve(payrollSchedule.startDate);
  const payrollOutput = assembly.getStackArtifact(backend.stack.artifactId).template.Outputs?.CommissionPayrollStart?.Value;
  if (payrollStack.resolve(payrollSchedule.state) !== (payrollReleased ? "ENABLED" : "DISABLED")
    || payrollEnv.COMMISSION_PAYROLL_FIRST_MONTH !== (payrollReleased ? "2027-01" : undefined)
    || payrollOutput !== (payrollReleased ? "2027-01-01T05:00:00Z" : undefined)
    || (payrollReleased ? Date.parse(payrollStart) !== Date.parse(payrollOutput) : payrollStart !== undefined)) {
    throw new Error("Commission payroll must start in January 2027 only on the permanent main backend");
  }
  const marketingSchedule = Stack.of(marketingWorker).node.findChild("WeeklyMarketingReportSchedule").node.defaultChild as CfnSchedule;
  const scheduleStack = Stack.of(marketingSchedule);
  if (scheduleStack.resolve(marketingSchedule.scheduleExpression) !== "cron(0 8 ? * FRI *)" || scheduleStack.resolve(marketingSchedule.scheduleExpressionTimezone) !== "America/New_York") throw new Error("Marketing report must run Friday at 08:00 America/New_York, including DST");
  if (scheduleStack.resolve(marketingSchedule.state) !== (businessBranch === "main" ? "ENABLED" : "DISABLED")) throw new Error("Marketing schedule must be enabled only in production");
  const expectedArn = scheduleStack.resolve(scheduleStack.formatArn({ service: "scheduler", resource: "schedule", resourceName: `default/${marketingSchedule.name}` }));
  if (JSON.stringify(marketingEnv.variables.MARKETING_REPORT_SCHEDULE_ARN) !== JSON.stringify(expectedArn)) throw new Error("Worker must verify the actual marketing schedule ARN");
  const scheduleInput = JSON.parse(scheduleStack.resolve(marketingSchedule.target).input);
  if (scheduleInput.trigger !== "scheduled" || scheduleInput.scheduleArn !== "<aws.scheduler.schedule-arn>" || scheduleInput.scheduledAt !== "<aws.scheduler.scheduled-time>") throw new Error("Marketing schedule must provide its trusted ARN and scheduled timestamp");
  const asyncConfig = marketingWorker.node.findAll().find(node => (node as CfnEventInvokeConfig).cfnResourceType === "AWS::Lambda::EventInvokeConfig") as CfnEventInvokeConfig | undefined;
  if (!asyncConfig || asyncConfig.maximumRetryAttempts !== 0 || asyncConfig.maximumEventAgeInSeconds !== 300) throw new Error("Marketing sends must not be retried automatically after uncertain delivery");
  // CloudFormation rejects an S3 template above 1,000,000 bytes even when CDK
  // can synthesize it. Check the actual files, including every nested stack.
  const templates = (readdirSync(outdir, { recursive: true }) as string[]).filter(name => name.endsWith(".template.json"))
    .map(name => ({ name, bytes: readFileSync(join(outdir, name)).byteLength })).sort((a, b) => b.bytes - a.bytes);
  for (const template of templates) if (template.bytes > 1_000_000) throw new Error(`CloudFormation template exceeds 1,000,000 bytes: ${template.name} (${template.bytes})`);
  console.log(`Largest CloudFormation template: ${templates[0]?.bytes ?? 0} bytes (${templates[0]?.name ?? "none"}).`);
  if (migrationPreview) {
    const { checkMigrationPreview } = await import("./check-migration-preview");
    checkMigrationPreview(backend, outdir);
  }
  const stacks = assembly.stacks.length;

  console.log(`✔ Backend synthesised — ${stacks} stack${stacks === 1 ? "" : "s"}.`);
} catch (err) {
  console.error("✘ Synth failed:", err instanceof Error ? err.message : err);
  console.error(
    "\nThis is what the Amplify build will report. Fix it here rather than " +
      "in a pipeline log."
  );
  process.exitCode = 1;
} finally {
  if (process.env.HOA_SYNTH_EVIDENCE_DIR) {
    const { cpSync, mkdirSync } = await import("node:fs");
    mkdirSync(process.env.HOA_SYNTH_EVIDENCE_DIR, { recursive: true });
    // Preserve assembly protection metadata and templates, never private build assets.
    cpSync(join(outdir, "manifest.json"), join(process.env.HOA_SYNTH_EVIDENCE_DIR, "manifest.json"));
    for (const name of readdirSync(outdir).filter(name => name.endsWith(".template.json"))) cpSync(join(outdir, name), join(process.env.HOA_SYNTH_EVIDENCE_DIR, name));
  }
  rmSync(outdir, { recursive: true, force: true });
}
