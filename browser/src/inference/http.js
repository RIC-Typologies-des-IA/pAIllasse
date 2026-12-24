export function normalizeApiBase(baseUrl) {
  let base = String(baseUrl || "").trim().replace(/\/+$/, "");
  if (!base) throw new Error("Renseignez l'adresse de l'API.");
  base = base.replace(/\/(chat\/completions|audio\/transcriptions|messages|models|systemone)$/i, "");
  let parsed;
  try {
    parsed = new URL(base);
  } catch {
    throw new Error("Adresse d'API invalide. Utilisez une URL complète.");
  }
  if (!["http:", "https:"].includes(parsed.protocol)) throw new Error("L'API doit utiliser HTTP ou HTTPS.");
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error("Les identifiants, paramètres secrets et fragments ne doivent pas être intégrés à l'URL de l'API.");
  }
  const loopback = ["localhost", "127.0.0.1", "[::1]", "::1"].includes(parsed.hostname);
  if (parsed.protocol !== "https:" && !loopback) {
    throw new Error("HTTPS est obligatoire pour toute API distante. HTTP est autorisé uniquement sur la boucle locale.");
  }
  return parsed.origin + parsed.pathname.replace(/\/+$/, "");
}

export function endpointFor(baseUrl, path) {
  const base = normalizeApiBase(baseUrl);
  const suffix = path.startsWith("/") ? path : "/" + path;
  return base.endsWith("/v1") ? base + suffix : base + "/v1" + suffix;
}

export async function request(url, options = {}, fetchImpl = globalThis.fetch) {
  if (typeof fetchImpl !== "function") throw new Error("Aucun fournisseur fetch disponible.");
  try {
    return await fetchImpl(url, options);
  } catch (error) {
    if (error?.name === "AbortError") throw new Error("Délai dépassé pendant l'appel au fournisseur.");
    if (error instanceof TypeError) {
      const origin = globalThis.location?.origin || "cette application";
      throw new Error("Le navigateur ne parvient pas à joindre l'API depuis " + origin + ". Vérifiez l'adresse, le serveur et les règles CORS.");
    }
    throw new Error(error?.message || String(error));
  }
}

export async function responseJson(response, label = "Fournisseur") {
  if (!response.ok) {
    let detail = "";
    try {
      const data = await response.json();
      detail = data.error?.message || data.message || "";
    } catch {
      // La réponse d'erreur peut ne pas être du JSON.
    }
    throw new Error(label + " (" + response.status + ")" + (detail ? " : " + detail : ""));
  }
  try {
    return await response.json();
  } catch {
    throw new Error("Réponse JSON invalide du fournisseur.");
  }
}

export function bearerHeaders(credential) {
  const headers = { "Content-Type": "application/json" };
  if (credential) headers.Authorization = "Bearer " + credential;
  return headers;
}
