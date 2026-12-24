const UNKNOWN = Object.freeze({ status: "unknown", source: "none" });
const has = (values, ...names) => Array.isArray(values) && names.some(name => values.includes(name));
const observed = (status, field, value) => ({ status, source: "catalog", field, value });

/** Reads explicit catalog metadata only; missing metadata and model names are never treated as proof. */
export function assessCatalogCapabilities(model = {}) {
  const parameters = Array.isArray(model.supported_parameters) ? model.supported_parameters : null;
  const capabilities = Array.isArray(model.capabilities) ? model.capabilities : null;
  const labels = Array.isArray(model.labels) ? model.labels : null;
  const modalities = Array.isArray(model.architecture?.input_modalities)
    ? model.architecture.input_modalities
    : Array.isArray(model.input_modalities) ? model.input_modalities : null;
  const type = typeof model.type === "string" ? model.type.toLowerCase() : "";
  const result = {
    chat: { ...UNKNOWN }, tools: { ...UNKNOWN }, vision: { ...UNKNOWN },
    streaming: { ...UNKNOWN }, transcription: { ...UNKNOWN }, embeddings: { ...UNKNOWN }
  };
  if (type === "embeddings" || has(labels, "embedding", "embeddings")) {
    result.chat = observed("unsupported", type ? "type" : "labels", type || labels);
    result.embeddings = observed("supported", type ? "type" : "labels", type || labels);
  } else if (["llm", "vlm"].includes(type) || has(labels, "chat", "completion")) {
    result.chat = observed("supported", type ? "type" : "labels", type || labels);
  }
  if (parameters) {
    result.tools = observed(parameters.includes("tools") ? "supported" : "unsupported", "supported_parameters", parameters);
  } else if (capabilities && capabilities.length) {
    const supportsTools = has(capabilities, "tools", "tool_use");
    result.tools = observed(supportsTools ? "supported" : "unsupported", "capabilities", capabilities);
  }
  if (modalities) {
    result.vision = observed(modalities.includes("image") ? "supported" : "unsupported", "architecture.input_modalities", modalities);
  } else if (type === "vlm" || has(capabilities, "vision")) {
    result.vision = observed("supported", type === "vlm" ? "type" : "capabilities", type || capabilities);
  } else if (type === "llm") {
    result.vision = observed("unsupported", "type", type);
  }
  if (has(labels, "transcription") || has(capabilities, "transcription")) {
    result.transcription = observed("supported", labels?.includes("transcription") ? "labels" : "capabilities",
      labels?.includes("transcription") ? labels : capabilities);
  }
  if (has(capabilities, "embedding", "embeddings")) {
    result.embeddings = observed("supported", "capabilities", capabilities);
  }
  return result;
}
