import { machineResourceId } from "../identity/resource-ids.js";
import { verifyMachineIdentityProof } from "../collaboration/machine-identity.js";
import { discoverGateway } from "./registry.js";

function normalizeEndpoint(value) {
  let url;
  try { url = new URL(value); } catch { throw new TypeError("Endpoint de gateway invalide."); }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
    throw new Error("Une gateway distante doit utiliser HTTPS.");
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error("Endpoint de gateway contenant des informations interdites.");
  }
  return url.origin + url.pathname.replace(/\/$/, "");
}

async function readJson(response, label, maxBytes = 32_768) {
  if (!response?.ok) throw new Error(label + " : réponse HTTP invalide (" + response?.status + ").");
  const declaredLength = response.headers?.get?.("content-length");
  if (declaredLength !== null && declaredLength !== undefined &&
      /^\\d+$/.test(declaredLength) && Number(declaredLength) > maxBytes) {
    throw new RangeError(label + " trop volumineux.");
  }
  let text;
  if (response.body?.getReader) {
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel();
          throw new RangeError(label + " trop volumineux.");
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
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } else {
    text = await response.text();
    if (new TextEncoder().encode(text).byteLength > maxBytes) throw new RangeError(label + " trop volumineux.");
  }
  try { return JSON.parse(text); }
  catch { throw new TypeError(label + " n'est pas un JSON valide."); }
}

function randomNonce() {
  if (!globalThis.crypto?.randomUUID) throw new Error("Web Crypto est requis pour découvrir une gateway.");
  return globalThis.crypto.randomUUID();
}

export async function discoverGatewayEndpoint(db, productId, endpoint, {
  fetchImpl = globalThis.fetch,
  now = Date.now()
} = {}) {
  const baseUrl = normalizeEndpoint(endpoint);
  if (typeof fetchImpl !== "function") throw new TypeError("fetch est indisponible.");
  const origin = new URL(baseUrl).origin;
  const suppliedPathValue = new URL(baseUrl).pathname;
  const suppliedPath = suppliedPathValue.endsWith("/") ? suppliedPathValue.slice(0, -1) : suppliedPathValue;
  const metadata = await readJson(await fetchImpl(origin + "/.well-known/paillasse-gateway", {
    method: "GET", headers: { Accept: "application/json" },
    credentials: "omit", cache: "no-store", redirect: "error"
  }), "Métadonnées de gateway");
  if (metadata?.protocol !== "paillasse-gateway" || metadata.protocolVersion !== 1 ||
      typeof metadata.machineId !== "string" || !/^machine:[a-f0-9]{64}$/.test(metadata.machineId) ||
      typeof metadata.localId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(metadata.localId)) {
    throw new Error("Identité publiée par la gateway invalide.");
  }
  const gatewayId = machineResourceId(metadata.machineId, "gateway", metadata.localId);
  if (metadata.gatewayId !== gatewayId) throw new Error("gatewayId n'est pas lié au machineId annoncé.");
  const metadataBasePathValue = typeof metadata.basePath === "string" ? metadata.basePath : "";
  const metadataBasePath = metadataBasePathValue.endsWith("/") ? metadataBasePathValue.slice(0, -1) : metadataBasePathValue;
  if (metadataBasePath && (!metadataBasePath.startsWith("/") || metadataBasePath.includes("..") ||
      metadataBasePath.includes("?") || metadataBasePath.includes("#"))) {
    throw new Error("basePath publié par la gateway invalide.");
  }
  if (suppliedPath && metadataBasePath && suppliedPath !== metadataBasePath) {
    throw new Error("L'endpoint saisi ne correspond pas au basePath publié par la gateway.");
  }
  const gatewayBaseUrl = origin + (metadataBasePath || suppliedPath);
  const nonce = randomNonce();
  const proofResponse = await readJson(await fetchImpl(gatewayBaseUrl + "/v1/identity/proof", {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ protocolVersion: 1, nonce, endpoint: gatewayBaseUrl, gatewayId }),
    credentials: "omit", cache: "no-store", redirect: "error"
  }), "Preuve d'identité gateway");
  const proof = proofResponse?.proof;
  if (!proof || !await verifyMachineIdentityProof(proof)) {
    throw new Error("Preuve cryptographique de la gateway invalide.");
  }
  const payload = proof.payload?.payload;
  if (proof.machineId !== metadata.machineId || proof.identityId !== metadata.ownerIdentityId ||
      payload?.purpose !== "gateway-endpoint-proof" || payload.gatewayId !== gatewayId ||
      payload.endpoint !== gatewayBaseUrl || payload.nonce !== nonce ||
      !Number.isSafeInteger(payload.issuedAt) || !Number.isSafeInteger(payload.expiresAt) ||
      payload.issuedAt > now + 30_000 || payload.expiresAt <= now ||
      payload.expiresAt - payload.issuedAt > 5 * 60 * 1000) {
    throw new Error("La preuve de gateway ne correspond pas au défi, à l'endpoint ou à l'identité annoncée.");
  }
  return discoverGateway(db, productId, {
    machineId: metadata.machineId, localId: metadata.localId,
    name: metadata.name || metadata.localId,
    ownerIdentityId: metadata.ownerIdentityId,
    endpoint: gatewayBaseUrl, identityProof: proof
  }, { now });
}

export async function verifyGatewayIdentityProof(gateway, proof = gateway?.identityProof, { now = Date.now() } = {}) {
  if (!gateway || !proof || !await verifyMachineIdentityProof(proof)) return false;
  const payload = proof.payload?.payload;
  return proof.machineId === gateway.machineId &&
    proof.identityId === gateway.ownerIdentityId &&
    gateway.gatewayId === machineResourceId(gateway.machineId, "gateway", gateway.localId) &&
    gateway.endpoints.includes(payload?.endpoint) &&
    payload?.purpose === "gateway-endpoint-proof" &&
    payload.gatewayId === gateway.gatewayId &&
    typeof payload.nonce === "string" && payload.nonce.length >= 16 &&
    Number.isSafeInteger(payload.issuedAt) && Number.isSafeInteger(payload.expiresAt) &&
    payload.issuedAt <= now + 30_000 && payload.expiresAt > now &&
    payload.expiresAt - payload.issuedAt <= 5 * 60 * 1000;
}
