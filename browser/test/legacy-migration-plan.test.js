import test from "node:test";
import assert from "node:assert/strict";
import { applyExperimentCommand, createFormalExperimentState, validateFormalExperimentState } from "../src/experiments/formal-model.js";
import { buildLegacyMigrationPlan } from "../src/experiments/legacy-migration-plan.js";

function baseState() {
  return applyExperimentCommand(createFormalExperimentState(), {
    type: "CREATE_EXPERIENCE",
    experienceId: "experience-1",
    revisionId: "experience-1-r1",
    title: "Expérience existante",
    at: "2026-01-01T00:00:00.000Z"
  });
}

function sourceState() {
  return {
    schemaVersion: 1,
    activeBranchId: "branch-active",
    branches: [
      { id: "branch-closed", name: "Ancien essai", parentBranchId: "main", turnIds: ["run-1"] },
      { id: "branch-active", name: "Session en cours", parentBranchId: "branch-closed", turnIds: [] }
    ],
    runs: [
      {
        id: "run-1",
        branchId: "branch-closed",
        sourceTurnId: "turn-1",
        userMessage: "Question initiale",
        assistantMessage: "Réponse",
        trace: [{ step: 1, output: "ok" }]
      }
    ]
  };
}

function decisions() {
  return {
    branchDecisions: {
      "branch-closed": {
        workSessionId: "session-closed",
        status: "closed",
        datasetId: "dataset-legacy",
        datasetRevisionId: "dataset-legacy-r1"
      },
      "branch-active": {
        workSessionId: "session-active",
        status: "active"
      }
    },
    runDecisions: { "run-1": { action: "include" } }
  };
}

test("builds an explicit plan and validates it against the formal model without persistence", () => {
  const legacy = sourceState();
  const original = structuredClone(legacy);
  const plan = buildLegacyMigrationPlan({
    legacyState: legacy,
    productId: "assistant-icare",
    projectId: "project-1",
    experienceId: "experience-1",
    ...decisions(),
    baseFormalState: baseState(),
    at: "2026-02-01T00:00:00.000Z"
  });

  assert.equal(plan.mode, "approved-plan-dry-run");
  assert.equal(plan.summary.workSessionsCreated, 2);
  assert.equal(plan.summary.datasetsCreated, 1);
  assert.equal(plan.summary.interactionsImported, 1);
  assert.equal(plan.summary.commandsGenerated, 4);
  assert.equal(plan.summary.sourceModified, false);
  assert.equal(plan.summary.persisted, false);
  assert.equal(plan.mapping.branches[1].status, "active");
  assert.equal(plan.mapping.runs[0].action, "imported-as-dataset-item");
  assert.equal(plan.validation.valid, true);
  assert.equal(validateFormalExperimentState(plan.validation.resultingState), true);

  const dataset = plan.validation.resultingState.datasets[0];
  const revision = plan.validation.resultingState.datasetRevisions.find(item => item.id === dataset.headRevisionId);
  assert.equal(revision.sourceWorkSessionId, "session-closed");
  assert.deepEqual(revision.items[0].payload, original.runs[0]);
  assert.deepEqual(legacy, original);
});

test("requires explicit decisions for every branch and every historical run", () => {
  const input = {
    legacyState: sourceState(),
    productId: "assistant-icare",
    projectId: "project-1",
    experienceId: "experience-1",
    branchDecisions: {},
    runDecisions: {},
    baseFormalState: baseState()
  };
  assert.throws(() => buildLegacyMigrationPlan(input), /Every legacy branch needs an explicit/);
  const configured = { ...input, branchDecisions: decisions().branchDecisions };
  assert.throws(() => buildLegacyMigrationPlan(configured), /Every run needs an explicit/);
});

test("refuses to freeze interactions from an active WorkSession", () => {
  const configured = decisions();
  configured.branchDecisions["branch-closed"].status = "active";
  assert.throws(() => buildLegacyMigrationPlan({
    legacyState: sourceState(),
    productId: "assistant-icare",
    projectId: "project-1",
    experienceId: "experience-1",
    ...configured,
    baseFormalState: baseState()
  }), /must be explicitly closed/);
});

test("requires an existing target Experience and rejects unknown decision references", () => {
  const configured = decisions();
  assert.throws(() => buildLegacyMigrationPlan({
    legacyState: sourceState(),
    productId: "assistant-icare",
    projectId: "project-1",
    experienceId: "missing",
    ...configured,
    baseFormalState: baseState()
  }), /must already exist/);
  assert.throws(() => buildLegacyMigrationPlan({
    legacyState: sourceState(),
    productId: "assistant-icare",
    projectId: "project-1",
    experienceId: "experience-1",
    branchDecisions: { ...configured.branchDecisions, unknown: { workSessionId: "x", status: "active" } },
    runDecisions: configured.runDecisions,
    baseFormalState: baseState()
  }), /unknown legacy branch/);
});

test("requires a reason to exclude a run and unique explicit target identities", () => {
  const configured = decisions();
  configured.runDecisions["run-1"] = { action: "exclude", reason: "" };
  assert.throws(() => buildLegacyMigrationPlan({
    legacyState: sourceState(),
    productId: "assistant-icare",
    projectId: "project-1",
    experienceId: "experience-1",
    ...configured,
    baseFormalState: baseState()
  }), /Exclusion reason/);
  configured.runDecisions["run-1"] = { action: "include" };
  configured.branchDecisions["branch-active"].workSessionId = "session-closed";
  assert.throws(() => buildLegacyMigrationPlan({
    legacyState: sourceState(),
    productId: "assistant-icare",
    projectId: "project-1",
    experienceId: "experience-1",
    ...configured,
    baseFormalState: baseState()
  }), /Duplicate work session id/);
});

test("blocks migration when the source preview detects sensitive material", () => {
  const legacy = sourceState();
  legacy.runs[0].trace = [{ apiKey: "not-to-be-exported" }];
  assert.throws(() => buildLegacyMigrationPlan({
    legacyState: legacy,
    productId: "assistant-icare",
    projectId: "project-1",
    experienceId: "experience-1",
    ...decisions(),
    baseFormalState: baseState()
  }), /blocking source issue/);
});
