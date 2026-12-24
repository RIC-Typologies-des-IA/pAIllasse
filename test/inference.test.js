import test from "node:test";
import assert from "node:assert/strict";
import { chatCompletionsEndpoint, chatCompletion, chatCompletionMessage, audioTranscriptionsEndpoint, transcribeAudio, audioBufferToWav, listModels, fetchModelCatalog, listLemonadeTranscriptionModels, resolveInferenceRoute, probeToolCalling, streamChatCompletionMessage } from "../src/inference.js";
test("normalise les endpoints OpenAI compatibles",()=>{assert.equal(chatCompletionsEndpoint("https://api.example/v1"),"https://api.example/v1/chat/completions");assert.equal(chatCompletionsEndpoint("https://api.example"),"https://api.example/v1/chat/completions");assert.equal(chatCompletionsEndpoint("https://api.example/v1/chat/completions"),"https://api.example/v1/chat/completions");});
test("refuse une URL vide",()=>assert.throws(()=>chatCompletionsEndpoint("  "),/adresse de l.?API/i));
test("envoie le modèle, les messages et le bearer token",async()=>{let captured;const answer=await chatCompletion({baseUrl:"https://api.example/v1",model:"model-x",apiKey:"secret",messages:[{role:"user",content:"bonjour"}],fetchImpl:async(url,options)=>{captured={url,options};return{ok:true,json:async()=>({choices:[{message:{content:"Bonjour."}}]})};}});assert.equal(answer,"Bonjour.");assert.equal(captured.url,"https://api.example/v1/chat/completions");assert.equal(captured.options.headers.Authorization,"Bearer secret");assert.equal(JSON.parse(captured.options.body).model,"model-x");});
test("transmet les paramètres d’échantillonnage expérimentaux au chat compatible",async()=>{let body;await chatCompletionMessage({baseUrl:"https://api.example/v1",model:"experiment-model",messages:[{role:"user",content:"test"}],temperature:.7,top_p:.85,max_tokens:512,frequency_penalty:.2,presence_penalty:.1,seed:42,stop:["END"],fetchImpl:async(_url,options)=>{body=JSON.parse(options.body);return{ok:true,json:async()=>({choices:[{message:{content:"ok"}}]})};}});assert.equal(body.model,"experiment-model");assert.equal(body.temperature,.7);assert.equal(body.top_p,.85);assert.equal(body.max_tokens,512);assert.equal(body.frequency_penalty,.2);assert.equal(body.presence_penalty,.1);assert.equal(body.seed,42);assert.deepEqual(body.stop,["END"]);});
test("expose les erreurs HTTP du fournisseur",async()=>{await assert.rejects(()=>chatCompletion({baseUrl:"https://api.example/v1",model:"x",messages:[],fetchImpl:async()=>({ok:false,status:401,json:async()=>({error:{message:"invalid key"}})})}),/401 : invalid key/);});

test("charge les identifiants de modèles du catalogue compatible",async()=>{const models=await listModels({baseUrl:"http://localhost:11434/v1",fetchImpl:async(url)=>{assert.equal(url,"http://localhost:11434/v1/models");return{ok:true,json:async()=>({data:[{id:"model-b"},{id:"model-a"}]})};}});assert.deepEqual(models,["model-a","model-b"]);});

test("normalise un endpoint collé avec /models",async()=>{const models=await listModels({baseUrl:"https://api.example/v1/models",fetchImpl:async url=>{assert.equal(url,"https://api.example/v1/models");return{ok:true,json:async()=>({data:[{id:"x"}]})};}});assert.deepEqual(models,["x"]);});
test("explique les erreurs réseau et CORS",async()=>{await assert.rejects(()=>chatCompletion({baseUrl:"http://localhost:11434/v1",model:"x",messages:[],fetchImpl:async()=>{throw new TypeError("Failed to fetch");}}),/CORS/);});
test("refuse les protocoles non HTTP",()=>assert.throws(()=>chatCompletionsEndpoint("file:///tmp/api"),/HTTP ou HTTPS/));

