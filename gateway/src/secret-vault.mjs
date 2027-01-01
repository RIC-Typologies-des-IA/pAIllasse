import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scrypt as scryptCallback
} from "node:crypto";
import { promisify } from "node:util";
import { mkdir, open, readFile, rename, chmod, unlink, stat, lstat } from "node:fs/promises";
import { dirname, basename, join } from "node:path";

const scrypt = promisify(scryptCallback);
const FORMAT = "paillasse-secret-vault";
const VERSION = 1;
const KDF = Object.freeze({ name: "scrypt", N: 32768, r: 8, p: 1, keyLength: 32 });
const CIPHER = "aes-256-gcm";
const AAD = Buffer.from(FORMAT + ":v" + VERSION, "utf8");
const MAX_VAULT_BYTES = 4 * 1024 * 1024;
const SECRET_REF = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,159}$/;

function requirePassphrase(value) {
  if (typeof value !== "string" || value.length < 12 || value.length > 4096) {
    throw new TypeError("La phrase secrète du coffre doit contenir entre 12 et 4096 caractères.");
  }
  return value;
}

function requireSecretRef(value) {
  if (typeof value !== "string" || !SECRET_REF.test(value)) {
    throw new TypeError("Référence de credential invalide.");
  }
  return value;
}

function requireSecret(value) {
  if (typeof value !== "string" || !value || value.length > 64 * 1024) {
    throw new TypeError("Le credential doit être une chaîne non vide de 64 Kio maximum.");
  }
  return value;
}

async function deriveKey(passphrase, salt, parameters = KDF) {
  return Buffer.from(await scrypt(passphrase, salt, parameters.keyLength, {
    N: parameters.N, r: parameters.r, p: parameters.p, maxmem: 128 * 1024 * 1024
  }));
}

function encodeVault(key, records, salt) {
  const iv = randomBytes(12);
  const cipher = createCipheriv(CIPHER, key, iv);
  cipher.setAAD(AAD);
  const plaintext = Buffer.from(JSON.stringify(records), "utf8");
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return {
    format: FORMAT,
    version: VERSION,
    kdf: { ...KDF, salt: salt.toString("base64") },
    cipher: CIPHER,
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    ciphertext: ciphertext.toString("base64")
  };
}

function decodeVault(envelope, key) {
  if (!envelope || envelope.format !== FORMAT || envelope.version !== VERSION ||
      envelope.cipher !== CIPHER || envelope.kdf?.name !== "scrypt" ||
      envelope.kdf.N !== KDF.N || envelope.kdf.r !== KDF.r ||
      envelope.kdf.p !== KDF.p || envelope.kdf.keyLength !== KDF.keyLength) {
    throw new Error("Format ou paramètres du coffre non pris en charge.");
  }
  const iv = Buffer.from(envelope.iv || "", "base64");
  const tag = Buffer.from(envelope.tag || "", "base64");
  const ciphertext = Buffer.from(envelope.ciphertext || "", "base64");
  if (iv.length !== 12 || tag.length !== 16 || ciphertext.length > MAX_VAULT_BYTES) {
    throw new Error("Enveloppe du coffre invalide.");
  }
  const decipher = createDecipheriv(CIPHER, key, iv);
  decipher.setAAD(AAD);
  decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  const records = JSON.parse(plaintext.toString("utf8"));
  if (!records || typeof records !== "object" || Array.isArray(records)) {
    throw new Error("Contenu du coffre invalide.");
  }
  for (const [ref, record] of Object.entries(records)) {
    requireSecretRef(ref);
    if (!record || typeof record.value !== "string" || typeof record.updatedAt !== "string") {
      throw new Error("Enregistrement de credential invalide.");
    }
  }
  return records;
}

async function atomicWrite(filePath, value) {
  const directory = dirname(filePath);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  if (process.platform !== "win32" && ((await stat(directory)).mode & 0o077) !== 0) {
    throw new Error("Le répertoire du coffre doit être privé (permissions 0700).");
  }
  const temporary = join(directory, "." + basename(filePath) + "." + randomBytes(12).toString("hex") + ".tmp");
  const bytes = Buffer.from(JSON.stringify(value), "utf8");
  if (bytes.length > MAX_VAULT_BYTES) throw new RangeError("Le coffre dépasse la taille maximale.");
  let handle;
  try {
    handle = await open(temporary, "wx", 0o600);
    await handle.writeFile(bytes);
    await handle.sync();
    await handle.close();
    handle = null;
    await rename(temporary, filePath);
    await chmod(filePath, 0o600);
    if (process.platform !== "win32") {
      const dir = await open(directory, "r");
      try { await dir.sync(); } finally { await dir.close(); }
    }
  } catch (error) {
    if (handle) await handle.close().catch(() => {});
    await unlink(temporary).catch(() => {});
    throw error;
  }
}

