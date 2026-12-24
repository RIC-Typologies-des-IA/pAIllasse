import { assessCatalogCapabilities } from "./inference/model-capabilities.js";
function cleanBase(baseUrl){let base=String(baseUrl||"").trim().replace(/\/+$/,"");if(!base)throw new Error("Renseignez l’adresse de l’API.");base=base.replace(/\/(chat\/completions|audio\/transcriptions|models)$/i,"");let parsed;try{parsed=new URL(base);}catch{throw new Error("Adresse d’API invalide. Utilisez une URL complète, par exemple https://api.openai.com/v1.");}if(!["http:","https:"].includes(parsed.protocol))throw new Error("L’API doit utiliser HTTP ou HTTPS.");if(parsed.username||parsed.password)throw new Error("Les identifiants ne doivent pas être intégrés dans l’URL de l’API.");if(parsed.search||parsed.hash)throw new Error("Les paramètres et fragments ne doivent pas être intégrés dans l’URL de l’API.");const loopback=parsed.hostname==="localhost"||parsed.hostname==="127.0.0.1"||parsed.hostname==="[::1]"||parsed.hostname==="::1";if(parsed.protocol!=="https:"&&!loopback)throw new Error("HTTPS est obligatoire pour toute API distante. HTTP est autorisé uniquement sur la boucle locale.");return base;}
export function chatCompletionsEndpoint(baseUrl){const base=cleanBase(baseUrl);return base.endsWith("/v1")?base+"/chat/completions":base+"/v1/chat/completions";}
function friendlyNetworkError(error){if(error?.name==="AbortError")return "Délai dépassé pendant l’appel au fournisseur.";if(error instanceof TypeError)return "Le navigateur ne parvient pas à joindre le fournisseur. Vérifiez l’adresse, le démarrage du service et les autorisations CORS pour l’origine de cette application. Pour un moteur local, configurez explicitement les origines autorisées.";return error?.message||String(error);}
async function request(url,options,fetchImpl){try{return await fetchImpl(url,options);}catch(error){throw new Error(friendlyNetworkError(error));}}
export function resolveInferenceRoute({
  taskId = "conversation",
  routes = {},
  localSettings = {},
  gateways = [],
  gatewayModels = {}
} = {}) {
  if (typeof taskId !== "string" || !taskId.trim()) throw new Error("Identifiant de tâche d'inférence requis.");
  const route = routes[taskId] || "direct";
  if (route === "direct") {
    const local = localSettings[taskId] || localSettings;
    return {
      baseUrl: local.baseUrl || "",
      model: local.model || "",
      apiKey: local.apiKey || "",
      credentials: "omit",
      route: "local"
    };
  }
  if (typeof route !== "string" || !route.startsWith("gateway:")) {
    throw new Error("Route d’inférence inconnue pour la tâche " + taskId + ".");
  }
  const gatewayId = route.slice("gateway:".length);
  const gateway = Array.isArray(gateways)
    ? gateways.find(item => String(item?.id) === gatewayId)
    : gateways[gatewayId];
  if (!gateway?.url) throw new Error("Gateway absente pour la tâche " + taskId + ".");
  let parsed;
  try { parsed = new URL(gateway.url); }
  catch { throw new Error("Adresse de Gateway invalide pour la tâche " + taskId + "."); }
  if (parsed.protocol !== "https:") throw new Error("La Gateway doit utiliser HTTPS.");
  if (parsed.username || parsed.password) throw new Error("Les identifiants ne doivent pas être intégrés à l’URL de la Gateway.");
  while (parsed.pathname.length > 1 && parsed.pathname.endsWith("/")) parsed.pathname = parsed.pathname.slice(0, -1);
  const pathname = parsed.pathname === "/" ? "" : parsed.pathname;
  return {
    baseUrl: parsed.origin + pathname,
    model: gatewayModels[taskId] || gateway.models?.[taskId] || "",
    apiKey: "",
    credentials: "include",
    route: "gateway",
    gatewayId
  };
}

