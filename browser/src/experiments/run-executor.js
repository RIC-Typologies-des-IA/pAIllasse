import { normalizeInferenceProfile } from "../inference/profile-store.js";
const PARAMETER_KEYS = new Set(["temperature", "top_p", "max_tokens", "frequency_penalty", "presence_penalty", "seed", "stop"]);
function requestMessages(item, systemPrompt) {
  const payload = item?.payload;
  let messages;
  if (Array.isArray(payload?.messages)) messages = structuredClone(payload.messages);
  else if (typeof payload === "string") messages = [{ role: "user", content: payload }];
  else if (typeof payload?.input === "string") messages = [{ role: "user", content: payload.input }];
  else if (typeof payload?.content === "string") messages = [{ role: "user", content: payload.content }];
  else throw new TypeError("Dataset item " + item?.id + " must contain messages, input, or content.");
  if (!messages.length || messages.some(message => !message || typeof message !== "object"
    || !["system", "user", "assistant"].includes(message.role)
    || !(typeof message.content === "string" || Array.isArray(message.content)))) {
    throw new TypeError("Dataset item " + item.id + " contains an invalid chat message.");
  }
  return systemPrompt ? [{ role: "system", content: systemPrompt }, ...messages] : messages;
}
function requestParameters(value) {
  if (value === undefined || value === null) return {};
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError("Configuration parameters must be an object.");
  for (const [key, parameter] of Object.entries(value)) {
    if (!PARAMETER_KEYS.has(key)) throw new Error("Unsupported inference parameter: " + key);
    if (key === "stop") {
      if (!(typeof parameter === "string" || (Array.isArray(parameter) && parameter.every(item => typeof item === "string")))) {
        throw new TypeError("Inference parameter stop must be a string or an array of strings.");
      }
    } else if (typeof parameter !== "number" || !Number.isFinite(parameter)) {
      throw new TypeError("Inference parameter " + key + " must be a finite number.");
    }
    if (key === "max_tokens" && (!Number.isInteger(parameter) || parameter < 1)) throw new RangeError("max_tokens must be a positive integer.");
    if (key === "seed" && !Number.isInteger(parameter)) throw new TypeError("seed must be an integer.");
  }
  return structuredClone(value);
}
/** Executes one immutable configuration revision against every item of one immutable Dataset revision. */
export async function executeExperimentDataset({ configurationRevision, datasetRevision, effectiveParameters, completedItems = [], executionId, inFlightItemId = null, indeterminateItemIds = [], onItemStart, onItemResult = async () => {}, registry, resolveCredential = async () => "", signal } = {}) {
  if (!configurationRevision?.content || typeof configurationRevision.content !== "object" || Array.isArray(configurationRevision.content)) {
    throw new TypeError("Configuration revision content must be an object.");
  }
  if (!datasetRevision || !Array.isArray(datasetRevision.items) || datasetRevision.items.length === 0) {
    throw new TypeError("A Run requires a non-empty Dataset revision.");
  }
  if (!registry || typeof registry.execute !== "function") throw new TypeError("An inference provider registry is required.");
  if (typeof resolveCredential !== "function") throw new TypeError("A credential resolver is required.");
  if (typeof executionId !== "string" || !executionId.trim()) throw new TypeError("A Run execution lease is required.");
  if (inFlightItemId !== null) throw new Error("An in-flight Run item must be recovered before execution can resume.");
  if (!Array.isArray(indeterminateItemIds)) throw new TypeError("Indeterminate Run items must be an array.");
  if (indeterminateItemIds.length) throw new Error("Indeterminate Run items require explicit retry authorization.");
  if (typeof onItemStart !== "function") throw new TypeError("A durable item-start checkpoint callback is required.");
  const profile = normalizeInferenceProfile(configurationRevision.content.inferenceProfile);
  if (profile.task !== "llm") throw new Error("Experiment Runs currently require an LLM inference profile.");
  const systemPrompt = configurationRevision.content.systemPrompt ?? configurationRevision.content.prompt ?? "";
  if (typeof systemPrompt !== "string") throw new TypeError("Configuration systemPrompt must be a string.");
  const parameters = requestParameters(effectiveParameters ?? configurationRevision.content.parameters);
  const credential = await resolveCredential(profile);
  if (!Array.isArray(completedItems)) throw new TypeError("Completed Run items must be an array.");
  if (typeof onItemResult !== "function") throw new TypeError("An item result checkpoint callback is required.");
  const items = structuredClone(completedItems);
  const completedIds = new Set(items.map(item => item.datasetItemId));
  if (completedIds.size !== items.length || items.some(result => !datasetRevision.items.some(item => item.id === result.datasetItemId))) throw new Error("Existing Run checkpoints do not match the frozen dataset.");
  for (const item of datasetRevision.items) {
    if (completedIds.has(item.id)) continue;
    if (signal?.aborted) throw new DOMException("Experiment Run aborted.", "AbortError");
    await onItemStart(item.id);
    if (signal?.aborted) throw new DOMException("Experiment Run aborted.", "AbortError");
    const response = await registry.execute({
      providerId: profile.provider, task: "llm", profile,
      payload: { messages: requestMessages(item, systemPrompt), ...parameters },
      credential, signal
    });
    if (signal?.aborted) throw new DOMException("Experiment Run aborted.", "AbortError");
    const itemResult = { datasetItemId: item.id, response: structuredClone(response) };
    await onItemResult(itemResult);
    items.push(itemResult);
    completedIds.add(item.id);
  }
  return { itemCount: items.length, items, completedAt: new Date().toISOString() };
}