test("construit l’endpoint audio/transcriptions",()=>{assert.equal(audioTranscriptionsEndpoint("https://api.example/v1"),"https://api.example/v1/audio/transcriptions");assert.equal(audioTranscriptionsEndpoint("https://api.example/v1/audio/transcriptions"),"https://api.example/v1/audio/transcriptions");});
test("envoie un fichier audio et retourne le texte transcrit",async()=>{let captured;const blob=new Blob(["audio-bytes"],{type:"audio/webm"});const text=await transcribeAudio({baseUrl:"https://api.example/v1",model:"whisper-1",apiKey:"audio-secret",audioBlob:blob,filename:"dictation.webm",fetchImpl:async(url,options)=>{captured={url,options};return{ok:true,json:async()=>({text:"Bonjour ICARE."})};}});assert.equal(text,"Bonjour ICARE.");assert.equal(captured.url,"https://api.example/v1/audio/transcriptions");assert.equal(captured.options.headers.Authorization,"Bearer audio-secret");assert.equal(captured.options.body.get("model"),"whisper-1");assert.equal(captured.options.body.get("file").name,"dictation.webm");});
test("refuse une transcription sans modèle",async()=>{await assert.rejects(()=>transcribeAudio({baseUrl:"https://api.example/v1",model:"",audioBlob:new Blob(["x"])}),/modèle de transcription/i);});

test("filtre les modèles Lemonade avec le label transcription",async()=>{const models=await listModels({baseUrl:"http://127.0.0.1:13305/v1",label:"transcription",fetchImpl:async url=>{assert.equal(url,"http://127.0.0.1:13305/v1/models");return{ok:true,json:async()=>({data:[{id:"chat-model",labels:["chat"]},{id:"Whisper-Tiny",labels:["transcription","realtime-transcription"]},{id:"Whisper-Base",labels:["transcription"]}]})};}});assert.deepEqual(models,["Whisper-Base","Whisper-Tiny"]);});
test("ne propose que les modèles ASR FastFlowLM Lemonade et exclut whisper.cpp",async()=>{let requested;const models=await listLemonadeTranscriptionModels({baseUrl:"http://127.0.0.1:13305/v1",fetchImpl:async url=>{requested=url;return{ok:true,json:async()=>({data:[{id:"Whisper-Large-v3-Turbo",recipe:"whispercpp",labels:["transcription"],downloaded:true},{id:"whisper-v3-turbo-FLM",recipe:"flm",labels:["transcription"],downloaded:false,size:1.6},{id:"d3-ultra-FLM",recipe:"flm",labels:["classification","systemone"]},{id:"other-flm",recipe:"flm",labels:["chat"]}]})};}});assert.equal(requested,"http://127.0.0.1:13305/v1/models?show_all=true");assert.deepEqual(models,[{id:"whisper-v3-turbo-FLM",downloaded:false,size:1.6}]);});
test("signale les erreurs du catalogue ASR FastFlowLM",async()=>{await assert.rejects(()=>listLemonadeTranscriptionModels({baseUrl:"http://127.0.0.1:13305/v1",fetchImpl:async()=>({ok:false,status:503,json:async()=>({message:"backend unavailable"})})}),/503.*backend unavailable/);});

test("encode un audio PCM mono en WAV 16 kHz",()=>{const samples=new Float32Array(480).fill(.25),audioBuffer={sampleRate:48000,length:samples.length,numberOfChannels:1,getChannelData:()=>samples};const wav=audioBufferToWav(audioBuffer);assert.equal(wav.type,"audio/wav");assert.equal(wav.size,44+160*2);return wav.arrayBuffer().then(bytes=>{const view=new DataView(bytes);assert.equal(view.getUint32(24,true),16000);assert.equal(view.getUint16(22,true),1);assert.equal(view.getUint16(34,true),16);assert.equal(view.getUint32(40,true),320);});});