function isAnthropic(baseUrl,protocol){if(protocol==="anthropic")return true;try{return new URL(cleanBase(baseUrl)).hostname==="api.anthropic.com";}catch{return false;}}
function anthropicHeaders(apiKey){return {"Content-Type":"application/json","x-api-key":apiKey,"anthropic-version":"2023-06-01","anthropic-dangerous-direct-browser-access":"true"};}
function anthropicEndpoint(baseUrl){const base=cleanBase(baseUrl);return base.endsWith("/v1")?base+"/messages":base+"/v1/messages";}
function anthropicSystem(messages){return messages.filter(m=>m.role==="system").map(m=>typeof m.content==="string"?m.content:"").join("\n\n");}
function toAnthropicMessages(messages){return messages.filter(m=>m.role!=="system").map(m=>{if(m.role==="tool")return {role:"user",content:[{type:"tool_result",tool_use_id:m.tool_call_id,content:String(m.content??"")}]};if(m.role==="assistant"&&Array.isArray(m.tool_calls)){const blocks=[];if(typeof m.content==="string"&&m.content)blocks.push({type:"text",text:m.content});for(const call of m.tool_calls){let input={};try{input=JSON.parse(call.function?.arguments||"{}");}catch{}blocks.push({type:"tool_use",id:call.id,name:call.function?.name,input});}return {role:"assistant",content:blocks};}return {role:m.role==="assistant"?"assistant":"user",content:typeof m.content==="string"?m.content:JSON.stringify(m.content??"")};});}
function fromAnthropicMessage(data){const text=(data.content||[]).filter(b=>b.type==="text").map(b=>b.text||"").join("");const tool_calls=(data.content||[]).filter(b=>b.type==="tool_use").map(b=>({id:b.id,type:"function",function:{name:b.name,arguments:JSON.stringify(b.input||{})}}));return {role:"assistant",content:text||null,...(tool_calls.length?{tool_calls}:{})};}
export async function chatCompletion({baseUrl,model,apiKey="",messages,credentials="omit",fetchImpl=fetch,protocol}){if(!String(model||"").trim())throw new Error("Renseignez l’identifiant exact du modèle.");let url,headers,body;if(isAnthropic(baseUrl,protocol)){url=anthropicEndpoint(baseUrl);headers=anthropicHeaders(apiKey);body={model,messages:toAnthropicMessages(messages),max_tokens:1024,temperature:.4,stream:false};const system=anthropicSystem(messages);if(system)body.system=system;}else{url=chatCompletionsEndpoint(baseUrl);headers={"Content-Type":"application/json"};if(apiKey)headers.Authorization="Bearer "+apiKey;body={model,messages,temperature:.4,stream:false};}const response=await request(url,{method:"POST",headers,body:JSON.stringify(body),credentials},fetchImpl);if(!response.ok){let detail="";try{const data=await response.json();detail=data.error?.message||data.message||"";}catch{}throw new Error("Erreur fournisseur "+response.status+(detail?" : "+detail:"")+". Vérifiez la clé, le modèle et les droits d’accès.");}const data=await response.json(),content=isAnthropic(baseUrl,protocol)?(data.content||[]).filter(b=>b.type==="text").map(b=>b.text||"").join(""):data.choices?.[0]?.message?.content;if(typeof content!=="string"||!content.trim())throw new Error("Réponse du fournisseur vide ou non reconnue.");return content.trim();}
function catalogUrl(baseUrl,sort="name",protocol){const base=cleanBase(baseUrl),anthropic=isAnthropic(baseUrl,protocol),openrouter=new URL(base).hostname==="openrouter.ai";let url=base.endsWith("/v1")?base+"/models":base+"/v1/models";const params=new URLSearchParams();if(anthropic)params.set("limit","1000");if(protocol==="lemonade-systemone")params.set("show_all","true");if(openrouter&&["popular","newest","context"].includes(sort))params.set("sort",sort==="popular"?"most-popular":sort==="newest"?"newest":"context-high-to-low");return url+(params.size?"?"+params.toString():"");}
export async function fetchModelCatalog({baseUrl,apiKey="",label="",sort="name",credentials="omit",fetchImpl=fetch,protocol}={}){const base=cleanBase(baseUrl),anthropic=isAnthropic(baseUrl,protocol),headers=anthropic?{"x-api-key":apiKey,"anthropic-version":"2023-06-01","anthropic-dangerous-direct-browser-access":"true"}:{};if(apiKey&&!anthropic)headers.Authorization="Bearer "+apiKey;const response=await request(catalogUrl(baseUrl,sort,protocol),{headers,credentials,cache:"no-store"},fetchImpl);if(!response.ok){let detail="";try{detail=(await response.json()).error?.message||"";}catch{}throw new Error("Catalogue indisponible ("+response.status+"). "+detail+" Vous pouvez saisir un identifiant du modèle manuellement.");}const payload=await response.json(),items=payload.data||payload.models||[];return items.filter(item=>(!label||(Array.isArray(item.labels)&&item.labels.includes(label)))&&(protocol!=="lemonade-systemone"||(item?.recipe==="flm"&&Array.isArray(item.labels)&&item.labels.includes("classification")&&item.labels.includes("systemone")))).map(item=>{if(typeof item==="string")return{id:item,name:item,created:null,context:null,description:"",pricing:null,capabilities:assessCatalogCapabilities({})};const id=String(item.id||item.slug||"");return{id,name:String(item.name||item.display_name||id),created:item.created??item.created_at??null,context:item.context_length??item.max_input_tokens??item.context_window??null,description:String(item.description||""),pricing:item.pricing||null,provider:item.top_provider?.name||item.owned_by||item.provider||"",lifecycle:item.lifecycle||"",capabilities:assessCatalogCapabilities(item)};}).filter(item=>item.id);}
export async function listModels(options={}){return (await fetchModelCatalog(options)).map(item=>item.id).sort((a,b)=>a.localeCompare(b));}
export async function listLemonadeTranscriptionModels({baseUrl,apiKey="",fetchImpl=fetch}={}) {
 const base=cleanBase(baseUrl);
 const url=base.endsWith("/v1")?base+"/models?show_all=true":base+"/v1/models?show_all=true";
 const headers={};if(apiKey)headers.Authorization="Bearer "+apiKey;
 const response=await request(url,{headers,cache:"no-store"},fetchImpl);
 if(!response.ok){let detail="";try{const data=await response.json();detail=data.error?.message||data.message||"";}catch{}throw new Error("Catalogue Lemonade indisponible ("+response.status+")"+(detail?" : "+detail:""));}
 const data=await response.json(),items=data.data||data.models||[];
 return items.filter(item=>item&&item.recipe==="flm"&&Array.isArray(item.labels)&&item.labels.includes("transcription"))
  .map(item=>({id:String(item.id||""),downloaded:item.downloaded===true,size:item.size??null}))
  .filter(item=>item.id).sort((a,b)=>a.id.localeCompare(b.id));
}


