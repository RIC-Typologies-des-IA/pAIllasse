#!/usr/bin/env node
import { createInterface } from "node:readline";
import { createEncryptedSecretVault } from "../src/secret-vault.mjs";

function usage() {
  process.stderr.write(
    "Usage:\n" +
    "  node scripts/vault.mjs init <vault-file>\n" +
    "  node scripts/vault.mjs set <vault-file> <credential-ref>\n" +
    "  node scripts/vault.mjs remove <vault-file> <credential-ref>\n" +
    "  node scripts/vault.mjs list <vault-file>\n"
  );
}

function readHidden(label) {
  return new Promise((resolve, reject) => {
    const input = process.stdin;
    if (!input.isTTY || typeof input.setRawMode !== "function") {
      reject(new Error("La saisie de credentials exige un terminal interactif."));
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
        if (character === "\u007f" || character === "\b") {
          value = value.slice(0, -1);
        } else if (character >= " ") {
          value += character;
        }
      }
    };
    input.on("data", onData);
  });
}

async function main() {
  const [command, filePath, reference] = process.argv.slice(2);
  if (!["init", "set", "remove", "list"].includes(command) || !filePath ||
      (["set", "remove"].includes(command) && !reference)) {
    usage();
    process.exitCode = 2;
    return;
  }
  const vault = createEncryptedSecretVault({ filePath });
  try {
    if (command === "init") {
      const first = await readHidden("Phrase secrète du coffre : ");
      const second = await readHidden("Confirmer la phrase secrète : ");
      if (first !== second) throw new Error("Les phrases secrètes ne correspondent pas.");
      await vault.initialize(first);
      process.stdout.write("Coffre initialisé ; le processus va le reverrouiller.\n");
      return;
    }

    const passphrase = await readHidden("Phrase secrète du coffre : ");
    await vault.unlock(passphrase);
    if (command === "set") {
      const secret = await readHidden("Credential fournisseur : ");
      const result = await vault.setSecret(reference, secret);
      process.stdout.write("Credential enregistré : " + result.reference + "\n");
    } else if (command === "remove") {
      const removed = await vault.removeSecret(reference);
      process.stdout.write(removed ? "Credential supprimé.\n" : "Credential absent.\n");
    } else if (command === "list") {
      for (const item of vault.listSecretMetadata()) {
        process.stdout.write(item.reference + " — " + item.updatedAt + "\n");
      }
    }
  } finally {
    vault.lock();
  }
}

main().catch(error => {
  process.stderr.write((error?.message || "Erreur du coffre.") + "\n");
  process.exitCode = 1;
});
