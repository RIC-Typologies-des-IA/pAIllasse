const PERMISSIONS = new Set(["read", "write", "comment", "invite", "approve", "manage", "audio"]);
const clone = value => structuredClone(value ?? null);
const createId = () => globalThis.crypto?.randomUUID?.() || Date.now() + "-" + Math.random().toString(36).slice(2, 8);

export function createAccessPolicy(configuration = {}) {
  const roles = new Map();
  for (const role of configuration.roles || []) {
    if (!role?.id || roles.has(role.id)) throw new Error("Identifiant de rôle manquant ou dupliqué.");
    const permissions = [...new Set(role.permissions || [])];
    for (const permission of permissions) if (!PERMISSIONS.has(permission)) throw new Error("Permission inconnue : " + permission);
    roles.set(role.id, { id: role.id, label: String(role.label || role.id), permissions });
  }
  const approvalRequired = configuration.approvalRequired !== false;
  const defaultRole = configuration.defaultRole || null;
  if (defaultRole && !roles.has(defaultRole)) throw new Error("Le rôle par défaut n'existe pas.");
  if (!approvalRequired && !defaultRole) throw new Error("Un rôle par défaut est requis lorsque l'approbation est désactivée.");

  const getRole = roleId => roles.get(roleId) || null;
  const can = (roleId, permission) => !!getRole(roleId)?.permissions.includes(permission);
  const authorizeAction = (roleId, permission) => ({
    allowed: can(roleId, permission),
    roleId: roleId || null,
    permission,
    reason: can(roleId, permission) ? null : "permission-denied"
  });

  return Object.freeze({
    approvalRequired,
    defaultRole,
    roles: [...roles.values()].map(clone),
    can,
    role: roleId => getRole(roleId) ? clone(getRole(roleId)) : null,
    authorizeAction,
    assertPermission(roleId, permission) {
      if (!can(roleId, permission)) throw new Error("Action non autorisée : " + permission);
      return true;
    },
    requestJoin(request = {}) {
      const requestId = request.id || createId();
      const requestedRoleId = roles.has(request.requestedRoleId) ? request.requestedRoleId : defaultRole;
      if (approvalRequired) return {
        status: "pending",
        requestId,
        participant: clone(request.participant),
        requestedRoleId
      };
      return { status: "approved", requestId, participant: clone(request.participant), roleId: defaultRole };
    },
    approveJoinRequest(request, approverRoleId, selectedRoleId = request?.requestedRoleId || defaultRole) {
      if (!can(approverRoleId, "approve") && !can(approverRoleId, "manage")) return { status: "denied", reason: "approval-permission-required" };
      if (!roles.has(selectedRoleId)) return { status: "denied", reason: "unknown-role" };
      return { status: "approved", requestId: request?.requestId || request?.id || null, participant: clone(request?.participant), roleId: selectedRoleId };
    },
    rejectJoinRequest(request, approverRoleId, reason = "rejected") {
      if (!can(approverRoleId, "approve") && !can(approverRoleId, "manage")) return { status: "denied", reason: "approval-permission-required" };
      return { status: "rejected", requestId: request?.requestId || request?.id || null, reason };
    }
  });
}

export { PERMISSIONS as COLLABORATION_PERMISSIONS };
