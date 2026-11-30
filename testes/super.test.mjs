// Testes da versão super inteligente: busca no site inteiro, leitura de página,
// conexão com raciocínio (Responses API) e escolha do modelo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buscarNoSite, lerPaginaDoSite, prepararPaginas, textoDaPagina, urlDoSite } from "../worker/src/site.js";
import { corpoResponses, lerRespostaResponses, urlResponses } from "../worker/src/responses.js";
import { escolherNivel, cfgDoNivel } from "../worker/src/roteador.js";

const SITE = "https://www.quintoimoveis.com.br";
const PAGINAS = [
  {
    url: `${SITE}/noticias/itbi-em-niteroi-o-que-e-quanto-custa-e-como-pagar-2026-30239`,
    tipo: "artigo",
    titulo: "ITBI em Niterói: O Que É, Quanto Custa e Como Pagar 2026?",
    resumo: "Se você está comprando um imóvel em Niterói, o ITBI é um dos custos que mais surpreendem.",
    texto: [
      "26/04/2026 - Dicas de Compra",
      "Se você está comprando um imóvel em Niterói, o ITBI é um dos custos que mais surpreendem.",
      "O Que É o ITBI",
      "O ITBI é um tributo municipal obrigatório cobrado toda vez que um imóvel muda de proprietário.",
      "Alíquota do ITBI em Niterói em 2026",
      "Em Niterói a alíquota do ITBI é única, de 2%, aplicada sobre a base de cálculo.",
      "Como Calcular o ITBI em Niterói",
      "A base de cálculo é sempre o maior valor entre o preço declarado na escritura e o valor venal.",
    ].join("\n"),
  },
  {
    url: `${SITE}/noticias/guia-dos-bairros-de-niteroi-para-familias-onde-morar-com-filhos-em-2026-30218`,
    tipo: "artigo",
    titulo: "Guia dos bairros de Niterói para famílias: onde morar com filhos em 2026",
    resumo: "Para quem tem filhos, a escolha do bairro pesa.",
    texto: "Para quem tem filhos, a escolha do bairro pesa.\nIcaraí reúne escolas tradicionais como o Salesiano.\nSanta Rosa é mais tranquila e tem preço menor por m².",
  },
  { url: `${SITE}/sobre`, tipo: "pagina", titulo: "O corretor Antônio Quinto", resumo: "Bacharel em Direito e Administração, CRECI-RJ 040171." },
];

test("busca acha a resposta no meio do artigo, não só no começo", () => {
  const r = buscarNoSite(prepararPaginas(PAGINAS), "qual a alíquota do ITBI em Niterói");
  assert.equal(r[0].titulo, PAGINAS[0].titulo);
  assert.match(r[0].trechos, /alíquota do ITBI é única, de 2%/);
  assert.ok(r[0].trechos.length <= 2000);
});

test("busca por assunto de família traz o guia de bairros com o trecho certo", () => {
  const r = buscarNoSite(PAGINAS, "escola para filhos em Icaraí");
  assert.equal(r[0].tipo, "artigo");
  assert.match(r[0].trechos, /Salesiano/);
});

test("catálogo antigo (só resumo) continua funcionando", () => {
  const r = buscarNoSite(PAGINAS, "CRECI do corretor");
  assert.equal(r[0].url, `${SITE}/sobre`);
  assert.match(r[0].trechos, /CRECI-RJ 040171/);
  assert.deepEqual(buscarNoSite(PAGINAS, "de a o"), []);
});