test("refuse HTTP pour les endpoints distants",()=>{assert.throws(()=>chatCompletionsEndpoint("http://inference.example/v1"),/HTTPS est obligatoire/);assert.throws(()=>audioTranscriptionsEndpoint("http://speech.example/v1"),/HTTPS est obligatoire/);});
test("refuse les identifiants dans une URL d’API",()=>assert.throws(()=>chatCompletionsEndpoint("https://user:password@api.example/v1"),/identifiants ne doivent pas être intégrés/));
test("autorise HTTP uniquement sur loopback, IPv4 et IPv6",()=>{assert.equal(chatCompletionsEndpoint("http://localhost:11434/v1"),"http://localhost:11434/v1/chat/completions");assert.equal(chatCompletionsEndpoint("http://127.0.0.1:13305/v1"),"http://127.0.0.1:13305/v1/chat/completions");assert.equal(chatCompletionsEndpoint("http://[::1]:11434/v1"),"http://[::1]:11434/v1/chat/completions");assert.throws(()=>chatCompletionsEndpoint("http://192.168.1.2:11434/v1"),/HTTPS est obligatoire/);});

test("route toute tâche d’inférence en direct avec ses paramètres locaux", () => {
  const resolved = resolveInferenceRoute({
    taskId: "transcription",
    routes: { transcription: "direct" },
    localSettings: { transcription: { baseUrl: "http://127.0.0.1:13305/v1", model: "whisper", apiKey: "local-secret" } }
  });
  assert.deepEqual(resolved, {
    baseUrl: "http://127.0.0.1:13305/v1",
    model: "whisper",
    apiKey: "local-secret",
    credentials: "omit",
    route: "local"
  });
});

test("route séparément LLM et scoring vers des gateways distinctes", () => {
  const options = {
    routes: { conversation: "gateway:llm", evaluation: "gateway:score" },
    gateways: [
      { id: "llm", url: "https://llm.example.org/" },
      { id: "score", url: "https://score.example.org" }
    ],
    gatewayModels: { conversation: "chat-model", evaluation: "classifier-model" }
  };
  const llm = resolveInferenceRoute({ ...options, taskId: "conversation" });
  const scoring = resolveInferenceRoute({ ...options, taskId: "evaluation" });
  assert.equal(llm.baseUrl, "https://llm.example.org");
  assert.equal(llm.model, "chat-model");
  assert.equal(llm.gatewayId, "llm");
  assert.equal(scoring.baseUrl, "https://score.example.org");
  assert.equal(scoring.model, "classifier-model");
  assert.equal(scoring.gatewayId, "score");
  assert.equal(scoring.credentials, "include");
  assert.equal(scoring.apiKey, "");
});

test("refuse les gateways HTTP, les gateways absentes et les routes inconnues", () => {
  assert.throws(() => resolveInferenceRoute({
    taskId: "evaluation", routes: { evaluation: "gateway:unsafe" },
    gateways: [{ id: "unsafe", url: "http://gateway.example.org" }]
  }), /HTTPS/);
  assert.throws(() => resolveInferenceRoute({
    taskId: "evaluation", routes: { evaluation: "gateway:missing" }, gateways: []
  }), /Gateway absente/);
  assert.throws(() => resolveInferenceRoute({
    taskId: "evaluation", routes: { evaluation: "remote" }
  }), /Route d’inférence inconnue/);
});

test("refuse les identifiants intégrés à l’URL d’une Gateway", () => assert.throws(() => resolveInferenceRoute({
  taskId: "conversation", routes: { conversation: "gateway:private" },
  gateways: [{ id: "private", url: "https://user:secret@gateway.example.org" }]
}), /identifiants/));


test("Anthropic uses its native Messages endpoint and API-key headers",async()=>{let captured;const answer=await chatCompletion({baseUrl:"https://api.anthropic.com/v1",model:"claude-test",apiKey:"anthropic-secret",messages:[{role:"system",content:"System rule"},{role:"user",content:"Hello"}],fetchImpl:async(url,options)=>{captured={url,options};return{ok:true,json:async()=>({content:[{type:"text",text:"Hi there"}]})};}});assert.equal(answer,"Hi there");assert.equal(captured.url,"https://api.anthropic.com/v1/messages");assert.equal(captured.options.headers["x-api-key"],"anthropic-secret");assert.equal(captured.options.headers["anthropic-version"],"2023-06-01");const body=JSON.parse(captured.options.body);assert.equal(body.system,"System rule");assert.equal(body.messages[0].content,"Hello");});

