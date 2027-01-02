import { createHash } from "node:crypto";
import { link, mkdir, open, readFile, stat, unlink } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/;
const DIGEST = /^[a-f0-9]{64}$/;
const MAX_OBJECT_BYTES = 5 * 1024 * 1024;

function requireId(value, label) {
  if (typeof value !== "string" || !ID.test(value)) throw new TypeError(label + " invalide.");
  return value;
}

function requirePrincipal(principal) {
  if (!principal || typeof principal.identityId !== "string" || !principal.identityId.trim()) {
    throw new Error("Une identité authentifiée est requise pour le stockage.");
  }
}

function decodeObject(input) {
  if (typeof input?.contentBase64 !== "string" ||
      input.contentBase64.length > Math.ceil(MAX_OBJECT_BYTES * 4 / 3) + 8 ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(input.contentBase64)) {
    throw new TypeError("Contenu base64 invalide ou trop volumineux.");
  }
  const bytes = Buffer.from(input.contentBase64, "base64");
  if (bytes.length > MAX_OBJECT_BYTES || bytes.toString("base64") !== input.contentBase64) {
    throw new RangeError("Objet trop volumineux ou encodage base64 non canonique.");
  }
  return bytes;
}

function idPathSegment(value) {
  // Hash logical identifiers to avoid filesystem NAME_MAX limits and prevent
  // project/resource names from leaking through the gateway's directory layout.
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function objectPath(root, projectId, resourceId, revisionId, digest) {
  return join(root, idPathSegment(projectId), idPathSegment(resourceId),
    idPathSegment(revisionId), digest.slice(0, 2), digest.slice(2));
}

/**
 * Content-addressed immutable object storage for opaque (preferably client-encrypted)
 * document revisions. The gateway never interprets document contents or receives
 * client decryption keys. Access is delegated to an explicit project policy adapter.
 */
export function createDocumentStorageCapabilityHandler({
  rootDirectory,
  authorize,
  maxObjectBytes = MAX_OBJECT_BYTES
} = {}) {
  if (typeof rootDirectory !== "string" || !rootDirectory.trim()) {
    throw new TypeError("rootDirectory est requis.");
  }
  if (typeof authorize !== "function") throw new TypeError("authorize est obligatoire.");
  if (!Number.isSafeInteger(maxObjectBytes) || maxObjectBytes < 1024 ||
      maxObjectBytes > MAX_OBJECT_BYTES) throw new TypeError("maxObjectBytes invalide.");
  const root = resolve(rootDirectory);

  async function checkAccess(context) {
    requirePrincipal(context.principal);
    const decision = await authorize(Object.freeze({ ...context }));
    if (decision !== true && decision?.allowed !== true) {
      throw Object.assign(new Error("Accès au stockage refusé."), { code: "STORAGE_ACCESS_DENIED" });
    }
  }

  return Object.freeze({
    async invoke({ operation, input, principal, signal } = {}) {
      if (signal?.aborted) throw Object.assign(new Error("Requête annulée."), { code: "REQUEST_ABORTED" });
      if (operation === "store-object") {
        const projectId = requireId(input?.projectId, "projectId");
        const resourceId = requireId(input?.resourceId, "resourceId");
        const revisionId = requireId(input?.revisionId, "revisionId");
        const bytes = decodeObject(input);
        if (bytes.length > maxObjectBytes) throw new RangeError("Objet trop volumineux.");
        const digest = createHash("sha256").update(bytes).digest("hex");
        if (input.digest !== digest) throw new Error("Le digest annoncé ne correspond pas au contenu.");
        await checkAccess({ principal, projectId, resourceId, revisionId, operation });
        const target = objectPath(root, projectId, resourceId, revisionId, digest);
        await mkdir(dirname(target), { recursive: true, mode: 0o700 });
        try {
          const existing = await readFile(target);
          if (!existing.equals(bytes)) throw new Error("Collision de contenu détectée.");
        } catch (error) {
          if (error.code !== "ENOENT") throw error;
          const temporary = target + "." + process.pid + "." + cryptoRandomSuffix() + ".tmp";
          let handle;
          try {
            handle = await open(temporary, "wx", 0o600);
            await handle.writeFile(bytes);
            await handle.sync();
            await handle.close();
            handle = null;
            try { await link(temporary, target); }
            catch (linkError) {
              if (linkError.code !== "EEXIST") throw linkError;
              const existing = await readFile(target);
              if (!existing.equals(bytes)) throw new Error("Collision de contenu détectée.");
            }
          } finally {
            await handle?.close().catch(() => {});
            await unlink(temporary).catch(() => {});
          }
        }
        return Object.freeze({ digest, byteLength: bytes.length, immutable: true });
      }
      if (operation === "read-object") {
        const projectId = requireId(input?.projectId, "projectId");
        const resourceId = requireId(input?.resourceId, "resourceId");
        const revisionId = requireId(input?.revisionId, "revisionId");
        const digest = requireId(input?.digest, "digest");
        if (!DIGEST.test(digest)) throw new TypeError("Digest SHA-256 invalide.");
        await checkAccess({ principal, projectId, resourceId, revisionId, digest, operation });
        const target = objectPath(root, projectId, resourceId, revisionId, digest);
        const metadata = await stat(target);
        if (!metadata.isFile() || metadata.size > maxObjectBytes) {
          throw new Error("Objet stocké invalide ou trop volumineux.");
        }
        const bytes = await readFile(target);
        if (createHash("sha256").update(bytes).digest("hex") !== digest) {
          throw new Error("L'objet stocké ne correspond plus à son adresse de contenu.");
        }
        return Object.freeze({ digest, byteLength: bytes.length, contentBase64: bytes.toString("base64") });
      }
      throw new Error("Opération document-storage inconnue.");
    }
  });
}

function cryptoRandomSuffix() {
  return createHash("sha256").update(String(process.hrtime.bigint())).digest("hex").slice(0, 16);
}