test("ler página: do catálogo, ao vivo, e só do site", async () => {
  const doCat = await lerPaginaDoSite(PAGINAS, "quintoimoveis.com.br/noticias/itbi-em-niteroi-o-que-e-quanto-custa-e-como-pagar-2026-30239/");
  assert.equal(doCat.fonte, "catalogo");
  assert.match(doCat.texto, /valor venal/);
  const html = `<html><head><title>Notícias - Artigo novo | Quinto Imóveis</title></head><body><nav>Venda Contato</nav><h1>Notícias</h1><h2>Artigo novo</h2><p>Primeiro parágrafo &eacute; &oacute;timo.</p><script>x()</script><p>Segundo.</p><h2>Outras Notícias</h2><p>outro</p></body></html>`;
  const vivo = await lerPaginaDoSite(PAGINAS, `${SITE}/noticias/artigo-novo-99999`, "quintoimoveis.com.br", async () => new Response(html));
  assert.equal(vivo.fonte, "ao_vivo");
  assert.equal(vivo.titulo, "Artigo novo");
  assert.equal(vivo.texto, "Primeiro parágrafo é ótimo.\nSegundo.");
  assert.ok((await lerPaginaDoSite(PAGINAS, "https://outrosite.com/x")).erro);
  assert.ok((await lerPaginaDoSite(PAGINAS, `${SITE}/imovel/4355846/apto`)).erro);
  assert.equal(urlDoSite("javascript:alert(1)"), null);
});

test("texto da página corta o rodapé", () => {
  const { texto } = textoDaPagina("<h1>Corretor</h1><p>Antônio</p><h2>Procurando por</h2><p>Imóveis</p>");
  assert.equal(texto, "Antônio");
});

const CFG = { nome: "OPENAI", modelo: "gpt-6-luna", esforco: "low", chave: "sk", url: "https://api.openai.com/v1/chat/completions" };
const PEDIDO = {
  sistema: { fixo: "INSTRUCOES", variavel: "Data de hoje: 29/11/2026." },
  mensagens: [
    { role: "user", texto: "tem 3 quartos em Icaraí?" },
    { role: "assistant", texto: "", chamadas: [{ id: "c1", nome: "buscar_imoveis", args: { bairro: ["Icaraí"] } }], brutos: [{ type: "reasoning", id: "rs_1", encrypted_content: "xyz" }, { type: "function_call", call_id: "c1", name: "buscar_imoveis", arguments: "{\"bairro\":[\"Icaraí\"]}" }] },
    { role: "ferramenta", resultados: [{ id: "c1", nome: "buscar_imoveis", conteudo: "{\"total\":3}" }] },
  ],
  ferramentas: [{ nome: "buscar_imoveis", descricao: "Busca", parametros: { type: "object", properties: {} } }],
  forcarTexto: false,
  maxTokens: 1500,
};

test("corpo da Responses API: instruções fixas no cache, raciocínio e itens devolvidos", () => {
  const c = corpoResponses(CFG, PEDIDO);
  assert.equal(urlResponses(CFG), "https://api.openai.com/v1/responses");
  assert.equal(c.instructions, "INSTRUCOES");
  assert.deepEqual(c.input[0], { role: "developer", content: "Data de hoje: 29/11/2026." });
  assert.equal(c.input[2].type, "reasoning"); // raciocínio da mesma pergunta volta como veio
  assert.deepEqual(c.input[4], { type: "function_call_output", call_id: "c1", output: "{\"total\":3}" });
  assert.deepEqual(c.reasoning, { effort: "low" });
  assert.deepEqual(c.include, ["reasoning.encrypted_content"]);
  assert.equal(c.store, false);
  assert.equal(c.tools[0].type, "function");
  assert.equal(c.max_output_tokens, 5500);
  const semRac = corpoResponses({ ...CFG, esforco: "none" }, { ...PEDIDO, forcarTexto: true });
  assert.equal(semRac.reasoning, undefined);
  assert.equal(semRac.tool_choice, "none");
});

test("resposta da Responses API vira texto, chamadas e consumo", () => {
  const r = lerRespostaResponses({
    output: [
      { type: "reasoning", id: "rs_2", encrypted_content: "abc", summary: [] },
      { type: "function_call", call_id: "c2", name: "detalhes_imovel", arguments: "{\"codigo\":\"QI1635\"}" },
      { type: "message", role: "assistant", content: [{ type: "output_text", text: "Veja o #QI1635." }] },
    ],
    usage: { input_tokens: 5000, input_tokens_details: { cached_tokens: 4000 }, output_tokens: 600, output_tokens_details: { reasoning_tokens: 400 } },
  });
  assert.equal(r.texto, "Veja o #QI1635.");
  assert.deepEqual(r.chamadas, [{ id: "c2", nome: "detalhes_imovel", args: { codigo: "QI1635" } }]);
  assert.deepEqual(r.uso, { entrada: 1000, cache: 4000, saida: 600, raciocinio: 400 });
  assert.equal(r.brutos.length, 3);
});

