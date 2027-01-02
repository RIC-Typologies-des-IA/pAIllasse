import { createPresentationSession } from "./presentation.js";

const element = (tag, className = "", text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

const button = (label, action) => {
  const node = element("button", "button button-secondary button-small", label);
  node.type = "button";
  node.addEventListener("click", action);
  return node;
};

const PROTOCOL = "paillasse.workspace-presentation.v1";
const ROUTES = new Set(["/chat", "/documents"]);

/** Same-origin tab adapter. Private resource identifiers and content are never transmitted. */
export function createPresentationWorkspaceControls({ productId, getRoute, navigate }) {
  if (!productId || typeof getRoute !== "function" || typeof navigate !== "function") {
    throw new TypeError("Configuration de présentation incomplète.");
  }
  const participantId = crypto.randomUUID();
  let channel = null;
  let session = null;
  let remoteSnapshot = null;
  let following = false;
  let hasFollowed = false;
  let savedRoute = null;
  let host = false;
  let sessionCode = "";
  let pendingPromotion = false;
  let lastEpoch = 0;
  let lastSequence = -1;
  const pendingPromotions = new Map();

  const panel = element("div", "presentation-controls");
  const code = element("input", "presentation-session-code");
  code.type = "text";
  code.maxLength = 8;
  code.autocomplete = "off";
  code.placeholder = "Code de session";
  code.setAttribute("aria-label", "Code de session de présentation");
  const status = element("span", "presentation-status", "Présentation inactive");
  const actions = element("div", "presentation-actions");
  const create = button("Présenter", createSession);
  const join = button("Rejoindre", joinSession);
  const followButton = button("Suivre", startFollowing);
  const resume = button("Reprendre", startFollowing);
  const leave = button("Quitter le suivi", stopFollowing);
  const end = button("Terminer", endSession);
  const participantSelect = element("select", "presentation-participant-select");
  participantSelect.setAttribute("aria-label", "Participant de présentation");
  const invite = button("Inviter co-présentateur", inviteCoPresenter);
  const transfer = button("Donner la main", requestTransfer);
  const acceptPromotion = button("Accepter la co-présentation", acceptCoPresentation);
  const acceptTransfer = button("Accepter la main", acceptHandoff);
  const roster = element("span", "presentation-roster", "");
  followButton.hidden = true;
  resume.hidden = true;
  leave.hidden = true;
  end.hidden = true;
  participantSelect.hidden = true;
  invite.hidden = true;
  transfer.hidden = true;
  acceptPromotion.hidden = true;
  acceptTransfer.hidden = true;
  roster.hidden = true;
  actions.append(create, code, join, followButton, resume, leave,
    participantSelect, invite, transfer, acceptPromotion, acceptTransfer, end);
  panel.append(actions, roster, status);

  function setStatus(message) { status.textContent = message; }
  function currentSnapshot() { return host ? session?.getSnapshot() || null : remoteSnapshot; }
  function isPresenter() { return currentSnapshot()?.presenters?.includes(participantId) === true; }
  function isLeadPresenter() { return currentSnapshot()?.leadPresenterId === participantId; }
  function closeChannel() { channel?.close(); channel = null; }

  // BroadcastChannel delivery is asynchronous. Keep the channel alive briefly after
  // the terminal notice so followers can restore their saved local workspace.
  function closeChannelAfterBroadcast() {
    const endedChannel = channel;
    if (!endedChannel) return;
    setTimeout(() => {
      if (channel === endedChannel) closeChannel();
    }, 250);
  }

  function sendToCoordinator(message) {
    if (!channel || host) return false;
    channel.postMessage({ protocol: PROTOCOL, ...message });
    return true;
  }

  function broadcastControl(type, detail = {}) {
    if (host && channel) channel.postMessage({ protocol: PROTOCOL, type, ...detail });
  }

  function sendSnapshot() {
    if (!host || !channel || !session) return;
    channel.postMessage({ protocol: PROTOCOL, type: "snapshot", snapshot: session.getSnapshot() });
    updateControls();
  }

  function applySnapshot(snapshot) {
    if (!snapshot || snapshot.projectId !== productId || snapshot.sessionId !== sessionCode || snapshot.status !== "active" ||
        !Number.isSafeInteger(snapshot.epoch) || !Number.isSafeInteger(snapshot.sequence) ||
        snapshot.epoch < lastEpoch || (snapshot.epoch === lastEpoch && snapshot.sequence < lastSequence)) return;
    lastEpoch = snapshot.epoch;
    lastSequence = snapshot.sequence;
    remoteSnapshot = snapshot;
    if (following && ROUTES.has(snapshot.state?.route)) {
      Promise.resolve(navigate(snapshot.state.route, { fromPresentation: true })).then(accepted => {
        if (accepted === false) setStatus("Suivi suspendu : l’espace local ne peut pas être déplacé pour le moment.");
      });
    }
    updateControls();
  }

  function refreshParticipantSelect(snapshot) {
    const selected = participantSelect.value;
    participantSelect.replaceChildren();
    for (const id of snapshot?.participants || []) {
      if (id === participantId) continue;
      const option = element("option", "", id.slice(0, 8));
      option.value = id;
      participantSelect.append(option);
    }
    if ([...participantSelect.options].some(option => option.value === selected)) {
      participantSelect.value = selected;
    }
    participantSelect.disabled = participantSelect.options.length === 0;
  }

  function updateControls() {
    const snapshot = currentSnapshot();
    const connected = Boolean(channel);
    create.hidden = connected;
    join.hidden = connected;
    code.hidden = connected;
    followButton.hidden = !connected || host || following || !remoteSnapshot || hasFollowed;
    resume.hidden = !connected || host || following || !remoteSnapshot || !hasFollowed;
    leave.hidden = !following;
    end.hidden = !connected || !isPresenter();
    participantSelect.hidden = !connected || !isLeadPresenter() ||
      !snapshot?.participants?.some(id => id !== participantId);
    acceptPromotion.hidden = !pendingPromotion;
    acceptTransfer.hidden = snapshot?.pendingTransfer?.to !== participantId;
    roster.hidden = !snapshot;
    if (snapshot) {
      refreshParticipantSelect(snapshot);
      roster.textContent = "Présentateurs : " + snapshot.presenters.map(id => id.slice(0, 8)).join(", ");
    }
    const selected = participantSelect.value;
    invite.hidden = participantSelect.hidden || !selected || snapshot?.presenters?.includes(selected);
    transfer.hidden = participantSelect.hidden || !selected;
  }

  function handleCoordinatorMessage(message) {
    if (!host || !session) return;
    const snapshot = session.getSnapshot();
    try {
      if (message.type === "hello") {
        if (typeof message.participantId !== "string") return;
        session.addParticipant(message.participantId);
        sendSnapshot();
      } else if (message.type === "promote-intent") {
        if (message.epoch !== snapshot.epoch || message.actorId !== snapshot.leadPresenterId ||
            !snapshot.participants.includes(message.participantId) ||
            snapshot.presenters.includes(message.participantId)) return;
        pendingPromotions.set(message.participantId, { actorId: message.actorId, epoch: snapshot.epoch });
        broadcastControl("promote-invite", { actorId: message.actorId, participantId: message.participantId, epoch: snapshot.epoch });
      } else if (message.type === "promote-accept") {
        const invitation = pendingPromotions.get(message.participantId);
        if (!invitation || invitation.actorId !== snapshot.leadPresenterId ||
            invitation.epoch !== snapshot.epoch || message.epoch !== snapshot.epoch) return;
        session.addCoPresenter(invitation.actorId, message.participantId, { accepted: true });
        pendingPromotions.delete(message.participantId);
        sendSnapshot();
      } else if (message.type === "transfer-request") {
        if (message.epoch !== snapshot.epoch) return;
        session.requestTransfer(message.actorId, message.participantId);
        sendSnapshot();
      } else if (message.type === "transfer-accept") {
        if (message.epoch !== snapshot.epoch) return;
        session.acceptTransfer(message.participantId);
        sendSnapshot();
      } else if (message.type === "command-intent") {
        if (message.epoch !== snapshot.epoch) return;
        const command = session.command(message.actorId, "navigate", message.payload, message.commandId);
        if (command) sendSnapshot();
      } else if (message.type === "end-intent") {
        if (message.epoch !== snapshot.epoch) return;
        session.end(message.actorId);
        broadcastControl("ended");
        closeChannelAfterBroadcast();
        session = null;
        host = false;
        remoteSnapshot = null;
        setStatus("Présentation terminée.");
        updateControls();
      }
    } catch (error) {
      setStatus(error?.message || "Commande de présentation refusée.");
    }
  }

  function createSession() {
    if (channel) return;
    sessionCode = crypto.randomUUID().replaceAll("-", "").slice(0, 8).toUpperCase();
    code.value = sessionCode;
    channel = new BroadcastChannel("paillasse-presentation:" + sessionCode);
    host = true;
    session = createPresentationSession({
      sessionId: sessionCode, projectId: productId,
      coordinatorId: participantId, leadPresenterId: participantId,
      initialState: { route: getRoute() }
    });
    channel.onmessage = event => {
      if (event.data?.protocol === PROTOCOL) handleCoordinatorMessage(event.data);
    };
    setStatus("Session créée · code " + sessionCode + " · onglets du même navigateur et de cette origine.");
    updateControls();
  }

  function joinSession() {
    if (channel) return;
    const value = code.value.trim().toUpperCase();
    if (!/^[A-F0-9]{8}$/.test(value)) {
      setStatus("Saisissez un code de session valide.");
      return;
    }
    sessionCode = value;
    channel = new BroadcastChannel("paillasse-presentation:" + sessionCode);
    host = false;
    channel.onmessage = event => {
      const message = event.data;
      if (message?.protocol !== PROTOCOL) return;
      if (message.type === "snapshot") applySnapshot(message.snapshot);
      if (message.type === "promote-invite" &&
          message.participantId === participantId &&
          message.actorId === remoteSnapshot?.leadPresenterId &&
          message.epoch === remoteSnapshot?.epoch) {
        pendingPromotion = true;
        setStatus("Le présentateur vous propose de devenir co-présentateur.");
        updateControls();
      }
      if (message.type === "ended") {
        stopFollowing();
        remoteSnapshot = null;
        pendingPromotion = false;
        setStatus("La présentation est terminée.");
        closeChannel();
        updateControls();
      }
    };
    channel.postMessage({ protocol: PROTOCOL, type: "hello", participantId });
    setStatus("Demande de connexion envoyée · en attente du présentateur.");
    updateControls();
  }

  function startFollowing() {
    if (host || !remoteSnapshot || following) return;
    savedRoute = getRoute();
    const route = remoteSnapshot.state?.route;
    if (!ROUTES.has(route)) {
      setStatus("Cette destination n'est pas disponible dans cet espace.");
      return;
    }
    Promise.resolve(navigate(route, { fromPresentation: true })).then(accepted => {
      if (accepted === false) {
        savedRoute = null;
        setStatus("Suivi impossible : votre espace personnel a été conservé.");
        return;
      }
      following = true;
      hasFollowed = true;
      setStatus("Vous suivez la présentation · vous pouvez quitter ou reprendre à tout moment.");
      updateControls();
    });
  }

  function stopFollowing() {
    if (!following) return;
    following = false;
    const previous = savedRoute;
    savedRoute = null;
    if (ROUTES.has(previous)) Promise.resolve(navigate(previous, { fromPresentation: true })).catch(() => {});
    setStatus("Suivi quitté · votre espace personnel est restauré.");
    updateControls();
  }

  function inviteCoPresenter() {
    const target = participantSelect.value;
    if (!target || !isLeadPresenter()) return;
    if (host) {
      const leadId = session.getSnapshot().leadPresenterId;
      const epoch = session.getSnapshot().epoch;
      pendingPromotions.set(target, { actorId: leadId, epoch });
      broadcastControl("promote-invite", { actorId: leadId, participantId: target, epoch });
    } else {
      sendToCoordinator({ type: "promote-intent", actorId: participantId, participantId: target, epoch: remoteSnapshot.epoch });
    }
    setStatus("Invitation de co-présentation envoyée.");
  }

  function acceptCoPresentation() {
    if (!pendingPromotion) return;
    sendToCoordinator({ type: "promote-accept", participantId, epoch: remoteSnapshot?.epoch });
    pendingPromotion = false;
    setStatus("Acceptation envoyée au présentateur.");
    updateControls();
  }

  function requestTransfer() {
    const target = participantSelect.value;
    if (!target || !isLeadPresenter()) return;
    if (host) {
      session.requestTransfer(participantId, target);
      sendSnapshot();
    } else {
      sendToCoordinator({ type: "transfer-request", actorId: participantId, participantId: target, epoch: remoteSnapshot?.epoch });
    }
    setStatus("Demande de transfert envoyée.");
  }

  function acceptHandoff() {
    if (remoteSnapshot?.pendingTransfer?.to !== participantId) return;
    sendToCoordinator({ type: "transfer-accept", participantId, epoch: remoteSnapshot?.epoch });
    setStatus("Acceptation du transfert envoyée.");
  }

  function publishNavigation(route) {
    if (!ROUTES.has(route)) return;
    if (host && session && isPresenter()) {
      const command = session.command(participantId, "navigate", { route }, crypto.randomUUID());
      if (command) sendSnapshot();
    } else if (!host && isPresenter()) {
      sendToCoordinator({
        type: "command-intent", actorId: participantId,
        commandId: crypto.randomUUID(), epoch: remoteSnapshot?.epoch, payload: { route }
      });
    }
  }

  function endSession() {
    if (!isPresenter()) return;
    if (host) {
      session.end(participantId);
      broadcastControl("ended");
      closeChannelAfterBroadcast();
      session = null;
      host = false;
      remoteSnapshot = null;
      setStatus("Présentation terminée.");
      updateControls();
    } else {
      sendToCoordinator({ type: "end-intent", actorId: participantId, epoch: remoteSnapshot?.epoch });
    }
  }

  function dispose() {
    if (following) stopFollowing();
    closeChannel();
    session = null;
    host = false;
  }

  updateControls();
  return Object.freeze({
    element: panel, publishNavigation, dispose,
    get following() { return following; },
    get isPresenter() { return isPresenter(); },
    get sessionCode() { return sessionCode; }
  });
}
