#!/usr/bin/env node
import { createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { createEncryptedSecretVault } from "../src/secret-vault.mjs";
import {
  createGatewayMachineLinkRequest,
  acceptGatewayMachineLinkCertificate,
  createGatewayMachineIdentitySigner
} from "../src/machine-identity.mjs";
import { createPersonalGateway } from "../src/runtime.mjs";
import { createCoturnRestCredentialIssuer } from "../src/coturn-rest-credentials.mjs";

function usage() {
  process.stderr.write(
    "Usage:\n" +
    "  node scripts/gateway.mjs identity-request <vault-file>\n" +
    "  node scripts/gateway.mjs identity-accept <vault-file> <signed-certificate.json>\n" +
    "  node scripts/gateway.mjs start <vault-file> <gateway-config.json>\n"
  );
}

function readHidden(label) {
  return new Promise((resolve, reject) => {
    const input = process.stdin;
    if (!input.isTTY || typeof input.setRawMode !== "function") {
      reject(new Error("La saisie de la phrase secrète exige un terminal interactif."));
      return;
    }
    process.stdout.write(label);
    input.setRawMode(true);
    input.resume();
    input.setEncoding("utf8");
    let value = "";
    const finish = result => {
      input.removeListener("data", onData);
      input.setRawMode(false);
      input.pause();
      process.stdout.write("\n");
      resolve(result);
    };
    const onData = chunk => {
      for (const character of chunk) {
        if (character === "\u0003") {
          input.removeListener("data", onData);
          input.setRawMode(false);
          input.pause();
          reject(new Error("Saisie interrompue."));
          return;
        }
        if (character === "\r" || character === "\n") {
          finish(value);
          return;
        }
        if (character === "\u007f" || character === "\b") value = value.slice(0, -1);
        else if (character >= " ") value += character;
      }
    };
    input.on("data", onData);
  });
}

async function withUnlockedVault(filePath, run) {
  const passphrase = await readHidden("Phrase secrète du coffre : ");
  const vault = createEncryptedSecretVault({ filePath, idleTimeoutMs: 0 });
  await vault.unlock(passphrase);
  try { return await run(vault, passphrase); }
  finally { vault.lock(); }
}

export function buildDocumentStorageConfig(config, configDirectory) {
  if (config === undefined || config === null) return null;
  if (!config || typeof config !== "object" || Array.isArray(config) ||
      typeof config.directory !== "string" || !config.directory.trim() ||
      !Array.isArray(config.grants) || config.grants.length < 1 || config.grants.length > 10_000) {
    throw new Error("documentStorage doit déclarer un répertoire et une liste explicite de grants.");
  }
  const grants = config.grants.map(grant => {
    if (!grant || typeof grant !== "object" || Array.isArray(grant) ||
        typeof grant.projectId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/.test(grant.projectId) ||
        typeof grant.resourceId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(grant.resourceId) ||
        typeof grant.identityId !== "string" || !grant.identityId.trim() || grant.identityId.length > 256 ||
        !Array.isArray(grant.permissions) || grant.permissions.length < 1 ||
        grant.permissions.some(permission => !["read", "write"].includes(permission)) ||
        new Set(grant.permissions).size !== grant.permissions.length) {
      throw new Error("Grant documentStorage invalide : projet, ressource, identité et permissions read/write sont requis.");
    }
    return Object.freeze({
      projectId: grant.projectId, resourceId: grant.resourceId,
      identityId: grant.identityId, permissions: Object.freeze([...grant.permissions])
    });
  });
  return {
    rootDirectory: resolve(configDirectory, config.directory),
    authorize: async ({ principal, projectId, resourceId, operation }) => {
      const permission = operation === "store-object" ? "write" : operation === "read-object" ? "read" : null;
      return grants.some(grant => grant.projectId === projectId &&
        grant.resourceId === resourceId && grant.identityId === principal.identityId &&
        permission && grant.permissions.includes(permission));
    }
  };
}

async function startGateway(vaultPath, configPath) {
  const config = JSON.parse(await readFile(configPath, "utf8"));
  const documentStorage = buildDocumentStorageConfig(config.documentStorage, dirname(resolve(configPath)));
  if (!Array.isArray(config.allowedOrigins) || config.allowedOrigins.length < 1 ||
      typeof config.localId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(config.localId) ||
      typeof config.name !== "string" || !config.name.trim() ||
      !Array.isArray(config.providerModels || []) || !Array.isArray(config.discoveryRelays || []) || (config.turn != null &&
      (!Array.isArray(config.turn.urls) || config.turn.urls.length < 1 ||
       typeof config.turn.credentialRef !== "string" || !config.turn.credentialRef.trim() ||
       !Number.isInteger(config.turn.ttlSeconds) || config.turn.ttlSeconds < 60 || config.turn.ttlSeconds > 3600))) {
    throw new Error("Configuration invalide : localId, name, allowedOrigins, providerModels et discoveryRelays sont requis.");
  }
  await withUnlockedVault(vaultPath, async (identityVault, passphrase) => {
    const signer = await createGatewayMachineIdentitySigner(identityVault);
    const identity = {
      machineId: signer.machineId,
      localId: config.localId,
      gatewayId: "gateway:" + signer.machineId + ":" + config.localId,
      ownerIdentityId: signer.ownerIdentityId,
      name: config.name,
      basePath: config.basePath || ""
    };
    let tls = null;
    if (config.tls) {
      if (typeof config.tls.keyPath !== "string" || typeof config.tls.certPath !== "string") {
        throw new Error("tls.keyPath et tls.certPath sont requis pour un bind LAN.");
      }
      tls = {
        key: await readFile(config.tls.keyPath),
        cert: await readFile(config.tls.certPath)
      };
    }
    const runtime = await createPersonalGateway({
      identity,
      vaultPath,
      vaultPassphrase: passphrase,
      createIdentityProof: payload => signer.createIdentityProof(payload),
      allowedOrigins: config.allowedOrigins,
      providerModels: config.providerModels || [],
      documentStorage,
      host: config.host || "127.0.0.1",
      port: Number.isInteger(config.port) ? config.port : 43821,
      allowedHosts: config.allowedHosts,
      tls,
      getPeerDiscoveryRelays: config.discoveryRelays.length
        ? async () => ({ relays: config.discoveryRelays, expiresAt: Date.now() + 5 * 60 * 1000 })
        : undefined,
      issueTurnCredentials: config.turn ? createCoturnRestCredentialIssuer({
        vault: identityVault,
        credentialRef: config.turn.credentialRef,
        urls: config.turn.urls,
        ttlSeconds: config.turn.ttlSeconds
      }) : undefined
    });
    try {
      const address = await runtime.start();
      const origin = config.allowedOrigins[0];
      const pairing = runtime.issuePairingCode({
        origin,
        scopes: runtime.manifest.capabilities.map(capability => capability.id)
      });
      const host = address.address.includes(":") ? "[" + address.address + "]" : address.address;
      process.stdout.write("\nGateway pAIllasse démarrée.\n");
      process.stdout.write("Identité machine : " + signer.machineId + "\n");
      process.stdout.write("Identité propriétaire : " + signer.ownerIdentityId + "\n");
      process.stdout.write("Endpoint : " + (tls ? "https://" : "http://") + host + ":" + address.port + (config.basePath || "") + "\n");
      process.stdout.write("Capacités : " + runtime.manifest.capabilities.map(item => item.id).join(", ") + "\n");
      process.stdout.write("Origine PWA : " + origin + "\n");
      process.stdout.write("Code d'appairage à usage unique (expire dans 2 min) : " + pairing.code + "\n");
      process.stdout.write("Saisissez ce code dans la PWA pour appairer cette gateway.\n");
      await new Promise(resolve => {
        const stop = async () => {
          process.off("SIGINT", stop);
          process.off("SIGTERM", stop);
          await runtime.close();
          resolve();
        };
        process.once("SIGINT", stop);
        process.once("SIGTERM", stop);
      });
    } finally {
      await runtime.close().catch(() => {});
    }
  });
}

async function main() {
  const [command, vaultPath, argument] = process.argv.slice(2);
  if (!["identity-request", "identity-accept", "start"].includes(command) || !vaultPath ||
      (command !== "identity-request" && !argument)) {
    usage();
    process.exitCode = 2;
    return;
  }
  if (command === "identity-request") {
    await withUnlockedVault(vaultPath, async vault => {
      const request = await createGatewayMachineLinkRequest(vault);
      process.stdout.write("Demande de liaison à approuver dans la PWA pAIllasse :\n");
      process.stdout.write(JSON.stringify(request, null, 2) + "\n");
    });
    return;
  }
  if (command === "identity-accept") {
    const signedCertificate = JSON.parse(await readFile(argument, "utf8"));
    await withUnlockedVault(vaultPath, async vault => {
      const identity = await acceptGatewayMachineLinkCertificate(vault, signedCertificate);
      process.stdout.write("Identité machine approuvée : " + identity.machineId + "\n");
      process.stdout.write("Identité propriétaire : " + identity.ownerIdentityId + "\n");
    });
    return;
  }
  await startGateway(vaultPath, argument);
}

main().catch(error => {
  process.stderr.write((error?.message || "Erreur de gateway.") + "\n");
  process.exitCode = 1;
});