export function audioBufferToWav(audioBuffer,{sampleRate=16000}={}){const sourceRate=audioBuffer.sampleRate,sourceLength=audioBuffer.length,channels=audioBuffer.numberOfChannels;if(!sourceRate||!sourceLength||!channels)throw new Error("Données audio décodées invalides.");const outputLength=Math.max(1,Math.round(sourceLength*sampleRate/sourceRate)),mono=new Float32Array(sourceLength);for(let c=0;c<channels;c++){const channel=audioBuffer.getChannelData(c);for(let i=0;i<sourceLength;i++)mono[i]+=channel[i]/channels;}const pcm=new Int16Array(outputLength);for(let i=0;i<outputLength;i++){const position=i*sourceRate/sampleRate,left=Math.floor(position),fraction=position-left,a=mono[Math.min(left,sourceLength-1)],b=mono[Math.min(left+1,sourceLength-1)],value=Math.max(-1,Math.min(1,a+(b-a)*fraction));pcm[i]=value<0?Math.round(value*32768):Math.round(value*32767);}const bytes=new ArrayBuffer(44+pcm.length*2),view=new DataView(bytes);const write=(offset,text)=>{for(let i=0;i<text.length;i++)view.setUint8(offset+i,text.charCodeAt(i));};write(0,"RIFF");view.setUint32(4,36+pcm.length*2,true);write(8,"WAVE");write(12,"fmt ");view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,sampleRate,true);view.setUint32(28,sampleRate*2,true);view.setUint16(32,2,true);view.setUint16(34,16,true);write(36,"data");view.setUint32(40,pcm.length*2,true);for(let i=0;i<pcm.length;i++)view.setInt16(44+i*2,pcm[i],true);return new Blob([bytes],{type:"audio/wav"});}
export async function audioBlobToWav(blob,{AudioContextImpl=globalThis.AudioContext||globalThis.webkitAudioContext,sampleRate=16000}={}){if(!AudioContextImpl)throw new Error("Ce navigateur ne permet pas de convertir l’enregistrement en WAV. Essayez un navigateur récent.");let context;try{context=new AudioContextImpl();const decoded=await context.decodeAudioData(await blob.arrayBuffer());return audioBufferToWav(decoded,{sampleRate});}catch(error){throw new Error("Impossible de convertir l’enregistrement en WAV pour Lemonade : "+(error?.message||String(error)));}finally{if(context&&context.state!=="closed")await context.close().catch(()=>{});}}
export function audioTranscriptionsEndpoint(baseUrl){const base=cleanBase(baseUrl);return base.endsWith("/v1")?base+"/audio/transcriptions":base+"/v1/audio/transcriptions";}
export async function transcribeAudio({baseUrl,model,apiKey="",audioBlob,filename="audio.webm",credentials="omit",fetchImpl=fetch}){if(!String(model||"").trim())throw new Error("Renseignez l’identifiant du modèle de transcription.");if(!audioBlob||typeof audioBlob.size!=="number"||audioBlob.size===0)throw new Error("L’enregistrement audio est vide.");const form=new FormData();form.append("file",audioBlob,filename);form.append("model",model);const headers={};if(apiKey)headers.Authorization="Bearer "+apiKey;const response=await request(audioTranscriptionsEndpoint(baseUrl),{method:"POST",headers,body:form,credentials},fetchImpl);if(!response.ok){let detail="";try{const data=await response.json();detail=data.error?.message||data.message||"";}catch{}throw new Error("Erreur transcription "+response.status+(detail?" : "+detail:"")+". Vérifiez le modèle audio, la clé et l’endpoint /audio/transcriptions.");}const data=await response.json(),text=data.text||data.transcription;if(typeof text!=="string"||!text.trim())throw new Error("La transcription est vide ou le format de réponse n’est pas reconnu.");return text.trim();}

