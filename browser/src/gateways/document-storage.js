import { createHash } from "node:crypto";

function requireText(value, label) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 128) {
    throw new TypeError(label + " invalide.");
  }
  return value.trim();
}

function toBytes(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  throw new TypeError("Le contenu documentaire doit être fourni sous forme d'octets.");
}

function toBase64(bytes) {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

function fromBase64(value) {
  if (typeof value !== "string" || value.length > 7 * 1024 * 1024) {
    throw new TypeError("Contenu documentaire distant invalide.");
  }
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

async function digest(bytes) {
  if (globalThis.crypto?.subtle?.digest) {
    const result = await globalThis.crypto.subtle.digest("SHA-256", bytes);
    return [...new Uint8Array(result)].map(value => value.toString(16).padStart(2, "0")).join("");
  }
  throw new Error("Web Crypto SHA-256 est requis pour le stockage documentaire distant.");
}

/**
 * Thin client adapter for immutable document objects on the independently routed
 * document-storage capability. Callers supply opaque bytes; encryption, if needed,
 * is performed by the document layer before calling putVersion.
 */
export function createGatewayDocumentStorage({ router, maxObjectBytes = 5 * 1024 * 1024 } = {}) {
  if (!router || typeof router.invoke !== "function") {
    throw new TypeError("Un routeur de capacités pAIllasse est requis.");
  }
  if (!Number.isSafeInteger(maxObjectBytes) || maxObjectBytes < 1024 ||
      maxObjectBytes > 5 * 1024 * 1024) throw new TypeError("maxObjectBytes invalide.");

  return Object.freeze({
    async putVersion({ projectId, resourceId, revisionId, content, requestId } = {}) {
      const project = requireText(projectId, "projectId");
      const resource = requireText(resourceId, "resourceId");
      const revision = requireText(revisionId, "revisionId");
      const bytes = toBytes(content);
      if (bytes.byteLength > maxObjectBytes) throw new RangeError("Objet documentaire trop volumineux.");
      const contentDigest = await digest(bytes);
      const response = await router.invoke("document-storage", {
        operation: "store-object",
        requestId: requireText(requestId, "requestId"),
        input: {
          projectId: project, resourceId: resource, revisionId: revision,
          digest: contentDigest, contentBase64: toBase64(bytes)
        }
      });
      const result = response?.result ?? response;
      if (result?.digest !== contentDigest || result?.immutable !== true) {
        throw new Error("La gateway n'a pas confirmé l'écriture immuable attendue.");
      }
      return Object.freeze({
        projectId: project, resourceId: resource, revisionId: revision,
        digest: contentDigest, byteLength: bytes.byteLength, storage: "gateway"
      });
    },

    async getVersion({ projectId, resourceId, revisionId, digest: expectedDigest, requestId } = {}) {
      const project = requireText(projectId, "projectId");
      const resource = requireText(resourceId, "resourceId");
      const revision = requireText(revisionId, "revisionId");
      if (typeof expectedDigest !== "string" || !/^[a-f0-9]{64}$/.test(expectedDigest)) {
        throw new TypeError("Digest SHA-256 invalide.");
      }
      const response = await router.invoke("document-storage", {
        operation: "read-object",
        requestId: requireText(requestId, "requestId"),
        input: {
          projectId: project, resourceId: resource, revisionId: revision,
          digest: expectedDigest
        }
      });
      const result = response?.result ?? response;
      const bytes = fromBase64(result?.contentBase64);
      if (result?.digest !== expectedDigest || await digest(bytes) !== expectedDigest) {
        throw new Error("Le contenu reçu ne correspond pas au digest de la révision.");
      }
      return bytes;
    }
  });
}
