import { normalizeGatewayManifest, digestJson } from "./gateway-capabilities.js";
import { machineResourceId } from "../identity/resource-ids.js";

const encoder = new TextEncoder();

function jsonResponse(status, value, headers = {}) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers }
  });
}

function requireText(value, label, max = 256) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max) {
    throw new TypeError(label + " invalide.");
  }
  return value.trim();
}

function normalizeIdentity(identity) {
  const machineId = requireText(identity?.machineId, "machineId");
  const localId = requireText(identity?.localId, "localId", 120);
  const gatewayId = machineResourceId(machineId, "gateway", localId);
  if (identity.gatewayId !== gatewayId) throw new Error("gatewayId n'est pas lié au machineId et au localId.");
  const basePath = typeof identity.basePath === "string" ? identity.basePath.replace(/\/$/, "") : "";
  if (basePath && (!basePath.startsWith("/") || basePath.includes("..") || basePath.includes("?") || basePath.includes("#"))) {
    throw new TypeError("basePath de gateway invalide.");
  }
  return Object.freeze({
    protocol: "paillasse-gateway", protocolVersion: 1,
    gatewayId, machineId, localId,
    ownerIdentityId: requireText(identity.ownerIdentityId, "ownerIdentityId"),
    name: requireText(identity.name || localId, "name", 80),
    basePath
  });
}

async function readBody(request, maxBodyBytes) {
  const declaredLength = request.headers.get("content-length");
  if (declaredLength !== null && /^\d+$/.test(declaredLength) && Number(declaredLength) > maxBodyBytes) {
    throw Object.assign(new Error("Requête trop volumineuse."), { status: 413 });
  }
  let raw = "";
  if (request.body?.getReader) {
    const reader = request.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBodyBytes) {
          await reader.cancel();
          throw Object.assign(new Error("Requête trop volumineuse."), { status: 413 });
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    raw = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } else {
    raw = await request.text();
    if (encoder.encode(raw).byteLength > maxBodyBytes) {
      throw Object.assign(new Error("Requête trop volumineuse."), { status: 413 });
    }
  }
  try { return { raw, value: JSON.parse(raw) }; }
  catch { throw Object.assign(new Error("Corps JSON invalide."), { status: 400 }); }
}

