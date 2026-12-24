import { openPaillasseDatabase } from "./indexeddb.js";
import {
  copyLegacyLocalPreferences,
  ICARE_PRODUCT_ID,
  migrateLegacyIcareDatabase
} from "./legacy-icare-migration.js";

function availableLocalStorage() {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

export async function initializeProductStorage({
  product,
  openDatabase = openPaillasseDatabase,
  migrateLegacy = migrateLegacyIcareDatabase,
  copyPreferences = copyLegacyLocalPreferences,
  localStorageImpl = availableLocalStorage()
} = {}) {
  if (!product || typeof product.id !== "string" || !product.id) {
    throw new TypeError("Une configuration produit valide est nécessaire pour initialiser le stockage.");
  }

  const db = await openDatabase();
  if (product.id !== ICARE_PRODUCT_ID) {
    return {
      db,
      recovery: { status: "not-required", counts: {} },
      preferences: { themeCopied: false, navigationCopied: false }
    };
  }

  try {
    const recovery = await migrateLegacy({ targetDb: db, productId: product.id });
    const preferences = copyPreferences(localStorageImpl, product.id);
    return { db, recovery, preferences };
  } catch (error) {
    db.close?.();
    return {
      db: null,
      recovery: { status: "error", message: error?.message || String(error), counts: {} },
      preferences: { themeCopied: false, navigationCopied: false }
    };
  }
}