test("roteador: pergunta direta no rápido, comparação e orientação no forte", () => {
  const m = (t) => [{ role: "user", content: t }];
  assert.equal(escolherNivel(m("qual o valor do condomínio?")).nivel, "rapido");
  assert.equal(escolherNivel(m("aceita pet?")).nivel, "rapido");
  assert.equal(escolherNivel(m("Qual é melhor, o QI1383 ou o QI623?")).nivel, "forte");
  assert.equal(escolherNivel(m("achei caro, dá pra negociar?")).nivel, "forte");
  assert.equal(escolherNivel(m("posso usar o FGTS na entrada?")).nivel, "forte");
  assert.equal(escolherNivel(m("procuro 3 quartos em Icaraí com vaga até 900 mil")).nivel, "forte");
  assert.equal(escolherNivel(m("qual o condomínio?"), { ROTEADOR: "forte" }).nivel, "forte");
  const forte = cfgDoNivel(CFG, "forte", { OPENAI_MODELO_FORTE: "gpt-6-sol" });
  assert.equal(forte.modelo, "gpt-6-sol");
  assert.equal(forte.esforco, "medium");
  assert.equal(cfgDoNivel(CFG, "forte", {}).modelo, "gpt-6-luna"); // sem modelo forte: o mesmo, pensando mais
  assert.equal(cfgDoNivel(CFG, "rapido", {}).esforco, "low");
});

// ---------------- atendimento completo (Worker) ----------------
import worker from "../worker/src/index.js";

const CAT = {
  gerado_em: "2026-11-29T00:00:00+00:00",
  imoveis: [
    { id: "4355846", codigo: "QI1635", tipo: "Apartamento", bairro: "Icaraí", cidade: "Niterói", preco: 900000, quartos: 3, suites: 1, vagas: 1, area: 130, titulo: "Apartamento 3 quartos em Icaraí", descricao: "Começo da descrição…", caracteristicas: [], url: `${SITE}/imovel/4355846/apartamento-venda-niteroi-rj-icarai`, foto: "" },
    { id: "4383031", codigo: "QI1626", tipo: "Apartamento", bairro: "Santa Rosa", cidade: "Niterói", preco: 400000, quartos: 2, suites: 1, vagas: 1, area: 70, titulo: "Apartamento 2 quartos em Santa Rosa", descricao: "Silêncio.", caracteristicas: [], url: `${SITE}/imovel/4383031/apartamento-venda-niteroi-rj-santa-rosa`, foto: "" },
  ],
  paginas: PAGINAS.map(({ texto, ...p }) => p), // o catálogo leva só o resumo...
};
const TEXTOS = { // ...e o site.json, o texto inteiro
  paginas: Object.fromEntries(PAGINAS.filter((p) => p.texto).map((p) => [p.url, p.texto])),
  descricoes: { "4355846": "Começo da descrição. " + "Detalhe. ".repeat(200) + "Fim: aceita pet e tem piscina no condomínio." },
};
const ENVR = {
  PROVEDOR_ATIVO: "OPENAI", OPENAI_API_KEY: "sk", OPENAI_MODELO: "gpt-6-luna", OPENAI_MODELO_FORTE: "gpt-6-sol",
  CATALOGO_URL: "https://quinto-chat.pages.dev/catalogo/catalogo.json", ORIGENS_PERMITIDAS: "https://www.quintoimoveis.com.br", LER_PAGINA_AO_VIVO: "nao",
};
const usar = (id, nome, args) => ({ output: [{ type: "reasoning", id: "rs_" + id, encrypted_content: "enc" + id }, { type: "function_call", call_id: id, name: nome, arguments: JSON.stringify(args) }], usage: { input_tokens: 100, output_tokens: 20, output_tokens_details: { reasoning_tokens: 15 } } });
const texto = (t) => ({ output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: t }] }], usage: { input_tokens: 120, input_tokens_details: { cached_tokens: 100 }, output_tokens: 30 } });

