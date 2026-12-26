import { createPresentationSession, createPresentationFollower } from "./presentation.js";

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

/**
 * Same-origin, same-browser-tab transport for the real application workspaces.
 * It shares only the workspace kind (/chat or /documents), never private resource IDs.
 * This is deliberately not advertised as a multi-device transport.
 */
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
  const follow = button("Suivre", startFollowing);
  const leave = button("Quitter le suivi", stopFollowing);
  const resume = button("Reprendre", startFollowing);
  const end = button("Terminer", endSession);
  follow.hidden = true;
  leave.hidden = true;
  resume.hidden = true;
  end.hidden = true;
  actions.append(create, code, join, follow, resume, leave, end);
  panel.append(actions, status);

  function setStatus(message) { status.textContent = message; }

  function closeChannel() {
    channel?.close();
    channel = null;
  }

  function sendSnapshot(type = "snapshot") {
    if (!host || !channel || !session) return;
    channel.postMessage({ protocol: "paillasse.workspace-presentation.v1", type, snapshot: session.getSnapshot() });
  }

  function applySnapshot(snapshot) {
    if (!snapshot || snapshot.projectId !== productId || snapshot.status !== "active") return;
    remoteSnapshot = snapshot;
    if (following) {
      const route = snapshot.state?.route;
      if (route === "/chat" || route === "/documents") {
        Promise.resolve(navigate(route, { fromPresentation: true })).then(accepted => {
          if (accepted === false) setStatus("Suivi suspendu : navigation locale non autorisée (modifications à préserver).");
        });
      }
    }
    updateControls();
  }

  function updateControls() {
    create.hidden = Boolean(channel);
    join.hidden = Boolean(channel);
    code.hidden = Boolean(channel);
    follow.hidden = !channel || host || following || !remoteSnapshot || hasFollowed;
    resume.hidden = !channel || host || following || !remoteSnapshot || !hasFollowed;
    leave.hidden = !following;
    end.hidden = !host;
  }

  function createSession() {
    if (channel) return;
    sessionCode = crypto.randomUUID().replaceAll("-", "").slice(0, 8).toUpperCase();
    code.value = sessionCode;
    channel = new BroadcastChannel("paillasse-presentation:" + sessionCode);
    host = true;
    session = createPresentationSession({
      sessionId: sessionCode,
      projectId: productId,
      coordinatorId: participantId,
      leadPresenterId: participantId,
      initialState: { route: getRoute() }
    });
    channel.onmessage = event => {
      const message = event.data;
      if (message?.protocol !== "paillasse.workspace-presentation.v1" || message.type !== "hello") return;
      if (session.addParticipant(message.participantId)) sendSnapshot();
    };
    setStatus("Session créée · code " + sessionCode + " · partage limité à cet onglet et aux onglets de cette origine.");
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
      if (message?.protocol !== "paillasse.workspace-presentation.v1") return;
      if (message.type === "snapshot") applySnapshot(message.snapshot);
      if (message.type === "ended") {
        stopFollowing();
        remoteSnapshot = null;
        setStatus("La présentation est terminée.");
        closeChannel();
        updateControls();
      }
    };
    channel.postMessage({
      protocol: "paillasse.workspace-presentation.v1",
      type: "hello",
      participantId
    });
    setStatus("Demande de connexion envoyée · en attente du présentateur.");
    updateControls();
  }

  function startFollowing() {
    if (host || !remoteSnapshot || following) return;
    savedRoute = getRoute();
    const route = remoteSnapshot.state?.route;
    if (route !== "/chat" && route !== "/documents") {
      setStatus("Cette destination n'est pas disponible dans cet espace.");
      return;
    }
    Promise.resolve(navigate(route, { fromPresentation: true })).then(accepted => {
      if (accepted === false) {
        savedRoute = null;
        setStatus("Suivi impossible : vos modifications locales ont été conservées.");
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
    if (previous === "/chat" || previous === "/documents") {
      Promise.resolve(navigate(previous, { fromPresentation: true })).catch(() => {});
    }
    setStatus("Suivi quitté · votre espace personnel est restauré.");
    updateControls();
  }

  function publishNavigation(route) {
    if (!host || !session || (route !== "/chat" && route !== "/documents")) return;
    const command = session.command(participantId, "navigate", { route }, crypto.randomUUID());
    if (command) sendSnapshot("snapshot");
  }

  function endSession() {
    if (!host || !session) return;
    session.end(participantId);
    channel?.postMessage({ protocol: "paillasse.workspace-presentation.v1", type: "ended" });
    closeChannel();
    session = null;
    host = false;
    remoteSnapshot = null;
    setStatus("Présentation terminée.");
    updateControls();
  }

  function dispose() {
    if (following) stopFollowing();
    closeChannel();
    session = null;
    host = false;
  }

  updateControls();
  return Object.freeze({
    element: panel,
    publishNavigation,
    dispose,
    get following() { return following; },
    get isPresenter() { return host; },
    get sessionCode() { return sessionCode; }
  });
}
