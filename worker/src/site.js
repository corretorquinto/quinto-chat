// Conteúdo do site quintoimoveis.com.br para o agente: busca no texto COMPLETO das páginas
// e leitura de uma página inteira (do catálogo ou, se ainda não estiver lá, ao vivo).
//
// O catálogo (gerar_catalogo.py v3+) guarda, para cada página e artigo do site:
//   { url, tipo, titulo, resumo, texto }   (texto = conteúdo inteiro, com parágrafos separados por \n)
// Catálogos antigos só têm "resumo": tudo aqui funciona com eles também.

import { normalizar } from "./catalogo.js";

const VAZIAS = new Set(
  "a o e de da do das dos em no na nos nas um uma uns umas para por com que como qual quais sobre tem ter the ao aos pela pelo pelas pelos se sem mais muito muita ou seu sua seus suas esse essa isso este esta isto voce voces eu me meu minha".split(" ")
);
const TRECHO_MAX = 1800; // caracteres de trechos por página devolvidos na busca
const PAGINA_MAX = 12000; // caracteres de uma página lida por inteiro
const AO_VIVO_MS = 6000;

// Prepara as páginas do catálogo para a busca (uma vez por carga do catálogo)
export function prepararPaginas(paginas) {
  return (paginas || []).map((p) => {
    const texto = String(p.texto || p.resumo || "");
    const paragrafos = texto.split(/\n+/).map((t) => t.trim()).filter(Boolean);
    return {
      ...p,
      _titulo: normalizar(p.titulo),
      _texto: normalizar(texto),
      _paragrafos: paragrafos.map((t) => ({ t, n: normalizar(t) })),
    };
  });
}

export function palavrasDe(termos) {
  return [...new Set(normalizar(termos).split(/[^a-z0-9]+/).filter((p) => p.length >= 3 && !VAZIAS.has(p)))];
}

function contar(texto, palavra) {
  let n = 0;
  for (let i = texto.indexOf(palavra); i >= 0 && n < 50; i = texto.indexOf(palavra, i + palavra.length)) n++;
  return n;
}

// Procura o assunto em TODO o texto das páginas e devolve, de cada página mais relevante,
// os trechos (parágrafos) que falam dele, com o parágrafo seguinte para dar contexto.
export function buscarNoSite(paginas, termos, limite = 4) {
  const palavras = palavrasDe(termos);
  if (!palavras.length) return [];
  const lista = paginas && paginas.length && paginas[0]._paragrafos ? paginas : prepararPaginas(paginas);
  const pontuadas = [];
  for (const p of lista) {
    let pontos = 0;
    let achadas = 0;
    for (const w of palavras) {
      const noTitulo = p._titulo.includes(w);
      const noTexto = contar(p._texto, w);
      if (noTitulo || noTexto) achadas++;
      pontos += (noTitulo ? 4 : 0) + Math.min(noTexto, 6);
    }
    if (!pontos) continue;
    pontos *= 1 + achadas / palavras.length; // página que cobre mais palavras do assunto vem antes
    pontuadas.push({ p, pontos });
  }
  pontuadas.sort((a, b) => b.pontos - a.pontos);
  return pontuadas.slice(0, limite).map(({ p }) => ({
    titulo: p.titulo,
    tipo: p.tipo,
    url: p.url,
    trechos: trechosDe(p, palavras),
  }));
}

function trechosDe(p, palavras) {
  const pars = p._paragrafos || [];
  if (!pars.length) return String(p.resumo || "").slice(0, TRECHO_MAX);
  const notas = pars.map((x) => palavras.reduce((s, w) => s + (x.n.includes(w) ? 1 : 0), 0));
  const ordem = notas.map((s, i) => [s, i]).filter(([s]) => s > 0).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  const escolhidos = new Set();
  let total = 0;
  for (const [, i] of ordem) {
    for (const j of [i, i + 1]) {
      // o parágrafo seguinte costuma completar a resposta (ex.: título "Alíquota" + valor)
      if (j >= pars.length || escolhidos.has(j)) continue;
      if (total + pars[j].t.length > TRECHO_MAX && escolhidos.size) break;
      escolhidos.add(j);
      total += pars[j].t.length;
    }
    if (total >= TRECHO_MAX) break;
  }
  if (!escolhidos.size) return pars.slice(0, 3).map((x) => x.t).join("\n").slice(0, TRECHO_MAX);
  const idx = [...escolhidos].sort((a, b) => a - b);
  const partes = [];
  idx.forEach((j, k) => {
    if (k && j !== idx[k - 1] + 1) partes.push("[…]");
    partes.push(pars[j].t);
  });
  return partes.join("\n").slice(0, TRECHO_MAX + 200);
}

