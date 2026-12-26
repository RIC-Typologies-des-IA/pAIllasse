import { createPresentationFollower, createPresentationSession } from "./src/collaboration/presentation.js";

const $ = selector => document.querySelector(selector);
const participants = [
  { id: "alice", name: "Alice", local: { route: "/personal/alice", panel: "profil" }, follower: null },
  { id: "bob", name: "Bob", local: { route: "/personal/bob", panel: "notes" }, follower: null },
  { id: "carol", name: "Carol", local: { route: "/personal/carol", panel: "historique" }, follower: null }
];
const room = createPresentationSession({
  sessionId: "demo-session", projectId: "demo-project", coordinatorId: "alice",
  participants: participants.map(item => item.id),
  initialState: { route: "/chat", resourceId: "conversation-demo" }
});
let commandCounter = 0;
let ended = false;
const log = message => {
  const item = document.createElement("li");
  item.textContent = message;
  $("#log").prepend(item);
};
const status = message => { $("#status").textContent = message; };

for (const participant of participants) {
  participant.follower = createPresentationFollower({
    captureLocalState: () => participant.local,
    restoreLocalState: value => { participant.local = value; },
    applyPresentationState: value => { participant.local = value; }
  });
}

function updateFollowers(snapshot) {
  for (const participant of participants) {
    if (participant.follower.following) participant.follower.update(snapshot);
  }
  render();
}
function render() {
  const snapshot = room.getSnapshot();
  $("#shared-state").replaceChildren();
  const state = document.createElement("div");
  state.innerHTML = "";
  const heading = document.createElement("strong");
  heading.textContent = snapshot.state.route;
  const detail = document.createElement("p");
  detail.textContent = "Ressource : " + (snapshot.state.resourceId || "aucune") +
    " · Séquence : " + snapshot.sequence + " · Époque : " + snapshot.epoch;
  const leader = document.createElement("p");
  leader.textContent = "Présentateur principal : " + snapshot.leadPresenterId +
    " · Présentateurs : " + snapshot.presenters.join(", ");
  state.append(heading, detail, leader);
  $("#shared-state").append(state);
  const actorSelect = $("#command-as");
  const selectedActor = actorSelect.value;
  actorSelect.replaceChildren();
  for (const id of snapshot.presenters) {
    const option = document.createElement("option");
    option.value = id;
    option.textContent = id;
    actorSelect.append(option);
  }
  actorSelect.value = snapshot.presenters.includes(selectedActor) ? selectedActor : snapshot.leadPresenterId;
  actorSelect.disabled = ended || snapshot.presenters.length < 2;
  $("#participants").replaceChildren();
  for (const participant of participants) {
    const row = document.createElement("div");
    row.className = "demo-participant";
    const copy = document.createElement("div");
    const name = document.createElement("strong");
    name.textContent = participant.name;
    const local = document.createElement("small");
    local.textContent = participant.follower.following
      ? "Suit la présentation · " + participant.local.route
      : "Autonome · " + participant.local.route;
    copy.append(name, local);
    const actions = document.createElement("div");
    if (snapshot.presenters.includes(participant.id)) {
      const badge = document.createElement("span");
      badge.className = "demo-badge";
      badge.textContent = participant.id === snapshot.leadPresenterId ? "Présentateur principal" : "Co-présentateur";
      actions.append(badge);
    } else {
      const toggle = document.createElement("button");
      toggle.className = "button button-small " + (participant.follower.following ? "button-secondary" : "button-primary");
      toggle.type = "button";
      toggle.textContent = participant.follower.following ? "Quitter" : "Suivre";
      toggle.addEventListener("click", () => {
        if (participant.follower.following) {
          participant.follower.leave();
          log(participant.name + " quitte le suivi et retrouve son interface.");
        } else {
          participant.follower.follow(room.getSnapshot());
          log(participant.name + " suit la présentation.");
        }
        render();
      });
      actions.append(toggle);
    }
    row.append(copy, actions);
    $("#participants").append(row);
  }
  $("#transfer").disabled = ended || snapshot.leadPresenterId !== "alice" || !snapshot.participants.includes("bob");
  $("#transfer").textContent = snapshot.leadPresenterId === "bob" ? "Bob a la main" : "Donner la main à Bob";
  $("#add-co").disabled = ended || snapshot.presenters.includes("carol");
  $("#end").disabled = ended;
}
function navigate(actorId, route) {
  if (ended) return;
  const command = room.command(actorId, "navigate", {
    route, resourceId: route === "/chat" ? "conversation-demo" : route.slice(1) + "-demo"
  }, "demo-command-" + (++commandCounter));
  log(actorId + " commande " + route + " · séquence " + command.sequence);
}

for (const button of document.querySelectorAll("[data-nav]")) {
  button.addEventListener("click", () => {
    navigate($("#command-as").value || room.getSnapshot().leadPresenterId, button.dataset.nav);
  });
}
$("#transfer").addEventListener("click", () => {
  room.requestTransfer(room.getSnapshot().leadPresenterId, "bob");
  room.acceptTransfer("bob");
  log("Alice transfère la présentation à Bob. L'état courant est conservé.");
  status("Bob a repris la présentation sans interrompre les suiveurs.");
  render();
});
$("#add-co").addEventListener("click", () => {
  room.addCoPresenter(room.getSnapshot().leadPresenterId, "carol", { accepted: true });
  log("Carol accepte de devenir co-présentatrice.");
  status("Carol peut maintenant piloter la même présentation.");
  render();
});
$("#end").addEventListener("click", () => {
  room.end(room.getSnapshot().leadPresenterId);
  ended = true;
  for (const participant of participants) participant.follower.leave();
  log("La présentation est terminée ; les interfaces personnelles sont restaurées.");
  status("Session terminée.");
  render();
});
room.subscribe(event => {
  if (event.type === "command") updateFollowers(event.snapshot);
});
participants[1].follower.follow(room.getSnapshot());
participants[2].follower.follow(room.getSnapshot());
log("Démonstration initialisée : Bob et Carol suivent Alice.");
render();