export async function chatCompletionMessage({baseUrl,model,apiKey="",messages,tools=[],credentials="omit",fetchImpl=fetch,temperature=.4,top_p,max_tokens,frequency_penalty,presence_penalty,seed,stop,protocol}) {
 if(!String(model||"").trim())throw new Error("Renseignez l’identifiant exact du modèle.");
 const anthropic=isAnthropic(baseUrl,protocol);let url,headers,body;
 if(anthropic){url=anthropicEndpoint(baseUrl);headers=anthropicHeaders(apiKey);const system=anthropicSystem(messages);body={model,messages:toAnthropicMessages(messages),max_tokens:max_tokens||4096,temperature,stream:false};if(system)body.system=system;if(tools?.length)body.tools=tools.map(tool=>({name:tool.function?.name||tool.name,description:tool.function?.description||tool.description||"",input_schema:tool.function?.parameters||tool.input_schema||{type:"object",properties:{}}}));}
 else{url=chatCompletionsEndpoint(baseUrl);headers={"Content-Type":"application/json"};if(apiKey)headers.Authorization="Bearer "+apiKey;body={model,messages,temperature,stream:false};for(const [key,value] of Object.entries({top_p,max_tokens,frequency_penalty,presence_penalty,seed,stop}))if(value!==undefined)body[key]=value;if(tools?.length){body.tools=tools;body.tool_choice="auto";}}
 const response=await request(url,{method:"POST",headers,body:JSON.stringify(body),credentials},fetchImpl);
 if(!response.ok){let detail="";try{const data=await response.json();detail=data.error?.message||data.message||"";}catch{}throw new Error("Erreur fournisseur "+response.status+(detail?" : "+detail:"")+". Vérifiez la clé, le modèle et les droits d’accès.");}
 const data=await response.json(),message=anthropic?fromAnthropicMessage(data):data.choices?.[0]?.message;
 if(!message)throw new Error("Réponse du fournisseur vide ou non reconnue.");return message;
}

