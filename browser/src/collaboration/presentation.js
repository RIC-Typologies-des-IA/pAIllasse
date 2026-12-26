const MAX_ID_LENGTH = 128;
const MAX_ROUTE_LENGTH = 2048;
const COMMAND_KINDS = new Set(["navigate", "scroll", "set-options"]);

function identifier(value, label) {
  if (typeof value !== "string" || !value.trim() || value.length > MAX_ID_LENGTH) {
    throw new TypeError(label + " invalide.");
  }
  return value;
}

function safeRoute(value) {
  if (typeof value !== "string" || !value.startsWith("/") || value.length > MAX_ROUTE_LENGTH ||
      value.startsWith("//") || /[\u0000-\u001f\\]/.test(value)) {
    throw new TypeError("Destination de présentation invalide.");
  }
  return value;
}

function clone(value) {
  return structuredClone(value);
}

function normalizeState(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("Un état initial de présentation est requis.");
  }
  const route = safeRoute(value.route || "/");
  const resourceId = value.resourceId == null ? null : identifier(value.resourceId, "resourceId");
  const viewId = value.viewId == null ? null : identifier(value.viewId, "viewId");
  const anchor = value.anchor == null ? null : identifier(value.anchor, "anchor");
  const scroll = value.scroll == null ? { x: 0, y: 0 } : value.scroll;
  if (!scroll || !Number.isFinite(scroll.x) || !Number.isFinite(scroll.y) ||
      Math.abs(scroll.x) > 10_000_000 || Math.abs(scroll.y) > 10_000_000) {
    throw new TypeError("Position de défilement invalide.");
  }
  const options = value.options ?? {};
  if (!options || typeof options !== "object" || Array.isArray(options) ||
      (options.synchronizeScroll !== undefined && typeof options.synchronizeScroll !== "boolean") ||
      (options.synchronizeSelection !== undefined && typeof options.synchronizeSelection !== "boolean")) {
    throw new TypeError("Options de présentation invalides.");
  }
  return {
    route, resourceId, viewId, anchor,
    scroll: { x: scroll.x, y: scroll.y },
    options: {
      synchronizeScroll: options.synchronizeScroll === true,
      synchronizeSelection: options.synchronizeSelection === true
    }
  };
}

function snapshotOf(state) {
  return clone(state);
}

/**
 * Deterministic, transport-independent presentation state machine.
 * A single coordinator serializes accepted commands; adapters must only relay
 * committed snapshots/commands and must never apply unsequenced local intents.
 */
