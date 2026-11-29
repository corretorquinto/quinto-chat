// OpenAI pela Responses API: a forma de conexão que aceita RACIOCÍNIO junto com as
// ferramentas (busca de imóveis, fichas, leitura do site). No /chat/completions os modelos
// GPT-6 recusam raciocínio quando há ferramentas.
//
// Usa o mesmo formato neutro de provedores.js:
//   pedido   { sistema: { fixo, variavel }, mensagens, ferramentas, forcarTexto, maxTokens }
//   resposta { texto, chamadas: [{ id, nome, args }], uso: { entrada, cache, saida, raciocinio }, brutos }
//
// "brutos" são os itens que a OpenAI devolveu (inclusive o raciocínio criptografado). Dentro da
// mesma pergunta eles voltam para a OpenAI junto com o resultado das ferramentas, para o modelo
// continuar o raciocínio de onde parou. Nada fica guardado na OpenAI (store: false).

export function urlResponses(cfg) {
  if (cfg.urlResponses) return cfg.urlResponses;
  return String(cfg.url || "https://api.openai.com/v1/chat/completions").replace(/\/chat\/completions\/?$/, "/responses");
}

export function corpoResponses(cfg, { sistema, mensagens, ferramentas, forcarTexto, maxTokens }) {
  const input = [];
  // a parte que muda a cada mensagem (data, página, avisos) vai como mensagem de desenvolvedor,
  // para as instruções fixas continuarem iguais e entrarem no cache da OpenAI
  if (sistema.variavel) input.push({ role: "developer", content: sistema.variavel });
  for (const m of mensagens) input.push(...paraResponses(m));
  const esforco = cfg.esforco && !["padrao", "none"].includes(cfg.esforco) ? cfg.esforco : null;
  return {
    model: cfg.modelo,
    instructions: sistema.fixo,
    input,
    tools: ferramentas.map((f) => ({ type: "function", name: f.nome, description: f.descricao, parameters: f.parametros, strict: false })),
    tool_choice: forcarTexto ? "none" : "auto",
    // o raciocínio também conta como saída: reserva espaço para ele além da resposta
    max_output_tokens: maxTokens + (esforco ? 4000 : 0),
    ...(esforco ? { reasoning: { effort: esforco }, include: ["reasoning.encrypted_content"] } : {}),
    store: false,
    prompt_cache_key: "quinto-chat",
  };
}

function paraResponses(m) {
  if (m.role === "user") return [{ role: "user", content: m.texto }];
  if (m.role === "assistant") {
    if (Array.isArray(m.brutos) && m.brutos.length) return m.brutos; // mesma pergunta: devolve tudo como veio
    const itens = [];
    if (m.texto) itens.push({ role: "assistant", content: m.texto });
    for (const c of m.chamadas || []) {
      itens.push({ type: "function_call", call_id: c.id, name: c.nome, arguments: JSON.stringify(c.args || {}) });
    }
    return itens.length ? itens : [{ role: "assistant", content: "" }];
  }
  return m.resultados.map((r) => ({ type: "function_call_output", call_id: r.id, output: r.conteudo }));
}

export function lerRespostaResponses(r) {
  const itens = Array.isArray(r && r.output) ? r.output : [];
  const textos = [];
  const chamadas = [];
  for (const it of itens) {
    if (it.type === "message") {
      for (const c of it.content || []) if (c && (c.type === "output_text" || c.type === "text") && c.text) textos.push(c.text);
    } else if (it.type === "function_call" && it.name) {
      chamadas.push({ id: it.call_id || it.id, nome: it.name, args: lerArgs(it.arguments) });
    }
  }
  const u = (r && r.usage) || {};
  const cache = (u.input_tokens_details && u.input_tokens_details.cached_tokens) || 0;
  return {
    texto: (textos.length ? textos.join("\n") : String((r && r.output_text) || "")).trim(),
    chamadas,
    uso: {
      entrada: Math.max(0, (u.input_tokens || 0) - cache),
      cache,
      saida: u.output_tokens || 0,
      raciocinio: (u.output_tokens_details && u.output_tokens_details.reasoning_tokens) || 0,
    },
    // só os itens que precisam voltar na próxima chamada da mesma pergunta
    brutos: itens.filter((it) => it.type === "reasoning" || it.type === "function_call" || it.type === "message"),
  };
}

export async function chamarOpenAIResponses(cfg, pedido, postar) {
  const r = await postar({ ...cfg, url: urlResponses(cfg) }, { Authorization: `Bearer ${cfg.chave}` }, corpoResponses(cfg, pedido));
  if (r && r.status === "incomplete" && !(r.output || []).some((i) => i.type === "message" || i.type === "function_call")) {
    throw new Error(`OPENAI resposta incompleta: ${(r.incomplete_details && r.incomplete_details.reason) || "sem motivo"}`);
  }
  return lerRespostaResponses(r);
}

function lerArgs(a) {
  if (a && typeof a === "object") return a;
  try {
    const v = JSON.parse(a || "{}");
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}
