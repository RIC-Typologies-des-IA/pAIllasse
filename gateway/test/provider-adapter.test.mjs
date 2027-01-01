import test from "node:test";
import assert from "node:assert/strict";
import { createProviderCapabilityHandlers } from "../src/provider-adapter.mjs";

function vaultWith(secret = "provider-secret-never-return-this") {
  return {
    async withSecret(reference, callback) {
      assert.equal(reference, "provider:primary");
      return callback(secret);
    }
  };
}

test("LLM provider key is injected server-side and upstream model is selected only from the admin catalogue", async () => {
  let captured;
  const handlers = createProviderCapabilityHandlers({
    vault: vaultWith(),
    models: [{
      id: "local:assistant-default",
      capabilityId: "llm-inference",
      endpoint: "https://api.provider.example/v1/chat/completions",
      upstreamModel: "provider-model-exact",
      credentialRef: "provider:primary"
    }],
    fetchImpl: async (url, options) => {
      captured = { url, options };
      return new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), {
        status: 200, headers: { "content-type": "application/json" }
      });
    }
  });
  const result = await handlers["llm-inference"].invoke({
    operation: "chat-completions",
    modelId: "local:assistant-default",
    input: { model: "attacker-model", messages: [{ role: "user", content: "hello" }] }
  });
  assert.equal(captured.url, "https://api.provider.example/v1/chat/completions");
  assert.equal(captured.options.headers.authorization, "Bearer provider-secret-never-return-this");
  assert.equal(JSON.parse(captured.options.body).model, "provider-model-exact");
  assert.deepEqual(result.choices[0].message, { content: "ok" });
  assert.equal(JSON.stringify(result).includes("provider-secret-never-return-this"), false);
});

test("scoring provider uses a separate capability alias and server-side x-api-key", async () => {
  let captured;
  const handlers = createProviderCapabilityHandlers({
    vault: vaultWith(),
    models: [{
      id: "score:default",
      capabilityId: "scoring",
      operation: "score",
      endpoint: "https://scoring.example/v1/score",
      upstreamModel: "score-v2",
      credentialRef: "provider:primary",
      authHeader: "x-api-key"
    }],
    fetchImpl: async (url, options) => {
      captured = { url, options };
      return new Response(JSON.stringify({ scores: { I: 0.8, C: 0.6 } }), { status: 200 });
    }
  });
  const result = await handlers.scoring.invoke({
    operation: "score", modelId: "score:default",
    input: { text: "A test", multi_label: true }
  });
  assert.equal(captured.options.headers["x-api-key"], "provider-secret-never-return-this");
  assert.equal(captured.options.headers.authorization, undefined);
  assert.deepEqual(result.scores, { I: 0.8, C: 0.6 });
});

test("client cannot inject provider secrets, upstream URLs or secret references", async () => {
  const handlers = createProviderCapabilityHandlers({
    vault: vaultWith(),
    models: [{
      id: "llm:default", capabilityId: "llm-inference",
      endpoint: "https://provider.example/v1/chat/completions",
      upstreamModel: "model-a", credentialRef: "provider:primary"
    }],
    fetchImpl: async () => { throw new Error("must not be called"); }
  });
  for (const input of [
    { messages: [], apiKey: "attacker" },
    { messages: [], base_url: "https://attacker.example" },
    { messages: [], secretRef: "provider:other" },
    { messages: [], nested: { Authorization: "Bearer attacker" } }
  ]) {
    await assert.rejects(handlers["llm-inference"].invoke({
      operation: "chat-completions", modelId: "llm:default", input
    }), /ne peut pas fournir/);
  }
});

test("rejects unknown aliases, operation mismatch, insecure upstream and redirects", async () => {
  assert.throws(() => createProviderCapabilityHandlers({
    vault: vaultWith(),
    models: [{
      id: "llm:bad", capabilityId: "llm-inference",
      endpoint: "http://provider.example/v1", upstreamModel: "model-a",
      credentialRef: "provider:primary"
    }]
  }), /HTTPS/);
  const handlers = createProviderCapabilityHandlers({
    vault: vaultWith(),
    models: [{
      id: "llm:default", capabilityId: "llm-inference",
      endpoint: "https://provider.example/v1/chat/completions",
      upstreamModel: "model-a", credentialRef: "provider:primary"
    }],
    fetchImpl: async () => new Response("redirect", { status: 302 })
  });
  await assert.rejects(handlers["llm-inference"].invoke({
    operation: "other", modelId: "llm:default", input: {}
  }), /Opération incompatible/);
  await assert.rejects(handlers["llm-inference"].invoke({
    operation: "chat-completions", modelId: "unknown", input: {}
  }), /Modèle absent/);
  await assert.rejects(handlers["llm-inference"].invoke({
    operation: "chat-completions", modelId: "llm:default", input: {}
  }), /refusé/);
});

test("does not forward upstream error bodies that might contain sensitive information", async () => {
  const handlers = createProviderCapabilityHandlers({
    vault: vaultWith("secret-value"),
    models: [{
      id: "llm:default", capabilityId: "llm-inference",
      endpoint: "https://provider.example/v1/chat/completions",
      upstreamModel: "model-a", credentialRef: "provider:primary"
    }],
    fetchImpl: async () => new Response("secret-value leaked in upstream diagnostic", { status: 401 })
  });
  await assert.rejects(handlers["llm-inference"].invoke({
    operation: "chat-completions", modelId: "llm:default", input: {}
  }), error => {
    assert.equal(error.message.includes("secret-value"), false);
    assert.equal(error.code, "UPSTREAM_REJECTED");
    return true;
  });
});
