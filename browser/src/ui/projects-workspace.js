import { createLocalParticipantIdentity } from "../collaboration/identity-vault.js";
import { createBlock } from "../documents/block-model.js";
import { createPresentationFollower } from "../collaboration/presentation.js";
import {
  createLocalProject, listLocalProjects, createProjectSharePackage,
  createProjectRoomInvitation, acceptProjectSharePackage, openLocalProjectRoom,
  openLocalProjectPresentationRoom,
  listProjectMembers, revokeProjectMember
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
  }

  async function ensurePresentation() {
    if (presentation) return presentation;
    if (!activeProject || !activeInvitation) {
      throw new Error("Ouvrez d'abord le projet avec une invitation valide.");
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

  async function openProject(project, invite) {
    if (room) await leaveRoom();
    activeProject = project;
    activeInvitation = invite;
    detail.hidden = false;
    const connecting = el("section", "project-room");
    connecting.append(el("h2", "", project.title), el("p", "", "Connexion à la salle documentaire sécurisée…"));
    detail.replaceChildren(connecting);
    room = await openLocalProjectRoom(database, productId, project.id, {
      invitation: invite,
      onPeerState: state => {
        if (room && activeProject?.id === project.id) renderRoomStatus(state);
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
        if (state.resourceId && state.resourceId !== project.id + ":main-document") return;
        if (state.route !== "/projects") return;
        detail.scrollTop = state.scroll.y;
        detail.scrollLeft = state.scroll.x;
      }
    });
    renderRoom();
    renderPresentationControls();
    unsubscribeBlocks = room.blocks.observe(() => renderDocument());
    unsubscribeComments = room.comments.observe(() => renderComments());
    status.textContent = "Salle ouverte. Les droits proviennent de l'identité et du grant vérifiés.";
  }

  function renderRoomStatus(state) {
    const peerStatus = detail.querySelector(".project-peer-status");
    if (peerStatus) peerStatus.textContent = "Participants connectés : " + room.connectedPeerIds.length +
      (state?.state ? " · " + state.state : "");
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
    const start = panel.querySelector('[data-action="start"]');
    const join = panel.querySelector('[data-action="join"]');
    const follow = panel.querySelector('[data-action="follow"]');
    const leave = panel.querySelector('[data-action="leave"]');
    const resume = panel.querySelector('[data-action="resume"]');
    const end = panel.querySelector('[data-action="end"]');
    if (start) start.hidden = !room.permissions.includes("present") || Boolean(snapshot);
    if (join) join.hidden = Boolean(snapshot);
    if (follow) follow.hidden = !snapshot || presentation?.isCoordinator ||
      presentationFollower?.following || hasFollowedPresentation;
    if (leave) leave.hidden = !presentationFollower?.following;
    if (resume) resume.hidden = !snapshot || presentation?.isCoordinator ||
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

  function renderRoom() {
    const panel = el("section", "project-room");
    panel.append(el("h2", "", activeProject.title));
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
    const peerStatus = el("p", "project-peer-status", "Participants connectés : " + room.connectedPeerIds.length);
    panel.append(peerStatus);
    const presentationPanel = el("section", "project-presentation-controls");
    presentationPanel.append(el("h3", "", "Présentation du projet"));
    const presentationStatus = el("p", "project-presentation-status", "Aucune présentation active.");
    const startPresentation = button("Démarrer la présentation", "button button-secondary", async () => {
      try {
        const transport = await ensurePresentation();
        presentationSnapshot = transport.startPresentation({
          route: "/projects",
          resourceId: activeProject.id + ":main-document",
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
        transport.join();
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
      }
      catch (error) { status.textContent = error?.message || "Suivi impossible."; }
    });
    followPresentation.dataset.action = "follow";
    const leavePresentation = button("Quitter le suivi", "button button-secondary", () => {
      presentationFollower.leave();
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
    const presentationPeerSelect = el("select", "project-field project-presentation-peer-select");
    presentationPeerSelect.setAttribute("aria-label", "Participant de présentation");
    presentationPeerSelect.hidden = true;
    presentationPeerSelect.addEventListener("change", renderPresentationControls);
    const inviteCoPresenterButton = button("Inviter comme co-présentateur", "button button-secondary", () => {
      try { presentation?.inviteCoPresenter(presentationPeerSelect.value); }
      catch (error) { status.textContent = error?.message || "Invitation impossible."; }
    });
    inviteCoPresenterButton.dataset.action = "invite-co-presenter";
    const transferButton = button("Donner la main", "button button-secondary", () => {
      try { presentation?.requestTransfer(presentationPeerSelect.value); }
      catch (error) { status.textContent = error?.message || "Transfert impossible."; }
    });
    transferButton.dataset.action = "transfer";
    const acceptTransferButton = button("Accepter la main", "button button-secondary", () => {
      try { presentation?.acceptTransfer(); }
      catch (error) { status.textContent = error?.message || "Acceptation impossible."; }
    });
    acceptTransferButton.dataset.action = "accept-transfer";
    const acceptPromotionButton = button("Accepter la co-présentation", "button button-secondary", () => {
      try {
        presentation?.acceptCoPresentation();
        pendingPromotion = false;
        renderPresentationControls();
      } catch (error) { status.textContent = error?.message || "Acceptation impossible."; }
    });
    acceptPromotionButton.dataset.action = "accept-promotion";
    const endPresentation = button("Terminer la présentation", "button button-secondary", () => {
      try { presentation?.end(); presentationSnapshot = null; renderPresentationControls(); }
      catch (error) { status.textContent = error?.message || "Fin impossible."; }
    });
    endPresentation.dataset.action = "end";
    presentationPanel.append(presentationStatus, startPresentation, joinPresentation,
      presentationPeerSelect, inviteCoPresenterButton, transferButton, acceptTransferButton,
      followPresentation, leavePresentation, resumePresentation, acceptPromotionButton, endPresentation);
    panel.append(presentationPanel);
    const editor = el("div", "project-document-editor");
    editor.dataset.role = room.permissions.includes("write") ? "write" : "read";
    presentationScrollHandler = () => {
      if (presentationScrollTimer !== null) clearTimeout(presentationScrollTimer);
      presentationScrollTimer = setTimeout(() => {
        presentationScrollTimer = null;
        const snapshot = presentation?.getSnapshot();
        if (!snapshot || snapshot.status !== "active" ||
            !snapshot.presenters.includes(presentation.localParticipantId) ||
            !snapshot.state.options.synchronizeScroll) return;
        try { presentation.command("scroll", { x: detail.scrollLeft, y: detail.scrollTop }); }
        catch (error) { status.textContent = error?.message || "Synchronisation du défilement impossible."; }
      }, 100);
    };
    detail.addEventListener("scroll", presentationScrollHandler, { passive: true });
    const title = el("input", "project-document-title");
    title.setAttribute("aria-label", "Titre du document partagé");
    const saveTitle = () => {
      if (room.permissions.includes("write")) room.blocks.setTitle(title.value);
    };
    title.addEventListener("change", saveTitle);
    const blocks = el("div", "project-document-blocks");
    const addBlock = button("+ Ajouter un paragraphe", "button button-secondary", () => {
      if (room.permissions.includes("write")) room.blocks.insertBlock(createBlock("paragraph", { text: "" }));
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
    editor.append(title, blocks, addBlock, comments, footer);
    panel.append(editor);
    detail.replaceChildren(panel);
    renderDocument();
    renderComments();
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
    const focusedBlock = document.activeElement?.dataset?.blockId;
    const selection = document.activeElement instanceof HTMLTextAreaElement
      ? [document.activeElement.selectionStart, document.activeElement.selectionEnd] : null;
    container.replaceChildren();
    for (const block of snapshot.blocks) {
      if (block.type === "divider") {
        container.append(el("hr"));
        continue;
      }
      if (typeof block.text !== "string") {
        container.append(el("p", "", "Bloc " + block.type + " (édition spécialisée à venir)."));
        continue;
      }
      const textarea = el("textarea", "project-document-text");
      textarea.value = block.text;
      textarea.dataset.blockId = block.id;
      textarea.setAttribute("aria-label", "Bloc documentaire");
      textarea.readOnly = !room.permissions.includes("write");
      textarea.rows = Math.max(2, Math.min(12, block.text.split("\n").length + 1));
      textarea.addEventListener("change", () => {
        if (room?.permissions.includes("write")) room.blocks.replaceBlockText(block.id, textarea.value);
      });
      container.append(textarea);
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

  async function leaveRoom() {
    unsubscribeBlocks?.();
    unsubscribeComments?.();
    unsubscribeBlocks = null;
    unsubscribeComments = null;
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
    }
    if (room) {
      const current = room;
      room = null;
      try { await current.close(); } catch (error) {
        status.textContent = "La fermeture n'a pas pu vider toutes les mises à jour : " + error.message;
      }
    }
  }

  function dispose() {
    void leaveRoom();
    invitation?.secret?.fill(0);
    invitation = null;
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
