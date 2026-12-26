import test from "node:test";
import assert from "node:assert/strict";
import { inspectLegacyExperimentState } from "../src/experiments/legacy-migration-preview.js";

test("previews branches as work-session candidates and historical runs as dataset items", () => {
  const legacy = {
    schemaVersion: 1,
    activeBranchId: "branch-active",
    branches: [
      { id: "branch-active", name: "Essai", parentBranchId: "main", turnIds: ["run-1"], configurationSnapshot: { id: "cfg-1" }, contextTurnIds: ["turn-1"] }
    ],
    runs: [
      { id: "run-1", branchId: "branch-active", sourceTurnId: "turn-1", userMessage: "Question", assistantMessage: "Réponse", trace: [] }
    ]
  };
  const report = inspectLegacyExperimentState(legacy, { turnIds: ["turn-1"] });
  assert.equal(report.mode, "read-only-preview");
  assert.equal(report.branches[0].candidate, "work-session");
  assert.equal(report.branches[0].active, true);
  assert.equal(report.runs[0].candidate, "dataset-item");
  assert.equal(report.runs[0].formalRunEligible, false);
  assert.equal(report.summary.formalCommandsGenerated, 0);
  assert.equal(report.summary.sourceModified, false);
  assert.deepEqual(legacy.runs[0].trace, []);
});

test("does not infer an Experience or a formal Run from legacy branches and turns", () => {
  const report = inspectLegacyExperimentState({
    branches: [{ id: "b1", turnIds: ["r1"] }],
    runs: [{ id: "r1", branchId: "b1" }]
  });
  assert.deepEqual(report.branches[0].decisionRequired, ["experienceId", "workSessionId", "active-or-closed-status"]);
  assert.deepEqual(report.runs[0].decisionRequired, ["datasetId", "itemSchema", "source-context"]);
  assert.equal(report.runs[0].formalRunEligible, false);
});

test("reports orphan runs, inconsistent indexes and missing references", () => {
  const report = inspectLegacyExperimentState({
    activeBranchId: "missing",
    branches: [{ id: "b1", parentBranchId: "unknown", sourceTurnId: "gone", turnIds: ["not-a-run"] }],
    runs: [
      { id: "r1", branchId: "b1", sourceTurnId: "gone" },
      { id: "orphan", branchId: "not-a-branch" }
    ]
  }, { turnIds: ["known"] });
  const codes = report.issues.map(issue => issue.code);
  assert.ok(codes.includes("orphan-run"));
  assert.ok(codes.includes("branch-run-index-mismatch"));
  assert.ok(codes.includes("missing-parent-branch"));
  assert.ok(codes.includes("missing-branch-source-turn"));
  assert.ok(codes.includes("missing-run-source-turn"));
  assert.ok(codes.includes("missing-active-branch"));
});

test("blocks snapshots containing credential-like fields without exposing their values", () => {
  const report = inspectLegacyExperimentState({
    branches: [{ id: "b1", configurationSnapshot: { provider: { apiKey: "sensitive-value" } } }],
    runs: [{ id: "r1", branchId: "b1", trace: [{ access_token: "sensitive-value" }] }]
  });
  const issues = report.issues.filter(issue => issue.code.startsWith("secret-bearing"));
  assert.equal(issues.length, 2);
  assert.ok(issues.every(issue => !JSON.stringify(issue).includes("sensitive-value")));
  assert.equal(report.summary.blockingIssueCount, 2);
});

test("detects branch ancestry cycles and duplicate identities", () => {
  const report = inspectLegacyExperimentState({
    branches: [
      { id: "a", parentBranchId: "b" },
      { id: "b", parentBranchId: "a" },
      { id: "duplicate", parentBranchId: "main" },
      { id: "duplicate", parentBranchId: "main" }
    ],
    runs: []
  });
  const codes = report.issues.map(issue => issue.code);
  assert.ok(codes.includes("duplicate-branch-id"));
  assert.ok(codes.includes("branch-parent-cycle"));
});

test("rejects malformed legacy aggregate shapes", () => {
  assert.throws(() => inspectLegacyExperimentState(null), /must be an object/);
  assert.throws(() => inspectLegacyExperimentState({ branches: {} }), /branches must be an array/);
  assert.throws(() => inspectLegacyExperimentState({ runs: {} }), /runs must be an array/);
});

test("scans every legacy field for secret-like names, not only known snapshots and traces", () => {
  const report = inspectLegacyExperimentState({
    branches: [{ id: "b1", customMetadata: { nested: { refreshToken: "hidden" } } }],
    runs: [{ id: "r1", branchId: "b1", opaqueProviderMetadata: { authToken: "hidden" } }]
  });
  const issues = report.issues.filter(issue => issue.code.startsWith("secret-bearing"));
  assert.equal(issues.length, 2);
  assert.ok(issues.every(issue => !JSON.stringify(issue).includes("hidden")));
});
