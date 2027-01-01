import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  sign,
  verify
} from "node:crypto";

export const GATEWAY_MACHINE_PRIVATE_KEY_REF = "gateway:machine-private-key";
export const GATEWAY_MACHINE_LINK_REQUEST_REF = "gateway:machine-link-request";
export const GATEWAY_MACHINE_LINK_CERTIFICATE_REF = "gateway:machine-link-certificate";

function canonicalJson(value) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("Valeur signée non finie.");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  if (value && typeof value === "object" &&
      (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)) {
    return "{" + Object.keys(value).sort().map(key =>
      JSON.stringify(key) + ":" + canonicalJson(value[key])).join(",") + "}";
  }
  throw new TypeError("Le contenu signé doit être un objet JSON simple.");
}

function isPublicJwk(value) {
  return Boolean(value && typeof value === "object" && value.kty === "EC" &&
    value.crv === "P-256" && typeof value.x === "string" && value.x &&
    typeof value.y === "string" && value.y && !Object.hasOwn(value, "d"));
}

function fingerprint(publicKey) {
  return createHash("sha256").update(canonicalJson(publicKey), "utf8").digest("hex");
}

function verifyPayload(publicKeyJwk, payload, signature) {
  if (!isPublicJwk(publicKeyJwk) || typeof signature !== "string" ||
      !/^[A-Za-z0-9_-]{80,100}$/.test(signature)) return false;
  try {
    const publicKey = createPublicKey({ key: publicKeyJwk, format: "jwk" });
    return verify("sha256", Buffer.from(canonicalJson(payload), "utf8"),
      { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url"));
  } catch {
    return false;
  }
}

async function readSecret(vault, reference) {
  return vault.withSecret(reference, value => value);
}

function requireVault(vault) {
  if (!vault || vault.isUnlocked !== true || typeof vault.withSecret !== "function" ||
      typeof vault.setSecret !== "function") {
    throw new TypeError("Un coffre pAIllasse déverrouillé est requis.");
  }
}

function normalizeCertificateEnvelope(value) {
  const certificate = value?.certificate;
  if (!certificate || certificate.protocol !== "paillasse-machine-link" ||
      certificate.version !== 1 || certificate.type !== "certificate" ||
      !isPublicJwk(certificate.machinePublicKey) || !isPublicJwk(certificate.identityPublicKey) ||
      typeof certificate.identityId !== "string" ||
      certificate.identityId !== "participant:" + fingerprint(certificate.identityPublicKey) ||
      certificate.machineId !== "machine:" + fingerprint(certificate.machinePublicKey) ||
      typeof certificate.requestNonce !== "string" || certificate.requestNonce.length < 16 ||
      !Number.isSafeInteger(certificate.issuedAt) || !verifyPayload(
        certificate.identityPublicKey, certificate, value.signature
      )) {
    throw new Error("Certificat de liaison de gateway invalide ou signature participante incorrecte.");
  }
  return Object.freeze({ certificate, signature: value.signature });
}

export async function createGatewayMachineLinkRequest(vault, {
  now = Date.now(), ttlMs = 5 * 60 * 1000
} = {}) {
  requireVault(vault);
  if (!Number.isSafeInteger(now) || !Number.isSafeInteger(ttlMs) || ttlMs < 30_000 || ttlMs > 10 * 60 * 1000) {
    throw new TypeError("Durée de demande de liaison invalide.");
  }
  const metadata = vault.listSecretMetadata();
  if (metadata.some(item => item.reference === GATEWAY_MACHINE_PRIVATE_KEY_REF ||
      item.reference === GATEWAY_MACHINE_LINK_CERTIFICATE_REF)) {
    throw new Error("Cette gateway possède déjà une identité machine ; refusez de la remplacer implicitement.");
  }
  const pair = generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
    publicKeyEncoding: { format: "jwk" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" }
  });
  const machinePublicKey = pair.publicKey;
  const machineId = "machine:" + fingerprint(machinePublicKey);
  const nonce = randomBytes(24).toString("base64url");
  const request = Object.freeze({
    protocol: "paillasse-machine-link", version: 1, type: "request",
    machineId, machinePublicKey, nonce, issuedAt: now, expiresAt: now + ttlMs
  });
  await vault.setSecret(GATEWAY_MACHINE_PRIVATE_KEY_REF, pair.privateKey);
  try {
    await vault.setSecret(GATEWAY_MACHINE_LINK_REQUEST_REF, JSON.stringify(request));
  } catch (error) {
    await vault.removeSecret(GATEWAY_MACHINE_PRIVATE_KEY_REF).catch(() => {});
    throw error;
  }
  return request;
}

export async function acceptGatewayMachineLinkCertificate(vault, signedCertificate, {
  now = Date.now()
} = {}) {
  requireVault(vault);
  if (!Number.isSafeInteger(now)) throw new TypeError("Horodatage invalide.");
  const request = JSON.parse(await readSecret(vault, GATEWAY_MACHINE_LINK_REQUEST_REF));
  const privatePem = await readSecret(vault, GATEWAY_MACHINE_PRIVATE_KEY_REF);
  const privateKey = createPrivateKey(privatePem);
  const publicKey = createPublicKey(privateKey).export({ format: "jwk" });
  const envelope = normalizeCertificateEnvelope(signedCertificate);
  const certificate = envelope.certificate;
  if (now > request.expiresAt || certificate.machineId !== request.machineId ||
      certificate.machineId !== "machine:" + fingerprint(publicKey) ||
      canonicalJson(certificate.machinePublicKey) !== canonicalJson(publicKey) ||
      certificate.requestNonce !== request.nonce ||
      certificate.issuedAt < request.issuedAt || certificate.issuedAt > request.expiresAt) {
    throw new Error("Le certificat ne correspond pas à la demande de liaison en attente ou celle-ci a expiré.");
  }
  await vault.setSecret(GATEWAY_MACHINE_LINK_CERTIFICATE_REF, JSON.stringify(envelope));
  await vault.removeSecret(GATEWAY_MACHINE_LINK_REQUEST_REF);
  return Object.freeze({
    machineId: certificate.machineId,
    ownerIdentityId: certificate.identityId
  });
}

export async function createGatewayMachineIdentitySigner(vault) {
  requireVault(vault);
  const privatePem = await readSecret(vault, GATEWAY_MACHINE_PRIVATE_KEY_REF);
  const envelope = normalizeCertificateEnvelope(JSON.parse(
    await readSecret(vault, GATEWAY_MACHINE_LINK_CERTIFICATE_REF)
  ));
  const privateKey = createPrivateKey(privatePem);
  const publicKey = createPublicKey(privateKey).export({ format: "jwk" });
  const certificate = envelope.certificate;
  if (certificate.machineId !== "machine:" + fingerprint(publicKey) ||
      canonicalJson(certificate.machinePublicKey) !== canonicalJson(publicKey)) {
    throw new Error("La clé privée du coffre ne correspond pas au certificat de machine approuvé.");
  }
  const machineId = certificate.machineId;
  const ownerIdentityId = certificate.identityId;
  return Object.freeze({
    machineId,
    ownerIdentityId,
    async createIdentityProof(payload) {
      // Re-read the key from the vault for every proof. Locking the vault
      // therefore disables signing instead of leaving a private key closure alive.
      const currentPrivatePem = await readSecret(vault, GATEWAY_MACHINE_PRIVATE_KEY_REF);
      const currentEnvelope = normalizeCertificateEnvelope(JSON.parse(
        await readSecret(vault, GATEWAY_MACHINE_LINK_CERTIFICATE_REF)
      ));
      if (currentEnvelope.certificate.machineId !== machineId ||
          currentEnvelope.certificate.identityId !== ownerIdentityId) {
        throw new Error("L'identité machine active a changé.");
      }
      const currentPrivateKey = createPrivateKey(currentPrivatePem);
      const signedPayload = {
        protocol: "paillasse-machine-proof", version: 1,
        identityId: ownerIdentityId, machineId, payload
      };
      const signature = sign("sha256", Buffer.from(canonicalJson(signedPayload), "utf8"), {
        key: currentPrivateKey, dsaEncoding: "ieee-p1363"
      }).toString("base64url");
      return Object.freeze({
        identityId: ownerIdentityId, machineId,
        certificate: currentEnvelope.certificate,
        certificateSignature: currentEnvelope.signature,
        payload: signedPayload, signature
      });
    }
  });
}
