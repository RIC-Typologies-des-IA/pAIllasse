import { openPaillasseDatabase } from "./indexeddb.js";

export const PRODUCT_EXTENSION_API_VERSION = 1;

/**
 * Initialize generic storage, then delegate product-owned recovery to an
 * explicitly bundled extension that implements the versioned extension API.
 */
export async function initializeProductStorage({
  product,
  openDatabase = openPaillasseDatabase,
  productExtension = null
} = {}) {
  if (!product || typeof product.id !== "string" || !product.id) {
    throw new TypeError("Une configuration produit valide est nécessaire pour initialiser le stockage.");
  }

  const db = await openDatabase();
  if (productExtension === null) {
    return {
      db,
      recovery: { status: "not-required", counts: {} },
      preferences: { themeCopied: false, navigationCopied: false }
    };
  }
  if (!productExtension || typeof productExtension !== "object"
    || productExtension.apiVersion !== PRODUCT_EXTENSION_API_VERSION
    || typeof productExtension.initializeStorage !== "function") {
    db.close?.();
    throw new TypeError("L'extension produit doit implémenter l'API de stockage pAIllasse v1.");
  }

  try {
    const result = await productExtension.initializeStorage({ product, db });
    return {
      db,
      recovery: result?.recovery || { status: "not-required", counts: {} },
      preferences: result?.preferences || { themeCopied: false, navigationCopied: false }
    };
  } catch (error) {
    db.close?.();
    return {
      db: null,
      recovery: { status: "error", message: error?.message || String(error), counts: {} },
      preferences: { themeCopied: false, navigationCopied: false }
    };
  }
}
