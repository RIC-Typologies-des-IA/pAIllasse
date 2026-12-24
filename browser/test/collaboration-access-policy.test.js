import test from "node:test";
import assert from "node:assert/strict";
import { createAccessPolicy } from "../src/collaboration/access-policy.js";

const configuration = {
  approvalRequired: true,
  defaultRole: "member",
  roles: [
    { id: "facilitator", label: "Facilitateur", permissions: ["read", "write", "invite", "approve", "manage"] },
    { id: "member", label: "Membre", permissions: ["read", "write", "comment"] },
    { id: "observer", label: "Observateur", permissions: ["read"] }
  ]
};

test("requires explicit approval and grants only a configured role", () => {
  const policy = createAccessPolicy(configuration);
  const request = policy.requestJoin({ participant: { id: "peer-1" }, requestedRoleId: "facilitator" });
  assert.equal(request.status, "pending");
  assert.equal(policy.approveJoinRequest(request, "member", "observer").status, "denied");
  const approved = policy.approveJoinRequest(request, "facilitator", "observer");
  assert.equal(approved.status, "approved");
  assert.equal(approved.roleId, "observer");
  assert.equal(policy.authorizeAction("observer", "read").allowed, true);
  assert.equal(policy.authorizeAction("observer", "write").allowed, false);
});

test("does not allow a participant to mutate the policy through returned role objects", () => {
  const policy = createAccessPolicy(configuration);
  const exposed = policy.role("observer");
  exposed.permissions.push("manage");
  assert.equal(policy.can("observer", "manage"), false);
});

test("supports explicitly configured automatic admission and denies unsafe defaults", () => {
  const policy = createAccessPolicy({
    approvalRequired: false,
    defaultRole: "member",
    roles: [{ id: "member", label: "Member", permissions: ["read"] }]
  });
  assert.equal(policy.requestJoin({ participant: { id: "p" } }).roleId, "member");
  assert.throws(() => createAccessPolicy({
    approvalRequired: false,
    roles: [{ id: "member", label: "Member", permissions: ["read"] }]
  }), /rôle par défaut/);
});

test("unknown roles never receive permissions", () => {
  const policy = createAccessPolicy(configuration);
  assert.equal(policy.can("unknown", "read"), false);
  assert.throws(() => policy.assertPermission("unknown", "read"), /non autorisée/);
});
