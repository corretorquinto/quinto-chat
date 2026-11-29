// Escolhe, a cada mensagem do visitante, entre o modelo RÁPIDO e o modelo FORTE.
//
//   rápido: perguntas diretas ("qual o condomínio?", "tem em Icaraí?", "aceita pet?")
//   forte:  quando vale a pena pensar mais: comparar imóveis, pedir opinião ou orientação,
//           objeções ("achei caro"), dúvidas de compra (financiar, investir, documentação),
//           mensagens longas, e a primeira mensagem de quem descreve o que procura.
//
// Configuração (variáveis do Worker; troque OPENAI pelo provedor ativo):
//   OPENAI_MODELO         modelo rápido               (padrão gpt-6-luna)
//   OPENAI_ESFORCO        raciocínio do rápido         (padrão low)
//   OPENAI_MODELO_FORTE   modelo forte                 (vazio = o mesmo modelo, com mais raciocínio)
//   OPENAI_ESFORCO_FORTE  raciocínio do forte          (padrão medium)
//   ROTEADOR = "rapido" | "forte" | "auto"             (padrão auto; os outros forçam um modelo)

const SINAIS_FORTE = [
  /\bcompar/,
  /\b(melhor|pior)\b/,
  /\bdiferen[cç]a/,
  /\bvale (a pena|mais|o pre[cç]o)/,
  /\b(indica|recomenda|sugere|aconselha)/,
  /\bo que (voce |vc )?(acha|me diz|sugere|recomenda)/,
  /\b(qual|quais) (deles|delas|dos dois|das duas|desses|dessas|escolher|seria)/,
  /\b(entre|ou) (o|a|esse|essa|este|esta) #?q?i?\d*/,
  /\bduvida/,
  /\b(invest|valoriz|rentab|aluguel de|renda)/,
  /\b(negoci|desconto|proposta|contraproposta|baixar o pre[cç]o|aceita (menos|oferta))/,
  /\b(caro|cara|acima do mercado|preco justo|vale quanto|m2|metro quadrado)/,
  /\b(financi|fgts|entrada|parcela|consorcio|carta de credito|aprovacao)/,
  /\b(documenta|escritura|itbi|registro|inventario|usucapiao|certid|cartorio)/,
  /\b(familia|filhos?|crianca|escola|idos|aposentad|mudar para|morar em|seguranca|tranquil)/,
  /\b(permuta|vender o meu|vender meu|dar meu)/,
];

function semAcento(t) {
  return String(t || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

// Devolve { nivel: "rapido" | "forte", motivo }
export function escolherNivel(mensagens, env = {}) {
  const fixo = String(env.ROTEADOR || "auto").toLowerCase();
  if (fixo === "rapido" || fixo === "forte") return { nivel: fixo, motivo: "fixo" };
  const doVisitante = (mensagens || []).filter((m) => m.role === "user");
  const ultima = semAcento(doVisitante.length ? doVisitante[doVisitante.length - 1].content : "");
  if (!ultima) return { nivel: "rapido", motivo: "vazia" };
  if (ultima.length > 220) return { nivel: "forte", motivo: "longa" };
  for (const s of SINAIS_FORTE) if (s.test(ultima)) return { nivel: "forte", motivo: s.source.slice(0, 30) };
  // primeira mensagem com várias características ("3 quartos em Icaraí até 900 mil com vaga")
  const caracteristicas = (ultima.match(/\b(\d+ ?(quartos?|qtos?|vagas?|suites?|m2|mil)|icarai|santa rosa|inga|sao francisco|charitas|piratininga|itaipu|camboinhas|centro|varanda|vista|piscina|andar alto)\b/g) || []).length;
  if (doVisitante.length === 1 && caracteristicas >= 3) return { nivel: "forte", motivo: "perfil" };
  return { nivel: "rapido", motivo: "direta" };
}

// Aplica o nível escolhido à configuração do provedor (cfg vem de configDoProvedor)
export function cfgDoNivel(cfg, nivel, env = {}) {
  if (!cfg || cfg.erro) return cfg;
  const n = cfg.nome;
  if (nivel === "forte") {
    return {
      ...cfg,
      nivel,
      modelo: env[`${n}_MODELO_FORTE`] || cfg.modelo,
      esforco: env[`${n}_ESFORCO_FORTE`] || "medium",
    };
  }
  return { ...cfg, nivel: "rapido" };
}
