import { resolveGatewayRoute } from "./registry.js";
import { createGatewayClient } from "./client.js";

function requireText(value, label) {
  if (typeof value !== "string" || !value.trim()) throw new TypeError(label + " requis.");
  return value.trim();
}

export function createCapabilityRouter({
  db,
  productId,
  directAdapters = {},
  getSessionToken,
  fetchImpl = globalThis.fetch,
  onTrace = () => {}
} = {}) {
  if (!db || typeof db.transaction !== "function") throw new TypeError("Base de données pAIllasse requise.");
  if (typeof productId !== "string" || !productId.trim()) throw new TypeError("productId requis.");
  if (!directAdapters || typeof directAdapters !== "object" || Array.isArray(directAdapters)) {
    throw new TypeError("directAdapters doit être un registre d'adaptateurs.");
  }
  if (typeof onTrace !== "function") throw new TypeError("onTrace doit être une fonction.");

  return Object.freeze({
    async invoke(capabilityId, {
      operation, input, requestId, modelId = null, signal, gatewayId = null
    } = {}) {
      const capability = requireText(capabilityId, "capabilityId");
      const idempotencyKey = requireText(requestId, "requestId");
      const route = await resolveGatewayRoute(db, productId, capability, { gatewayId });
      const startedAt = Date.now();
      const emit = event => {
        try {
          onTrace(Object.freeze({
            ...event, capabilityId: capability, requestId: idempotencyKey,
            routeMode: route.mode,
            ...(route.mode === "gateway" ? {
              gatewayId: route.gatewayId, machineId: route.machineId,
              grantId: route.grantId, manifestRevision: route.manifestRevision,
              contractVersion: route.contractVersion
            } : { providerId: route.providerId })
          }));
        } catch {}
      };
      emit({ type: "capability.dispatch.started", at: startedAt });
      try {
        let result;
        if (route.mode === "direct") {
          const adapter = directAdapters[capability];
          if (!adapter || typeof adapter.invoke !== "function") {
            throw new Error("Aucun adaptateur direct n'est configuré pour " + capability + ".");
          }
          result = await adapter.invoke({ operation, input, requestId: idempotencyKey, signal, modelId });
        } else {
          if (typeof getSessionToken !== "function") throw new Error("Aucun fournisseur de jeton de session gateway n'est configuré.");
          const selectedModelId = modelId ?? route.selectedModelId ?? null;
          if (selectedModelId !== null && !route.models.some(model => model.id === selectedModelId)) {
            throw new Error("Le modèle sélectionné n'appartient pas au catalogue exact de la gateway.");
          }
          const client = createGatewayClient({
            endpoint: route.endpoints[0], fetchImpl, getSessionToken,
            onTrace: event => emit({ ...event, at: event.at })
          });
          result = await client.invoke({ ...route, selectedModelId }, {
            operation, input, requestId: idempotencyKey, signal
          });
        }
        emit({ type: "capability.dispatch.succeeded", durationMs: Date.now() - startedAt });
        return result;
      } catch (error) {
        emit({
          type: "capability.dispatch.failed",
          durationMs: Date.now() - startedAt,
          errorCode: typeof error?.code === "string" ? error.code : "CAPABILITY_DISPATCH_FAILED"
        });
        throw error;
      }
    }
  });
}