function simularR(respostas, paginasHtml = {}) {
  const chamadas = [];
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.endsWith("catalogo.json")) return new Response(JSON.stringify(CAT));
    if (u.endsWith("site.json")) return new Response(JSON.stringify(TEXTOS));
    if (u.startsWith(SITE)) return paginasHtml[u] ? new Response(paginasHtml[u]) : new Response("não", { status: 404 });
    const corpo = JSON.parse(opts.body);
    chamadas.push({ url: u, corpo });
    const r = respostas.shift();
    if (r && r.status) return new Response(r.corpo || "erro", { status: r.status });
    return new Response(JSON.stringify(r));
  };
  return chamadas;
}
const pedidoR = (texto, extra = {}) =>
  new Request("https://w.dev/chat", { method: "POST", headers: { Origin: "https://www.quintoimoveis.com.br", "Content-Type": "application/json" }, body: JSON.stringify({ mensagens: [{ role: "user", content: texto }], pagina: {}, diag: true, ...extra }) });

test("Worker: pergunta direta no modelo rápido, com raciocínio baixo e itens devolvidos", async () => {
  const ch = simularR([usar("c1", "detalhes_imovel", { codigo: "QI1635" }), texto("Aceita pet, sim, e tem piscina. #QI1635")]);
  const d = await (await worker.fetch(pedidoR("o QI1635 aceita pet?"), ENVR)).json();
  assert.match(d.texto, /Aceita pet/);
  assert.equal(ch[0].corpo.model, "gpt-6-luna");
  assert.deepEqual(ch[0].corpo.reasoning, { effort: "low" });
  assert.match(ch[0].url, /\/v1\/responses$/);
  // a 2ª chamada devolve o raciocínio e a chamada da ferramenta, e o resultado com a descrição INTEIRA
  const input = ch[1].corpo.input;
  assert.ok(input.some((i) => i.type === "reasoning" && i.encrypted_content === "encc1"));
  const saida = JSON.parse(input.find((i) => i.type === "function_call_output").output);
  assert.match(saida.descricao, /aceita pet e tem piscina/);
  assert.equal(d.meta.nivel, "rapido");
  assert.equal(d.meta.tokens.raciocinio, 15);
  assert.ok(d.meta.ms >= 0);
});

test("Worker: comparação vai para o modelo forte (Sol, raciocínio médio)", async () => {
  const ch = simularR([texto("O #QI1635 tem mais espaço; o #QI1626 é mais em conta.")]);
  const d = await (await worker.fetch(pedidoR("qual é melhor para família, o QI1635 ou o QI1626?"), ENVR)).json();
  assert.equal(ch[0].corpo.model, "gpt-6-sol");
  assert.deepEqual(ch[0].corpo.reasoning, { effort: "medium" });
  assert.equal(d.meta.nivel, "forte");
  assert.equal(d.imoveis.length, 2);
});

test("Worker: busca no site inteiro e leitura de página", async () => {
  const url = `${SITE}/noticias/guia-dos-bairros-de-niteroi-para-familias-onde-morar-com-filhos-em-2026-30218`;
  const ch = simularR([usar("c1", "consultar_site", { termos: "alíquota ITBI Niterói" }), usar("c2", "ler_pagina", { url }), texto("A alíquota é de 2%.")]);
  await worker.fetch(pedidoR("qual o ITBI em Niterói?"), ENVR);
  const r1 = JSON.parse(ch[1].corpo.input.find((i) => i.type === "function_call_output").output);
  assert.match(r1.resultados[0].trechos, /alíquota do ITBI é única, de 2%/); // veio do site.json, não do resumo
  const r2 = JSON.parse(ch[2].corpo.input.filter((i) => i.type === "function_call_output").pop().output);
  assert.equal(r2.fonte, "catalogo");
  assert.match(r2.texto, /Salesiano/);
});

test("Worker: se a Responses API recusar, responde pelo /chat/completions sem raciocínio", async () => {
  const ch = simularR([{ status: 400, corpo: "{\"error\":\"unsupported\"}" }, { choices: [{ message: { content: "Olá! Posso ajudar." } }], usage: {} }]);
  const d = await (await worker.fetch(pedidoR("oi"), { ...ENVR, OPENAI_MODELO: "modelo-teste-recusa-r" })).json();
  assert.equal(d.texto, "Olá! Posso ajudar.");
  assert.match(ch[1].url, /chat\/completions$/);
  assert.equal(ch[1].corpo.reasoning_effort, "none");
});

