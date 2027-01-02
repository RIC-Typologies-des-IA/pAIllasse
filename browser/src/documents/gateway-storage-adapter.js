const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const REQUEST_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/;
const DIGEST = /^[a-f0-9]{64}$/;

function requireId(value, label) {
  if (typeof value !== "string" || !ID.test(value)) throw new TypeError(label + " invalide.");
  return value;
}

function requireBytes(value) {
  if (!(value instanceof Uint8Array) || value.byteLength === 0 || value.byteLength > MAX_DOCUMENT_BYTES) {
    throw new TypeError("Le snapshot doit être un Uint8Array non vide de 5 Mio maximum.");
  }
  return value;
}

function requireRequestId(value) {
  if (typeof value !== "string" || !REQUEST_ID.test(value)) {
    throw new TypeError("requestId doit être un identifiant stable.");
  }
  return value;
}

function encodeBase64(bytes) {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + 0x8000, bytes.length)));
  }
  return btoa(binary);
}

function decodeBase64(value) {
  if (typeof value !== "string" ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value) ||
      value.length > Math.ceil(MAX_DOCUMENT_BYTES * 4 / 3) + 8) {
    throw new TypeError("Contenu base64 de gateway invalide.");
  }
  const binary = atob(value);
  if (!binary.length || binary.length > MAX_DOCUMENT_BYTES) {
    throw new RangeError("Snapshot distant vide ou trop volumineux.");
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  if (encodeBase64(bytes) !== value) throw new TypeError("Encodage base64 non canonique.");
  return bytes;
}

async function digestHex(bytes) {
  if (!globalThis.crypto?.subtle?.digest) throw new Error("Web Crypto SHA-256 est requis.");
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", bytes));
  return [...digest].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Bind immutable collaborative snapshots to the document-storage route selected
 * in the generic capability router. The router owns gateway identity, grant,
 * session and endpoint checks; this adapter never handles credentials itself.
 */
export function createGatewayDocumentStorageAdapter({ router } = {}) {
  if (!router || typeof router.invoke !== "function") {
    throw new TypeError("Un routeur de capacités pAIllasse est requis.");
  }
  return Object.freeze({
    async putVersion({ projectId, resourceId, revisionId, content, requestId, gatewayId = null } = {}) {
      const project = requireId(projectId, "projectId");
      const resource = requireId(resourceId, "resourceId");
      const revision = requireId(revisionId, "revisionId");
      const request = requireRequestId(requestId);
      const bytes = requireBytes(content);
      const digest = await digestHex(bytes);
      const response = await router.invoke("document-storage", {
        operation: "store-object",
        requestId: request,
        gatewayId,
        input: {
          projectId: project, resourceId: resource, revisionId: revision,
          digest, contentBase64: encodeBase64(bytes)
        }
      });
      if (gatewayId && response?.gatewayId !== gatewayId) {
        throw new Error("La gateway de publication ne correspond pas à l'identité demandée.");
      }
      const result = response?.result;
      if (!result || result.digest !== digest || result.immutable !== true) {
        throw new Error("La gateway n'a pas confirmé l'immuabilité du snapshot.");
      }
      return Object.freeze({
        projectId: project, resourceId: resource, revisionId: revision,
        digest, byteLength: bytes.byteLength,
        ...(typeof response.gatewayId === "string" ? { gatewayId: response.gatewayId } : {}),
        ...(typeof response.machineId === "string" ? { machineId: response.machineId } : {})
      });
    },
    async getVersion({ projectId, resourceId, revisionId, digest, requestId, gatewayId = null, machineId = null } = {}) {
      const project = requireId(projectId, "projectId");
      const resource = requireId(resourceId, "resourceId");
      const revision = requireId(revisionId, "revisionId");
      if (typeof digest !== "string" || !DIGEST.test(digest)) throw new TypeError("Digest SHA-256 invalide.");
      const response = await router.invoke("document-storage", {
        operation: "read-object",
        requestId: requireRequestId(requestId),
        gatewayId,
        input: { projectId: project, resourceId: resource, revisionId: revision, digest }
      });
      if (gatewayId && response?.gatewayId !== gatewayId) {
        throw new Error("La lecture a été routée vers une autre gateway que celle du snapshot.");
      }
      if (machineId && response?.machineId !== machineId) {
        throw new Error("La machine de stockage ne correspond pas à l'identité historique du snapshot.");
      }
      const result = response?.result;
      if (!result || result.digest !== digest) {
        throw new Error("La gateway a renvoyé un snapshot d'une autre adresse de contenu.");
      }
      const bytes = decodeBase64(result.contentBase64);
      if (await digestHex(bytes) !== digest) {
        throw new Error("Le snapshot distant ne correspond pas à son digest SHA-256.");
      }
      return bytes;
    }
  });
}