export function createPresentationSession({
  sessionId,
  projectId,
  coordinatorId,
  leadPresenterId = coordinatorId,
  presenters = [leadPresenterId],
  participants = [leadPresenterId],
  initialState = { route: "/" },
  now = () => Date.now()
} = {}) {
  identifier(sessionId, "sessionId");
  identifier(projectId, "projectId");
  identifier(coordinatorId, "coordinatorId");
  identifier(leadPresenterId, "leadPresenterId");
  if (!Array.isArray(participants) || !Array.isArray(presenters) ||
      participants.length === 0 || presenters.length === 0) {
    throw new TypeError("Participants et présentateurs doivent être des listes non vides.");
  }
  const members = new Set(participants.map(id => identifier(id, "participantId")));
  const speakers = new Set(presenters.map(id => identifier(id, "presenterId")));
  if (members.size !== participants.length || speakers.size !== presenters.length ||
      [...speakers].some(id => !members.has(id)) || !members.has(leadPresenterId) ||
      !speakers.has(leadPresenterId) || !members.has(coordinatorId)) {
    throw new TypeError("Composition initiale de session incohérente.");
  }

  let state = normalizeState(initialState);
  let epoch = 1;
  let sequence = 0;
  let status = "active";
  let lastCommand = null;
  let pendingTransfer = null;
  const seenCommands = new Set();
  const listeners = new Set();

  function emit(type, detail = {}) {
    const event = Object.freeze({ type, snapshot: getSnapshot(), ...detail });
    for (const listener of [...listeners]) {
      try { listener(event); } catch {}
    }
  }

  function assertActive() {
    if (status !== "active") throw new Error("La session de présentation n'est plus active.");
  }

  function getSnapshot() {
    return Object.freeze({
      sessionId, projectId, coordinatorId, leadPresenterId,
      epoch, sequence, status,
      presenters: [...speakers].sort(),
      participants: [...members].sort(),
      state: snapshotOf(state),
      lastCommand: lastCommand ? clone(lastCommand) : null,
      pendingTransfer: pendingTransfer ? clone(pendingTransfer) : null
    });
  }

  function commit(actorId, kind, payload, commandId) {
    assertActive();
    identifier(actorId, "actorId");
    identifier(commandId, "commandId");
    if (!speakers.has(actorId)) throw new Error("Ce participant ne peut pas piloter la présentation.");
    if (seenCommands.has(commandId)) throw new Error("Commande déjà traitée.");
    if (!COMMAND_KINDS.has(kind)) throw new TypeError("Type de commande inconnu.");
    const next = snapshotOf(state);
    if (kind === "navigate") {
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new TypeError("Navigation invalide.");
      next.route = safeRoute(payload.route);
      next.resourceId = payload.resourceId == null ? null : identifier(payload.resourceId, "resourceId");
      next.viewId = payload.viewId == null ? null : identifier(payload.viewId, "viewId");
      next.anchor = payload.anchor == null ? null : identifier(payload.anchor, "anchor");
      next.scroll = { x: 0, y: 0 };
    } else if (kind === "scroll") {
      if (!state.options.synchronizeScroll) return null;
      if (!payload || !Number.isFinite(payload.x) || !Number.isFinite(payload.y) ||
          Math.abs(payload.x) > 10_000_000 || Math.abs(payload.y) > 10_000_000) {
        throw new TypeError("Position de défilement invalide.");
      }
      next.scroll = { x: payload.x, y: payload.y };
    } else {
      if (!payload || typeof payload.synchronizeScroll !== "boolean" ||
          typeof payload.synchronizeSelection !== "boolean") {
        throw new TypeError("Options de présentation invalides.");
      }
      next.options = {
        synchronizeScroll: payload.synchronizeScroll,
        synchronizeSelection: payload.synchronizeSelection
      };
    }
    state = normalizeState(next);
    sequence += 1;
    const command = Object.freeze({
      protocol: "paillasse.presentation.v1",
      sessionId, epoch, sequence, commandId, actorId, kind,
      payload: clone(payload), committedAt: now()
    });
    seenCommands.add(commandId);
    lastCommand = command;
    emit("command", { command });
    return clone(command);
  }

  return Object.freeze({
    getSnapshot,
    subscribe(listener) {
      if (typeof listener !== "function") throw new TypeError("Un listener est requis.");
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    addParticipant(participantId) {
      assertActive();
      identifier(participantId, "participantId");
      if (members.has(participantId)) return false;
      members.add(participantId);
      emit("participant-joined", { participantId });
      return true;
    },
    removeParticipant(participantId) {
      assertActive();
      if (!members.has(participantId)) return false;
      if (participantId === coordinatorId) throw new Error("Le séquenceur ne peut pas être retiré pendant la session.");
      if (speakers.has(participantId)) speakers.delete(participantId);
      members.delete(participantId);
      if (pendingTransfer?.to === participantId) pendingTransfer = null;
      if (leadPresenterId === participantId) {
        leadPresenterId = coordinatorId;
        speakers.add(coordinatorId);
        epoch += 1;
      }
      emit("participant-left", { participantId });
      return true;
    },
    addCoPresenter(actorId, participantId, { accepted = false } = {}) {
      if (actorId !== leadPresenterId) throw new Error("Seul le présentateur principal peut ajouter un co-présentateur.");
      if (actorId !== leadPresenterId && !speakers.has(actorId)) throw new Error("Seul un présentateur peut ajouter un co-présentateur.");
      identifier(participantId, "participantId");
      if (!members.has(participantId)) throw new Error("Ce participant n'appartient pas à la session.");
      if (accepted !== true) throw new Error("Le participant doit accepter de devenir co-présentateur.");
      if (speakers.has(participantId)) return false;
      speakers.add(participantId);
      emit("co-presenter-added", { participantId, actorId });
      return true;
    },
    removeCoPresenter(actorId, participantId) {
      assertActive();
      if (actorId !== leadPresenterId) throw new Error("Seul le présentateur principal peut retirer un co-présentateur.");
      if (participantId === leadPresenterId) throw new Error("Transférez la présentation avant de retirer le présentateur principal.");
      const removed = speakers.delete(participantId);
      if (removed) emit("co-presenter-removed", { participantId, actorId });
      return removed;
    },
    requestTransfer(actorId, participantId) {
      assertActive();
      if (actorId !== leadPresenterId) throw new Error("Seul le présentateur principal peut transférer la présentation.");
      identifier(participantId, "participantId");
      if (!members.has(participantId) || participantId === leadPresenterId) throw new Error("Destinataire du transfert invalide.");
      pendingTransfer = { from: actorId, to: participantId, requestedAt: now() };
      emit("transfer-requested", { from: actorId, to: participantId });
      return clone(pendingTransfer);
    },
    acceptTransfer(participantId) {
      assertActive();
      if (!pendingTransfer || pendingTransfer.to !== participantId) throw new Error("Aucun transfert en attente pour ce participant.");
      const previous = leadPresenterId;
      leadPresenterId = participantId;
      speakers.delete(previous);
      speakers.add(participantId);
      epoch += 1;
      pendingTransfer = null;
      emit("transfer-accepted", { from: previous, to: participantId });
      return getSnapshot();
    },
    declineTransfer(participantId) {
      if (!pendingTransfer || pendingTransfer.to !== participantId) return false;
      pendingTransfer = null;
      emit("transfer-declined", { participantId });
      return true;
    },
    command: commit,
    end(actorId) {
      assertActive();
      if (!speakers.has(actorId)) throw new Error("Seul un présentateur peut terminer la présentation.");
      status = "ended";
      pendingTransfer = null;
      emit("ended", { actorId });
      return getSnapshot();
    },
    applyRemoteCommand(command) {
      assertActive();
      if (!command || command.protocol !== "paillasse.presentation.v1" ||
          command.sessionId !== sessionId || command.epoch !== epoch ||
          command.sequence !== sequence + 1 || !speakers.has(command.actorId) ||
          !COMMAND_KINDS.has(command.kind) || seenCommands.has(command.commandId)) {
        throw new Error("Commande distante obsolète, invalide ou hors séquence.");
      }
      // A remote adapter can only replay already committed commands from the coordinator.
      const committed = commit(command.actorId, command.kind, command.payload, command.commandId);
      if (!committed || committed.sequence !== command.sequence) throw new Error("Séquence distante divergente.");
      return committed;
    }
  });
}

export function createPresentationFollower({ captureLocalState, restoreLocalState, applyPresentationState } = {}) {
  if (typeof captureLocalState !== "function" || typeof restoreLocalState !== "function" ||
      typeof applyPresentationState !== "function") {
    throw new TypeError("Les adaptateurs de capture, restauration et application sont obligatoires.");
  }
  let following = false;
  let savedState = null;
  function follow(snapshot) {
    if (following) return false;
    if (!snapshot || !snapshot.state) throw new TypeError("Un instantané de présentation valide est requis.");
    savedState = clone(captureLocalState());
    following = true;
    applyPresentationState(clone(snapshot.state));
    return true;
  }
  function update(snapshot) {
    if (!following) return false;
    if (!snapshot || !snapshot.state) throw new TypeError("Un instantané de présentation valide est requis.");
    applyPresentationState(clone(snapshot.state));
    return true;
  }
  function leave() {
    if (!following) return false;
    const previous = savedState;
    following = false;
    savedState = null;
    restoreLocalState(clone(previous));
    return true;
  }
  return Object.freeze({
    get following() { return following; },
    follow, update, leave,
    resume(snapshot) { return follow(snapshot); }
  });
}
