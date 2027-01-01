import { createLocalParticipantIdentity } from "../collaboration/identity-vault.js";
import { createPresentationFollower } from "../collaboration/presentation.js";
import { createBlock, createBlockDocument } from "../documents/block-model.js";
import { createProjectCatalogEntry, createProjectCatalogCollection, listProjectCatalogEntries, listProjectCatalogCollections, renameProjectCatalogEntry, archiveProjectCatalogEntry, moveProjectCatalogEntry } from "../documents/project-catalog.js";
import {
  createLocalProject, listLocalProjects, createProjectSharePackage,
  createProjectRoomInvitation, acceptProjectSharePackage, openLocalProjectRoom,
  openLocalProjectPresentationRoom, listProjectMembers, revokeProjectMember, PROJECT_CATALOG_RESOURCE_ID
} from "../documents/project-space.js";

const el = (tag, className = "", text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
const button = (label, className, action) => {
  const node = el("button", className, label);
  node.type = "button";
  if (action) node.addEventListener("click", action);
  return node;
};
const input = (placeholder, label, value = "") => {
  const node = el("input", "project-field");
  node.placeholder = placeholder;
  node.setAttribute("aria-label", label);
  node.value = value;
  return node;
};
const textarea = (placeholder, label) => {
  const node = el("textarea", "project-field");
  node.placeholder = placeholder;
  node.setAttribute("aria-label", label);
  return node;
};

export async function renderProjectsWorkspace({ root, product, storageState, onBack }) {
  const database = storageState.db;
  const productId = product.id;
  const identity = await createLocalParticipantIdentity(database, productId);
  let projects = await listLocalProjects(database, productId);
  let room = null;
  let presentation = null;
  let activeInvitation = null;
  let presentationFollower = null;
  let presentationSnapshot = null;
  let hasFollowedPresentation = false;
  let pendingPromotion = false;
  let presentationScrollHandler = null;
  let presentationScrollTimer = null;
  let activeProject = null;
  let activeResourceId = PROJECT_CATALOG_RESOURCE_ID;
  const peerStates = new Map();
  const peerSelections = new Map();
  let catalogListing = null;
  let unsubscribeBlocks = null;
  let unsubscribeComments = null;
  let invitation = null;
  let sharePackageText = "";

  const topbar = el("header", "topbar");
  const brand = el("div", "brand");
  const logo = el("img", "ric-logo");
  logo.src = "./ric-logo.png";
  logo.alt = "Réseau Intelligence de la Complexité";
  logo.width = 58;
  logo.height = 62;
  const brandText = el("div", "brand-text");
  brandText.append(el("div", "brand-copy", product.identity.title), el("p", "brand-subtitle", "Laboratoire IA du RIC"));
  brand.append(logo, brandText);
  topbar.append(brand, button("Chat", "button button-secondary", () => leaveRoom().then(() => {
    invitation?.secret?.fill(0);
    invitation = null;
    activeInvitation = null;
    onBack?.();
  })),
    el("span", "platform-label", "pAIllasse · Projets"));

  const page = el("main", "projects-workspace");
  const status = el("p", "project-status", "Les projets et leurs documents sont conservés localement et synchronisés entre participants autorisés.");
  const listPanel = el("section", "project-panel");
  const listHeading = el("h1", "", "Mes projets");
  const list = el("div", "project-list");
  listPanel.append(listHeading, list);

  const createPanel = el("section", "project-panel");
  createPanel.append(el("h2", "", "Créer un projet"));
  const projectTitle = input("Nom du projet", "Nom du projet");
  const projectDescription = textarea("Description facultative", "Description du projet");
  const relays = input("wss://relay.example,wss://relay-two.example", "Relais Nostr sécurisés");
  const createButton = button("Créer le projet", "button button-primary", async () => {
    try {
      const relayList = relays.value.split(",").map(value => value.trim()).filter(Boolean);
      const project = await createLocalProject(database, productId, {
        title: projectTitle.value,
        description: projectDescription.value,
        relays: relayList
      });
      projects = await listLocalProjects(database, productId);
      renderProjectList();
      status.textContent = "Projet créé. Pour inviter un participant, utilisez sa clé publique pAIllasse.";
      await selectProject(project.id);
    } catch (error) {
      status.textContent = error?.message || "Création du projet impossible.";
    }
  });
  createPanel.append(projectTitle, projectDescription, relays, createButton);

  const joinPanel = el("section", "project-panel");
  joinPanel.append(el("h2", "", "Rejoindre un projet"));
  const packageInput = textarea("Collez le paquet JSON reçu du propriétaire du projet.", "Paquet d'invitation et grant");
  const joinButton = button("Vérifier et rejoindre", "button button-primary", async () => {
    try {
      const accepted = await acceptProjectSharePackage(database, productId, packageInput.value);
      projects = await listLocalProjects(database, productId);
      renderProjectList();
      invitation = accepted.invitation;
      await openProject(accepted.project, invitation);
    } catch (error) {
      status.textContent = error?.message || "Impossible de rejoindre ce projet.";
    }
  });
  joinPanel.append(packageInput, joinButton);

  const detail = el("section", "project-detail");
  detail.hidden = true;
  page.append(status, listPanel, createPanel, joinPanel, detail);
  root.replaceChildren(topbar, page);

  function renderProjectList() {
    list.replaceChildren();
    if (!projects.length) {
      list.append(el("p", "project-empty", "Aucun projet pour le moment."));
      return;
    }
    for (const project of projects) {
      const row = el("article", "project-list-item");
      const copy = el("div", "project-list-copy");
      copy.append(el("strong", "", project.title || "Projet sans titre"),
        el("small", "", project.localRoleId === "owner" ? "Propriétaire" : "Participant · " + (project.localRoleId || "accès local")));
      if (project.description) copy.append(el("p", "", project.description));
      row.append(copy, button("Ouvrir", "button button-secondary", async () => {
        try {
          if (project.localRoleId === "owner") {
            status.textContent = "Créez un lien d'invitation pour ouvrir la salle et partager son secret avec un participant autorisé.";
            await selectProject(project.id);
          } else {
            status.textContent = "Pour rouvrir cette salle, collez un nouveau paquet d'invitation émis par le propriétaire.";
          }
        } catch (error) { status.textContent = error?.message || "Ouverture impossible."; }
      }));
      list.append(row);
    }
  }

  async function selectProject(projectId) {
    activeProject = projects.find(project => project.id === projectId);
    if (!activeProject) throw new Error("Projet introuvable.");
    detail.replaceChildren();
    detail.hidden = false;
    detail.append(el("h2", "", activeProject.title), el("p", "", activeProject.description || "Aucune description."));
    const invitePanel = el("section", "project-invite-panel");
    invitePanel.append(el("h3", "", "Document partagé"));
    invitePanel.append(el("p", "", "Ouvrez d'abord le document pour travailler seul ou avec des participants déjà invités."));
    invitePanel.append(button("Ouvrir le document", "button button-secondary", async () => {
      try {
        if (!invitation || invitation.expiresAt <= Date.now()) {
          invitation?.secret?.fill(0);
          invitation = await createProjectRoomInvitation(database, productId, activeProject.id);
        }
        await openProject(activeProject, invitation);
      } catch (error) { status.textContent = error?.message || "Ouverture du document impossible."; }
    }));
    invitePanel.append(el("h3", "", "Inviter un participant"));
    invitePanel.append(el("p", "", "Le participant doit d'abord copier sa clé publique depuis son environnement pAIllasse, puis vous la transmettre. Le grant sera signé pour cette identité précise."));
    const participantKey = textarea("Collez la clé publique JWK JSON du participant.", "Clé publique du participant");
    const role = el("select", "project-field");
    role.setAttribute("aria-label", "Rôle du participant");
    for (const value of activeProject.roles.filter(item => item.id !== "owner")) {
      const option = el("option", "", value.label);
      option.value = value.id;
      role.append(option);
    }
    const invitationOutput = textarea("Le paquet d'invitation signé apparaîtra ici.", "Paquet d'invitation");
    invitationOutput.readOnly = true;
    const openWithInvitation = button("Ouvrir la salle avec ce lien", "button button-secondary", async () => {
      if (!invitation) return;
      try {
        const selectedInvitation = invitation;
        await openProject(activeProject, selectedInvitation);
      } catch (error) { status.textContent = error?.message || "Ouverture de la salle impossible."; }
    });
    openWithInvitation.disabled = !invitation;
    const generate = button("Générer le paquet d'invitation", "button button-primary", async () => {
      try {
        const created = await createProjectSharePackage(database, productId, activeProject.id, {
          participantPublicKey: participantKey.value,
          roleId: role.value,
          baseUrl: location.href.split("#")[0],
          invitation
        });
        invitation = created.invitation;
        sharePackageText = created.packageText;
        invitationOutput.value = created.packageText;
        openWithInvitation.disabled = false;
        status.dataset.kind = "success";
        status.textContent = "Paquet signé créé. Vous pouvez le transmettre même avant d'ouvrir la salle.";
      } catch (error) {
        status.dataset.kind = "error";
        status.textContent = error?.message || "Création du lien impossible.";
      }
    });
    if (invitation) invitationOutput.value = sharePackageText;
    invitePanel.append(participantKey, role, generate, openWithInvitation, invitationOutput,
      button("Copier le paquet", "button button-secondary", async () => {
        if (!invitationOutput.value) return;
        try {
          await navigator.clipboard.writeText(invitationOutput.value);
          status.textContent = "Paquet copié. Transmettez-le au participant concerné.";
        } catch { status.textContent = "Copie impossible : sélectionnez et copiez le texte manuellement."; }
      }));
    detail.append(invitePanel);

    const membersPanel = el("section", "project-invite-panel");
    membersPanel.append(el("h3", "", "Membres et accès"));
    const members = await listProjectMembers(database, productId, activeProject.id);
    if (!members.length) membersPanel.append(el("p", "", "Aucun accès externe n'a encore été accordé."));
    for (const member of members) {
      const row = el("article", "project-member");
      const roleName = activeProject.roles.find(item => item.id === member.roleId)?.label || member.roleId;
      const key = member.subjectPublicKey && typeof member.subjectPublicKey === "object"
        ? JSON.stringify(member.subjectPublicKey) : "clé publique invalide";
      const grantLabel = String(member.grantId || "grant inconnu");
      row.append(el("strong", "", roleName + " · " + member.status),
        el("small", "", "Clé participante : " + key.slice(0, 42) + "…"),
        el("small", "", "Grant : " + grantLabel.slice(0, 12)));
      if (member.status === "active") {
        row.append(button("Révoquer l'accès", "button button-danger button-small", async () => {
          if (!globalThis.confirm("Révoquer cet accès ? Le participant ne pourra plus se reconnecter à ce projet.")) return;
          try {
            await revokeProjectMember(database, productId, activeProject.id, member.grantId);
            status.textContent = "Accès révoqué. La révocation est signée et sera vérifiée à chaque nouvelle connexion.";
            await selectProject(activeProject.id);
          } catch (error) { status.textContent = error?.message || "Révocation impossible."; }
        }));
      }
      membersPanel.append(row);
    }
    detail.append(membersPanel);
    if (activeProject.localRoleId === "owner" && (!invitation || invitation.expiresAt <= Date.now())) {
      invitation?.secret?.fill(0);
      invitation = await createProjectRoomInvitation(database, productId, activeProject.id);
    }
    invitePanel.append(button("Ouvrir la bibliothèque documentaire", "button button-primary", async () => {
      try { await openProject(activeProject, invitation); }
      catch (error) { status.textContent = error?.message || "Ouverture de la bibliothèque impossible."; }
    }));
  }

  async function openProject(project, invite) {
    await openResource(project, invite, PROJECT_CATALOG_RESOURCE_ID);
  }

  async function openDocument(resourceId, title, create = false) {
    if (!activeProject || !invitation) throw new Error("Une invitation de salle valide est requise.");
    const initialDocument = create ? createBlockDocument({
      id: activeProject.id + ":" + resourceId,
      title,
      blocks: [createBlock("paragraph", { text: "" })]
    }) : null;
    await openResource(activeProject, invitation, resourceId, initialDocument);
  }

  async function openResource(project, invite, resourceId, initialDocument = null) {
    if (room) await leaveRoom();
    activeProject = project;
    activeInvitation = invite;
    activeResourceId = resourceId;
    detail.hidden = false;
    peerStates.clear();
    peerSelections.clear();
    const connecting = el("section", "project-room");
    connecting.append(el("h2", "", project.title), el("p", "", "Connexion à la salle documentaire sécurisée…"));
    detail.replaceChildren(connecting);
    room = await openLocalProjectRoom(database, productId, project.id, {
      invitation: invite,
      resourceId,
      initialDocument,
      onPeerState: state => {
        if (!room || activeProject?.id !== project.id) return;
        if (state.state === "closed" || state.state === "denied" || state.state === "datachannel-closed") peerStates.delete(state.peerId);
        else peerStates.set(state.peerId, state.state);
        renderRoomStatus(state);
      },
      onPeerPresence: ({ peerId, presence }) => {
        if (presence === null) peerSelections.delete(peerId);
        else peerSelections.set(peerId, presence);
        if (activeResourceId !== PROJECT_CATALOG_RESOURCE_ID) refreshRemoteSelections();
      },
      onError: error => { status.textContent = error?.message || "Erreur de collaboration."; },
      onPersistenceError: error => {
        if (error) status.textContent = "Erreur de sauvegarde locale : " + error.message;
      }
    });
    presentationFollower = createPresentationFollower({
      captureLocalState: () => ({ scrollTop: detail.scrollTop, scrollLeft: detail.scrollLeft }),
      restoreLocalState: saved => {
        detail.scrollTop = saved.scrollTop;
        detail.scrollLeft = saved.scrollLeft;
      },
      applyPresentationState: state => {
        if (state.resourceId && state.resourceId !== project.id + ":" + project.documentResourceId) return;
        if (state.route !== "/projects") return;
        detail.scrollTop = state.scroll.y;
        detail.scrollLeft = state.scroll.x;
      }
    });
    renderRoom();
    unsubscribeBlocks = room.blocks.observe(() => {
      if (activeResourceId === PROJECT_CATALOG_RESOURCE_ID) renderCatalog();
      else renderDocument();
    });
    unsubscribeComments = room.comments.observe(() => renderComments());
    status.textContent = "Salle ouverte. Les droits proviennent de l'identité et du grant vérifiés.";
  }

  function renderRoomStatus(state) {
    const peerStatus = detail.querySelector(".project-peer-status");
    if (peerStatus) {
      const connected = new Set(room.connectedPeerIds);
      const known = new Set([...room.peerIds, ...peerStates.keys()]);
      peerStatus.replaceChildren(el("strong", "", "Présence en direct · " + connected.size + " participant(s) connecté(s)"));
      const names = el("ul", "project-presence-list");
      for (const peerId of known) {
        const stateLabel = connected.has(peerId) ? "Connecté" : peerStates.get(peerId) || "Connexion en cours";
        names.append(el("li", "", "Participant · " + String(peerId).slice(0, 12) + "… · " + stateLabel));
      }
      if (!known.size) names.append(el("li", "", "Vous êtes seul dans cette salle."));
      peerStatus.append(names);
    }
  }

  function localProjectPermissions() {
    const role = activeProject?.roles?.find(item => item.id === activeProject.localRoleId);
    if (Array.isArray(role?.permissions)) {
      const permissions = [...role.permissions];
      if (activeProject?.localRoleId === "owner" && !permissions.includes("present")) permissions.push("present");
      return permissions;
    }
    if (activeProject?.localRoleId === "owner") return ["read", "write", "invite", "manage_members", "present"];
    if (activeProject?.localRoleId === "presenter") return ["read", "present"];
    return ["read"];
  }

  async function ensurePresentation() {
    if (presentation) return presentation;
    if (!activeProject || !activeInvitation) {
      throw new Error("Ouvrez d'abord un document de projet avec une invitation valide.");
    }
    presentation = await openLocalProjectPresentationRoom(database, productId, activeProject.id, {
      invitation: activeInvitation,
      onSnapshot: snapshot => {
        presentationSnapshot = snapshot;
        if (!snapshot) {
          if (presentationFollower?.following) {
            try { presentationFollower.leave(); } catch {}
          }
          hasFollowedPresentation = false;
          pendingPromotion = false;
        }
        if (snapshot?.pendingPromotion === true) pendingPromotion = true;
        if (snapshot?.presenters?.includes(presentation?.localParticipantId)) pendingPromotion = false;
        if (presentationFollower?.following && snapshot?.state) {
          try { presentationFollower.update(snapshot); } catch {}
        }
        renderPresentationControls();
      },
      onPeerState: () => renderPresentationControls(),
      onError: error => { status.textContent = error?.message || "Erreur de présentation."; }
    });
    renderPresentationControls();
    return presentation;
  }

  function renderPresentationControls() {
    const panel = detail.querySelector(".project-presentation-controls");
    if (!panel) return;
    const candidate = presentationSnapshot || presentation?.getSnapshot() || null;
    const snapshot = candidate?.status === "active" ? candidate : null;
    const statusLine = panel.querySelector(".project-presentation-status");
    if (statusLine) {
      statusLine.textContent = snapshot
        ? "Présentateurs : " + snapshot.presenters.map(id => id.slice(0, 8)).join(", ") +
          " · séquence " + snapshot.epoch + ":" + snapshot.sequence
        : "Aucune présentation active.";
    }
    const canPresent = presentation?.localPermissions?.includes("present") ?? localProjectPermissions().includes("present");
    const start = panel.querySelector('[data-action="start"]');
    const join = panel.querySelector('[data-action="join"]');
    const follow = panel.querySelector('[data-action="follow"]');
    const leave = panel.querySelector('[data-action="leave"]');
    const resume = panel.querySelector('[data-action="resume"]');
    const end = panel.querySelector('[data-action="end"]');
    if (start) start.hidden = !canPresent || Boolean(snapshot);
    if (join) join.hidden = Boolean(snapshot);
    if (follow) follow.hidden = !snapshot || presentation?.isCoordinator ||
      snapshot.leadPresenterId === presentation?.localParticipantId ||
      presentationFollower?.following || hasFollowedPresentation;
    if (leave) leave.hidden = !presentationFollower?.following;
    if (resume) resume.hidden = !snapshot || presentation?.isCoordinator ||
      snapshot.leadPresenterId === presentation?.localParticipantId ||
      presentationFollower?.following || !hasFollowedPresentation;
    if (end) end.hidden = !snapshot || !snapshot.presenters.includes(presentation?.localParticipantId);
    const acceptPromotion = panel.querySelector('[data-action="accept-promotion"]');
    if (acceptPromotion) acceptPromotion.hidden = !pendingPromotion || !presentation;
    const peerSelect = panel.querySelector(".project-presentation-peer-select");
    const selectedPeer = peerSelect?.value || "";
    if (peerSelect && presentation) {
      peerSelect.replaceChildren();
      for (const peerId of presentation.presenterPeerIds) {
        if (peerId === presentation.localParticipantId) continue;
        const option = el("option", "", peerId.slice(0, 12));
        option.value = peerId;
        peerSelect.append(option);
      }
      if ([...peerSelect.options].some(option => option.value === selectedPeer)) peerSelect.value = selectedPeer;
      peerSelect.hidden = !snapshot || snapshot.leadPresenterId !== presentation.localParticipantId;
      peerSelect.disabled = peerSelect.options.length === 0;
    } else if (peerSelect) peerSelect.hidden = true;
    const inviteCoPresenter = panel.querySelector('[data-action="invite-co-presenter"]');
    if (inviteCoPresenter) inviteCoPresenter.hidden = !snapshot ||
      snapshot.leadPresenterId !== presentation?.localParticipantId || !peerSelect?.value ||
      snapshot.presenters.includes(peerSelect.value);
    const transfer = panel.querySelector('[data-action="transfer"]');
    if (transfer) transfer.hidden = !snapshot ||
      snapshot.leadPresenterId !== presentation?.localParticipantId || !peerSelect?.value;
    const acceptTransfer = panel.querySelector('[data-action="accept-transfer"]');
    if (acceptTransfer) acceptTransfer.hidden = !snapshot ||
      snapshot.pendingTransfer?.to !== presentation?.localParticipantId;
  }

  function createPresentationControls(panel) {
    const presentationPanel = el("section", "project-presentation-controls");
    presentationPanel.append(el("h3", "", "Présentation du projet"));
    const presentationStatus = el("p", "project-presentation-status", "Aucune présentation active.");
    const startPresentation = button("Démarrer la présentation", "button button-secondary", async () => {
      try {
        const transport = await ensurePresentation();
        presentationSnapshot = transport.startPresentation({
          route: "/projects",
          resourceId: activeProject.id + ":" + activeProject.documentResourceId,
          scroll: { x: detail.scrollLeft, y: detail.scrollTop },
          options: { synchronizeScroll: true, synchronizeSelection: false }
        });
        renderPresentationControls();
      } catch (error) { status.textContent = error?.message || "Démarrage impossible."; }
    });
    startPresentation.dataset.action = "start";
    const joinPresentation = button("Rejoindre la présentation", "button button-secondary", async () => {
      try {
        const transport = await ensurePresentation();
        await transport.join();
        status.textContent = "Recherche d'une présentation active dans ce projet…";
      } catch (error) { status.textContent = error?.message || "Connexion à la présentation impossible."; }
    });
    joinPresentation.dataset.action = "join";
    const followPresentation = button("Suivre", "button button-secondary", () => {
      const snapshot = presentation?.getSnapshot();
      if (!snapshot) return;
      try {
        presentationFollower.follow(snapshot);
        hasFollowedPresentation = true;
        renderPresentationControls();
      } catch (error) { status.textContent = error?.message || "Suivi impossible."; }
    });
    followPresentation.dataset.action = "follow";
    const leavePresentation = button("Quitter le suivi", "button button-secondary", () => {
      presentationFollower?.leave();
      renderPresentationControls();
    });
    leavePresentation.dataset.action = "leave";
    const resumePresentation = button("Reprendre le suivi", "button button-secondary", () => {
      const snapshot = presentation?.getSnapshot();
      if (!snapshot) return;
      try { presentationFollower.resume(snapshot); renderPresentationControls(); }
      catch (error) { status.textContent = error?.message || "Reprise impossible."; }
    });
    resumePresentation.dataset.action = "resume";
    const peerSelect = el("select", "project-field project-presentation-peer-select");
    peerSelect.setAttribute("aria-label", "Participant de présentation");
    peerSelect.hidden = true;
    peerSelect.addEventListener("change", renderPresentationControls);
    const inviteCoPresenter = button("Inviter comme co-présentateur", "button button-secondary", () => {
      try { presentation?.inviteCoPresenter(peerSelect.value); }
      catch (error) { status.textContent = error?.message || "Invitation impossible."; }
    });
    inviteCoPresenter.dataset.action = "invite-co-presenter";
    const transfer = button("Donner la main", "button button-secondary", () => {
      try { presentation?.requestTransfer(peerSelect.value); }
      catch (error) { status.textContent = error?.message || "Transfert impossible."; }
    });
    transfer.dataset.action = "transfer";
    const acceptTransfer = button("Accepter la main", "button button-secondary", () => {
      try { presentation?.acceptTransfer(); }
      catch (error) { status.textContent = error?.message || "Acceptation impossible."; }
    });
    acceptTransfer.dataset.action = "accept-transfer";
    const acceptPromotion = button("Accepter la co-présentation", "button button-secondary", () => {
      try {
        presentation?.acceptCoPresentation();
        pendingPromotion = false;
        renderPresentationControls();
      } catch (error) { status.textContent = error?.message || "Acceptation impossible."; }
    });
    acceptPromotion.dataset.action = "accept-promotion";
    const endPresentation = button("Terminer la présentation", "button button-secondary", () => {
      try { presentation?.end(); }
      catch (error) { status.textContent = error?.message || "Fin impossible."; }
    });
    endPresentation.dataset.action = "end";
    presentationPanel.append(presentationStatus, startPresentation, joinPresentation,
      peerSelect, inviteCoPresenter, transfer, acceptTransfer,
      followPresentation, leavePresentation, resumePresentation, acceptPromotion, endPresentation);
    panel.append(presentationPanel);
    presentationScrollHandler = () => {
      if (presentationScrollTimer !== null) clearTimeout(presentationScrollTimer);
      presentationScrollTimer = setTimeout(() => {
        presentationScrollTimer = null;
        const snapshot = presentation?.getSnapshot();
        if (!snapshot || snapshot.status !== "active" ||
            (presentationFollower?.following && snapshot.leadPresenterId !== presentation.localParticipantId) ||
            !snapshot.presenters.includes(presentation.localParticipantId) ||
            !snapshot.state.options.synchronizeScroll) return;
        try { presentation.command("scroll", { x: detail.scrollLeft, y: detail.scrollTop }); }
        catch (error) { status.textContent = error?.message || "Synchronisation du défilement impossible."; }
      }, 100);
    };
    detail.addEventListener("scroll", presentationScrollHandler, { passive: true });
    renderPresentationControls();
  }

  function renderRoom() {
    const panel = el("section", "project-room");
    panel.append(el("h2", "", activeResourceId === PROJECT_CATALOG_RESOURCE_ID ? activeProject.title : "Document · " + activeProject.title));
    if (sharePackageText) {
      const share = el("section", "project-invite-panel");
      share.append(el("h3", "", "Lien et autorisation à transmettre"));
      const packageView = textarea("Paquet d'invitation signé", "Paquet d'invitation");
      packageView.value = sharePackageText;
      packageView.readOnly = true;
      share.append(packageView, button("Copier le paquet", "button button-secondary", async () => {
        try {
          await navigator.clipboard.writeText(sharePackageText);
          status.textContent = "Paquet copié. Transmettez-le au participant concerné.";
        } catch { status.textContent = "Copie impossible : sélectionnez et copiez le texte manuellement."; }
      }));
      panel.append(share);
    }
    const peerStatus = el("div", "project-peer-status");
    panel.append(peerStatus);
    renderRoomStatus();
    if (activeResourceId === PROJECT_CATALOG_RESOURCE_ID) {
      renderCatalogRoom(panel);
      detail.replaceChildren(panel);
      renderRoomStatus();
      renderCatalog();
      return;
    }

    if (activeResourceId === activeProject.documentResourceId) createPresentationControls(panel);
    const editor = el("div", "project-document-editor");
    editor.dataset.role = room.permissions.includes("write") ? "write" : "read";
    const title = el("input", "project-document-title");
    title.setAttribute("aria-label", "Titre du document partagé");
    const saveTitle = () => {
      if (room.permissions.includes("write")) room.blocks.setTitle(title.value);
    };
    title.addEventListener("change", saveTitle);
    const blocks = el("div", "project-document-blocks");
    const blockType = el("select", "project-field");
    blockType.setAttribute("aria-label", "Type de bloc à ajouter");
    for (const [value, label] of [["paragraph","Paragraphe"],["heading","Titre"],["quote","Citation"],["code","Code"],["list-item","Élément de liste"],["divider","Séparateur"],["table","Tableau"]]) {
      const option = el("option", "", label); option.value = value; blockType.append(option);
    }
    const addBlock = button("+ Ajouter un bloc", "button button-secondary", () => {
      if (!room.permissions.includes("write")) return;
      const type = blockType.value;
      const attrs = type === "heading" ? { level: 2 } : type === "list-item" ? { ordered: false } : type === "code" ? { language: "text" } : {};
      room.blocks.insertBlock(createBlock(type, { attrs }));
    });
    addBlock.hidden = !room.permissions.includes("write");
    const comments = el("section", "project-document-comments");
    comments.append(el("h3", "", "Commentaires partagés"));
    const footer = el("div", "project-room-footer");
    if (activeProject.localRoleId === "owner") {
      footer.append(button("Inviter un participant", "button button-secondary", async () => {
        await leaveRoom();
        await selectProject(activeProject.id);
      }));
    }
    footer.append(button("Fermer la salle", "button button-secondary", () => leaveRoom()));
    footer.append(button("Retour à la bibliothèque", "button button-secondary", async () => {
      await openProject(activeProject, invitation);
    }));
    editor.append(title, blockType, blocks, addBlock, comments, footer);
    panel.append(editor);
    detail.replaceChildren(panel);
    renderPresentationControls();
    renderRoomStatus();
    renderDocument();
    renderComments();
  }

  function publishTextSelection(blockId, textarea) {
    if (!room || !room.permissions.includes("read")) return;
    try {
      const selection = room.blocks.createRelativeTextSelection(
        blockId, textarea.selectionStart, textarea.selectionEnd
      );
      room.publishPresence({
        kind: "text-selection", blockId,
        start: Array.from(selection.start), end: Array.from(selection.end)
      });
    } catch (error) {
      status.textContent = error?.message || "Publication de la sélection impossible.";
    }
  }

  function renderRemoteSelections(blockId, article) {
    for (const [peerId, presence] of peerSelections) {
      if (presence.blockId !== blockId) continue;
      try {
        const resolved = room.blocks.resolveRelativeTextSelection(
          blockId, Uint8Array.from(presence.start), Uint8Array.from(presence.end)
        );
        if (resolved.status !== "resolved") continue;
        const label = el("small", "project-remote-selection");
        const quote = resolved.quote ? " sélectionne « " + resolved.quote.slice(0, 120) +
          (resolved.quote.length > 120 ? "…" : "") + " »" : " positionne son curseur dans ce bloc";
        label.textContent = "Participant " + String(peerId).slice(0, 12) + "…" + quote;
        article.append(label);
      } catch {}
    }
  }

  function refreshRemoteSelections() {
    const container = detail.querySelector(".project-document-blocks");
    if (!container) return;
    for (const article of container.querySelectorAll(".project-rich-block[data-block-id]")) {
      for (const label of article.querySelectorAll(".project-remote-selection")) label.remove();
      renderRemoteSelections(article.dataset.blockId, article);
    }
  }

  function renderDocument() {
    if (!room) return;
    let snapshot;
    try { snapshot = room.blocks.snapshot(); }
    catch {
      const blocks = detail.querySelector(".project-document-blocks");
      if (blocks) blocks.replaceChildren(el("p", "", "En attente du document partagé…"));
      return;
    }
    const title = detail.querySelector(".project-document-title");
    if (title && document.activeElement !== title) title.value = snapshot.title;
    const container = detail.querySelector(".project-document-blocks");
    if (!container) return;
    const focusedElement = document.activeElement;
    const focusedBlock = focusedElement?.dataset?.blockId || focusedElement?.dataset?.cellBlockId;
    const focusedCell = focusedElement?.dataset?.cellBlockId ? [Number(focusedElement.dataset.rowIndex), Number(focusedElement.dataset.cellIndex)] : null;
    const selection = focusedElement instanceof HTMLTextAreaElement || focusedElement instanceof HTMLInputElement
      ? [focusedElement.selectionStart, focusedElement.selectionEnd] : null;
    container.replaceChildren();
    for (const block of snapshot.blocks) {
      const article = el("article", "project-rich-block project-block-" + block.type);
      article.dataset.blockId = block.id;
      const toolbar = el("div", "project-block-toolbar");
      toolbar.append(el("span", "project-block-kind", ({paragraph:"Paragraphe",heading:"Titre",quote:"Citation",code:"Code","list-item":"Liste",divider:"Séparateur",table:"Tableau"})[block.type] || block.type));
      if (room.permissions.includes("write")) {
        const index = snapshot.blocks.findIndex(item => item.id === block.id);
        toolbar.append(button("↑", "button button-small button-secondary", () => { if (index > 0) room.blocks.moveBlock(block.id, index - 1); }),
          button("↓", "button button-small button-secondary", () => { if (index < snapshot.blocks.length - 1) room.blocks.moveBlock(block.id, index + 1); }),
          button("Supprimer", "button button-small button-secondary", () => room.blocks.deleteBlock(block.id)));
      }
      article.append(toolbar);
      if (block.type === "divider") {
        article.append(el("hr"));
        container.append(article);
        continue;
      }
      if (block.type === "table") {
        const table = el("table", "project-editable-table");
        block.rows.forEach((row, rowIndex) => {
          const tr = el("tr");
          row.forEach((value, cellIndex) => {
            const td = el("td");
            const cell = el("input", "project-table-cell");
            cell.value = value;
            cell.dataset.cellBlockId = block.id;
            cell.dataset.rowIndex = String(rowIndex);
            cell.dataset.cellIndex = String(cellIndex);
            cell.setAttribute("aria-label", "Cellule " + (rowIndex + 1) + ", " + (cellIndex + 1));
            cell.readOnly = !room.permissions.includes("write");
            cell.addEventListener("input", () => { if (room?.permissions.includes("write")) room.blocks.updateTableCell(block.id, rowIndex, cellIndex, cell.value); });
            if (focusedBlock === block.id && focusedCell?.[0] === rowIndex && focusedCell?.[1] === cellIndex && selection) {
              queueMicrotask(() => { cell.focus(); cell.setSelectionRange(selection[0], selection[1]); });
            }
            td.append(cell); tr.append(td);
          });
          table.append(tr);
        });
        article.append(table);
        if (room.permissions.includes("write")) {
          article.append(button("+ Ligne", "button button-small button-secondary", () => room.blocks.insertTableRow(block.id, block.rows.length)),
            button("+ Colonne", "button button-small button-secondary", () => room.blocks.insertTableColumn(block.id, block.rows[0].length)),
            button("− Ligne", "button button-small button-secondary", () => { if (block.rows.length > 2) room.blocks.deleteTableRow(block.id, block.rows.length - 1); }),
            button("− Colonne", "button button-small button-secondary", () => { if (block.rows[0].length > 1) room.blocks.deleteTableColumn(block.id, block.rows[0].length - 1); }));
        }
        container.append(article);
        continue;
      }
      const wrapper = block.type === "quote" ? el("blockquote", "project-rich-quote") :
        block.type === "code" ? el("pre", "project-rich-code") :
        block.type === "heading" ? el("div", "project-rich-heading") :
        block.type === "list-item" ? el("div", "project-rich-list-item") : el("div", "project-rich-paragraph");
      const textarea = el("textarea", "project-document-text");
      textarea.value = block.text;
      textarea.dataset.blockId = block.id;
      textarea.setAttribute("aria-label", block.type === "heading" ? "Texte du titre" : "Bloc documentaire");
      textarea.readOnly = !room.permissions.includes("write");
      textarea.rows = Math.max(2, Math.min(12, block.text.split("\n").length + 1));
      if (block.type === "heading") textarea.placeholder = "Titre de section";
      if (block.type === "code") textarea.spellcheck = false;
      textarea.addEventListener("input", () => {
        if (room?.permissions.includes("write")) room.blocks.replaceBlockText(block.id, textarea.value);
        publishTextSelection(block.id, textarea);
      });
      for (const eventName of ["select", "keyup", "mouseup", "focus"]) {
        textarea.addEventListener(eventName, () => publishTextSelection(block.id, textarea));
      }
      textarea.addEventListener("blur", () => {
        try { room?.publishPresence(null); } catch {}
      });
      wrapper.append(textarea); article.append(wrapper);
      renderRemoteSelections(block.id, article);
      const askChat = button("Interroger le chat sur la sélection", "button button-secondary button-small", async () => {
        const start = textarea.selectionStart;
        const end = textarea.selectionEnd;
        if (start === end) {
          status.textContent = "Sélectionnez d'abord le passage à transmettre au chat.";
          textarea.focus();
          return;
        }
        const quote = textarea.value.slice(start, end);
        if (!quote.trim()) {
          status.textContent = "La sélection ne contient aucun texte à transmettre.";
          return;
        }
        if (quote.length > 20_000) {
          status.textContent = "La sélection dépasse la limite de 20 000 caractères.";
          return;
        }
        const context = {
          type: "document-selection", documentId: activeResourceId,
          documentTitle: snapshot.title, blockId: block.id, quote,
          source: "project", projectId: activeProject.id,
          projectTitle: activeProject.title, resourceId: activeResourceId
        };
        try {
          await leaveRoom();
          invitation?.secret?.fill(0);
          invitation = null;
          await onBack?.(context);
        } catch (error) {
          status.textContent = error?.message || "Transmission au chat impossible.";
        }
      });
      article.append(askChat);
      container.append(article);
      if (room.permissions.includes("write")) {
        const comment = button("Commenter la sélection", "button button-secondary button-small", () => {
          const start = textarea.selectionStart;
          const end = textarea.selectionEnd;
          if (start === end) {
            status.textContent = "Sélectionnez un passage avant de le commenter.";
            textarea.focus();
            return;
          }
          const body = globalThis.prompt("Votre commentaire sur le passage sélectionné :");
          if (body === null || !body.trim()) return;
          try {
            room.comments.createComment({
              blockId: block.id, start, end, body, authorId: identity.id
            });
            status.textContent = "Commentaire partagé ajouté.";
          } catch (error) { status.textContent = error?.message || "Ajout du commentaire impossible."; }
        });
        container.append(comment);
      }
      if (focusedBlock === block.id && selection) {
        textarea.focus();
        textarea.setSelectionRange(selection[0], selection[1]);
      }
    }
  }

  function renderComments() {
    if (!room) return;
    const section = detail.querySelector(".project-document-comments");
    if (!section) return;
    section.replaceChildren(el("h3", "", "Commentaires partagés"));
    const threads = room.comments.listComments();
    if (!threads.length) section.append(el("p", "", "Aucun commentaire pour le moment."));
    for (const thread of threads) {
      const item = el("article", "project-comment");
      item.append(el("blockquote", "", "« " + thread.anchor.quote + " »"),
        el("strong", "", thread.body),
        el("small", "", thread.status === "resolved" ? "Résolu" : "Ouvert"));
      for (const reply of thread.replies) item.append(el("p", "", reply.body));
      if (room.permissions.includes("write")) {
        const actions = el("div", "project-comment-actions");
        if (thread.status === "open") actions.append(button("Répondre", "button button-secondary button-small", () => {
          const body = globalThis.prompt("Votre réponse :");
          if (body === null || !body.trim()) return;
          try {
            room.comments.replyToComment(thread.id, { body, authorId: identity.id });
          } catch (error) { status.textContent = error?.message || "Réponse impossible."; }
        }));
        actions.append(button(thread.status === "resolved" ? "Rouvrir" : "Résoudre", "button button-secondary button-small", () => {
          try { room.comments.setCommentResolved(thread.id, thread.status !== "resolved"); }
          catch (error) { status.textContent = error?.message || "Mise à jour impossible."; }
        }));
        item.append(actions);
      }
      section.append(item);
    }
  }

  function renderCatalogRoom(panel) {
    const intro = el("p", "", "Bibliothèque collaborative : les entrées sont synchronisées dans le catalogue partagé du projet.");
    const createPanel = el("section", "project-library-create");
    const collectionTitleInput = input("Nom de la collection", "Nom de la collection");
    const createCollection = button("Créer une collection", "button button-secondary", () => {
      if (!room?.permissions.includes("write")) return;
      try {
        const collectionId = "collection-" + crypto.randomUUID();
        room.blocks.insertBlock(createProjectCatalogCollection({ collectionId, title: collectionTitleInput.value }));
        collectionTitleInput.value = "";
        renderCatalog();
        status.textContent = "Collection créée dans le catalogue partagé.";
      } catch (error) { status.textContent = error?.message || "Création de la collection impossible."; }
    });
    createCollection.disabled = !room.permissions.includes("write");
    const titleInput = input("Nom du nouveau document", "Nom du nouveau document");
    const create = button("Créer un document", "button button-primary", async () => {
      if (!room?.permissions.includes("write")) return;
      const title = titleInput.value.trim();
      if (!title) { status.textContent = "Donnez un titre au document."; return; }
      const resourceId = "doc-" + crypto.randomUUID();
      const entry = createProjectCatalogEntry({ resourceId, title });
      room.blocks.insertBlock(entry);
      try { await openDocument(resourceId, title, room.permissions.includes("write")); }
      catch (error) { status.textContent = error?.message || "Création du document impossible."; }
    });
    create.disabled = !room.permissions.includes("write");
    createPanel.append(el("h4", "", "Collections"), collectionTitleInput, createCollection,
      el("h4", "", "Nouveau document"), titleInput, create);
    panel.append(intro, createPanel, el("h3", "", "Documents du projet"));
    catalogListing = el("div", "project-library-list");
    panel.append(catalogListing);
    const footer = el("div", "project-room-footer");
    if (activeProject.localRoleId === "owner") {
      footer.append(button("Invitations et membres", "button button-secondary", async () => {
        await leaveRoom();
        await selectProject(activeProject.id);
      }));
    }
    footer.append(button("Fermer la salle", "button button-secondary", () => leaveRoom()));
    panel.append(footer);
  }

  function renderCatalog() {
    if (!room || activeResourceId !== PROJECT_CATALOG_RESOURCE_ID || !catalogListing) return;
    let snapshot;
    try { snapshot = room.blocks.snapshot(); }
    catch {
      catalogListing.replaceChildren(el("p", "", "Synchronisation du catalogue en cours…"));
      return;
    }
    const entries = listProjectCatalogEntries(snapshot);
    const collections = listProjectCatalogCollections(snapshot);
    catalogListing.replaceChildren();
    const groups = [{ id: null, title: "Sans collection" },
      ...collections.map(collection => ({ id: collection.collectionId, title: collection.title }))];
    for (const group of groups) {
      const groupEntries = entries.filter(entry => (entry.collectionId || null) === group.id);
      if (!groupEntries.length && group.id !== null) continue;
      const section = el("section", "project-library-collection");
      section.dataset.collectionId = group.id || "";
      section.append(el("h4", "", group.title));
      for (const entry of groupEntries) {
        const row = el("article", "project-library-item");
        row.append(el("strong", "", entry.title),
          button("Ouvrir", "button button-secondary", async () => {
            try {
              await openDocument(entry.resourceId, entry.title,
                room.permissions.includes("write") && entry.resourceId !== activeProject.documentResourceId);
            } catch (error) { status.textContent = error?.message || "Ouverture du document impossible."; }
          }));
        if (room.permissions.includes("write")) {
          const collectionSelect = el("select", "project-field");
          collectionSelect.setAttribute("aria-label", "Collection du document " + entry.title);
          const unfiled = el("option", "", "Sans collection");
          unfiled.value = "";
          collectionSelect.append(unfiled);
          for (const collection of collections) {
            const option = el("option", "", collection.title);
            option.value = collection.collectionId;
            collectionSelect.append(option);
          }
          collectionSelect.value = entry.collectionId || "";
          collectionSelect.addEventListener("change", () => {
            try { moveProjectCatalogEntry(room.blocks, entry.id, collectionSelect.value || null); }
            catch (error) { status.textContent = error?.message || "Déplacement impossible."; }
          });
          row.append(collectionSelect,
            button("Renommer", "button button-small button-secondary", () => {
              const nextTitle = globalThis.prompt("Nouveau titre du document :", entry.title);
              if (nextTitle === null || !nextTitle.trim()) return;
              renameProjectCatalogEntry(room.blocks, entry.id, nextTitle);
            }), button("Archiver", "button button-small button-secondary", () => {
              archiveProjectCatalogEntry(room.blocks, entry.id);
            }));
        }
        section.append(row);
      }
      catalogListing.append(section);
    }
    if (!entries.length) catalogListing.append(el("p", "project-empty", "Aucun document dans ce projet."));
  }

  async function leaveRoom() {
    if (presentationFollower?.following) {
      try { presentationFollower.leave(); } catch {}
    }
    if (presentationScrollHandler) detail.removeEventListener("scroll", presentationScrollHandler);
    presentationScrollHandler = null;
    if (presentationScrollTimer !== null) clearTimeout(presentationScrollTimer);
    presentationScrollTimer = null;
    presentationFollower = null;
    presentationSnapshot = null;
    hasFollowedPresentation = false;
    pendingPromotion = false;
    if (presentation) {
      const currentPresentation = presentation;
      presentation = null;
      try { await currentPresentation.close(); } catch {}
      presentationSnapshot = null;
      hasFollowedPresentation = false;
      pendingPromotion = false;
    }
    activeInvitation = null;
    unsubscribeBlocks?.();
    unsubscribeComments?.();
    unsubscribeBlocks = null;
    unsubscribeComments = null;
    peerSelections.clear();
    if (room) {
      const current = room;
      room = null;
      try { await current.close(); } catch (error) {
        status.textContent = "La fermeture n'a pas pu vider toutes les mises à jour : " + error.message;
      }
    }
  }

  function dispose() {
    const closing = leaveRoom();
    invitation?.secret?.fill(0);
    invitation = null;
    return closing;
  }

  renderProjectList();
  const copyIdentity = button("Copier ma clé publique", "button button-secondary", async () => {
    const value = JSON.stringify(identity.publicKey);
    try {
      await navigator.clipboard.writeText(value);
      status.textContent = "Clé publique copiée. Vous pouvez la transmettre à un propriétaire de projet.";
    } catch {
      status.textContent = "Clé publique : " + value;
    }
  });
  listPanel.append(copyIdentity);
  return { dispose };
}