export async function probeToolCalling({baseUrl,model,apiKey="",protocol,credentials="omit",fetchImpl=fetch}={}) {
  const toolName = "paillasse_capability_probe";
  const tools = [{ type: "function", function: {
    name: toolName,
    description: "Return the supplied token unchanged to confirm tool calling.",
    parameters: { type: "object", properties: { token: { type: "string" } }, required: ["token"], additionalProperties: false }
  } }];
  try {
    const message = await chatCompletionMessage({
      baseUrl, model, apiKey, protocol, credentials, fetchImpl, tools,
      messages: [{ role: "user", content: "Call the paillasse_capability_probe tool with token \"ok\". Do not answer in text." }],
      temperature: 0, max_tokens: 96
    });
    const called = Array.isArray(message.tool_calls) && message.tool_calls.some(call => call.function?.name === toolName);
    return called
      ? { status: "supported", source: "probe", detail: "Le modèle a effectivement appelé l'outil." }
      : { status: "unknown", source: "probe", detail: "La requête a été acceptée, mais aucun appel d'outil n'a été observé." };
  } catch (error) {
    if (/tools?.{0,40}(not supported|unsupported|not available)|does not support.{0,30}tools/i.test(error.message)) {
      return { status: "unsupported", source: "probe", detail: error.message };
    }
    throw error;
  }
}