function mesmaUrl(a, b) {
  const limpa = (u) => String(u || "").trim().replace(/^https?:\/\/(www\.)?/i, "").replace(/[?#].*$/, "").replace(/\/+$/, "").toLowerCase();
  return limpa(a) && limpa(a) === limpa(b);
}

export function urlDoSite(url, dominio = "quintoimoveis.com.br") {
  try {
    let bruto = String(url || "").trim();
    if (/^(www\.)?[a-z0-9.-]+\.[a-z]{2,}(\/|$)/i.test(bruto)) bruto = "https://" + bruto; // "quintoimoveis.com.br/..."
    const u = new URL(bruto, `https://www.${dominio}`);
    const host = u.hostname.toLowerCase();
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    if (host !== dominio && host !== `www.${dominio}`) return null;
    u.protocol = "https:";
    u.hostname = `www.${dominio}`;
    u.hash = "";
    return u.toString();
  } catch {
    return null;
  }
}

// Lê uma página do site por inteiro. Primeiro procura no catálogo (texto já guardado);
// se não estiver lá (artigo publicado depois da última atualização), lê ao vivo.
export async function lerPaginaDoSite(paginas, url, dominio = "quintoimoveis.com.br", buscarFn = fetch) {
  const endereco = urlDoSite(url, dominio);
  if (!endereco) return { erro: "Só consigo ler páginas do site quintoimoveis.com.br." };
  if (/\/imovel\/\d+/.test(endereco)) return { erro: "Para imóveis, use detalhes_imovel com o código." };
  const p = (paginas || []).find((x) => mesmaUrl(x.url, endereco));
  if (p && (p.texto || p.resumo)) {
    return { titulo: p.titulo, url: p.url, texto: cortar(String(p.texto || p.resumo)), fonte: "catalogo" };
  }
  try {
    const resp = await buscarFn(endereco, {
      headers: { "User-Agent": "QuintoChat/3 (+https://www.quintoimoveis.com.br)", "Accept-Language": "pt-BR" },
      signal: AbortSignal.timeout(AO_VIVO_MS),
      cf: { cacheTtl: 900, cacheEverything: true },
    });
    if (!resp.ok) return { erro: `A página não abriu (HTTP ${resp.status}).` };
    const html = decodificar(await resp.arrayBuffer(), resp.headers.get("content-type") || "");
    const { titulo, texto } = textoDaPagina(html);
    if (!texto) return { erro: "A página não tem texto para ler." };
    return { titulo, url: endereco, texto: cortar(texto), fonte: "ao_vivo" };
  } catch (e) {
    return { erro: "Não consegui abrir a página agora." };
  }
}

// O site do ImobiBrasil é ISO-8859-1 e nem sempre informa isso no cabeçalho: descobre a
// codificação (cabeçalho, <meta charset> ou tentativa em UTF-8) para os acentos saírem certos.
export function decodificar(bytes, tipo = "") {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let cs = (tipo.match(/charset=["']?([\w-]+)/i) || [])[1];
  if (!cs) {
    const inicio = new TextDecoder("latin1").decode(u8.slice(0, 4096));
    cs = (inicio.match(/<meta[^>]+charset=["']?([\w-]+)/i) || [])[1];
  }
  cs = String(cs || "").toLowerCase();
  if (/8859-1|latin1|1252/.test(cs)) return new TextDecoder("windows-1252").decode(u8);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(u8);
  } catch {
    return new TextDecoder("windows-1252").decode(u8); // não era UTF-8: é o padrão do site
  }
}

function cortar(t) {
  return t.length > PAGINA_MAX ? t.slice(0, PAGINA_MAX).replace(/\s+\S*$/, "") + "…" : t;
}

const CORTES = ["Outras Notícias", "Procurando por\n", "Pesquisa por valor", "Esse site utiliza cookies", "Olá, Tudo bem?", "Posso ajudar com alguma informa", "Repita o C", "Quer Comprar, Vender ou"];

const ENTIDADES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
function desfazerEntidades(t) {
  return t
    .replace(/&#(\d{2,5});/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]{2,5});/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => (ENTIDADES[n.toLowerCase()] !== undefined ? ENTIDADES[n.toLowerCase()] : decodificarNomeada(m)));
}
// entidades com acento mais comuns nas páginas do ImobiBrasil
const ACENTOS = { aacute: "á", eacute: "é", iacute: "í", oacute: "ó", uacute: "ú", atilde: "ã", otilde: "õ", acirc: "â", ecirc: "ê", ocirc: "ô", ccedil: "ç", agrave: "à", Aacute: "Á", Eacute: "É", Iacute: "Í", Oacute: "Ó", Uacute: "Ú", Atilde: "Ã", Otilde: "Õ", Acirc: "Â", Ecirc: "Ê", Ocirc: "Ô", Ccedil: "Ç", sup2: "²", ordm: "º", ordf: "ª", mdash: "—", ndash: "–", hellip: "…", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”" };
function decodificarNomeada(m) {
  const n = m.slice(1, -1);
  return ACENTOS[n] !== undefined ? ACENTOS[n] : m;
}

// HTML de uma página do site -> { titulo, texto } (mesma lógica do gerador do catálogo)
export function textoDaPagina(html) {
  let titulo = "";
  const og = html.match(/<meta[^>]+property=["']og:title["'][^>]*content=["']([^"']*)["']/i) || html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (og) titulo = desfazerEntidades(og[1]).replace(/\s*\|\s*Quinto.*$/i, "").replace(/^(Not[íi]cias|Blog|Bairros?)\s*-\s*/i, "").trim();
  const h1 = html.match(/<h1\b[^>]*>[\s\S]*?<\/h1>/i);
  // o texto bom começa logo depois do H1 (que no site é genérico: "Notícias", "Corretor")
  let corpo = h1 ? html.slice(h1.index + h1[0].length) : html.replace(/<head\b[\s\S]*?<\/head>/i, " ");
  corpo = corpo
    .replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1>/gi, " ")
    // negrito, link, itálico... não quebram o parágrafo
    .replace(/<\/?(?:b|strong|i|em|u|a|span|small|font|sup|sub|abbr|mark|label)\b[^>]*>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, "\n");
  corpo = desfazerEntidades(corpo).replace(/ /g, " ").replace(/[ \t\r\f\v]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{2,}/g, "\n");
  for (const c of CORTES) {
    const k = corpo.indexOf(c);
    if (k >= 0) corpo = corpo.slice(0, k);
  }
  if (titulo) {
    const k = corpo.indexOf(titulo.slice(0, 40));
    if (k >= 0 && k < titulo.length + 200) corpo = corpo.slice(k + titulo.length);
  }
  return { titulo, texto: corpo.split("\n").map((l) => l.replace(/\s+/g, " ").replace(/ ([,.;:!?)])/g, "$1").trim()).filter(Boolean).join("\n") };
}

// ---------------------------------------------------------------------------------------------
// site.json: textos completos (páginas do site e descrições longas dos imóveis), gerado junto
// com o catálogo. Fica separado porque o widget também baixa o catálogo no navegador do
// visitante, e esses textos só interessam ao Worker.

const CACHE_TEXTOS_MS = 10 * 60 * 1000;
let textosMemoria = { quando: 0, url: "", dados: null, juntos: null, deCatalogo: null };

export function urlDosTextos(env) {
  if (env.SITE_TEXTOS_URL) return env.SITE_TEXTOS_URL;
  return String(env.CATALOGO_URL || "").replace(/catalogo\.json(\?.*)?$/, "site.json");
}

export async function carregarTextos(url, agora = Date.now(), buscarFn = fetch) {
  if (!url) return null;
  if (textosMemoria.dados && textosMemoria.url === url && agora - textosMemoria.quando < CACHE_TEXTOS_MS) return textosMemoria.dados;
  try {
    const resp = await buscarFn(url, { cf: { cacheTtl: 600, cacheEverything: true } });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const json = await resp.json();
    textosMemoria = { quando: agora, url, dados: { paginas: json.paginas || {}, descricoes: json.descricoes || {} }, juntos: null, deCatalogo: null };
  } catch (e) {
    console.log("textos_erro", String(e));
    if (!textosMemoria.dados) return null; // sem textos completos, o chat usa os resumos do catálogo
  }
  return textosMemoria.dados;
}

// Junta os textos completos ao catálogo: páginas prontas para a busca e descrições inteiras
export function juntarTextos(catalogo, textos) {
  if (textosMemoria.juntos && textosMemoria.deCatalogo === catalogo && textosMemoria.dados === textos) return textosMemoria.juntos;
  const pt = (textos && textos.paginas) || {};
  const paginas = prepararPaginas((catalogo.paginas || []).map((p) => (pt[p.url] ? { ...p, texto: pt[p.url] } : p)));
  const descricoes = (textos && textos.descricoes) || {};
  const juntos = { paginas, descricoes };
  if (textos === textosMemoria.dados) {
    textosMemoria.juntos = juntos;
    textosMemoria.deCatalogo = catalogo;
  }
  return juntos;
}