test("Anthropic model catalogue uses native authentication and returns model IDs",async()=>{let captured;const models=await listModels({baseUrl:"https://api.anthropic.com/v1",apiKey:"key",fetchImpl:async(url,options)=>{captured={url,options};return{ok:true,json:async()=>({data:[{id:"claude-3-test"},{id:"claude-4-test"}]})};}});assert.equal(captured.url,"https://api.anthropic.com/v1/models?limit=1000");assert.equal(captured.options.headers["x-api-key"],"key");assert.deepEqual(models,["claude-3-test","claude-4-test"]);});

test("Anthropic tool calls are translated to and from OpenAI-style tool messages",async()=>{let captured;const message=await chatCompletionMessage({baseUrl:"https://api.anthropic.com/v1",model:"claude-test",apiKey:"key",messages:[{role:"user",content:"Use the tool"},{role:"assistant",content:null,tool_calls:[{id:"call-1",type:"function",function:{name:"lookup",arguments:"{\"term\":\"ICARE\"}"}}]},{role:"tool",tool_call_id:"call-1",content:"found"}],tools:[{type:"function",function:{name:"lookup",description:"Search",parameters:{type:"object",properties:{term:{type:"string"}}}}}],fetchImpl:async(url,options)=>{captured={url,body:JSON.parse(options.body)};return{ok:true,json:async()=>({content:[{type:"text",text:"Done"},{type:"tool_use",id:"call-2",name:"lookup",input:{term:"next"}}]})};}});assert.equal(captured.url,"https://api.anthropic.com/v1/messages");assert.equal(captured.body.tools[0].name,"lookup");assert.equal(captured.body.messages[1].content[0].type,"tool_use");assert.equal(captured.body.messages[2].content[0].type,"tool_result");assert.equal(message.content,"Done");assert.equal(message.tool_calls[0].function.arguments,'{"term":"next"}');});


test("Chutes model discovery calls the official catalog with Bearer authentication",async()=>{let captured;const models=await listModels({baseUrl:"https://llm.chutes.ai/v1",apiKey:"cpk_test",fetchImpl:async(url,options)=>{captured={url,options};return{ok:true,json:async()=>({data:[{id:"Qwen/Qwen-test"},{id:"org/model-b"}]})};}});assert.equal(captured.url,"https://llm.chutes.ai/v1/models");assert.equal(captured.options.headers.Authorization,"Bearer cpk_test");assert.deepEqual(models,["org/model-b","Qwen/Qwen-test"]);});


test("catalogue enrichi normalise le nom, la date et la fenêtre de contexte",async()=>{const catalog=await fetchModelCatalog({baseUrl:"https://api.example/v1",fetchImpl:async url=>{assert.equal(url,"https://api.example/v1/models");return{ok:true,json:async()=>({data:[{id:"slug-a",name:"Model A",created:1700000000,context_length:32768,description:"Test"},{id:"slug-b",display_name:"Model B",created_at:"2025-01-01T00:00:00Z",max_input_tokens:64000}]})};}});assert.deepEqual(catalog.map(x=>({id:x.id,name:x.name,context:x.context})),[{id:"slug-a",name:"Model A",context:32768},{id:"slug-b",name:"Model B",context:64000}]);});
test("OpenRouter catalogue demande un tri popularité côté serveur",async()=>{let called;await fetchModelCatalog({baseUrl:"https://openrouter.ai/api/v1",sort:"popular",fetchImpl:async url=>{called=url;return{ok:true,json:async()=>({data:[{id:"popular-1"},{id:"popular-2"}]})};}});assert.equal(called,"https://openrouter.ai/api/v1/models?sort=most-popular");});