export function createEncryptedSecretVault({
  filePath,
  idleTimeoutMs = 5 * 60 * 1000,
  now = () => new Date().toISOString()
} = {}) {
  if (typeof filePath !== "string" || !filePath.trim()) throw new TypeError("filePath requis.");
  if (!Number.isSafeInteger(idleTimeoutMs) || idleTimeoutMs < 0 || idleTimeoutMs > 24 * 60 * 60 * 1000) {
    throw new TypeError("idleTimeoutMs invalide.");
  }
  if (typeof now !== "function") throw new TypeError("now doit être une fonction.");

  let key = null;
  let salt = null;
  let records = null;
  let idleTimer = null;
  let queue = Promise.resolve();

  function requireUnlocked() {
    if (!key || !records) throw new Error("Le coffre est verrouillé.");
  }

  function touch() {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = null;
    if (key && idleTimeoutMs > 0) {
      idleTimer = setTimeout(() => lock(), idleTimeoutMs);
      idleTimer.unref?.();
    }
  }

  function serialize(operation) {
    const next = queue.catch(() => {}).then(operation);
    queue = next;
    return next;
  }

  async function persist(nextRecords = records) {
    requireUnlocked();
    const activeKey = key;
    await atomicWrite(filePath, encodeVault(activeKey, nextRecords, salt));
    if (key !== activeKey) throw new Error("Le coffre a été verrouillé pendant l'écriture.");
  }

  async function initialize(passphrase) {
    return serialize(async () => {
      requirePassphrase(passphrase);
      try {
        await readFile(filePath);
        throw new Error("Un coffre existe déjà ; initialisation refusée.");
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
      const newSalt = randomBytes(16);
      const nextKey = await deriveKey(passphrase, newSalt);
      const envelope = encodeVault(nextKey, {}, newSalt);
      await atomicWrite(filePath, envelope);
      key?.fill(0);
      key = nextKey;
      salt = Buffer.from(newSalt);
      records = {};
      touch();
      return Object.freeze({ initialized: true, locked: false });
    });
  }

  async function unlock(passphrase) {
    return serialize(async () => {
      requirePassphrase(passphrase);
      const metadata = await lstat(filePath);
      if (!metadata.isFile() || metadata.isSymbolicLink()) throw new Error("Le fichier du coffre doit être un fichier régulier, pas un lien symbolique.");
      const fileHandle = await open(filePath, "r");
      let bytes;
      try {
        const openedMetadata = await fileHandle.stat();
        if (!openedMetadata.isFile() || openedMetadata.dev !== metadata.dev ||
            openedMetadata.ino !== metadata.ino) {
          throw new Error("Le fichier du coffre a changé pendant son ouverture.");
        }
        if (process.platform !== "win32" && (openedMetadata.mode & 0o077) !== 0) {
          throw new Error("Le fichier du coffre doit être privé (permissions 0600).");
        }
        if (openedMetadata.size > MAX_VAULT_BYTES) throw new RangeError("Le coffre dépasse la taille maximale.");
        bytes = await fileHandle.readFile();
      } finally {
        await fileHandle.close();
      }
      if (bytes.length > MAX_VAULT_BYTES) throw new RangeError("Le coffre dépasse la taille maximale.");
      const envelope = JSON.parse(bytes.toString("utf8"));
      const storedSalt = Buffer.from(envelope?.kdf?.salt || "", "base64");
      if (storedSalt.length !== 16) throw new Error("Sel du coffre invalide.");
      const nextKey = await deriveKey(passphrase, storedSalt);
      let nextRecords;
      try {
        nextRecords = decodeVault(envelope, nextKey);
      } catch {
        nextKey.fill(0);
        throw new Error("Phrase secrète incorrecte ou coffre altéré.");
      }
      key?.fill(0);
      key = nextKey;
      salt = Buffer.from(storedSalt);
      records = nextRecords;
      touch();
      return Object.freeze({ unlocked: true, credentialCount: Object.keys(records).length });
    });
  }

  async function setSecret(reference, value) {
    return serialize(async () => {
      requireUnlocked();
      const ref = requireSecretRef(reference);
      const secret = requireSecret(value);
      const next = {
        ...records,
        [ref]: { value: secret, updatedAt: now() }
      };
      await persist(next);
      requireUnlocked();
      records = next;
      touch();
      return Object.freeze({ reference: ref, updatedAt: next[ref].updatedAt });
    });
  }

  async function withSecret(reference, callback) {
    if (typeof callback !== "function") throw new TypeError("callback requis.");
    await queue.catch(() => {});
    requireUnlocked();
    const ref = requireSecretRef(reference);
    const record = records[ref];
    if (!record) throw new Error("Credential absent du coffre.");
    touch();
    return callback(record.value);
  }

  async function removeSecret(reference) {
    return serialize(async () => {
      requireUnlocked();
      const ref = requireSecretRef(reference);
      if (!Object.hasOwn(records, ref)) return false;
      const next = { ...records };
      delete next[ref];
      await persist(next);
      requireUnlocked();
      records = next;
      touch();
      return true;
    });
  }

  function listSecretMetadata() {
    requireUnlocked();
    touch();
    return Object.freeze(Object.entries(records).map(([reference, record]) =>
      Object.freeze({ reference, updatedAt: record.updatedAt })
    ));
  }

  function lock() {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = null;
    key?.fill(0);
    key = null;
    records = null;
    return Object.freeze({ locked: true });
  }

  async function destroy() {
    return serialize(async () => {
      lock();
      salt?.fill(0);
      salt = null;
      await unlink(filePath).catch(error => {
        if (error.code !== "ENOENT") throw error;
      });
      return Object.freeze({ destroyed: true });
    });
  }

  return Object.freeze({
    initialize, unlock, setSecret, withSecret, removeSecret,
    listSecretMetadata, lock, destroy,
    get isUnlocked() { return Boolean(key && records); }
  });
}