test("Worker: aviso de novos imóveis marca a caixa na ficha e o perfil vai no pedido do imóvel", async () => {
  simularR([usar("c1", "abrir_ficha_busca", { tipo: "Apartamento", bairros: ["Icaraí"], quartos_min: 3, avisar_novos: true }), texto("Pronto, é só conferir e enviar.")]);
  const d = await (await worker.fetch(pedidoR("pode me avisar quando entrar um 3 quartos em Icaraí?"), ENVR)).json();
  assert.equal(d.acao.tipo, "ficha_busca");
  assert.equal(d.acao.dados.avisar, true);
  simularR([usar("c1", "contato_imovel", { codigo: "QI1635", interesse: "visita", resumo: "Posso visitar no sábado.", perfil: "Apartamento de 3 quartos em Icaraí até R$ 950.000, com financiamento." }), texto("Combinado.")]);
  const e = await (await worker.fetch(pedidoR("quero visitar o QI1635 no sábado"), ENVR)).json();
  assert.match(e.acao.mensagem, /Meu perfil: Apartamento de 3 quartos em Icaraí até R\$ 950\.000/);
  assert.ok(e.acao.mensagem.length <= 800);
});

test("acentos: página em ISO-8859-1 lida ao vivo sai certa, com ou sem charset no cabeçalho", async () => {
  const { decodificar } = await import("../worker/src/site.js");
  const latin1 = Uint8Array.from(Buffer.from("<html><head><meta charset=\"iso-8859-1\"></head><body><h1>Notícias</h1><p>Imóvel em Icaraí, condomínio e IPTU.</p></body></html>", "latin1"));
  assert.match(decodificar(latin1, "text/html"), /Imóvel em Icaraí, condomínio/);
  const semMeta = Uint8Array.from(Buffer.from("<p>Imóvel à venda</p>", "latin1"));
  assert.match(decodificar(semMeta, ""), /Imóvel à venda/); // não é UTF-8 válido: usa o padrão do site
  const utf8 = Uint8Array.from(Buffer.from("<p>Imóvel à venda</p>", "utf8"));
  assert.match(decodificar(utf8, "text/html; charset=utf-8"), /Imóvel à venda/);
  const r = await lerPaginaDoSite([], `${SITE}/noticias/artigo-latin1-1`, "quintoimoveis.com.br", async () => new Response(latin1, { headers: { "content-type": "text/html" } }));
  assert.equal(r.texto, "Imóvel em Icaraí, condomínio e IPTU.");
  assert.doesNotMatch(r.texto, /Ã|�/);
});

test("instruções: só venda de imóveis prontos; aluguel, planta e outros serviços não são oferecidos", async () => {
  const { INSTRUCOES } = await import("../worker/src/prompt.js");
  assert.match(INSTRUCOES, /O que a Quinto Imóveis NÃO FAZ, por enquanto: aluguel \(inclusive por temporada\), lançamentos e imóveis na planta/);
  assert.match(INSTRUCOES, /Nunca invente um serviço/);
  assert.match(INSTRUCOES, /Isso vale para SERVIÇOS/);
});

test("instruções: imóveis a partir de R$ 200 mil e comissão só com o corretor; modelo forte publicado = Sol", async () => {
  const { INSTRUCOES } = await import("../worker/src/prompt.js");
  assert.match(INSTRUCOES, /imóveis a partir de R\$ 200\.000/);
  assert.match(INSTRUCOES, /não abra a busca personalizada para valores abaixo de R\$ 200\.000/);
  assert.match(INSTRUCOES, /Comissão e honorários do corretor: não informe valores/);
  const fs = await import("node:fs");
  const toml = fs.readFileSync(new URL("../worker/wrangler.toml", import.meta.url), "utf8");
  assert.match(toml, /^OPENAI_MODELO_FORTE = "gpt-6-sol"$/m);
  assert.match(toml, /^OPENAI_MODELO = "gpt-6-luna"$/m);
});
