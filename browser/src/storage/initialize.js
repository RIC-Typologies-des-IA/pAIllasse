import { openPaillasseDatabase } from "./indexeddb.js";

/**
 * Initialize generic storage, then let an explicitly bundled product extension
 * perform product-owned recovery. The product descriptor itself never selects
 * or executes code.
 */
export async function initializeProductStorage({
  product,
  openDatabase = openPaillasseDatabase,
  initializeProduct = null
} = {}) {
  if (!product || typeof product.id !== "string" || !product.id) {
    throw new TypeError("Une configuration produit valide est nécessaire pour initialiser le stockage.");
  }

  const db = await openDatabase();
  if (initializeProduct === null) {
    return {
      db,
      recovery: { status: "not-required", counts: {} },
      preferences: { themeCopied: false, navigationCopied: false }
    };
  }
  if (typeof initializeProduct !== "function") {
    db.close?.();
    throw new TypeError("L'extension produit doit fournir une fonction initializeStorage.");
  }

  try {
    const result = await initializeProduct({ product, db });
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
