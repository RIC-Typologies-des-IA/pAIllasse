import { createWorkspaceState, restoreWorkspaceBackup } from "./engine.js";

export function restoreLegacyIcareBackup(state, backup) {
  if (!backup || backup.format !== "icare-personal-customizations"
    || (!backup.documents && !Array.isArray(backup.profiles)) || !Array.isArray(backup.traceLinks)) {
    throw new Error("Fichier de personnalisation historique invalide.");
  }
  const current = createWorkspaceState(state);
  return restoreWorkspaceBackup(current, {
    format: "paillasse-personal-workspace",
    schemaVersion: 1,
    exportedAt: backup.exportedAt || null,
    activeProfileId: backup.activeProfileId,
    profiles: backup.profiles,
    documents: backup.documents || {},
    promptLibrary: backup.promptLibrary || [],
    activePromptId: backup.activePromptId || null,
    traceLinks: backup.traceLinks,
    communityProposals: current.communityProposals
  });
}
