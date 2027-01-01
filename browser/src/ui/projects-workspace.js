import { createLocalParticipantIdentity } from "../collaboration/identity-vault.js";
import { createBlock, serializeBlockDocument } from "../documents/block-model.js";
import { listDocuments, listOperations } from "../storage/indexeddb.js";
import { listConversations, listConversationMessages } from "../chat/conversations.js";
import { listHarnessReleases } from "../harness/registry.js";
import { createProjectOkfBundle, pickOkfVault, writeOkfBundle } from "../knowledge/okf-vault.js";
import {
  createLocalProject, listLocalProjects, createProjectSharePackage,
  createProjectRoomInvitation, acceptProjectSharePackage, openLocalProjectRoom,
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

export async function renderProjectsWorkspace({ root, product, storageState, gatewayRouter = null, onBack }) {
  const database = storageState.db;
  const productId = product.id;
  const identity = await createLocalParticipantIdentity(database, productId);
  let projects = await listLocalProjects(database, productId);
  let room = null;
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
  const discoverViaGateway = el("input");
  discoverViaGateway.type = "checkbox";
  discoverViaGateway.disabled = !gatewayRouter;
  const discoveryLabel = el("label", "project-inline-option", "Découvrir les relais via une gateway");
  discoveryLabel.prepend(discoverViaGateway);
  const useTurnRelay = el("input");
  useTurnRelay.type = "checkbox";
  useTurnRelay.disabled = !gatewayRouter;
  const turnLabel = el("label", "project-inline-option", "Utiliser le relais TURN d'une gateway pour cette salle");
  turnLabel.prepend(useTurnRelay);
  const createButton = button("Créer le projet", "button button-primary", async () => {
    try {
      const relayList = relays.value.split(",").map(value => value.trim()).filter(Boolean);
      const project = await createLocalProject(database, productId, {
        title: projectTitle.value,
        description: projectDescription.value,
        relays: discoverViaGateway.checked ? undefined : relayList,
        gatewayRouter: discoverViaGateway.checked ? gatewayRouter : null
      });
      projects = await listLocalProjects(database, productId);
      renderProjectList();
      status.textContent = "Projet créé. Pour inviter un participant, utilisez sa clé publique pAIllasse.";
      await selectProject(project.id);
    } catch (error) {
      status.textContent = error?.message || "Création du projet impossible.";
    }
  });
  createPanel.append(projectTitle, projectDescription, relays, discoveryLabel, turnLabel, createButton);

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

  async function openProject(project, invite) {
    if (room) await leaveRoom();
    activeProject = project;
    const connecting = el("section", "project-room");
    connecting.append(el("h2", "", project.title), el("p", "", "Connexion à la salle documentaire sécurisée…"));
    detail.replaceChildren(connecting);
    room = await openLocalProjectRoom(database, productId, project.id, {
      invitation: invite,
      gatewayRouter,
      useTurnRelay: useTurnRelay.checked,
      onPeerState: state => {
        if (room && activeProject?.id === project.id) renderRoomStatus(state);
      },
      onError: error => { status.textContent = error?.message || "Erreur de collaboration."; },
      onPersistenceError: error => {
        if (error) status.textContent = "Erreur de sauvegarde locale : " + error.message;
      }
    });
    renderRoom();
    unsubscribeBlocks = room.blocks.observe(() => renderDocument());
    unsubscribeComments = room.comments.observe(() => renderComments());
    status.textContent = "Salle ouverte. Les droits proviennent de l'identité et du grant vérifiés.";
  }

  function renderRoomStatus(state) {
    const peerStatus = detail.querySelector(".project-peer-status");
    if (peerStatus) peerStatus.textContent = "Participants connectés : " + room.connectedPeerIds.length +
      (state?.state ? " · " + state.state : "");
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

    const vaultPanel = el("section", "project-invite-panel");
    vaultPanel.append(el("h3", "", "Coffre de connaissances OKF"));
    vaultPanel.append(el("p", "", "Exporter les documents, conversations de groupe, harnais et opérations autorisés dans un dossier lisible par Obsidian."));
    const includePersonalChats = el("input");
    includePersonalChats.type = "checkbox";
    const personalChatsLabel = el("label", "project-inline-option",
      "Inclure toutes mes conversations personnelles, y compris celles hors projet (export privé explicite)");
    personalChatsLabel.prepend(includePersonalChats);
    vaultPanel.append(personalChatsLabel);
    const exportVault = button("Exporter le projet vers un coffre Obsidian", "button button-secondary", async () => {
      try {
        const vault = await pickOkfVault();
        const resources = [];
        const mainDocument = room.blocks.snapshot();
        const comments = room.comments.listComments();
        resources.push({
          id: activeProject.documentResourceId || "main-document",
          kind: "document",
          title: mainDocument.title || activeProject.title,
          description: "Document collaboratif principal du projet.",
          markdown: serializeBlockDocument(mainDocument),
          revisionId: String(mainDocument.revision),
          nativeContent: JSON.stringify({ document: mainDocument, comments }, null, 2),
          nativeExtension: "json",
          scope: "project",
          visibility: "project"
        });

        const projectDocuments = (await listDocuments(database, productId))
          .filter(record => record.projectId === activeProject.id && record.scope === "project" &&
            record.visibility === "project" && record.document &&
            record.id !== activeProject.documentResourceId);
        for (const record of projectDocuments) {
          resources.push({
            id: record.id, kind: "document", title: record.document.title || record.id,
            description: "Document du projet.",
            markdown: serializeBlockDocument(record.document),
            revisionId: String(record.revision ?? record.document.revision ?? 0),
            nativeContent: JSON.stringify({ document: record.document, annotations: record.annotations || [] }, null, 2),
            nativeExtension: "json", scope: "project", visibility: "project"
          });
        }

        const readableConversations = await listConversations(database, productId, {
          actorId: identity.id,
          projectPermissionsById: { [activeProject.id]: room.permissions }
        });
        const conversations = readableConversations.filter(item =>
          (item.scope === "project" && item.projectId === activeProject.id && item.visibility === "project") ||
          (includePersonalChats.checked && item.scope === "personal" && item.ownerId === identity.id));
        for (const conversation of conversations) {
          const isPersonal = conversation.scope === "personal";
          const messages = await listConversationMessages(database, productId, conversation.id, {
            actorId: identity.id, projectPermissions: room.permissions
          });
          const markdown = messages.map(message =>
            "## " + message.role + " · " + message.createdAt + "\n\n" + message.content
          ).join("\n\n");
          resources.push({
            id: conversation.id, kind: "conversation",
            okfPath: (isPersonal ? "conversations/personal/" : "conversations/groups/") +
              conversation.id.replace(/[^A-Za-z0-9._-]/g, "-") + ".md",
            title: conversation.title || conversation.id,
            description: isPersonal ? "Conversation personnelle exportée explicitement." : "Conversation de groupe du projet.",
            markdown, revisionId: conversation.updatedAt,
            nativeContent: JSON.stringify({ conversation, messages }, null, 2),
            nativeExtension: "json", scope: conversation.scope, visibility: conversation.visibility,
            ...(isPersonal ? { exportAuthorized: true } : {})
          });
        }

        const harnesses = await listHarnessReleases(database, productId, activeProject.id);
        for (const release of harnesses) {
          resources.push({
            id: release.releaseId, kind: "harness", title: release.harnessId,
            description: "Release de harnais validée et épinglée par digest.",
            summary: "Version " + release.version + " · SHA-256 " + release.digest,
            revisionId: release.digest,
            nativeContent: JSON.stringify(release, null, 2),
            nativeExtension: "json", scope: "project", visibility: "project"
          });
        }

        const operations = await listOperations(database, productId, activeProject.id);
        if (operations.length) {
          resources.push({
            id: "project-operation-journal", kind: "trace", title: "Journal des opérations du projet",
            description: "Journal natif des opérations collaboratives conservées localement.",
            summary: operations.length + " opérations.",
            nativeContent: operations.map(operation => JSON.stringify(operation)).join("\n") + "\n",
            nativeExtension: "ndjson", scope: "project", visibility: "project"
          });
        }

        const exported = await createProjectOkfBundle({
          project: activeProject, resources,
          authorizePersonalResource: resource => includePersonalChats.checked && resource.exportAuthorized === true
        });
        const prefix = activeProject.id.replace(/[^A-Za-z0-9._-]/g, "-") +
          "-okf-" + new Date().toISOString().replace(/[:.]/g, "-");
        await writeOkfBundle(vault, exported.files, { prefix });
        status.dataset.kind = "success";
        status.textContent = "Coffre OKF exporté : " + resources.length + " ressources dans " + prefix +
          (includePersonalChats.checked ? ". Conversations personnelles incluses sur demande." : ". Conversations personnelles exclues.") +
          " Les credentials et clés privées n'ont pas été inclus.";
      } catch (error) {
        status.dataset.kind = "error";
        status.textContent = error?.message || "Export du coffre OKF impossible.";
      }
    });
    vaultPanel.append(exportVault);
    panel.append(vaultPanel);
    const editor = el("div", "project-document-editor");
    editor.dataset.role = room.permissions.includes("write") ? "write" : "read";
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