export function createGatewayRequestHandler({
  identity,
  getManifest,
  createIdentityProof,
  authenticateRequest,
  capabilityHandlers,
  maxBodyBytes = 8 * 1024 * 1024,
  maxIdempotencyEntries = 1024
} = {}) {
  const metadata = normalizeIdentity(identity);
  if (typeof getManifest !== "function" || typeof createIdentityProof !== "function" ||
      typeof authenticateRequest !== "function") {
    throw new TypeError("getManifest, createIdentityProof et authenticateRequest sont obligatoires.");
  }
  if (!capabilityHandlers || typeof capabilityHandlers !== "object" || Array.isArray(capabilityHandlers)) {
    throw new TypeError("capabilityHandlers doit être un registre d'adaptateurs.");
  }
  if (!Number.isSafeInteger(maxBodyBytes) || maxBodyBytes < 1024 || maxBodyBytes > 64 * 1024 * 1024 ||
      !Number.isSafeInteger(maxIdempotencyEntries) || maxIdempotencyEntries < 16 || maxIdempotencyEntries > 100_000) {
    throw new TypeError("Limites de serveur gateway invalides.");
  }
  const idempotency = new Map();

  async function currentManifest() {
    return normalizeGatewayManifest(await getManifest());
  }

  async function requirePrincipal(request, context = null) {
    const principal = await authenticateRequest(request, context);
    if (!principal || principal.authenticated !== true ||
        typeof principal.identityId !== "string" || !principal.identityId.trim() ||
        principal.identityId.length > 256 || !Array.isArray(principal.grants)) {
      throw Object.assign(new Error("Session non authentifiée."), { status: 401 });
    }
    return principal;
  }

  function cacheResponse(requestId, rawBody, execute) {
    const existing = idempotency.get(requestId);
    if (existing) {
      if (existing.rawBody !== rawBody) {
        throw Object.assign(new Error("requestId réutilisé avec un contenu différent."), { status: 409 });
      }
      return existing.promise;
    }
    if (idempotency.size >= maxIdempotencyEntries) {
      const completedKey = [...idempotency.entries()].find(([, entry]) => entry.settled)?.[0];
      if (!completedKey) throw Object.assign(new Error("Capacité du registre d'idempotence temporairement saturée."), { status: 503 });
      idempotency.delete(completedKey);
    }
    const entry = { rawBody, promise: null, settled: false };
    entry.promise = Promise.resolve().then(execute);
    idempotency.set(requestId, entry);
    entry.promise.then(() => { entry.settled = true; }, () => { entry.settled = true; });
    return entry.promise;
  }

  return async function handleGatewayRequest(request) {
    try {
      const url = new URL(request.url);
      const wellKnownPath = "/.well-known/paillasse-gateway";
      const proofPath = metadata.basePath + "/v1/identity/proof";
      const manifestPath = metadata.basePath + "/v1/manifest";
      if (url.pathname === wellKnownPath && request.method === "GET") {
        const { basePath, ...publicMetadata } = metadata;
        return jsonResponse(200, { ...publicMetadata, basePath });
      }
      if (url.pathname === proofPath && request.method === "POST") {
        const { value } = await readBody(request, 16_384);
        let challengedEndpoint;
        try { challengedEndpoint = new URL(requireText(value?.endpoint, "endpoint", 2048)); }
        catch { return jsonResponse(400, { error: { code: "INVALID_IDENTITY_CHALLENGE", message: "Endpoint du défi invalide." } }); }
        if (value?.protocolVersion !== 1 || typeof value.nonce !== "string" ||
            value.nonce.length < 16 || value.nonce.length > 128 ||
            challengedEndpoint.origin !== url.origin || challengedEndpoint.username ||
            challengedEndpoint.password || challengedEndpoint.search || challengedEndpoint.hash ||
            challengedEndpoint.pathname.replace(/\/$/, "") !== metadata.basePath ||
            value.gatewayId !== metadata.gatewayId) {
          return jsonResponse(400, { error: { code: "INVALID_IDENTITY_CHALLENGE", message: "Défi d'identité invalide." } });
        }
        const proof = await createIdentityProof({
          nonce: value.nonce, endpoint: challengedEndpoint.origin + challengedEndpoint.pathname.replace(/\/$/, ""),
          gatewayId: metadata.gatewayId, machineId: metadata.machineId,
          ownerIdentityId: metadata.ownerIdentityId
        });
        return jsonResponse(200, { proof });
      }
      if (url.pathname === manifestPath && request.method === "GET") {
        await requirePrincipal(request);
        const nonce = request.headers.get("x-paillasse-challenge");
        if (typeof nonce !== "string" || nonce.length < 16 || nonce.length > 128) {
          return jsonResponse(400, { error: { code: "INVALID_MANIFEST_CHALLENGE", message: "Défi de manifeste invalide." } });
        }
        const manifest = await currentManifest();
        const issuedAt = Date.now();
        const proof = await createIdentityProof({
          purpose: "gateway-manifest", gatewayId: metadata.gatewayId,
          machineId: metadata.machineId, ownerIdentityId: metadata.ownerIdentityId,
          nonce, manifestRevision: manifest.manifestRevision,
          manifestDigest: await digestJson(manifest),
          issuedAt, expiresAt: issuedAt + 60_000
        });
        return jsonResponse(200, { manifest, proof });
      }
      const prefix = metadata.basePath + "/v1/capabilities/";
      const suffix = "/invoke";
      if (url.pathname.startsWith(prefix) && url.pathname.endsWith(suffix) && request.method === "POST") {
        const encodedCapabilityId = url.pathname.slice(prefix.length, -suffix.length);
        if (!encodedCapabilityId || encodedCapabilityId.includes("/")) return jsonResponse(404, { error: { code: "NOT_FOUND", message: "Route gateway inconnue." } });
        const capabilityId = decodeURIComponent(encodedCapabilityId);
        const { raw, value } = await readBody(request, maxBodyBytes);
        const requestId = requireText(value?.requestId, "requestId", 128);
        if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/.test(requestId)) {
          return jsonResponse(400, { protocolVersion: 1, requestId, status: "failed",
            error: { code: "INVALID_REQUEST_ID", message: "requestId invalide.", retryable: false } });
        }
        if (request.headers.get("idempotency-key") !== requestId) {
          return jsonResponse(400, { protocolVersion: 1, requestId, status: "failed",
            error: { code: "IDEMPOTENCY_KEY_MISMATCH", message: "Clé d'idempotence incohérente.", retryable: false } });
        }
        const principal = await requirePrincipal(request, Object.freeze({
          capabilityId, requestId, operation: value.operation,
          contractVersion: value.contractVersion, manifestRevision: value.manifestRevision,
          modelId: value.modelId || null, input: value.input
        }));
        const cacheKey = JSON.stringify([principal.identityId, requestId]);
        const rawIdempotencyBody = capabilityId + "\\n" + raw;
        return jsonResponse(200, await cacheResponse(cacheKey, rawIdempotencyBody, async () => {
          try {
            const operation = requireText(value?.operation, "operation", 80);
            const manifest = await currentManifest();
            const descriptor = manifest.capabilities.find(item => item.id === capabilityId);
            if (!descriptor) return { protocolVersion: 1, requestId, status: "failed",
              error: { code: "CAPABILITY_NOT_FOUND", message: "Capacité non exposée.", retryable: false } };
            if (value.protocolVersion !== 1 || value.contractVersion !== descriptor.contractVersion ||
                value.manifestRevision !== manifest.manifestRevision ||
                (descriptor.operations.length && !descriptor.operations.includes(operation))) {
              return { protocolVersion: 1, requestId, status: "failed",
                error: { code: "CONTRACT_MISMATCH", message: "Contrat, opération ou manifeste incompatible.", retryable: false } };
            }
            const handler = capabilityHandlers[capabilityId];
            if (!handler || typeof handler.invoke !== "function") return {
              protocolVersion: 1, requestId, status: "failed",
              error: { code: "CAPABILITY_UNAVAILABLE", message: "Adaptateur de capacité indisponible.", retryable: true }
            };
            const grant = principal.grants.find(item => item && item.capabilityId === capabilityId &&
              (item.active === undefined || item.active === true));
            if (!grant) return { protocolVersion: 1, requestId, status: "failed",
              error: { code: "CAPABILITY_FORBIDDEN", message: "Grant de capacité absent ou révoqué.", retryable: false } };
            if (descriptor.models.length && !value.modelId) return {
              protocolVersion: 1, requestId, status: "failed",
              error: { code: "MODEL_REQUIRED", message: "Un modèle exact du catalogue est requis.", retryable: false }
            };
            if (value.modelId && !descriptor.models.some(model => model.id === value.modelId)) {
              return { protocolVersion: 1, requestId, status: "failed",
                error: { code: "MODEL_NOT_IN_CATALOG", message: "Modèle absent du catalogue exact.", retryable: false } };
            }
            const result = await handler.invoke({
              operation, input: value.input, modelId: value.modelId || null,
              requestId, principal, grant, manifest, signal: request.signal
            });
            return { protocolVersion: 1, requestId, status: "succeeded", result };
          } catch (error) {
            return { protocolVersion: 1, requestId, status: "failed",
              error: {
                code: typeof error?.code === "string" ? error.code.slice(0, 80) : "CAPABILITY_EXECUTION_FAILED",
                message: typeof error?.message === "string" ? error.message.slice(0, 1000) : "Échec de l'exécution.",
                retryable: error?.retryable === true
              } };
          }
        }));
      }
      return jsonResponse(404, { error: { code: "NOT_FOUND", message: "Route gateway inconnue." } });
    } catch (error) {
      return jsonResponse(error?.status || 400, {
        error: {
          code: typeof error?.code === "string" ? error.code : "GATEWAY_REQUEST_INVALID",
          message: typeof error?.message === "string" ? error.message.slice(0, 1000) : "Requête gateway invalide."
        }
      });
    }
  };
}
