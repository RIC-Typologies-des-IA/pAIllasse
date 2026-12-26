const $ = selector => document.querySelector(selector);
const PROTOCOL = "paillasse.presentation.tabs.v1";
const params = new URLSearchParams(location.search);
const initialCode = params.get("session") || "";
const initialName = params.get("name") || "Alice";
$("#participant-name").value = initialName.slice(0, 40);
$("#session-code").value = initialCode.slice(0, 64);

let channel = null;
let state = null;
let participantId = null;
let participantName = null;
let following = false;
let savedLocalRoute = null;
let localRoute = "/personnel";
let isHost = false;
let commandCounter = 0;
const log = message => {
  const item = document.createElement("li");
  item.textContent = message;
  $("#log").prepend(item);
};
const status = message => { $("#status").textContent = message; };
const persist = () => {
  if (isHost && state) localStorage.setItem(storageKey(state.sessionId), JSON.stringify(state));
};
const storageKey = id => "paillasse-presentation:" + id;
const send = message => {
  if (!channel) return;
  channel.postMessage({ protocol: PROTOCOL, sessionId: state?.sessionId || message.sessionId, from: participantId, ...message });
};
function applyState(next) {
  if (!next || next.protocol !== PROTOCOL || (state && next.sessionId !== state.sessionId)) return;
  if (state && (next.epoch < state.epoch || (next.epoch === state.epoch && next.sequence < state.sequence))) return;
  state = next;
  if (following || state.presenters.includes(participantId)) localRoute = state.route;
  persist();
  render();
}
function publishSnapshot() {
  persist();
  send({ type: "snapshot", snapshot: state });
}
function render() {
  if (!state) return;
  $("#setup").classList.add("demo-hidden");
  $("#workspace").classList.remove("demo-hidden");
  $("#session-label").textContent = "Session " + state.sessionId + " · " + participantName + " · " + (isHost ? "séquenceur" : "participant");
  $("#local-state").replaceChildren();
  const heading = document.createElement("strong");
  heading.textContent = localRoute;
  const detail = document.createElement("p");
  detail.textContent = "État local de cet onglet" + (following ? " · suivi actif" : "");
  const shared = document.createElement("p");
  shared.textContent = "Présentation : " + state.route + " · séquence " + state.sequence + " · époque " + state.epoch;
  $("#local-state").append(heading, detail, shared);
  $("#follow").disabled = following || state.presenters.includes(participantId) || state.status !== "active";
  $("#leave-follow").disabled = !following;
  $("#navigation-controls").querySelectorAll("button").forEach(button => {
    button.disabled = !state.presenters.includes(participantId) || state.status !== "active";
  });
  $("#handoff").disabled = state.leadPresenterId !== participantId || state.presenters.length < 2 || state.status !== "active";
  $("#end").disabled = !isHost || state.status !== "active";
  const pending = state.pendingTransfer;
  $("#accept-handoff").classList.toggle("demo-hidden", !pending || pending.to !== participantId);
  $("#participants").replaceChildren();
  for (const person of state.participants) {
    const row = document.createElement("div");
    row.className = "demo-participant";
    const copy = document.createElement("div");
    const name = document.createElement("strong");
    name.textContent = person.name + (person.id === participantId ? " (vous)" : "");
    const info = document.createElement("small");
    info.textContent = person.id === state.leadPresenterId ? "Présentateur principal" :
      state.presenters.includes(person.id) ? "Co-présentateur" :
      person.following ? "Suit la présentation" : "Autonome";
    copy.append(name, info);
    row.append(copy);
    if (state.leadPresenterId === participantId && person.id !== participantId && !state.presenters.includes(person.id)) {
      const grant = document.createElement("button");
      grant.className = "button button-small button-secondary";
      grant.type = "button";
      grant.textContent = "Inviter comme co-présentateur";
      grant.addEventListener("click", () => {
        if (isHost) {
          if (!state.presenters.includes(person.id)) {
            state.presenters.push(person.id);
            publishSnapshot();
          }
        } else send({ type: "promote-request", sessionId: state.sessionId, targetId: person.id });
        log(person.name + " est invité comme co-présentateur.");
      });
      row.append(grant);
    }
    $("#participants").append(row);
  }
  $("#follow-status").textContent = following ? "Vous suivez la présentation. Vos commandes personnelles sont suspendues." :
    state.presenters.includes(participantId) ? "Vous pouvez piloter la présentation." : "Votre interface reste indépendante.";
}
function hostCommit(actorId, route) {
  if (!isHost || state.status !== "active" || !state.presenters.includes(actorId) ||
      !["/chat", "/documents", "/experiments"].includes(route)) return;
  state = { ...state, route, sequence: state.sequence + 1, lastActorId: actorId };
  if (state.presenters.includes(participantId)) localRoute = route;
  publishSnapshot();
  send({ type: "command-committed", snapshot: state });
  log(participantName + " a commandé " + route + " · séquence " + state.sequence);
  render();
}
function startSession({ code, name, host }) {
  if (!("BroadcastChannel" in window)) {
    $("#setup-status").textContent = "BroadcastChannel n'est pas disponible dans ce navigateur.";
    return;
  }
  if (!code || !name) {
    $("#setup-status").textContent = "Un nom et un code de session sont requis.";
    return;
  }
  participantId = crypto.randomUUID();
  participantName = name;
  isHost = host;
  channel = new BroadcastChannel("paillasse-presentation:" + code);
  channel.addEventListener("message", event => {
    const message = event.data;
    if (!message || message.protocol !== PROTOCOL || message.sessionId !== code || message.from === participantId) return;
    if (isHost) {
      if (message.type === "join") {
        if (!state.participants.some(person => person.id === message.from)) {
          state.participants.push({ id: message.from, name: String(message.name || "Participant").slice(0, 40), following: false });
          publishSnapshot();
          render();
          log(String(message.name || "Un participant") + " a rejoint la session.");
        } else publishSnapshot();
      } else if (message.type === "follow" || message.type === "leave") {
        const person = state.participants.find(item => item.id === message.from);
        if (!person || state.presenters.includes(message.from)) return;
        person.following = message.type === "follow";
        publishSnapshot();
        render();
      } else if (message.type === "command-intent") {
        hostCommit(message.from, message.route);
      } else if (message.type === "promote-request" && message.from === state.leadPresenterId) {
        const target = state.participants.find(person => person.id === message.targetId);
        if (target && !state.presenters.includes(target.id)) {
          state.presenters.push(target.id);
          publishSnapshot();
          render();
        }
      } else if (message.type === "handoff-request" && message.from === state.leadPresenterId &&
          state.presenters.includes(message.targetId) && message.targetId !== state.leadPresenterId) {
        state.pendingTransfer = { from: message.from, to: message.targetId };
        publishSnapshot();
        send({ type: "handoff-offer", sessionId: state.sessionId, to: message.targetId });
      } else if (message.type === "handoff-accept" && state.pendingTransfer?.to === message.from) {
        const previous = state.leadPresenterId;
        state = { ...state, leadPresenterId: message.from, presenters: [message.from], pendingTransfer: null, epoch: state.epoch + 1 };
        publishSnapshot();
        send({ type: "transfer-accepted", previous, current: message.from, snapshot: state });
        log("Transfert accepté : " + message.name + " reprend la présentation.");
        render();
      }
    }
    if (message.type === "snapshot" || message.type === "command-committed" || message.type === "transfer-accepted") {
      applyState(message.snapshot);
    } else if (message.type === "handoff-offer" && message.to === participantId) {
      state.pendingTransfer = { from: message.from, to: participantId };
      render();
    } else if (message.type === "session-ended") {
      state = { ...state, status: "ended" };
      if (following) leaveFollowing(false);
      status("Session terminée.");
      render();
    }
  });
  if (host) {
    const existing = localStorage.getItem(storageKey(code));
    if (existing) {
      try {
        const previous = JSON.parse(existing);
        if (previous.status === "active") {
          $("#setup-status").textContent = "Ce code possède déjà une session active. Choisissez un autre code.";
          channel.close();
          channel = null;
          return;
        }
      } catch {}
    }
    state = {
      protocol: PROTOCOL, sessionId: code, hostId: participantId,
      leadPresenterId: participantId, presenters: [participantId],
      sequence: 0, epoch: 1, route: "/chat", status: "active",
      participants: [{ id: participantId, name, following: false }], pendingTransfer: null
    };
    localRoute = state.route;
    publishSnapshot();
    status("Session créée. Ouvrez un second onglet avec le même code pour le rejoindre.");
    log("Session créée par " + name + ".");
    render();
  } else {
    const saved = localStorage.getItem(storageKey(code));
    if (saved) {
      try {
        const snapshot = JSON.parse(saved);
        if (snapshot.protocol === PROTOCOL && snapshot.status === "active") applyState(snapshot);
      } catch {}
    }
    send({ type: "join", sessionId: code, name });
    status("Demande de connexion envoyée. La session doit être ouverte dans un autre onglet.");
    log("Connexion à la session " + code + "…");
  }
}
function leaveFollowing(notify = true) {
  if (!following) return;
  following = false;
  localRoute = savedLocalRoute || "/personnel";
  savedLocalRoute = null;
  if (notify) send({ type: "leave", sessionId: state.sessionId });
  render();
}
$("#create-session").addEventListener("click", () => startSession({
  code: $("#session-code").value.trim(), name: $("#participant-name").value.trim(), host: true
}));
$("#join-session").addEventListener("click", () => startSession({
  code: $("#session-code").value.trim(), name: $("#participant-name").value.trim(), host: false
}));
$("#follow").addEventListener("click", () => {
  if (!state || following || state.presenters.includes(participantId)) return;
  savedLocalRoute = localRoute;
  following = true;
  localRoute = state.route;
  send({ type: "follow", sessionId: state.sessionId });
  log("Vous suivez maintenant la présentation.");
  render();
});
$("#leave-follow").addEventListener("click", () => {
  leaveFollowing();
  log("Vous avez quitté le suivi ; votre interface personnelle est restaurée.");
});
document.querySelectorAll("[data-nav]").forEach(button => button.addEventListener("click", () => {
  if (!state?.presenters.includes(participantId)) return;
  const route = button.dataset.nav;
  if (isHost) hostCommit(participantId, route);
  else send({ type: "command-intent", sessionId: state.sessionId, route });
}));
$("#handoff").addEventListener("click", () => {
  const target = state.participants.find(person => person.id !== participantId && state.presenters.includes(person.id));
  if (!target) {
    status("Invitez d'abord un participant comme co-présentateur pour lui transférer la main.");
    return;
  }
  if (isHost) {
    state.pendingTransfer = { from: participantId, to: target.id };
    publishSnapshot();
    send({ type: "handoff-offer", sessionId: state.sessionId, to: target.id });
  } else send({ type: "handoff-request", sessionId: state.sessionId, targetId: target.id });
  status("Proposition envoyée à " + target.name + ".");
  render();
});
$("#accept-handoff").addEventListener("click", () => {
  send({ type: "handoff-accept", sessionId: state.sessionId, name: participantName });
  status("Acceptation envoyée au séquenceur.");
});
$("#end").addEventListener("click", () => {
  if (!isHost) return;
  state.status = "ended";
  publishSnapshot();
  send({ type: "session-ended", sessionId: state.sessionId });
  if (following) leaveFollowing(false);
  status("Session terminée.");
  render();
});
if (initialCode) $("#setup-status").textContent = "Code prérempli : " + initialCode + ". Choisissez Créer ou Rejoindre.";