test("probe confirms tool support only when the model actually returns a tool call", async () => {
  const result = await probeToolCalling({
    baseUrl: "https://api.example/v1", model: "tool-model",
    fetchImpl: async (_url, options) => {
      const body = JSON.parse(options.body);
      assert.equal(body.tools[0].function.name, "paillasse_capability_probe");
      return { ok: true, json: async () => ({ choices: [{ message: {
        role: "assistant", content: null,
        tool_calls: [{ id: "call-1", type: "function", function: {
          name: "paillasse_capability_probe", arguments: JSON.stringify({ token: "ok" })
        } }]
      } }] }) };
    }
  });
  assert.equal(result.status, "supported");
  assert.equal(result.source, "probe");
});

test("probe leaves tool support unknown when the model answers without calling the tool", async () => {
  const result = await probeToolCalling({
    baseUrl: "https://api.example/v1", model: "text-model",
    fetchImpl: async () => ({ ok: true, json: async () => ({ choices: [{ message: { role: "assistant", content: "No tool call." } }] }) })
  });
  assert.equal(result.status, "unknown");
});

test("probe marks tool support absent only on an explicit provider rejection", async () => {
  const result = await probeToolCalling({
    baseUrl: "https://api.example/v1", model: "no-tools",
    fetchImpl: async () => ({ ok: false, status: 400, json: async () => ({ error: { message: "This model does not support tools." } }) })
  });
  assert.equal(result.status, "unsupported");
});

test("OpenAI-compatible streaming assembles text and fragmented tool calls", async () => {
  const args = JSON.stringify({ q: "test" });
  const events = [
    { choices: [{ delta: { content: "Bon" } }] },
    { choices: [{ delta: { content: "jour" } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, id: "call-1", type: "function", function: { name: "lookup", arguments: args.slice(0, 5) } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: args.slice(5) } }] } }] }
  ];
  const separator = String.fromCharCode(10, 10);
  const response = new Response(events.map(event => "data: " + JSON.stringify(event) + separator).join("") + "data: [DONE]" + separator, {
    headers: { "content-type": "text/event-stream" }
  });
  const deltas = [];
  const result = await streamChatCompletionMessage({
    baseUrl: "https://api.example/v1", model: "model-a", tools: [{ type: "function", function: { name: "lookup" } }],
    fetchImpl: async (_url, options) => {
      assert.equal(options.signal, undefined);
      assert.equal(JSON.parse(options.body).stream, true);
      return response;
    },
    onDelta: value => deltas.push(value)
  });
  assert.equal(result.content, "Bonjour");
  assert.deepEqual(deltas, ["Bon", "jour"]);
  assert.equal(result.tool_calls[0].function.name, "lookup");
  assert.equal(JSON.parse(result.tool_calls[0].function.arguments).q, "test");
});

test("Anthropic streaming translates text and tool-use blocks to the shared message shape", async () => {
  const events = [
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Réponse" } },
    { type: "content_block_start", index: 1, content_block: { type: "tool_use", id: "tool-1", name: "lookup", input: {} } },
    { type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: JSON.stringify({ q: "test" }) } }
  ];
  const lineBreak = String.fromCharCode(10);
  const response = new Response(events.map(event => "event: " + event.type + lineBreak + "data: " + JSON.stringify(event) + lineBreak + lineBreak).join(""), {
    headers: { "content-type": "text/event-stream" }
  });
  const result = await streamChatCompletionMessage({
    baseUrl: "https://api.anthropic.com/v1", protocol: "anthropic", model: "claude-test", apiKey: "key",
    messages: [{ role: "user", content: "Bonjour" }],
    fetchImpl: async (url, options) => {
      assert.equal(url, "https://api.anthropic.com/v1/messages");
      assert.equal(JSON.parse(options.body).stream, true);
      return response;
    }
  });
  assert.equal(result.content, "Réponse");
  assert.equal(result.tool_calls[0].function.name, "lookup");
  assert.equal(JSON.parse(result.tool_calls[0].function.arguments).q, "test");
});

test("streaming falls back to a normal JSON response when the provider does not stream", async () => {
  const result = await streamChatCompletionMessage({
    baseUrl: "https://api.example/v1", model: "model-a",
    fetchImpl: async () => new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: "Réponse complète" } }] }), {
      headers: { "content-type": "application/json" }
    })
  });
  assert.equal(result.content, "Réponse complète");
});