export async function streamChatCompletionMessage({
  baseUrl, model, apiKey = "", messages, tools = [], credentials = "omit",
  fetchImpl = fetch, temperature = 0.4, top_p, max_tokens, signal, onDelta = () => {}, protocol
} = {}) {
  if (!String(model || "").trim()) throw new Error("Renseignez l’identifiant exact du modèle.");
  const anthropic = isAnthropic(baseUrl, protocol);
  const url = anthropic ? anthropicEndpoint(baseUrl) : chatCompletionsEndpoint(baseUrl);
  const headers = anthropic ? anthropicHeaders(apiKey) : { "Content-Type": "application/json" };
  if (!anthropic && apiKey) headers.Authorization = "Bearer " + apiKey;
  let body;
  if (anthropic) {
    body = { model, messages: toAnthropicMessages(messages), max_tokens: max_tokens || 4096, temperature, stream: true };
    const system = anthropicSystem(messages);
    if (system) body.system = system;
    if (tools.length) body.tools = tools.map(tool => ({
      name: tool.function?.name || tool.name,
      description: tool.function?.description || tool.description || "",
      input_schema: tool.function?.parameters || tool.input_schema || { type: "object", properties: {} }
    }));
  } else {
    body = { model, messages, temperature, stream: true };
    for (const [key, value] of Object.entries({ top_p, max_tokens })) if (value !== undefined) body[key] = value;
    if (tools.length) { body.tools = tools; body.tool_choice = "auto"; }
  }

  const response = await request(url, {
    method: "POST", headers, body: JSON.stringify(body), credentials, signal
  }, fetchImpl);
  if (!response.ok) {
    let detail = "";
    try { const data = await response.json(); detail = data.error?.message || data.message || ""; } catch {}
    throw new Error("Erreur fournisseur " + response.status + (detail ? " : " + detail : "") + ". Vérifiez la clé, le modèle et les droits d’accès.");
  }

  const contentType = response.headers?.get?.("content-type") || "";
  if (!/event-stream/i.test(contentType) || !response.body?.getReader) {
    const data = await response.json();
    const message = anthropic ? fromAnthropicMessage(data) : data.choices?.[0]?.message;
    if (!message) throw new Error("Réponse du fournisseur vide ou non reconnue.");
    if (typeof message.content === "string" && message.content) onDelta(message.content);
    return message;
  }

  let text = "";
  const toolCalls = new Map();
  const anthropicBlocks = new Map();
  const appendText = value => {
    if (typeof value !== "string" || !value) return;
    text += value;
    onDelta(value);
  };
  const handleOpenAiEvent = event => {
    if (event.error) throw new Error(event.error.message || "Erreur pendant le streaming du fournisseur.");
    const delta = event.choices?.[0]?.delta;
    if (!delta) return;
    appendText(delta.content);
    for (const part of delta.tool_calls || []) {
      const index = Number.isInteger(part.index) ? part.index : toolCalls.size;
      const call = toolCalls.get(index) || { id: "", type: "function", function: { name: "", arguments: "" } };
      if (part.id) call.id = part.id;
      if (part.function?.name) call.function.name += part.function.name;
      if (part.function?.arguments) call.function.arguments += part.function.arguments;
      toolCalls.set(index, call);
    }
  };
  const handleAnthropicEvent = event => {
    if (event.type === "error") throw new Error(event.error?.message || "Erreur pendant le streaming Anthropic.");
    if (event.type === "content_block_start" && event.content_block) {
      anthropicBlocks.set(event.index, { ...event.content_block, partialJson: "" });
      if (event.content_block.type === "text") appendText(event.content_block.text);
      return;
    }
    const block = anthropicBlocks.get(event.index);
    if (event.type === "content_block_delta" && block && event.delta) {
      if (event.delta.type === "text_delta") {
        block.text = (block.text || "") + event.delta.text;
        appendText(event.delta.text);
      } else if (event.delta.type === "input_json_delta") {
        block.partialJson += event.delta.partial_json || "";
      }
    }
  };
  const dispatch = raw => {
    if (!raw.startsWith("data:")) return;
    const value = raw.slice(5).trim();
    if (!value || value === "[DONE]") return;
    let event;
    try { event = JSON.parse(value); } catch { return; }
    if (anthropic) handleAnthropicEvent(event);
    else handleOpenAiEvent(event);
  };

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
    let newline;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      dispatch(buffer.slice(0, newline).replace(/\r$/, ""));
      buffer = buffer.slice(newline + 1);
    }
    if (done) {
      if (buffer.trim()) dispatch(buffer.trim());
      break;
    }
  }

  let calls;
  if (anthropic) {
    calls = [...anthropicBlocks.values()].filter(block => block.type === "tool_use").map(block => {
      let args = block.input || {};
      if (block.partialJson) {
        try { args = JSON.parse(block.partialJson); } catch { args = block.partialJson; }
      }
      return { id: block.id, type: "function", function: { name: block.name, arguments: typeof args === "string" ? args : JSON.stringify(args) } };
    });
  } else {
    calls = [...toolCalls.values()].filter(call => call.function.name);
  }
  return { role: "assistant", content: text || null, ...(calls.length ? { tool_calls: calls } : {}) };
}
