/*!
 * Quinto Chat - widget de atendimento do quintoimoveis.com.br
 * Instala\u00E7\u00E3o (uma linha no campo de scripts do cabe\u00E7alho do ImobiBrasil):
 * <script src="https://quinto-chat.pages.dev/widget/quinto-chat.js" data-api="https://quinto-chat.SEU-USUARIO.workers.dev" defer></script>
 *
 * Op\u00E7\u00F5es (atributos data- na mesma tag):
 *   data-api          endere\u00E7o do Worker (obrigat\u00F3rio)
 *   data-cor          cor principal (padr\u00E3o #E40951, o rosa da marca)
 *   data-posicao      "esquerda" ou "direita" (padr\u00E3o direita: o bot\u00E3o de WhatsApp do ImobiBrasil fica no canto esquerdo)
 *   data-whatsapp     n\u00FAmero com DDI e DDD (padr\u00E3o 5521981036246)
 *   data-balao-segundos  tempo at\u00E9 o bal\u00E3o de convite aparecer em cada p\u00E1gina (padr\u00E3o 20)
 *   data-balao-volta-minutos  depois de fechado no X, o bal\u00E3o volta nessa mesma p\u00E1gina ap\u00F3s esse tempo (padr\u00E3o 3)
 *   data-catalogo  endere\u00E7o do cat\u00E1logo (para os bal\u00F5es das not\u00EDcias citarem im\u00F3veis da rua ou do bairro)
 *   data-mic-pausa-segundos  quanto sil\u00EAncio o microfone tolera antes de parar de ouvir (padr\u00E3o 5)
 *   data-calculadora  endere\u00E7o da calculadora de financiamento (padr\u00E3o: o que vem do Worker, ou /calculadora-financiamento)
 *
 * Os contatos s\u00E3o entregues pelos formul\u00E1rios NATIVOS do ImobiBrasil, para cair no CRM:
 *   ficha de busca e ficha de venda -> Fale Conosco (/contato)
 *   interesse num im\u00F3vel            -> formul\u00E1rio "Fale agora conosco" da p\u00E1gina do im\u00F3vel
 *   WhatsApp                        -> WhatsApp Lead (registra nome e telefone) e abre o WhatsApp
 * O chat preenche os formul\u00E1rios; o c\u00F3digo anti-rob\u00F4 de 4 n\u00FAmeros o pr\u00F3prio visitante digita.
 */
(function () {
  "use strict";
  // arquivo so com caracteres ASCII (acentos escritos como \u00E1): aparece certo mesmo em site ISO-8859-1
  if (window.__quintoChat) return;
  window.__quintoChat = true;

  var script = document.currentScript || document.querySelector("script[data-api][src*='quinto-chat']");
  var cfg = {
    api: ((script && script.getAttribute("data-api")) || "").replace(/\/+$/, ""),
    cor: (script && script.getAttribute("data-cor")) || "#E40951",
    posicao: (script && script.getAttribute("data-posicao")) === "esquerda" ? "esquerda" : "direita",
    whatsapp: (script && script.getAttribute("data-whatsapp")) || "5521981036246",
    balaoSegundos: Number(script && script.getAttribute("data-balao-segundos")) || 20,
    calculadora: (script && script.getAttribute("data-calculadora")) || "https://www.quintoimoveis.com.br/calculadora-financiamento",
    micPausa: Number(script && script.getAttribute("data-mic-pausa-segundos")) || 5,
    voltaMinutos: Number(script && script.getAttribute("data-balao-volta-minutos")) || 3,
    // quanto o bal\u00E3o espera o aviso de cookies sumir (padr\u00E3o 0: n\u00E3o espera, aparece acima do aviso)
    cookiesEspera: Number(script && script.getAttribute("data-cookies-espera-segundos")) || 0,
    // padr\u00E3o: o cat\u00E1logo publicado junto com o widget (mesmo endere\u00E7o, pasta catalogo/)
    catalogo: (script && script.getAttribute("data-catalogo")) ||
      ((script && script.src && /\/widget\/quinto-chat\.js/.test(script.src))
        ? script.src.replace(/\/widget\/quinto-chat\.js.*$/, "/catalogo/catalogo.json")
        : "https://quinto-chat.pages.dev/catalogo/catalogo.json"),
  };
  if (!cfg.api) {
    console.warn("[Quinto Chat] falta o atributo data-api na tag do script");
    return;
  }

  var CHAVE = "quintoChat.v2";
  var CHAVE_ENTREGA = "quintoChat.entrega";
  var MAX_HISTORICO = 16;
  var LIMITE_CONVERSA = 30; // mensagens do visitante por conversa; depois, s\u00F3 o corretor
  var CHAVE_GUARDADA = "quintoChat.v3"; // conversa guardada no navegador do visitante
  var CHAVE_SESSAO = "quintoChat.sessao"; // o que vale s\u00F3 nesta aba
  var VALIDADE_CONVERSA = 30 * 24 * 60 * 60 * 1000; // 30 dias desde a \u00FAltima atividade
  // dados de contato e controle dos bal\u00F5es ficam s\u00F3 na aba (nunca guardados por 30 dias)
  var CAMPOS_DA_ABA = ["contato", "dicaVista", "baloes", "fechouEm", "fechouPagina"];
  var VALIDADE_ENTREGA = 20 * 60 * 1000;
  var naPaginaDeImovel = /\/imovel\/\d+\//.test(location.pathname);

  // ---------- estado ----------
  // A conversa fica guardada no navegador do visitante por 30 dias (localStorage), em todas as abas:
  // quem fecha a aba ou abre um im\u00F3vel em outra aba continua de onde parou. Nada vai para servidor.
  // Nome, telefone e e-mail digitados nas fichas ficam s\u00F3 na aba (sessionStorage).
  var lidoEm = 0;
  var estado = carregarEstado();
  function ler(chave) {
    try {
      return JSON.parse(sessionStorage.getItem(chave));
    } catch (e) {
      return null;
    }
  }
  function gravar(chave, valor) {
    try {
      if (valor === null) sessionStorage.removeItem(chave);
      else sessionStorage.setItem(chave, JSON.stringify(valor));
    } catch (e) {}
  }
  function lerGuardada() {
    try {
      var g = JSON.parse(localStorage.getItem(CHAVE_GUARDADA));
      if (!g || !g.dados) return null;
      if (Date.now() - (g.dados.ultimaMsg || g.salvoEm || 0) > VALIDADE_CONVERSA) {
        localStorage.removeItem(CHAVE_GUARDADA);
        return null;
      }
      return g;
    } catch (e) {
      return null;
    }
  }
  function carregarEstado() {
    var g = lerGuardada();
    var e = g ? g.dados : null;
    if (g) lidoEm = g.salvoEm || 0;
    if (!e) {
      // vers\u00E3o anterior: a conversa ficava s\u00F3 na aba
      e = ler(CHAVE);
    }
    e = e || {};
    var aba = ler(CHAVE_SESSAO) || {};
    CAMPOS_DA_ABA.forEach(function (k) {
      if (aba[k] !== undefined) e[k] = aba[k];
    });
    e.historico = e.historico || [];
    e.vistas = e.vistas || [];
    return e;
  }
  function salvar() {
    var guardada = {}, aba = {};
    for (var k in estado) {
      if (CAMPOS_DA_ABA.indexOf(k) >= 0) aba[k] = estado[k];
      else guardada[k] = estado[k];
    }
    gravar(CHAVE_SESSAO, aba);
    try {
      lidoEm = Date.now();
      localStorage.setItem(CHAVE_GUARDADA, JSON.stringify({ salvoEm: lidoEm, dados: guardada }));
      gravar(CHAVE, null);
    } catch (e) {
      gravar(CHAVE, guardada); // navegador sem localStorage (ex.: modo privado antigo): fica na aba
    }
  }
  // outra aba mexeu na conversa: na pr\u00F3xima vez que o chat abrir, mostra a vers\u00E3o mais nova
  function conversaMudouEmOutraAba() {
    var g = lerGuardada();
    return !!(g && g.salvoEm > lidoEm);
  }

  function medir(acao, extra) {
    try {
      window.dataLayer = window.dataLayer || [];
      var ev = { event: "quinto_chat", quinto_chat_acao: acao };
      for (var k in extra || {}) ev[k] = extra[k];
      window.dataLayer.push(ev);
    } catch (e) {}
  }

  // ---------- montagem ----------
  var host = document.createElement("div");
  host.id = "quinto-chat";
  var raiz = host.attachShadow ? host.attachShadow({ mode: "open" }) : host;
  var lado = cfg.posicao === "direita" ? "right" : "left";

  raiz.innerHTML =
    "<style>" + css() + "</style>" +
    '<div class="tela">' +
    '<button class="lancador" type="button" aria-label="Abrir assistente virtual" aria-expanded="false">' +
    icone("chat") + "</button>" +
    '<div class="dica" role="status" hidden><button class="fechar-dica" type="button" aria-label="Fechar">\u00D7</button>' +
    '<div class="dica-avatar" aria-hidden="true">Q</div><div class="dica-corpo"><span class="dica-texto"></span>' +
    '<span class="dica-acao">Conversar agora \u203A</span></div></div>' +
    '<div class="guia" role="status" hidden><button class="fechar-guia" type="button" aria-label="Fechar">\u00D7</button><strong>Falta s\u00F3 um passo</strong><span>Seus dados j\u00E1 est\u00E3o no formul\u00E1rio. Digite o <b>c\u00F3digo de 4 n\u00FAmeros</b> que aparece ao lado do campo destacado e toque em <b>Enviar</b>.</span></div>' +
    '<section class="painel" role="dialog" aria-label="Assistente virtual da Quinto Im\u00F3veis" hidden>' +
    '<header><div class="avatar">Q</div><div class="titulos"><strong>Quinto Im\u00F3veis</strong>' +
    "<span>Assistente virtual \u00B7 responde na hora</span></div>" +
    '<button class="nova" type="button" aria-label="Come\u00E7ar nova conversa" title="Nova conversa" hidden>' + icone("nova") + "<span>Nova conversa</span></button>" +
    '<button class="fechar" type="button" aria-label="Fechar">' + icone("x") + "</button></header>" +
    '<div class="mensagens" aria-live="polite"></div>' +
    '<div class="sugestoes"></div>' +
    '<form class="entrada"><textarea rows="1" maxlength="800" placeholder="Escreva sua mensagem" aria-label="Sua mensagem"></textarea>' +
    '<button type="button" class="mic" aria-label="Falar em vez de digitar" title="Falar em vez de digitar" hidden>' + icone("mic") + "</button>" +
    '<button type="submit" class="enviar" aria-label="Enviar">' + icone("enviar") + "</button></form>" +
    '<p class="aviso">Assistente com intelig\u00EAncia artificial; pode errar. Confirme os dados com o corretor.</p>' +
    "</section></div>";

  var $ = function (s) {
    return raiz.querySelector(s);
  };
  var lancador = $(".lancador"),
    painel = $(".painel"),
    lista = $(".mensagens"),
    sugestoes = $(".sugestoes"),
    form = $(".entrada"),
    campo = $(".entrada textarea"),
    botaoEnviar = $(".entrada .enviar"),
    botaoMic = $(".entrada .mic"),
    botaoNova = $(".nova"),
    dica = $(".dica"),
    guia = $(".guia"),
    tela = $(".tela");

  // ---------- a "tela" do chat acompanha a \u00E1rea vis\u00EDvel ----------
  // Em alguns celulares a p\u00E1gina do site fica mais larga que a tela (um carrossel ou banner que
  // passa da borda). A\u00ED tudo o que \u00E9 "fixo \u00E0 direita" fica meio escondido. O chat se posiciona pela
  // \u00E1rea realmente vis\u00EDvel (visualViewport), ent\u00E3o o bot\u00E3o e o painel nunca saem da tela.
  var agendado = false;
  function ajustarTela() {
    agendado = false;
    var vv = window.visualViewport;
    var x = 0, y = 0, w = document.documentElement.clientWidth || window.innerWidth, h = window.innerHeight;
    if (vv && vv.width > 0) {
      x = vv.offsetLeft;
      y = vv.offsetTop;
      w = vv.width;
      h = vv.height;
    }
    tela.style.left = x + "px";
    tela.style.top = y + "px";
    tela.style.width = w + "px";
    tela.style.height = h + "px";
    tela.classList.toggle("estreita", w <= 480);
  }
  function agendarAjuste() {
    if (agendado) return;
    agendado = true;
    (window.requestAnimationFrame || setTimeout)(ajustarTela);
  }
  ajustarTela();
  window.addEventListener("resize", agendarAjuste);
  window.addEventListener("orientationchange", agendarAjuste);
  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", agendarAjuste);
    window.visualViewport.addEventListener("scroll", agendarAjuste);
  }

  function mensagemDeAbertura() {
    return {
      de: "bot",
      texto: naPaginaDeImovel
        ? "Ol\u00E1! Sou o assistente virtual da Quinto Im\u00F3veis. Quer saber algo sobre este im\u00F3vel, agendar uma visita ou ver op\u00E7\u00F5es parecidas?"
        : "Ol\u00E1! Sou o assistente virtual da Quinto Im\u00F3veis. Posso te ajudar a encontrar um im\u00F3vel pronto \u00E0 venda, ou a vender o seu. Como posso ajudar?",
    };
  }

  // desenha a conversa inteira (ao carregar a p\u00E1gina, ao trocar de aba ou ao come\u00E7ar uma nova)
  function montarConversa() {
    lista.innerHTML = "";
    if (!estado.vistas.length) estado.vistas.push(mensagemDeAbertura());
    estado.vistas.forEach(desenhar);
    // voltou depois de um tempo: uma marca separa a conversa antiga do que vem agora
    if (estado.historico.length && estado.ultimaMsg && Date.now() - estado.ultimaMsg > 6 * 3600000) {
      var marca = document.createElement("div");
      marca.className = "retomada";
      var d = new Date(estado.ultimaMsg);
      marca.textContent = "Conversa de " + ("0" + d.getDate()).slice(-2) + "/" + ("0" + (d.getMonth() + 1)).slice(-2) + " \u00B7 continue de onde parou";
      lista.appendChild(marca);
    }
    sugestoes.innerHTML = "";
    mostrarSugestoes();
    travar(false);
    campo.placeholder = "Escreva sua mensagem";
    if (estado.encerrada) {
      travar(true);
      campo.placeholder = "Continue com o corretor acima";
      sugestoes.innerHTML = "";
    }
    atualizarBotaoNova();
  }
  function atualizarBotaoNova() {
    botaoNova.hidden = !(estado.historico.length || estado.encerrada);
  }

  // conversa guardada com cart\u00F5es de im\u00F3vel: confere pre\u00E7o, foto e se o im\u00F3vel ainda est\u00E1 no site
  function atualizarCartoes() {
    var comCartao = estado.vistas.filter(function (v) { return v.imoveis && v.imoveis.length; });
    if (!comCartao.length || Date.now() - (estado.cartoesEm || 0) < 3600000) return;
    carregarCatalogo(function (todos) {
      if (!todos.length) return; // cat\u00E1logo n\u00E3o respondeu: deixa como est\u00E1
      var porId = {};
      todos.forEach(function (i) {
        if (i.id) porId["id:" + i.id] = i;
        if (i.codigo) porId["cod:" + String(i.codigo).toUpperCase()] = i;
      });
      comCartao.forEach(function (v) {
        v.imoveis = v.imoveis.map(function (i) {
          var novo = porId["id:" + i.id] || porId["cod:" + String(i.codigo || "").toUpperCase()];
          if (!novo) return Object.assign({}, i, { saiu: true });
          var c = Object.assign({}, i);
          ["titulo", "bairro", "quartos", "area", "vagas", "preco", "url", "foto"].forEach(function (k) {
            if (novo[k] !== undefined && novo[k] !== null && novo[k] !== "") c[k] = novo[k];
          });
          delete c.saiu;
          return c;
        });
      });
      estado.cartoesEm = Date.now();
      salvar();
      if (painel.hidden) montarConversa(); // com o chat aberto, n\u00E3o mexe na tela (vale na pr\u00F3xima vez)
    });
  }

  function novaConversa() {
    estado.historico = [];
    estado.vistas = [];
    estado.rodada = 0;
    estado.encerrada = false;
    estado.imoveisVistos = [];
    estado.ofereceuBusca = false;
    estado.ultimaMsg = 0;
    estado.cartoesEm = 0;
    salvar();
    montarConversa();
    medir("nova_conversa");
    setTimeout(function () { campo.focus(); }, 50);
  }

  function iniciar() {
    document.body.appendChild(host);
    montarConversa();
    atualizarCartoes();
    // depois que o visitante j\u00E1 abriu o chat, o bot\u00E3o para de pular
    if (estado.abriu) lancador.classList.remove("calmo");
    var entregou = aplicarEntrega();
    if (entregou) {
      estado.chamou = true;
      salvar();
    }
    vigiarContatos();
    vigiarJanelaZap();
    if (!entregou) prepararBaloes();
  }

  // ---------- janelinha do WhatsApp Lead aberta: o chat sai da frente ----------
  // No celular a janelinha nativa do ImobiBrasil (.chat_window) ocupa a largura da tela e o bot\u00E3o
  // de enviar dela fica no canto direito, bem embaixo do bot\u00E3o do chat. O chat s\u00F3 some depois que o
  // visitante toca no bot\u00E3o do WhatsApp E a janelinha aparece na tela; quando ela fecha, o chat volta.
  function janelaZapAberta(j) {
    if (!j) return false;
    var st = getComputedStyle(j);
    if (st.display === "none" || st.visibility === "hidden" || Number(st.opacity) < 0.05) return false;
    var r = j.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth;
  }
  var GATILHO_ZAP = "#btwhatsapp,.float-whatsapp,a[href*='wa.me'],a[href*='api.whatsapp'],a[href*='web.whatsapp']";
  function vigiarJanelaZap() {
    var armado = false, estavaAberta = false, vigia = null, pendente = false, tentativas = 0;
    function conferir() {
      pendente = false;
      if (!armado) return;
      var aberta = janelaZapAberta(document.querySelector(".chat_window"));
      tela.classList.toggle("zap-aberto", aberta);
      if (aberta) {
        estavaAberta = true;
        tentativas = 0;
      } else if (estavaAberta || tentativas <= 0) {
        // fechou (ou nem chegou a abrir): o chat volta ao normal at\u00E9 o pr\u00F3ximo toque no WhatsApp
        armado = estavaAberta = false;
      } else {
        // a janelinha abre com anima\u00E7\u00E3o: confere por at\u00E9 1 segundo depois do toque
        tentativas--;
        setTimeout(agendar, 120);
      }
    }
    function agendar() {
      if (pendente) return;
      pendente = true;
      (window.requestAnimationFrame || setTimeout)(conferir);
    }
    function observar() {
      var j = document.querySelector(".chat_window");
      if (!j || !window.MutationObserver || vigia) return;
      vigia = new MutationObserver(function () {
        if (armado) agendar();
      });
      vigia.observe(j, { attributes: true, attributeFilter: ["style", "class", "hidden"] });
    }
    document.addEventListener("click", function (e) {
      var alvo = e.target && e.target.closest && e.target.closest(GATILHO_ZAP);
      if (!alvo || (host.contains && host.contains(alvo))) return;
      armado = true;
      estavaAberta = false;
      tentativas = 9;
      observar();
      agendar();
    }, true);
    window.addEventListener("resize", function () {
      if (armado) agendar();
    });
  }

  // ---------- abrir e fechar ----------
  function abrir() {
    // a conversa continuou em outra aba: mostra a vers\u00E3o mais nova
    if (conversaMudouEmOutraAba()) {
      estado = carregarEstado();
      montarConversa();
    }
    if (balaoAtual && !dica.hidden) return abrirPeloBalao();
    painel.hidden = false;
    lancador.hidden = true;
    dica.hidden = true;
    lancador.setAttribute("aria-expanded", "true");
    lancador.classList.remove("calmo");
    estado.abriu = true;
    abriuNestaPagina = true; // s\u00F3 vale enquanto a pessoa est\u00E1 nesta p\u00E1gina (n\u00E3o fica guardado na aba)
    estado.dicaVista = true;
    salvar();
    rolar();
    setTimeout(function () {
      campo.focus();
    }, 50);
    medir("abrir");
  }
  function fechar() {
    painel.hidden = true;
    lancador.hidden = false;
    lancador.setAttribute("aria-expanded", "false");
  }
  lancador.addEventListener("click", abrir);
  botaoNova.addEventListener("click", novaConversa);
  $(".fechar").addEventListener("click", function () {
    fechar();
    lancador.focus();
  });
  dica.addEventListener("click", function (e) {
    if (e.target.classList.contains("fechar-dica")) {
      // fechou no X: some nesta p\u00E1gina; volta na pr\u00F3xima p\u00E1gina ou depois de alguns minutos nesta
      estado.fechouEm = Date.now();
      estado.fechouPagina = location.pathname;
      salvar();
      dica.hidden = true;
      if (balaoAtual) medir("balao_fechado", { quinto_chat_balao: balaoAtual.id });
      var voltar = balaoAtual && (paginaBalao || balaoAtual.base);
      balaoAtual = null;
      if (voltar) setTimeout(function () { mostrarBalao(voltar, true); }, VOLTA_MS + 500);
      return;
    }
    abrirPeloBalao();
  });
  $(".fechar-guia").addEventListener("click", function () {
    guia.hidden = true;
  });
  painel.addEventListener("keydown", function (e) {
    if (e.key === "Escape") fechar();
  });

  // ---------- conversa ----------
  campo.addEventListener("input", ajustarAltura);
  campo.addEventListener("keydown", function (e) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      form.requestSubmit ? form.requestSubmit() : enviar();
    }
  });
  form.addEventListener("submit", function (e) {
    e.preventDefault();
    enviar();
  });

  // ---------- microfone: o navegador transforma a fala em texto (sem custo de API) ----------
  // Funciona no Chrome, Edge, Android e Safari recente. Onde n\u00E3o houver suporte, o bot\u00E3o n\u00E3o aparece.
  var Reconhecimento = window.SpeechRecognition || window.webkitSpeechRecognition;
  var rec = null;
  var gravando = false;
  var placeholderPadrao = campo.placeholder;
  if (Reconhecimento && window.isSecureContext !== false) botaoMic.hidden = false;

  function avisoMic(texto) {
    campo.placeholder = texto;
    setTimeout(function () {
      if (campo.placeholder === texto) campo.placeholder = placeholderPadrao;
    }, 5000);
  }
  function pararMic() {
    encerrarMic();
  }
  // O microfone fica ouvindo at\u00E9 a pessoa tocar nele de novo ou ficar alguns segundos em sil\u00EAncio.
  // Pausas no meio da fala n\u00E3o encerram: se o navegador parar de ouvir por conta pr\u00F3pria (o do celular
  // para a cada pausa), o chat retoma sozinho e continua o texto de onde parou.
  var MIC_PAUSA_MS = cfg.micPausa * 1000;
  var MIC_MAX_MS = 120000;
  var mic = null; // sess\u00E3o de escuta em andamento

  function juntarFala(results) {
    // Computador: cada resultado \u00E9 um trecho novo. Celular (Android): cada resultado repete o anterior
    // e acrescenta ("quero" -> "quero um" -> "quero um apartamento"). Trata os dois casos.
    var partes = [];
    for (var i = 0; i < results.length; i++) {
      var t = String(results[i][0].transcript || "").replace(/\s+/g, " ").trim();
      if (!t) continue;
      var ultimo = partes.length ? partes[partes.length - 1] : "";
      if (ultimo && t.toLowerCase().indexOf(ultimo.toLowerCase()) === 0) partes[partes.length - 1] = t;
      else partes.push(t);
    }
    return partes.join(" ");
  }

  function encerrarMic() {
    var m = mic;
    if (!m) return;
    mic = null;
    gravando = false;
    clearTimeout(m.silencio);
    clearTimeout(m.maximo);
    try {
      m.rec.onend = null;
      m.rec.stop();
    } catch (e) {}
    botaoMic.classList.remove("gravando");
    botaoMic.setAttribute("aria-label", "Falar em vez de digitar");
    if (/^(Pode falar|Estou ouvindo)/.test(campo.placeholder)) campo.placeholder = placeholderPadrao;
    if (!campo.disabled) campo.focus();
  }

  function vigiarSilencio(m) {
    clearTimeout(m.silencio);
    m.silencio = setTimeout(function () {
      if (mic !== m) return;
      encerrarMic();
      if (!m.falou) avisoMic("N\u00E3o ouvi nada. Toque no microfone e fale de novo");
    }, m.falou ? MIC_PAUSA_MS : Math.max(MIC_PAUSA_MS, 8000)); // antes da primeira palavra, espera um pouco mais
  }

  function ouvir(m) {
    var r;
    try {
      r = new Reconhecimento();
    } catch (e) {
      botaoMic.hidden = true;
      return encerrarMic();
    }
    m.rec = r;
    m.base = campo.value ? campo.value.replace(/\s*$/, " ") : "";
    r.lang = "pt-BR";
    r.interimResults = true;
    r.continuous = true;
    r.maxAlternatives = 1;
    r.onresult = function (ev) {
      if (mic !== m) return;
      var t = juntarFala(ev.results);
      if (!t) return;
      m.falou = true;
      campo.value = (m.base + t).slice(0, 800);
      ajustarAltura();
      campo.scrollTop = campo.scrollHeight;
      vigiarSilencio(m);
    };
    r.onerror = function (ev) {
      if (mic !== m) return;
      if (ev.error === "not-allowed" || ev.error === "service-not-allowed") {
        avisoMic("Permita o microfone no navegador para falar");
        encerrarMic();
      } else if (ev.error === "audio-capture") {
        avisoMic("N\u00E3o encontrei o microfone. Pode digitar?");
        encerrarMic();
      } else if (ev.error === "network") {
        avisoMic("N\u00E3o consegui ouvir agora. Pode digitar?");
        encerrarMic();
      }
      // "no-speech" e "aborted": o onend decide se retoma
    };
    r.onend = function () {
      if (mic !== m) return;
      // o navegador parou sozinho (pausa na fala): retoma, a menos que o sil\u00EAncio j\u00E1 tenha passado do limite
      m.retomadas = (m.retomadas || 0) + 1;
      if (m.retomadas > 40) return encerrarMic();
      setTimeout(function () {
        if (mic === m) ouvir(m);
      }, 150);
    };
    try {
      r.start();
    } catch (e) {
      encerrarMic();
    }
  }

  botaoMic.addEventListener("click", function () {
    if (mic) return encerrarMic(); // segundo toque: para de ouvir
    var m = { falou: false };
    mic = m;
    gravando = true;
    botaoMic.classList.add("gravando");
    botaoMic.setAttribute("aria-label", "Parar de ouvir");
    campo.placeholder = "Pode falar, sem pressa. Toque no microfone para parar.";
    m.maximo = setTimeout(function () {
      if (mic === m) encerrarMic();
    }, MIC_MAX_MS);
    vigiarSilencio(m);
    ouvir(m);
    medir("microfone");
  });

  // trecho do texto principal da p\u00E1gina, para o agente saber o que o visitante est\u00E1 lendo
  var textoPaginaCache = null;
  function textoDaPagina() {
    if (textoPaginaCache !== null) return textoPaginaCache;
    var partes = [];
    var tam = 0;
    try {
      var els = document.querySelectorAll("h1, h2, h3, p, li");
      for (var i = 0; i < els.length && tam < 1500; i++) {
        var el = els[i];
        if (el.closest && el.closest("header, footer, nav, form, select, #quinto-chat, #aviso_privacidade")) continue;
        var t = (el.textContent || "").replace(/\s+/g, " ").trim();
        if (t.length < 25 && !/^H[1-3]$/.test(el.tagName)) continue;
        partes.push(t);
        tam += t.length + 1;
      }
    } catch (e) {}
    textoPaginaCache = partes.join(" ").slice(0, 1500);
    return textoPaginaCache;
  }

  var ocupado = false;
  function enviar(textoPronto) {
    var texto = (textoPronto || campo.value).trim();
    if (!texto || ocupado) return;
    pararMic();
    if ((estado.rodada || 0) >= LIMITE_CONVERSA) return encerrar();
    ocupado = true;
    var voltouHoras = estado.historico.length && estado.ultimaMsg ? (Date.now() - estado.ultimaMsg) / 3600000 : 0;
    estado.ultimaMsg = Date.now();
    estado.rodada = (estado.rodada || 0) + 1;
    campo.value = "";
    ajustarAltura();
    sugestoes.innerHTML = "";
    adicionar({ de: "eu", texto: texto });
    estado.historico.push({ role: "user", content: texto });
    medir("mensagem");
    travar(true);
    var digitando = mostrarDigitando();
    // se a resposta demorar (o chat pode estar raciocinando ou lendo uma p\u00E1gina), avisa o visitante
    var avisosEspera = AVISOS_ESPERA.map(function (a) {
      return setTimeout(function () {
        avisarEspera(digitando, a[1]);
      }, a[0]);
    });

    var controle = window.AbortController ? new AbortController() : null;
    var tempo = setTimeout(function () {
      if (controle) controle.abort();
    }, 45000);

    fetch(cfg.api + "/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mensagens: estado.historico.slice(-MAX_HISTORICO),
        pagina: { url: location.href, titulo: document.title, texto: textoDaPagina() },
        rodada: estado.rodada,
        contato: !!(estado.chamou || estado.contato),
        voltou_horas: Math.round(voltouHoras * 10) / 10,
        fichas: fichasAbertas().map(function (v) {
          return v.acao.tipo;
        }),
      }),
      signal: controle ? controle.signal : undefined,
    })
      .then(function (r) {
        return r.json();
      })
      .then(function (d) {
        var acao = d.acao && d.acao.tipo ? d.acao : null;
        var completo = d.historico || d.texto;
        if (completo && !d.erro) estado.historico.push({ role: "assistant", content: completo });
        if (d.erro) estado.historico.pop(); // permite tentar de novo sem repetir a pergunta
        if (acao && acao.tipo !== "whatsapp") medir("ficha_aberta", { quinto_chat_tipo: acao.tipo });
        if (d.limite) return encerrar();
        var imoveis = d.imoveis || [];
        adicionar({
          de: "bot",
          texto: d.texto || (imoveis.length ? "" : "Desculpe, n\u00E3o consegui responder agora."),
          textoDepois: d.texto_depois || "",
          imoveis: imoveis,
          acao: acao,
        });
      })
      .catch(function () {
        estado.historico.pop();
        adicionar({
          de: "bot",
          texto: "N\u00E3o consegui me conectar agora. Voc\u00EA pode falar direto com o corretor Ant\u00F4nio Quinto pelo WhatsApp, o atendimento \u00E9 24 horas.",
          acao: { tipo: "whatsapp", texto: textoZapPadrao() },
        });
      })
      .then(function () {
        clearTimeout(tempo);
        avisosEspera.forEach(clearTimeout);
        digitando.remove();
        travar(false);
        ocupado = false;
        if (estado.rodada >= LIMITE_CONVERSA) return encerrar();
        if (!painel.hidden) campo.focus();
      });
  }

  // ---------- fim da conversa (15 mensagens): o corretor continua o atendimento ----------
  function resumoDaConversa() {
    var falas = estado.historico
      .filter(function (m) { return m.role === "user"; })
      .map(function (m) { return m.content; })
      .slice(-4)
      .join(" / ");
    return falas.length > 500 ? falas.slice(0, 497) + "..." : falas;
  }

  function encerrar() {
    travar(true);
    campo.placeholder = "Continue com o corretor acima";
    sugestoes.innerHTML = "";
    if (estado.encerrada) return;
    estado.encerrada = true;
    var resumo = resumoDaConversa();
    var idImovel = (location.pathname.match(/\/imovel\/(\d+)\//) || [])[1];
    var mensagem = "Conversei com o assistente do site e quero falar com o corretor." + (resumo ? "\nO que eu procuro: " + resumo : "");
    var acao = idImovel
      ? { tipo: "contato_imovel", id: idImovel, url: location.pathname, codigo: "", mensagem: mensagem.slice(0, 790) }
      : { tipo: "contato_geral", mensagem: mensagem.slice(0, 790) };
    estado.historico.push({ role: "assistant", content: "[Conversa encerrada pelo limite; visitante encaminhado ao corretor.]" });
    adicionar({
      de: "bot",
      texto: "Nossa conversa j\u00E1 est\u00E1 bem completa! Para continuar, o corretor Ant\u00F4nio Quinto atende voc\u00EA pessoalmente. Complete seus dados e toque em Enviar, ou, se preferir, chame no WhatsApp:",
      acao: acao,
    });
    medir("limite_conversa");
  }

  function travar(sim) {
    campo.disabled = sim;
    botaoEnviar.disabled = sim;
    botaoMic.disabled = sim;
    if (sim) pararMic();
  }

  // ---------- desenho das mensagens ----------
  // fichas mostradas e ainda n\u00E3o enviadas
  function fichasAbertas() {
    return estado.vistas.filter(function (v) {
      return v.acao && FICHAS[v.acao.tipo] && v.acao.tipo !== "contato_geral" && !v.acao.feito;
    });
  }
  function chaveFicha(a) {
    return a.tipo + ":" + (a.codigo || a.id || "");
  }

  function adicionar(msg) {
    // uma ficha de cada vez: a nova (com os dados mais recentes) substitui a anterior do mesmo tipo
    if (msg.acao && FICHAS[msg.acao.tipo]) {
      var chave = chaveFicha(msg.acao);
      fichasAbertas().forEach(function (v) {
        if (chaveFicha(v.acao) !== chave) return;
        v.acao.feito = true;
        v.acao.substituida = true;
      });
      var velhas = lista.querySelectorAll('.ficha[data-chave="' + chave.replace(/"/g, "") + '"]');
      for (var k = 0; k < velhas.length; k++) {
        var bloco0 = velhas[k].closest(".msg");
        velhas[k].remove();
        if (bloco0) bloco0.classList.remove("largo");
      }
    }
    estado.vistas.push(msg);
    if (estado.vistas.length > 60) estado.vistas = estado.vistas.slice(-60);
    if (estado.historico.length > 40) estado.historico = estado.historico.slice(-40);
    salvar();
    atualizarBotaoNova();
    var bloco = desenhar(msg);
    // resposta longa (cart\u00F5es, ficha): mostra o come\u00E7o, n\u00E3o o fim
    if (msg.de === "bot" && bloco.offsetHeight > lista.clientHeight * 0.7) lista.scrollTop = bloco.offsetTop - 12;
    else rolar();
  }

  function desenhar(msg) {
    var bloco = document.createElement("div");
    bloco.className = "msg " + (msg.de === "eu" ? "eu" : "bot");
    if (msg.texto) bloco.appendChild(balaoDe(msg.texto));

    (msg.imoveis || []).forEach(function (i) {
      bloco.appendChild(cartao(i));
    });
    if (msg.textoDepois) bloco.appendChild(balaoDe(msg.textoDepois));

    var a = msg.acao;
    if (a && a.tipo === "whatsapp") {
      bloco.appendChild(botaoZap(a.texto || "", msg.zapRotulo, msg.zapSecundario));
    } else if (a && FICHAS[a.tipo] && !a.feito) {
      bloco.classList.add("largo");
      bloco.appendChild(montarFicha(msg));
    }
    lista.appendChild(bloco);
    return bloco;
  }

  function balaoDe(texto) {
    var balao = document.createElement("div");
    balao.className = "balao";
    balao.innerHTML = formatar(texto);
    return balao;
  }

  function cartao(i) {
    var el = document.createElement("a");
    el.className = "imovel";
    el.href = i.url;
    el.target = "_blank";
    el.rel = "noopener";
    var detalhes = [i.bairro, i.quartos ? i.quartos + (i.quartos > 1 ? " quartos" : " quarto") : "", i.area ? Math.round(i.area) + " m\u00B2" : "", i.vagas ? i.vagas + (i.vagas > 1 ? " vagas" : " vaga") : ""]
      .filter(Boolean)
      .join(" \u00B7 ");
    el.innerHTML =
      (i.foto ? '<img src="' + esc(i.foto) + '" alt="" loading="lazy">' : '<div class="sem-foto">' + icone("casa") + "</div>") +
      '<div class="info"><span class="codigo">#' + esc(i.codigo) + "</span>" +
      '<strong class="titulo">' + esc(String(i.titulo || "").replace(/\s*[|\u2013\u2014-]\s*Quinto(\s+Im[\u00F3o]veis)?\s*$/i, "")) + "</strong>" +
      '<span class="detalhes">' + esc(detalhes) + "</span>" +
      (i.saiu ? '<span class="preco saiu">Saiu do site</span>' : '<span class="preco">' + (i.preco ? reais(i.preco) : "Consulte") + "</span>") + "</div>";
    el.addEventListener("click", function () {
      medir("imovel", { quinto_chat_codigo: i.codigo });
    });
    return el;
  }

  var AVISOS_ESPERA = [
    [3000, "Procurando as melhores op\u00E7\u00F5es para voc\u00EA\u2026"],
    [10000, "Analisando os detalhes, s\u00F3 mais um instante\u2026"],
    [25000, "Ainda verificando, j\u00E1 te respondo\u2026"],
  ];

  function avisarEspera(el, texto) {
    if (!el || !el.parentNode) return;
    var a = el.querySelector(".espera");
    if (!a) {
      a = document.createElement("div");
      a.className = "espera";
      a.setAttribute("aria-live", "polite");
      el.appendChild(a);
    }
    a.textContent = texto;
    rolar();
  }

  function mostrarDigitando() {
    var d = document.createElement("div");
    d.className = "msg bot";
    d.innerHTML = '<div class="balao digitando" aria-label="Digitando"><i></i><i></i><i></i></div>';
    lista.appendChild(d);
    rolar();
    return d;
  }

  function mostrarSugestoes(dadas, forcar) {
    if (estado.historico.length && !dadas) return;
    // com uma ficha (ou nome e telefone do WhatsApp) aberta na conversa, as sugest\u00F5es atrapalham
    // (a n\u00E3o ser que venham de um bal\u00E3o que a pessoa acabou de clicar)
    if (!forcar && lista.querySelector(".ficha")) {
      sugestoes.innerHTML = "";
      return;
    }
    var opcoes = dadas ? dadas : naPaginaDeImovel
      ? ["Qual o valor do condom\u00EDnio?", "Quero agendar uma visita", "Tem op\u00E7\u00F5es parecidas?", "Quero vender meu im\u00F3vel"]
      : ["Apartamento em Icara\u00ED", "N\u00E3o achei o im\u00F3vel que procuro", "Quero vender meu im\u00F3vel", "Falar com o corretor"];
    sugestoes.innerHTML = "";
    opcoes.forEach(function (t) {
      var b = document.createElement("button");
      b.type = "button";
      b.textContent = t;
      b.addEventListener("click", function () {
        enviar(t);
      });
      sugestoes.appendChild(b);
    });
  }

  // ======================================================================
  // Bal\u00F5es que convidam para a conversa (acompanham o visitante em todas as p\u00E1ginas)
  //   im\u00F3vel: ao chegar na descri\u00E7\u00E3o OU ap\u00F3s o tempo (o que vier primeiro)
  //   a partir do 3\u00BA im\u00F3vel visto: oferece a busca personalizada (uma vez)
  //   lista de im\u00F3veis: "n\u00E3o achou? o Ant\u00F4nio busca no mercado"
  //   not\u00EDcia/artigo: cita im\u00F3veis da rua ou do bairro de que o texto fala (pelo cat\u00E1logo)
  //   sa\u00EDda (s\u00F3 computador): quando o mouse vai fechar a aba
  //   demais p\u00E1ginas: convite geral
  // Regras: aparece em toda p\u00E1gina nova, fica at\u00E9 a pessoa clicar ou fechar; fechou no X,
  // some nesta p\u00E1gina e volta na pr\u00F3xima (ou depois de alguns minutos nesta). Nunca abre o
  // painel sozinho, nunca junto com o aviso de cookies, e para de vez depois que a pessoa
  // falou com o Ant\u00F4nio (formul\u00E1rio enviado ou WhatsApp).
  // ======================================================================
  var TEMPO_BALAO = cfg.balaoSegundos * 1000;
  var VOLTA_MS = cfg.voltaMinutos * 60000;
  var MAX_POR_PAGINA = 4;
  var balaoAtual = null;
  var baloesNestaPagina = 0;
  var carregouEm = Date.now();
  var contextoArtigo = null; // preenchido pelo cat\u00E1logo nas p\u00E1ginas de not\u00EDcia
  var paginaBalao = ""; // o bal\u00E3o "desta p\u00E1gina" (\u00E9 o que volta depois do X)
  var abriuNestaPagina = false;

  function tipoDaPagina() {
    var p = location.pathname.replace(/\/+$/, "") || "/";
    if (/\/imovel\/\d+\//.test(location.pathname)) return "imovel";
    if (/^\/(seu-imovel|venda-seu-imovel|anuncie)$/i.test(p)) return "venda";
    if (/^\/(financiamento|calculadora-financiamento|correspondente)$/i.test(p)) return "financiamento";
    if (/^\/(contato|fale-conosco)$/i.test(p)) return "contato";
    if (/^\/(sobre|corretor|quem-somos)$/i.test(p)) return "corretor";
    if (/^\/bairros?\//i.test(p)) return "bairro";
    if (/^\/(noticias|blog)$/i.test(p)) return "blog";
    if (/noticia|blog|artigo/i.test(p) || document.querySelector('[class*="noticias__"]')) return "artigo";
    if (p === "/" || /^\/(index|home)/i.test(p)) return "geral";
    // busca e listas: /imovel/?cidade=..., /buscar, /cat/...
    if (/^\/(imovel|imoveis|cat|buscar|busca|venda)(\/|$)/i.test(p)) return "lista";
    var links = {};
    var as = document.querySelectorAll('a[href*="/imovel/"]');
    for (var i = 0; i < as.length; i++) {
      var m = (as[i].getAttribute("href") || "").match(/\/imovel\/(\d+)\//);
      if (m) links[m[1]] = 1;
    }
    return Object.keys(links).length >= 3 ? "lista" : "geral";
  }

  // "Ol\u00E1! Sou o assistente..." s\u00F3 quando a conversa ainda n\u00E3o come\u00E7ou
  function jaApresentou() {
    return (
      estado.historico.length > 0 ||
      estado.vistas.some(function (v) {
        return v.doBalao;
      })
    );
  }
  function saudacao() {
    return jaApresentou() ? "" : "Ol\u00E1! Sou o assistente virtual da Quinto Im\u00F3veis. ";
  }

  function montarBalao(id) {
    var ola = saudacao();
    if (id === "imovel") {
      return {
        id: id,
        texto: "Gostou deste im\u00F3vel? Tiro suas d\u00FAvidas e agendo sua visita.",
        chat: ola + "Por onde prefere come\u00E7ar?",
        sugestoes: ["Quero conhecer o im\u00F3vel", "Tenho uma pergunta", "Ver op\u00E7\u00F5es semelhantes"],
      };
    }
    if (id === "tres_imoveis" || id === "lista") {
      return {
        id: id,
        texto:
          id === "lista"
            ? "N\u00E3o achou o que procura? O corretor Ant\u00F4nio Quinto busca no mercado para voc\u00EA."
            : "Ainda n\u00E3o achou o ideal? Me diga o que procura que o corretor Ant\u00F4nio Quinto busca no mercado para voc\u00EA.",
        chat: ola + "Me conte o que voc\u00EA procura (tipo, bairro, quartos, valor) e o corretor Ant\u00F4nio Quinto busca no mercado para voc\u00EA, inclusive im\u00F3veis que ainda n\u00E3o est\u00E3o anunciados.",
        sugestoes: ["N\u00E3o achei o im\u00F3vel que procuro", "Quero ver outras op\u00E7\u00F5es", "Falar com o corretor"],
      };
    }
    if (id === "venda") {
      return {
        id: id,
        texto: "Pensando em vender seu im\u00F3vel? O corretor Ant\u00F4nio Quinto cuida de tudo para voc\u00EA.",
        chat: ola + "Conte um pouco sobre o seu im\u00F3vel e o corretor Ant\u00F4nio Quinto entra em contato para conversar sobre a avalia\u00E7\u00E3o e a venda. Por onde prefere come\u00E7ar?",
        sugestoes: ["Quero vender meu im\u00F3vel", "Aceito permuta", "Falar com o corretor"],
      };
    }
    if (id === "financiamento") {
      return {
        id: id,
        texto: "D\u00FAvidas sobre financiamento? O corretor Ant\u00F4nio Quinto tem parceria com correspondentes banc\u00E1rios credenciados.",
        chat: ola + "Posso explicar como funciona o financiamento e levar voc\u00EA ao corretor Ant\u00F4nio Quinto, que tem parceria com correspondentes banc\u00E1rios credenciados. Por onde prefere come\u00E7ar?",
        sugestoes: ["Como funciona o financiamento?", "Quais documentos preciso?", "Falar com o corretor"],
      };
    }
    if (id === "contato") {
      return {
        id: id,
        texto: "Prefere falar agora? Respondo na hora e levo seu contato ao corretor Ant\u00F4nio Quinto.",
        chat: ola + "Me conte o que voc\u00EA procura, ou se quer vender seu im\u00F3vel, que eu j\u00E1 levo ao corretor Ant\u00F4nio Quinto. Por onde prefere come\u00E7ar?",
        sugestoes: ["Procuro um im\u00F3vel", "Quero vender meu im\u00F3vel", "Falar com o corretor"],
      };
    }
    if (id === "corretor") {
      return {
        id: id,
        texto: "Quer conhecer o trabalho do corretor Ant\u00F4nio Quinto? Posso te ajudar a encontrar seu im\u00F3vel.",
        chat: ola + "Posso te ajudar a encontrar seu im\u00F3vel, ou a vender o seu, com o atendimento direto do corretor Ant\u00F4nio Quinto. Por onde prefere come\u00E7ar?",
        sugestoes: ["Procuro um im\u00F3vel", "Quero vender meu im\u00F3vel", "Falar com o corretor"],
      };
    }
    if (id === "blog") {
      return {
        id: id,
        texto: "Gostou do nosso blog? Posso te ajudar a encontrar um im\u00F3vel.",
        chat: ola + "Posso te ajudar a encontrar um im\u00F3vel pronto \u00E0 venda, ou a vender o seu. Como posso ajudar?",
        sugestoes: ["Procuro um im\u00F3vel", "N\u00E3o achei o im\u00F3vel que procuro", "Quero vender meu im\u00F3vel", "Falar com o corretor"],
      };
    }
    if (id === "artigo" || id === "bairro") {
      var c = contextoArtigo || {};
      if (c.rua) {
        var umR = c.qtd === 1;
        var frase = "Temos " + c.qtd + (umR ? " im\u00F3vel" : " im\u00F3veis") + " \u00E0 venda na " + c.rua + (c.bairro ? ", em " + c.bairro : "") + ". Quer ver?";
        return {
          id: "artigo_rua",
          texto: frase,
          chat: ola + frase.replace(" Quer ver?", " Quer que eu mostre" + (umR ? " o im\u00F3vel" : " as op\u00E7\u00F5es") + "?"),
          sugestoes: ["Mostrar os im\u00F3veis da " + c.rua].concat(c.bairro ? ["Im\u00F3veis em " + c.bairro] : [], ["Falar com o corretor"]),
        };
      }
      if (c.bairro) {
        var umB = c.qtd === 1;
        return {
          id: "artigo_bairro",
          texto: "Est\u00E1 pesquisando sobre " + c.bairro + "? Temos " + c.qtd + (umB ? " im\u00F3vel" : " im\u00F3veis") + " \u00E0 venda no bairro. Quer ver?",
          chat: ola + "Temos " + c.qtd + (umB ? " im\u00F3vel" : " im\u00F3veis") + " \u00E0 venda em " + c.bairro + ". Quer que eu mostre? Se preferir, me diga o que procura.",
          sugestoes: ["Im\u00F3veis em " + c.bairro, "N\u00E3o achei o im\u00F3vel que procuro", "Falar com o corretor"],
        };
      }
      if (id === "bairro") return montarBalao("lista");
      return {
        id: "artigo",
        texto: "Gostou do artigo? Posso te ajudar a encontrar um im\u00F3vel pronto.",
        chat: ola + "Posso te ajudar a encontrar um im\u00F3vel pronto \u00E0 venda, ou a vender o seu. Como posso ajudar?",
        sugestoes: ["Apartamento em Icara\u00ED", "N\u00E3o achei o im\u00F3vel que procuro", "Quero vender meu im\u00F3vel", "Falar com o corretor"],
      };
    }
    if (id === "saida") {
      return {
        id: id,
        texto: "Antes de ir: quer que eu te avise de im\u00F3veis parecidos?",
        chat: ola + "Antes de voc\u00EA ir: o corretor Ant\u00F4nio Quinto pode te avisar quando aparecer um im\u00F3vel parecido com o que voc\u00EA procura. \u00C9 s\u00F3 me dizer o que procura.",
        sugestoes: ["Quero ser avisado de im\u00F3veis parecidos", "N\u00E3o achei o im\u00F3vel que procuro", "Falar com o corretor"],
      };
    }
    return {
      id: "geral",
      texto: "Procurando um im\u00F3vel? Posso ajudar.",
      chat: ola + "Posso te ajudar a encontrar um im\u00F3vel pronto \u00E0 venda, ou a vender o seu. Como posso ajudar?",
      sugestoes: ["Apartamento em Icara\u00ED", "N\u00E3o achei o im\u00F3vel que procuro", "Quero vender meu im\u00F3vel", "Falar com o corretor"],
    };
  }

  function fechadoAqui() {
    return estado.fechouPagina === location.pathname && Date.now() - (estado.fechouEm || 0) < VOLTA_MS;
  }

  function podeMostrarBalao() {
    return (
      !estado.chamou && !fechadoAqui() && !abriuNestaPagina &&
      baloesNestaPagina < MAX_POR_PAGINA && dica.hidden && painel.hidden && guia.hidden
    );
  }

  // o aviso de cookies s\u00F3 conta se estiver de fato vis\u00EDvel na tela (n\u00E3o escondido fora dela ou transparente)
  function avisoCookies() {
    var a = document.getElementById("aviso_privacidade");
    if (!a) return null;
    var st = getComputedStyle(a);
    if (st.display === "none" || st.visibility === "hidden" || Number(st.opacity) < 0.1) return null;
    var r = a.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return null;
    var vh = window.innerHeight, vw = window.innerWidth;
    return r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw ? r : null;
  }
  function cookiesNaTela() {
    return !!avisoCookies();
  }

  // com o aviso de cookies ainda na tela, o bal\u00E3o sobe para ficar acima dele (n\u00E3o fica coberto)
  var vigiaAviso = null;
  function posicionarBalao() {
    var r = avisoCookies();
    if (r && r.top > window.innerHeight * 0.4) {
      dica.style.bottom = Math.round(window.innerHeight - r.top + 12) + "px";
      if (!vigiaAviso) {
        vigiaAviso = setInterval(function () {
          if (dica.hidden || !cookiesNaTela()) {
            dica.style.bottom = "";
            clearInterval(vigiaAviso);
            vigiaAviso = null;
          }
        }, 1000);
      }
    } else {
      dica.style.bottom = "";
    }
  }

  // aviso de cookies na tela: o bal\u00E3o aparece acima dele (se data-cookies-espera-segundos estiver
  // definido, espera esse tempo pelo aviso sumir antes de aparecer)
  function mostrarBalao(id, espera, desde) {
    if (!podeMostrarBalao()) return;
    desde = desde || Date.now();
    if (cookiesNaTela() && cfg.cookiesEspera > 0) {
      if (!espera) return;
      if (Date.now() - desde < cfg.cookiesEspera * 1000) {
        setTimeout(function () { mostrarBalao(id, true, desde); }, 1000);
        return;
      }
    }
    balaoAtual = montarBalao(id);
    balaoAtual.base = id;
    baloesNestaPagina++;
    estado.baloes = (estado.baloes || 0) + 1;
    salvar();
    dica.querySelector(".dica-texto").textContent = balaoAtual.texto;
    dica.hidden = false;
    posicionarBalao();
    medir("balao_exibido", { quinto_chat_balao: balaoAtual.id });
    // fica na tela at\u00E9 a pessoa clicar ou fechar no X
  }

  function abrirPeloBalao() {
    var b = balaoAtual;
    balaoAtual = null;
    dica.hidden = true;
    if (!b) return abrir();
    medir("balao_clicado", { quinto_chat_balao: b.id });
    // sem conversa ainda: a mensagem do bal\u00E3o vira a sauda\u00E7\u00E3o
    if (!jaApresentou()) {
      estado.vistas = [];
      lista.innerHTML = "";
    }
    abrir();
    adicionar({ de: "bot", texto: b.chat, doBalao: true });
    mostrarSugestoes(b.sugestoes, true);
  }

  // ---------- not\u00EDcias: de que rua ou bairro o texto fala, e quantos im\u00F3veis temos l\u00E1 ----------
  function semAcento(t) {
    return String(t || "").normalize("NFD").replace(/[\u0300-\u036F]/g, "").toLowerCase();
  }
  function textoDoArtigo() {
    var partes = [document.title || ""];
    var h1 = document.querySelector("h1");
    if (h1) partes.push(h1.textContent);
    var ps = document.querySelectorAll("p, li, h2, h3");
    for (var i = 0; i < ps.length; i++) {
      var el = ps[i];
      if (el.closest && el.closest("header, footer, nav, form, #quinto-chat")) continue;
      partes.push(el.textContent);
    }
    return " " + semAcento(partes.join(" \n ")).replace(/[^a-z0-9]+/g, " ") + " ";
  }
  function contar(texto, nome) {
    var n = " " + semAcento(nome).replace(/[^a-z0-9]+/g, " ").trim() + " ";
    if (n.trim().length < 4) return 0;
    return texto.split(n).length - 1;
  }
  function nomeDaRua(endereco) {
    // "Rua Ot\u00E1vio Carneiro, 123" -> "Rua Ot\u00E1vio Carneiro"; o nome sem o "Rua" \u00E9 o que se procura no texto
    var e = String(endereco || "").split(/[,\-\u2013]/)[0].trim();
    var m = e.match(/^(rua|avenida|av\.?|estrada|travessa|alameda|pra\u00E7a|praca|largo|via)\s+(.+)$/i);
    return m ? { completo: e.replace(/^av\.?\s/i, "Avenida "), nome: m[2] } : null;
  }
  function analisarArtigo(imoveis) {
    var texto = textoDoArtigo();
    var ruas = {};
    var bairros = {};
    imoveis.forEach(function (im) {
      var r = nomeDaRua(im.endereco);
      if (r && r.nome.length >= 6) {
        var k = semAcento(r.nome);
        if (!ruas[k]) ruas[k] = { rua: r.completo, nome: r.nome, qtd: 0, bairros: {} };
        ruas[k].qtd++;
        if (im.bairro) ruas[k].bairros[im.bairro] = (ruas[k].bairros[im.bairro] || 0) + 1;
      }
      if (im.bairro) bairros[im.bairro] = (bairros[im.bairro] || 0) + 1;
    });
    var melhorRua = null;
    Object.keys(ruas).forEach(function (k) {
      var r = ruas[k];
      r.citacoes = contar(texto, r.nome);
      if (r.citacoes && (!melhorRua || r.citacoes > melhorRua.citacoes || (r.citacoes === melhorRua.citacoes && r.qtd > melhorRua.qtd))) melhorRua = r;
    });
    if (melhorRua) {
      var bs = Object.keys(melhorRua.bairros).sort(function (a, b) { return melhorRua.bairros[b] - melhorRua.bairros[a]; });
      return { rua: melhorRua.rua, bairro: bs[0] || "", qtd: melhorRua.qtd };
    }
    // bairro mais citado; "Jardim Icara\u00ED" n\u00E3o conta tamb\u00E9m como "Icara\u00ED"
    var nomes = Object.keys(bairros).sort(function (a, b) { return b.length - a.length; });
    var melhor = null;
    nomes.forEach(function (b) {
      var n = contar(texto, b);
      if (n) {
        texto = texto.split(" " + semAcento(b).replace(/[^a-z0-9]+/g, " ").trim() + " ").join(" ");
        if (!melhor || n > melhor.n) melhor = { bairro: b, qtd: bairros[b], n: n };
      }
    });
    return melhor ? { bairro: melhor.bairro, qtd: melhor.qtd } : null;
  }
  // p\u00E1gina de bairro: o bairro que est\u00E1 no t\u00EDtulo (ou no H1) e quantos im\u00F3veis temos l\u00E1
  function bairroDaPagina(imoveis) {
    var h1 = document.querySelector("h1");
    var alvo = " " + semAcento((document.title || "") + " " + (h1 ? h1.textContent : "")).replace(/[^a-z0-9]+/g, " ") + " ";
    var bairros = {};
    imoveis.forEach(function (im) {
      if (im.bairro) bairros[im.bairro] = (bairros[im.bairro] || 0) + 1;
    });
    var nomes = Object.keys(bairros).sort(function (a, b) { return b.length - a.length; });
    for (var i = 0; i < nomes.length; i++) if (contar(alvo, nomes[i])) return { bairro: nomes[i], qtd: bairros[nomes[i]] };
    var r = analisarArtigo(imoveis);
    return r && !r.rua ? r : null;
  }

  // busca o cat\u00E1logo (uma vez) e chama pronto(imoveis); se demorar mais de 4 s, chama com []
  function carregarCatalogo(pronto) {
    var feito = false;
    function fim(lista) {
      if (feito) return;
      feito = true;
      pronto(lista || []);
    }
    setTimeout(fim, 4000);
    try {
      fetch(cfg.catalogo)
        .then(function (r) { return r.json(); })
        .then(function (d) { fim((d && d.imoveis) || []); })
        .catch(function () { fim([]); });
    } catch (e) {
      fim([]);
    }
  }

  function prepararBaloes() {
    var idImovel = (location.pathname.match(/\/imovel\/(\d+)\//) || [])[1];
    if (idImovel) {
      estado.imoveisVistos = estado.imoveisVistos || [];
      if (estado.imoveisVistos.indexOf(idImovel) < 0) estado.imoveisVistos.push(idImovel);
      if (estado.imoveisVistos.length > 50) estado.imoveisVistos = estado.imoveisVistos.slice(-50);
      salvar();
    }
    if (estado.chamou) return;

    var tipo = tipoDaPagina();
    var idPagina = tipo;
    paginaBalao = tipo;
    // a partir do 3\u00BA im\u00F3vel, o convite \u00E9 para a busca personalizada (uma vez por visita)
    if (tipo === "imovel" && estado.imoveisVistos.length >= 3 && !estado.ofereceuBusca) idPagina = "tres_imoveis";

    var disparou = false;
    function disparar() {
      if (disparou) return;
      disparou = true;
      if (idPagina === "tres_imoveis") {
        estado.ofereceuBusca = true;
        salvar();
      }
      mostrarBalao(idPagina, true);
    }
    // se a pessoa fechou no X nesta p\u00E1gina h\u00E1 pouco (recarregou), espera dar o tempo de volta
    var espera = TEMPO_BALAO;
    if (fechadoAqui()) espera = Math.max(TEMPO_BALAO, VOLTA_MS - (Date.now() - estado.fechouEm) + 500);

    if (tipo === "artigo" || tipo === "bairro") {
      carregarCatalogo(function (imoveis) {
        contextoArtigo = tipo === "bairro" ? bairroDaPagina(imoveis) : analisarArtigo(imoveis);
        setTimeout(disparar, Math.max(0, espera - (Date.now() - carregouEm)));
      });
    } else {
      setTimeout(disparar, espera);
    }

    // im\u00F3vel: aparece antes se a pessoa chegar na descri\u00E7\u00E3o
    var desc = idImovel && !fechadoAqui() && (document.getElementById("desc_descricao") || acharDescricao());
    if (desc && window.IntersectionObserver) {
      var obs = new IntersectionObserver(function (itens) {
        if (itens.some(function (x) { return x.isIntersecting; })) {
          obs.disconnect();
          disparar();
        }
      }, { rootMargin: "0px 0px -35% 0px" });
      obs.observe(desc);
    }

    // sa\u00EDda: s\u00F3 em computador com mouse (troca o bal\u00E3o que estiver na tela)
    var temMouse = window.matchMedia && window.matchMedia("(hover: hover) and (pointer: fine)").matches;
    if (temMouse && window.innerWidth > 640) {
      var saiu = false;
      document.addEventListener("mouseout", function (e) {
        if (e.relatedTarget || e.clientY > 0 || saiu) return;
        if (Date.now() - carregouEm < 5000) return;
        if (estado.chamou || fechadoAqui() || !painel.hidden) return;
        saiu = true;
        dica.hidden = true;
        balaoAtual = null;
        mostrarBalao("saida", false);
      });
    }
  }

  function acharDescricao() {
    var hs = document.querySelectorAll("h2,h3");
    for (var i = 0; i < hs.length; i++) if (/descri[\u00E7c][\u00E3a]o/i.test(hs[i].textContent)) return hs[i];
    return null;
  }

  // quem j\u00E1 falou com o Ant\u00F4nio (formul\u00E1rio, WhatsApp) n\u00E3o recebe mais convites
  function vigiarContatos() {
    document.addEventListener("submit", function (e) {
      var f = e.target;
      if (f && /^(frmcon1|frmemi|frmContato|frmAPPWhats)$/.test(f.getAttribute("name") || f.id || "")) {
        estado.chamou = true;
        salvar();
        dica.hidden = true;
      }
    }, true);
    document.addEventListener("click", function (e) {
      var a = e.target.closest && e.target.closest("a[href*='wa.me'],a[href*='api.whatsapp'],a[href*='web.whatsapp']");
      if (a && a.getAttribute("href").indexOf(cfg.whatsapp) >= 0) {
        estado.chamou = true;
        salvar();
        dica.hidden = true;
      }
    }, true);
  }

  // ======================================================================
  // WhatsApp: registra no WhatsApp Lead nativo (CRM) e abre a conversa
  // ======================================================================
  // Se j\u00E1 sabemos nome e telefone: s\u00F3 o bot\u00E3o. Se n\u00E3o: nome e telefone direto, com o bot\u00E3o logo abaixo.
  function botaoZap(texto, rotulo, secundario) {
    var caixa = document.createElement("div");
    caixa.className = "zap-caixa";
    var c = estado.contato;
    if (c && c.nome && c.telefone) caixa.appendChild(soBotaoZap(texto, rotulo, secundario));
    else
      caixa.appendChild(
        miniZap(texto, function (f) {
          caixa.replaceChild(soBotaoZap(texto, rotulo, secundario), f);
        })
      );
    return caixa;
  }

  function soBotaoZap(texto, rotulo, secundario) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = "zap" + (secundario ? " secundario" : "");
    b.innerHTML = icone("whatsapp") + "<span>" + esc(rotulo || "Enviar mensagem pelo WhatsApp") + "</span>";
    b.addEventListener("click", function () {
      abrirWhatsApp(texto, estado.contato || {});
    });
    return b;
  }

  function miniZap(texto, depois) {
    var f = document.createElement("form");
    f.className = "ficha mini";
    f.noValidate = true;
    var n = "qz" + ++seq + "-";
    var c = estado.contato || {};
    f.innerHTML =
      '<p class="ficha-sub">Informe seu nome e telefone para o corretor Ant\u00F4nio Quinto saber com quem est\u00E1 falando:</p>' +
      campoTexto(n, "nome", "Nome", "text", c.nome || "", 'autocomplete="name" maxlength="60"', true) +
      campoTexto(n, "telefone", "Telefone / WhatsApp", "tel", c.telefone || "", 'autocomplete="tel-national" inputmode="tel" placeholder="(21) 99999-9999" maxlength="16"', true) +
      '<p class="erro-geral" role="alert"></p>' +
      '<button type="submit" class="zap">' + icone("whatsapp") + "<span>Enviar mensagem pelo WhatsApp</span></button>" +
      '<p class="ajuda">O WhatsApp abre com a mensagem pronta. \u00C9 s\u00F3 tocar em enviar.</p>';
    ligarMascara(f);
    f.addEventListener("submit", function (e) {
      e.preventDefault();
      var dados = { nome: valor(f, "nome"), telefone: valor(f, "telefone") };
      var erros = {};
      if (dados.nome.length < 2) erros.nome = "Informe seu nome.";
      if (digitos(dados.telefone).length < 10) erros.telefone = "Informe o telefone com DDD.";
      if (mostrarErros(f, erros)) return;
      estado.contato = Object.assign({}, estado.contato || {}, dados);
      salvar();
      abrirWhatsApp(texto, dados);
      if (depois) depois(f);
      else f.remove();
    });
    return f;
  }

  // Celular e tablet: wa.me abre o aplicativo. Computador: abre direto o WhatsApp Web.
  function ehComputador() {
    var ua = navigator.userAgent || "";
    if (/Android|iPhone|iPad|iPod|Mobile|Windows Phone|IEMobile|Opera Mini/i.test(ua)) return false;
    if (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) return false; // iPad que se apresenta como Mac
    return true;
  }
  function linkWhatsApp(msg) {
    var t = encodeURIComponent(msg);
    return ehComputador()
      ? "https://web.whatsapp.com/send?phone=" + cfg.whatsapp + "&text=" + t
      : "https://wa.me/" + cfg.whatsapp + "?text=" + t;
  }

  function linkAbsoluto(u) {
    return /^https?:\/\//.test(u) ? u : location.origin + u;
  }
  function textoZapPadrao() {
    return naPaginaDeImovel
      ? "Ol\u00E1, Ant\u00F4nio! Vim pelo site e tenho interesse neste im\u00F3vel:\n" + location.origin + location.pathname
      : "Ol\u00E1, Ant\u00F4nio! Vim pelo site e gostaria de atendimento.";
  }

  function abrirWhatsApp(texto, contato) {
    var primeiro = String(contato.nome || "").split(" ")[0];
    var base = texto || textoZapPadrao();
    var msg = primeiro ? base.replace(/^(Ol\u00E1, Ant\u00F4nio!)/, "$1 Aqui \u00E9 " + primeiro + ".") : base;
    if (msg === base && primeiro) msg = "Aqui \u00E9 " + primeiro + ". " + base;
    // window.open precisa acontecer no pr\u00F3prio clique (sen\u00E3o o navegador bloqueia)
    window.open(linkWhatsApp(msg), "_blank");
    var registrado = registrarWhatsLead(contato.nome, contato.telefone);
    medir("whatsapp", { quinto_chat_lead: registrado ? "sim" : "nao" });
  }

  // Envia o formul\u00E1rio nativo WhatsApp Lead em segundo plano: o ImobiBrasil grava nome e telefone no CRM.
  function registrarWhatsLead(nome, telefone) {
    var f = document.getElementById("frmAPPWhats");
    if (!f) return false;
    try {
      var pares = [];
      var campos = f.querySelectorAll("input[name]");
      for (var i = 0; i < campos.length; i++) {
        var c = campos[i];
        if (c.type === "image" || c.type === "submit") continue;
        var v = c.value;
        if (c.name === "nome") v = nome;
        if (c.name === "telefone") v = mascaraTelefone(telefone);
        pares.push(codificar(c.name) + "=" + codificar(v));
      }
      fetch(f.getAttribute("action") || "/contato/?acao=whats", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: pares.join("&"),
        credentials: "same-origin",
        keepalive: true,
        redirect: "manual",
      }).catch(function () {});
      return true;
    } catch (e) {
      return false;
    }
  }

  // Sinais que n\u00E3o existem em ISO-8859-1 (aspas curvas, travess\u00E3o, retic\u00EAncias, emoji) chegariam ao CRM
  // como c\u00F3digos (&#8230;): troca pelos equivalentes simples antes de enviar.
  function paraLatin1(s) {
    return String(s == null ? "" : s)
      .replace(/[\u201C\u201D\u201E\u00AB\u00BB]/g, '"')
      .replace(/[\u2018\u2019\u201A\u00B4]/g, "'")
      .replace(/[\u2010-\u2015\u2212]/g, "-")
      .replace(/\u2026/g, "...")
      .replace(/[\u2022\u25CF\u25AA\u2023]/g, "-")
      .replace(/[\u00A0\u2007\u202F]/g, " ")
      .replace(/[\u200B-\u200D\uFE0E\uFE0F]/g, "")
      .replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, "")
      .replace(/[^\n\r\t\x20-\xFF]/g, "")
      .replace(/ {2,}/g, " ");
  }

  // O site do ImobiBrasil \u00E9 ISO-8859-1: codifica como o pr\u00F3prio navegador codificaria o formul\u00E1rio.
  function codificar(s) {
    s = paraLatin1(s);
    var latin = /iso-8859-1|windows-1252|latin/i.test(document.characterSet || "");
    if (!latin) return encodeURIComponent(s).replace(/%20/g, "+");
    var out = "";
    for (var i = 0; i < s.length; i++) {
      var ch = s.charAt(i);
      var cod = s.charCodeAt(i);
      if (/[A-Za-z0-9*\-._]/.test(ch)) out += ch;
      else if (ch === " ") out += "+";
      else if (cod < 256) out += "%" + (cod < 16 ? "0" : "") + cod.toString(16).toUpperCase();
      else out += encodeURIComponent("&#" + cod + ";");
    }
    return out;
  }

  // ======================================================================
  // Fichas (busca, venda, interesse num im\u00F3vel)
  // ======================================================================
  var TIPOS = ["Apartamento", "Casa", "Casa em condom\u00EDnio", "Cobertura", "Sala comercial", "Outro"];
  // Mesmas chaves do Worker (fichas.js). Para mudar as faixas, mude nos dois lugares.
  var FAIXAS = [
    ["ate300", "At\u00E9 R$ 300 mil", 300000],
    ["300a500", "R$ 300 mil a R$ 500 mil", 500000],
    ["500a800", "R$ 500 mil a R$ 800 mil", 800000],
    ["800a1200", "R$ 800 mil a R$ 1,2 milh\u00E3o", 1200000],
    ["1200a2000", "R$ 1,2 milh\u00E3o a R$ 2 milh\u00F5es", 2000000],
    ["acima2000", "Acima de R$ 2 milh\u00F5es", Infinity],
    ["nao_sei", "Ainda n\u00E3o sei / simular financiamento", null],
  ];
  function faixaDe(v) {
    var n = typeof v === "number" ? v : valorEmReais(v);
    if (!n) return "";
    for (var i = 0; i < FAIXAS.length; i++) if (FAIXAS[i][2] !== null && n <= FAIXAS[i][2]) return FAIXAS[i][0];
    return "";
  }
  function rotuloFaixa(chave) {
    for (var i = 0; i < FAIXAS.length; i++) if (FAIXAS[i][0] === chave) return FAIXAS[i][1];
    return "";
  }
  var seq = 0;

  var FICHAS = {
    ficha_busca: {
      titulo: "Busca personalizada",
      sub: "O corretor Ant\u00F4nio Quinto procura esse im\u00F3vel no mercado, inclusive entre os que ainda n\u00E3o est\u00E3o anunciados, e retorna para voc\u00EA.",
      legenda: "O im\u00F3vel que voc\u00EA procura",
      campos: [
        ["tipo", "Tipo", "lista", TIPOS, "Qualquer tipo"],
        ["bairros", "Bairros", "texto", 'placeholder="Ex.: Icara\u00ED, Santa Rosa" maxlength="200"'],
        ["quartos_min", "Quartos", "lista", [["1", "1 ou mais"], ["2", "2 ou mais"], ["3", "3 ou mais"], ["4", "4 ou mais"]], "Indiferente", "meia"],
        ["vagas_min", "Vagas", "lista", [["1", "1 ou mais"], ["2", "2 ou mais"], ["3", "3 ou mais"]], "Indiferente", "meia"],
        ["faixa", "Quanto voc\u00EA pretende investir?", "faixa"],
        ["area_min", "\u00C1rea m\u00EDnima (m\u00B2)", "texto", 'inputmode="numeric" placeholder="Opcional"'],
        ["suite", "Com su\u00EDte", "marca"],
        ["pagamento", "Pagamento", "lista", ["\u00C0 vista", "Financiamento", "Permuta", "Ainda n\u00E3o sei"], "N\u00E3o informado", "meia"],
        ["prazo", "Prazo para comprar", "lista", ["At\u00E9 3 meses", "De 3 a 6 meses", "Mais de 6 meses", "S\u00F3 pesquisando"], "N\u00E3o definido", "meia"],
        ["permuta", "Tem im\u00F3vel para dar na permuta? Qual?", "texto", 'placeholder="Ex.: apartamento de 2 quartos no Ing\u00E1" maxlength="300"'],
        ["caracteristicas", "O que mais \u00E9 importante?", "area", 'placeholder="Ex.: varanda, andar alto, aceita pet, perto da praia" maxlength="400"'],
        ["avisar", "Quero receber novos im\u00F3veis com este perfil (WhatsApp ou e-mail)", "marca"],
      ],
    },
    ficha_venda: {
      titulo: "Venda seu im\u00F3vel",
      sub: "Conte um pouco sobre o im\u00F3vel e o corretor Ant\u00F4nio Quinto entra em contato para conversar sobre a avalia\u00E7\u00E3o e a venda.",
      legenda: "O seu im\u00F3vel",
      campos: [
        ["tipo", "Tipo", "lista", TIPOS, "Selecione"],
        ["bairro", "Bairro", "texto", 'maxlength="80"', null, "meia"],
        ["area", "\u00C1rea \u00FAtil (m\u00B2)", "texto", 'inputmode="numeric"', null, "meia"],
        ["endereco", "Endere\u00E7o (rua e n\u00FAmero)", "texto", 'placeholder="Usado s\u00F3 para a avalia\u00E7\u00E3o" maxlength="150"'],
        ["quartos", "Quartos", "lista", [["1", "1"], ["2", "2"], ["3", "3"], ["4", "4 ou mais"]], "Selecione", "meia"],
        ["vagas", "Vagas", "lista", [["0", "Nenhuma"], ["1", "1"], ["2", "2"], ["3", "3 ou mais"]], "Selecione", "meia"],
        ["valor_pretendido", "Valor pretendido (R$)", "texto", 'inputmode="numeric" placeholder="Se n\u00E3o sabe, deixe em branco"'],
        ["situacao", "Situa\u00E7\u00E3o", "lista", ["Desocupado", "Ocupado pelo propriet\u00E1rio", "Alugado"], "Selecione", "meia"],
        ["aceita_permuta", "Aceita permuta?", "lista", ["N\u00E3o", "Sim", "Talvez"], "Selecione", "meia"],
        ["documentacao", "Documenta\u00E7\u00E3o", "lista", ["Escritura registrada no RGI", "Invent\u00E1rio em andamento", "Ainda financiado", "N\u00E3o sei informar"], "Selecione"],
        ["prazo", "Prazo para vender", "lista", ["At\u00E9 3 meses", "De 3 a 6 meses", "Mais de 6 meses"], "N\u00E3o definido"],
        ["observacoes", "Observa\u00E7\u00F5es", "area", 'placeholder="Ex.: andar, vista, reformas, por qual im\u00F3vel aceitaria permuta" maxlength="400"'],
      ],
    },
    contato_geral: {
      titulo: "Falar com o corretor",
      sub: "Sua mensagem vai para o corretor Ant\u00F4nio Quinto, que entra em contato com voc\u00EA.",
      legenda: "Sua mensagem",
      campos: [["mensagem", "Mensagem", "area", 'maxlength="790" rows="4"']],
    },
    contato_imovel: {
      titulo: "Falar sobre este im\u00F3vel",
      sub: "O pedido vai para o corretor Ant\u00F4nio Quinto pelo formul\u00E1rio da p\u00E1gina do im\u00F3vel.",
      legenda: "Sua mensagem",
      campos: [["mensagem", "Mensagem", "area", 'maxlength="790" rows="4"']],
    },
  };

  function montarFicha(msg) {
    var a = msg.acao;
    var def = FICHAS[a.tipo];
    var p = a.tipo === "contato_imovel" || a.tipo === "contato_geral" ? { mensagem: a.mensagem } : a.dados || {};
    var c = estado.contato || {};
    var n = "qf" + ++seq + "-";
    var f = document.createElement("form");
    f.className = "ficha";
    f.noValidate = true;
    f.setAttribute("data-chave", chaveFicha(a).replace(/"/g, ""));

    var titulo = def.titulo + (a.tipo === "contato_imovel" && a.codigo ? " #" + esc(a.codigo) : "");
    f.innerHTML =
      '<p class="ficha-titulo">' + icone(a.tipo === "ficha_venda" ? "casa" : "lupa") + titulo + "</p>" +
      '<p class="ficha-sub">' + esc(def.sub) + "</p>" +
      '<fieldset><legend>Seu contato</legend>' +
      campoTexto(n, "nome", "Nome", "text", c.nome || "", 'autocomplete="name" maxlength="80"', true) +
      campoTexto(n, "telefone", "Telefone / WhatsApp", "tel", c.telefone || "", 'autocomplete="tel-national" inputmode="tel" placeholder="(21) 99999-9999" maxlength="16"', true) +
      campoTexto(n, "email", "E-mail", "email", c.email || "", 'autocomplete="email" maxlength="80"', true) +
      "</fieldset>" +
      "<fieldset><legend>" + esc(def.legenda) + "</legend>" + camposDaFicha(n, def.campos, p) + "</fieldset>" +
      '<p class="erro-geral" role="alert"></p>' +
      '<button type="submit" class="enviar-ficha">Enviar para o corretor</button>' +
      '<button type="button" class="zap secundario">' + icone("whatsapp") + "<span>Prefiro falar no WhatsApp</span></button>";
    ligarMascara(f);

    var selFaixa = f.querySelector('[name="faixa"]');
    if (selFaixa) {
      var calc = f.querySelector(".calc");
      calc.href = a.calculadora || cfg.calculadora;
      var mostrarCalc = function () {
        calc.hidden = selFaixa.value !== "nao_sei";
      };
      selFaixa.addEventListener("change", mostrarCalc);
      mostrarCalc();
      calc.addEventListener("click", function () {
        medir("calculadora");
      });
    }

    f.querySelector(".zap").addEventListener("click", function () {
      var dados = coletar(f, def);
      var texto = "Ol\u00E1, Ant\u00F4nio! Vim pelo assistente do site.\n" + compor(a, dados);
      // contato sobre um im\u00F3vel: o link dele vai junto, para o corretor saber de qual se trata
      if (a.tipo === "contato_imovel" && a.url) texto += "\n" + linkAbsoluto(a.url);
      var erros = {};
      if (dados.nome.length < 2) erros.nome = "Informe seu nome para abrir o WhatsApp.";
      if (digitos(dados.telefone).length < 10) erros.telefone = "Informe o telefone com DDD para abrir o WhatsApp.";
      if (mostrarErros(f, erros)) return;
      estado.contato = { nome: dados.nome, telefone: dados.telefone, email: dados.email };
      salvar();
      abrirWhatsApp(texto, dados);
    });

    f.addEventListener("submit", function (e) {
      e.preventDefault();
      var dados = coletar(f, def);
      var erros = {};
      if (dados.nome.length < 2) erros.nome = "Informe seu nome.";
      if (digitos(dados.telefone).length < 10 || digitos(dados.telefone).length > 11) erros.telefone = "Informe o telefone com DDD.";
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(dados.email)) erros.email = "Informe um e-mail v\u00E1lido.";
      if ((a.tipo === "contato_imovel" || a.tipo === "contato_geral") && !dados.mensagem) erros.mensagem = "Escreva sua mensagem.";
      if (a.tipo === "ficha_busca" && !dados.faixa) erros.faixa = "Escolha quanto pretende investir.";
      if (mostrarErros(f, erros)) return;

      estado.contato = { nome: dados.nome, telefone: dados.telefone, email: dados.email };
      a.feito = true;
      var entrega = {
        destino: a.tipo === "contato_imovel" ? "imovel" : "contato",
        tipo: a.tipo,
        id: a.id || "",
        url: a.tipo === "contato_imovel" ? a.url : "/contato",
        campos: { nome: dados.nome, email: dados.email, telefone: dados.telefone, mensagem: compor(a, dados) },
        calc: a.tipo === "ficha_busca" && dados.faixa === "nao_sei" ? a.calculadora || cfg.calculadora : "",
        criado: Date.now(),
      };
      estado.historico.push({
        role: "assistant",
        content: "[O visitante preencheu a ficha (" + a.tipo + ") e foi levado ao formul\u00E1rio do site para enviar ao Ant\u00F4nio.]",
      });
      medir("ficha_preenchida", { quinto_chat_tipo: a.tipo });
      f.remove();
      adicionar({
        de: "bot",
        texto:
          "Perfeito, " + dados.nome.split(" ")[0] + "! Estou abrindo o formul\u00E1rio do corretor j\u00E1 preenchido. **Falta s\u00F3 digitar o c\u00F3digo de 4 n\u00FAmeros e tocar em Enviar.**" +
          (entrega.calc ? "\nSe quiser, simule seu financiamento enquanto isso: " + entrega.calc : ""),
      });
      gravar(CHAVE_ENTREGA, entrega);
      if (!aplicarEntrega()) {
        location.href = entrega.url;
      }
    });
    return f;
  }

  function camposDaFicha(n, campos, p) {
    var html = "";
    var meia = [];
    function despejar() {
      if (meia.length) html += '<div class="duas">' + meia.join("") + "</div>";
      meia = [];
    }
    campos.forEach(function (c) {
      var nome = c[0], rotulo = c[1], tipo = c[2], extra = c[3], vazio = c[4], largura = c[5];
      var v = p[nome];
      var h;
      if (tipo === "faixa") h = campoFaixa(n, nome, rotulo, p.faixa || faixaDe(p.preco_max));
      else if (tipo === "lista") h = campoLista(n, nome, rotulo, extra, v, vazio);
      else if (tipo === "marca") h = '<div class="campo marcar"><label><input type="checkbox" name="' + nome + '"' + (v ? " checked" : "") + "><span>" + esc(rotulo) + "</span></label></div>";
      else if (tipo === "area") h = '<div class="campo"><label for="' + n + nome + '">' + esc(rotulo) + '</label><textarea id="' + n + nome + '" name="' + nome + '" ' + (extra || 'rows="2"') + ">" + esc(v || "") + "</textarea>" + erroDe(n, nome) + "</div>";
      else {
        var mostrado = v == null ? "" : /preco|valor/.test(nome) && typeof v === "number" ? Math.round(v).toLocaleString("pt-BR") : v;
        h = campoTexto(n, nome, rotulo, "text", mostrado, extra);
      }
      if (largura === "meia") {
        meia.push(h);
        if (meia.length === 2) despejar();
      } else {
        despejar();
        html += h;
      }
    });
    despejar();
    return html;
  }

  function campoTexto(n, nome, rotulo, tipo, v, extra, obrig) {
    return (
      '<div class="campo"><label for="' + n + nome + '">' + esc(rotulo) + (obrig ? ' <b aria-hidden="true">*</b>' : "") + "</label>" +
      '<input id="' + n + nome + '" name="' + nome + '" type="' + tipo + '" value="' + esc(v == null ? "" : v) + '" aria-describedby="' + n + nome + '-erro" ' + (extra || "") + (obrig ? " required" : "") + ">" +
      erroDe(n, nome) + "</div>"
    );
  }

  function campoLista(n, nome, rotulo, opcoes, v, vazio) {
    var h = '<div class="campo"><label for="' + n + nome + '">' + esc(rotulo) + '</label><select id="' + n + nome + '" name="' + nome + '"><option value="">' + esc(vazio || "Indiferente") + "</option>";
    opcoes.forEach(function (o) {
      var val = typeof o === "object" ? o[0] : o;
      var txt = typeof o === "object" ? o[1] : o;
      h += '<option value="' + esc(val) + '"' + (v != null && v !== "" && String(v) === String(val) ? " selected" : "") + ">" + esc(txt) + "</option>";
    });
    return h + "</select></div>";
  }

  // Faixa de valor: obrigat\u00F3ria; quem escolhe "Ainda n\u00E3o sei" v\u00EA o link da calculadora
  function campoFaixa(n, nome, rotulo, v) {
    var h =
      '<div class="campo"><label for="' + n + nome + '">' + esc(rotulo) + ' <b aria-hidden="true">*</b></label>' +
      '<select id="' + n + nome + '" name="' + nome + '" required aria-describedby="' + n + nome + '-ajuda ' + n + nome + '-erro"><option value="">Selecione uma faixa</option>';
    FAIXAS.forEach(function (fx) {
      h += '<option value="' + fx[0] + '"' + (v === fx[0] ? " selected" : "") + ">" + esc(fx[1]) + "</option>";
    });
    return (
      h + "</select>" +
      '<small class="ajuda" id="' + n + nome + '-ajuda">Voc\u00EA define o valor. Ajuste se quiser.</small>' +
      '<a class="calc" href="#" target="_blank" rel="noopener" hidden>Simule seu financiamento \u203A</a>' +
      erroDe(n, nome) + "</div>"
    );
  }

  function erroDe(n, nome) {
    return '<small class="erro" data-erro="' + nome + '" id="' + n + nome + '-erro"></small>';
  }

  function coletar(f, def) {
    var d = { nome: valor(f, "nome"), telefone: valor(f, "telefone"), email: valor(f, "email").toLowerCase() };
    def.campos.forEach(function (c) {
      if (c[2] === "marca") {
        var cb = f.querySelector('[name="' + c[0] + '"]');
        d[c[0]] = !!(cb && cb.checked);
      } else d[c[0]] = valor(f, c[0]);
    });
    return d;
  }

  function valor(f, nome) {
    var el = f.querySelector('[name="' + nome + '"]');
    return el ? String(el.value || "").trim() : "";
  }

  // Monta o texto que vai no campo "mensagem" do formul\u00E1rio nativo
  function compor(a, d) {
    if (a.tipo === "contato_imovel" || a.tipo === "contato_geral") return d.mensagem;
    var L = [];
    if (a.tipo === "ficha_busca") {
      var p = [d.tipo || "Im\u00F3vel"];
      if (d.quartos_min) p.push(d.quartos_min + "+ quartos");
      if (d.suite) p.push("com su\u00EDte");
      if (d.vagas_min) p.push(d.vagas_min + "+ vagas");
      if (d.area_min) p.push("a partir de " + d.area_min + " m\u00B2");
      if (d.bairros) p.push("em " + d.bairros);
      L.push("BUSCA PERSONALIZADA (pelo assistente do site)");
      L.push("Procuro: " + p.join(", "));
      if (d.faixa) L.push("Quanto pretendo investir: " + (d.faixa === "nao_sei" ? "ainda n\u00E3o sei / quero simular financiamento" : rotuloFaixa(d.faixa)));
      if (d.pagamento) L.push("Pagamento: " + d.pagamento);
      if (d.permuta) L.push("Im\u00F3vel para permuta: " + d.permuta);
      if (d.prazo) L.push("Prazo: " + d.prazo);
      if (d.caracteristicas) L.push("Tamb\u00E9m quero: " + d.caracteristicas);
      if (d.avisar) L.push("Quero receber novos im\u00F3veis com este perfil por WhatsApp ou e-mail.");
    } else {
      var im = [d.tipo || "Im\u00F3vel"];
      if (d.quartos) im.push(d.quartos === "4" ? "4 ou mais quartos" : d.quartos + (d.quartos === "1" ? " quarto" : " quartos"));
      if (d.vagas !== "") im.push(d.vagas === "0" ? "sem vaga" : d.vagas === "3" ? "3 ou mais vagas" : d.vagas + (d.vagas === "1" ? " vaga" : " vagas"));
      if (d.area) im.push(d.area + " m\u00B2");
      if (d.bairro) im.push("em " + d.bairro);
      L.push("QUERO VENDER MEU IM\u00D3VEL (pelo assistente do site)");
      L.push("Im\u00F3vel: " + im.join(", "));
      if (d.endereco) L.push("Endere\u00E7o: " + d.endereco);
      var vp = valorEmReais(d.valor_pretendido);
      L.push("Valor pretendido: " + (vp ? reais(vp) : d.valor_pretendido || "quero uma avalia\u00E7\u00E3o"));
      if (d.situacao) L.push("Situa\u00E7\u00E3o: " + d.situacao);
      if (d.documentacao) L.push("Documenta\u00E7\u00E3o: " + d.documentacao);
      if (d.aceita_permuta) L.push("Aceita permuta: " + d.aceita_permuta);
      if (d.prazo) L.push("Prazo para vender: " + d.prazo);
      if (d.observacoes) L.push("Observa\u00E7\u00F5es: " + d.observacoes);
    }
    return L.join("\n");
  }

  // ======================================================================
  // Entrega: preenche o formul\u00E1rio nativo do ImobiBrasil nesta p\u00E1gina
  // ======================================================================
  var MAPA_IMOVEL = { nome: "nome", email: "email", telefone: "telefone1", mensagem: "mensagem" };
  var MAPA_CONTATO = { nome: "nome", email: "endemail", telefone: "telefone", mensagem: "mensagem" };

  // null = n\u00E3o \u00E9 esta p\u00E1gina; "esperar" = \u00E9 esta p\u00E1gina mas o formul\u00E1rio ainda n\u00E3o carregou
  function alvoDaEntrega(e) {
    if (e.destino === "contato") {
      if (!/^\/contato\/?$/.test(location.pathname)) return null;
      var fc = document.getElementById("frmContato");
      return fc ? { form: fc, map: MAPA_CONTATO } : "esperar";
    }
    if (e.destino === "imovel") {
      if (!e.id || location.pathname.indexOf("/imovel/" + e.id + "/") === -1) return null;
      var candidatos = [document.forms.frmcon1, document.forms.frmemi].filter(Boolean);
      if (!candidatos.length) return "esperar";
      for (var i = 0; i < candidatos.length; i++) {
        if (candidatos[i].getBoundingClientRect().height > 0) return { form: candidatos[i], map: MAPA_IMOVEL };
      }
      return { form: candidatos[0], map: MAPA_IMOVEL };
    }
    return null;
  }

  // true se a entrega pertence a esta p\u00E1gina (e j\u00E1 est\u00E1 sendo cuidada); false se \u00E9 preciso navegar
  function aplicarEntrega() {
    var e = ler(CHAVE_ENTREGA);
    if (!e) return false;
    if (Date.now() - (e.criado || 0) > VALIDADE_ENTREGA) {
      gravar(CHAVE_ENTREGA, null);
      return false;
    }
    if (alvoDaEntrega(e) === null) return false;
    var tentativas = 0;
    (function tentar() {
      var a = alvoDaEntrega(e);
      if (a && a !== "esperar") preencher(e, a);
      else if (++tentativas < 30) setTimeout(tentar, 300);
      else falhaEntrega(e);
    })();
    return true;
  }

  function preencher(e, alvo) {
    gravar(CHAVE_ENTREGA, null);
    var f = alvo.form;
    for (var k in alvo.map) {
      var el = f.elements[alvo.map[k]];
      if (!el) {
        falhaEntrega(e);
        return;
      }
      var v = k === "telefone" ? mascaraTelefone(e.campos.telefone) : paraLatin1(e.campos[k]);
      if (k === "mensagem" && el.maxLength > 0 && v.length > el.maxLength) v = v.slice(0, el.maxLength - 3) + "...";
      el.value = v;
      disparar(el, "input");
      disparar(el, "change");
    }
    fechar();
    var codigo = f.elements.chave;
    try {
      f.scrollIntoView({ behavior: "smooth", block: "center" });
    } catch (x) {
      f.scrollIntoView();
    }
    if (codigo) {
      codigo.style.outline = "3px solid #f2b84b";
      codigo.style.outlineOffset = "2px";
      setTimeout(function () {
        try {
          codigo.focus({ preventScroll: true });
        } catch (x) {
          codigo.focus();
        }
      }, 700);
    }
    guia.hidden = false;
    medir("formulario_preenchido", { quinto_chat_tipo: e.tipo });

    // O pr\u00F3prio formul\u00E1rio valida dados e c\u00F3digo; se n\u00E3o barrou o envio, contamos como lead
    f.addEventListener("submit", function (ev) {
      if (ev.defaultPrevented) return;
      guia.hidden = true;
      if (codigo) codigo.style.outline = "";
      medir("lead_enviado", { quinto_chat_tipo: e.tipo, quinto_chat_origem: e.destino === "imovel" ? "informacoes_imovel" : "fale_conosco" });
      estado.historico.push({ role: "assistant", content: "[O formul\u00E1rio foi enviado ao Ant\u00F4nio.]" });
      adicionar({
        de: "bot",
        texto:
          "Recebido! Sua mensagem foi enviada ao corretor Ant\u00F4nio Quinto, e ele vai falar com voc\u00EA em breve. Se tiver pressa, pode chamar no WhatsApp tamb\u00E9m." +
          (e.calc ? "\nEnquanto isso, simule seu financiamento: " + e.calc : ""),
        acao: { tipo: "whatsapp", texto: "Ol\u00E1, Ant\u00F4nio! Acabei de enviar uma mensagem pelo site." },
        zapRotulo: "Chamar o corretor no WhatsApp",
        zapSecundario: true,
      });
    });
  }

  function falhaEntrega(e) {
    gravar(CHAVE_ENTREGA, null);
    medir("formulario_indisponivel", { quinto_chat_tipo: e.tipo });
    adicionar({
      de: "bot",
      texto: "N\u00E3o consegui abrir o formul\u00E1rio do site agora. Toque no bot\u00E3o abaixo para mandar sua mensagem pelo WhatsApp, com tudo o que voc\u00EA preencheu.",
      acao: { tipo: "whatsapp", texto: "Ol\u00E1, Ant\u00F4nio! Vim pelo assistente do site.\n" + e.campos.mensagem },
      zapRotulo: "Enviar pelo WhatsApp",
    });
    abrir();
  }

  function disparar(el, tipo) {
    try {
      el.dispatchEvent(new Event(tipo, { bubbles: true }));
    } catch (x) {}
  }

  // ---------- valida\u00E7\u00E3o e m\u00E1scaras ----------
  function mostrarErros(f, erros) {
    var tem = false;
    var todos = f.querySelectorAll("[data-erro]");
    for (var i = 0; i < todos.length; i++) todos[i].textContent = "";
    var marcados = f.querySelectorAll("[aria-invalid]");
    for (var j = 0; j < marcados.length; j++) marcados[j].removeAttribute("aria-invalid");
    var primeiro = null;
    for (var nome in erros) {
      tem = true;
      var alvo = f.querySelector('[data-erro="' + nome + '"]');
      if (alvo) alvo.textContent = erros[nome];
      var c = f.querySelector('[name="' + nome + '"]');
      if (c) {
        c.setAttribute("aria-invalid", "true");
        if (!primeiro) primeiro = c;
      }
    }
    var geral = f.querySelector(".erro-geral");
    if (geral) geral.textContent = tem ? "Confira os campos destacados." : "";
    if (primeiro) primeiro.focus();
    return tem;
  }

  function ligarMascara(f) {
    var tel = f.querySelector('[name="telefone"]');
    if (tel)
      tel.addEventListener("input", function () {
        tel.value = mascaraTelefone(tel.value);
      });
  }

  function digitos(v) {
    var d = String(v || "").replace(/\D/g, "");
    if (d.length >= 12 && d.indexOf("55") === 0) d = d.slice(2);
    if (d.charAt(0) === "0") d = d.replace(/^0+/, "");
    return d;
  }

  // Mesmo formato da m\u00E1scara do pr\u00F3prio site: (DD) NNNNN-NNNN
  function mascaraTelefone(v) {
    var d = digitos(v).slice(0, 11);
    if (d.length <= 2) return d ? "(" + d : "";
    return "(" + d.slice(0, 2) + ") " + d.slice(2, 7) + (d.length > 7 ? "-" + d.slice(7) : "");
  }

  function valorEmReais(v) {
    var s = String(v || "").toLowerCase().replace(/r\$\s*/g, "").trim();
    if (!s) return null;
    var m = s.match(/(\d+(?:[.,]\d+)*)\s*(mil|k|milh[a\u00E3]o|milh[o\u00F5]es|mi|m)?\b/);
    if (!m) return null;
    var n = m[1];
    var mult = !m[2] ? 1 : /^(mil|k)$/.test(m[2]) ? 1e3 : 1e6;
    if (mult === 1) n = n.replace(/[.,](\d{2})$/, "x$1").replace(/[.,]/g, "").replace("x", ".");
    else n = n.replace(/\./g, "").replace(",", ".");
    var r = Math.round(parseFloat(n) * mult);
    return r > 0 && r < 1e9 ? r : null;
  }

  // ---------- utilidades ----------
  function formatar(texto) {
    var h = esc(texto || "");
    // links no formato [texto](https://...) viram "texto" clic\u00E1vel
    var links = [];
    h = h.replace(/\[([^\]\n]{1,140})\]\((https:\/\/[^\s)]+)\)/g, function (m, t, u) {
      links.push('<a href="' + u + '" target="_blank" rel="noopener">' + t + "</a>");
      return "\u0000" + (links.length - 1) + "\u0000";
    });
    h = h.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    // "R$ 359.000", "R$ 1,2 milh\u00E3o" e telefones n\u00E3o quebram no meio
    h = h.replace(/R\$\s?\d+(?:[.,]\d+)*(?:\s(?:mil|milh[\u00E3a]o|milh[\u00F5o]es))?/g, '<span class="nw">$&</span>');
    h = h.replace(/\(?\b\d{2}\)?\s?9?\d{4}-\d{4}\b/g, '<span class="nw">$&</span>');
    h = h.replace(/(https:\/\/[a-z0-9.-]+\.[a-z]{2,}[^\s<)]*)/gi, function (u) {
      var limpo = u.replace(/[.,;:!?]+$/, "");
      return '<a href="' + limpo + '" target="_blank" rel="noopener">' + limpo + "</a>" + u.slice(limpo.length);
    });
    h = h.replace(/\u0000(\d+)\u0000/g, function (m, i) {
      return links[Number(i)];
    });
    return h.replace(/\n/g, "<br>");
  }
  function esc(t) {
    return String(t == null ? "" : t).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function reais(v) {
    try {
      return "R$ " + Math.round(v).toLocaleString("pt-BR");
    } catch (e) {
      return "R$ " + Math.round(v);
    }
  }
  function rolar() {
    lista.scrollTop = lista.scrollHeight;
  }
  function ajustarAltura() {
    campo.style.height = "auto";
    campo.style.height = Math.min(campo.scrollHeight, 110) + "px";
  }

  function icone(nome) {
    var p = {
      chat: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-4.2 3.6c-.5.4-1.3.1-1.3-.6V16A2.5 2.5 0 0 1 4 13.5z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><circle cx="8.5" cy="9.5" r="1.1" fill="currentColor"/><circle cx="12" cy="9.5" r="1.1" fill="currentColor"/><circle cx="15.5" cy="9.5" r="1.1" fill="currentColor"/>',
      x: '<path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
      nova: '<path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3M4.5 4.5v3.8h3.8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
      lupa: '<circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M16 16l4.5 4.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
      enviar: '<path d="M4 12l15-7-5 15-2.5-6.5z" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/>',
      mic: '<rect x="9" y="3" width="6" height="11" rx="3" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
      casa: '<path d="M4 11l8-6 8 6v8a1 1 0 0 1-1 1h-4v-5H9v5H5a1 1 0 0 1-1-1z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>',
      whatsapp: '<path d="M12 3a9 9 0 0 0-7.8 13.5L3 21l4.6-1.2A9 9 0 1 0 12 3z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M9 8.3c.2-.4.4-.4.7-.4h.5c.2 0 .4 0 .5.4l.7 1.6c.1.2 0 .4-.1.6l-.5.6c-.1.1-.2.3 0 .5.5.9 1.3 1.7 2.3 2.2.2.1.4.1.5-.1l.6-.7c.2-.2.4-.2.6-.1l1.5.7c.2.1.4.2.4.4 0 .5-.1 1.1-.6 1.5-.5.4-1.4.7-2.4.4-1.3-.4-2.9-1.4-4-2.8-.9-1.1-1.4-2.3-1.4-3.1 0-.7.3-1.3.7-1.7z" fill="currentColor"/>',
    }[nome];
    return '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">' + p + "</svg>";
  }

  // cores derivadas da cor principal (para o efeito 3D do bot\u00E3o)
  function rgbDe(hex) {
    var h = String(hex).replace("#", "");
    if (h.length === 3) h = h.replace(/(.)/g, "$1$1");
    var n = parseInt(h, 16);
    if (isNaN(n) || h.length !== 6) return [228, 9, 81];
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  // f > 0 clareia (mistura com branco), f < 0 escurece (mistura com preto)
  function tom(hex, f) {
    return "rgb(" + rgbDe(hex).map(function (v) {
      return Math.round(f > 0 ? v + (255 - v) * f : v * (1 + f));
    }).join(",") + ")";
  }
  function rgba(hex, a) {
    return "rgba(" + rgbDe(hex).join(",") + "," + a + ")";
  }

  function css() {
    var c = cfg.cor;
    return (
      ":host{all:initial}" +
      // a "tela" ocupa exatamente a \u00E1rea vis\u00EDvel; o transform faz os filhos "fixos" se posicionarem por ela
      ".tela{position:fixed;left:0;top:0;width:100vw;height:100vh;z-index:2147483000;pointer-events:none;transform:translateZ(0)}.tela>*{pointer-events:auto}" +
      "*{box-sizing:border-box;font-family:system-ui,-apple-system,'Segoe UI',Roboto,Arial,sans-serif}" +
      // bot\u00E3o em 3D: brilho no alto, borda inferior mais escura (efeito de tecla) e sombra na cor da marca
      ".lancador{position:fixed;" + lado + ":20px;bottom:26px;z-index:2147483000;width:64px;height:64px;padding:0;border-radius:50%;border:0;color:#fff;display:grid;place-items:center;cursor:pointer;" +
      "background:radial-gradient(circle at 32% 24%,rgba(255,255,255,.6) 0,rgba(255,255,255,0) 40%),linear-gradient(160deg," + tom(c, 0.28) + " 0%," + c + " 52%," + tom(c, -0.3) + " 100%);" +
      "box-shadow:inset 0 -6px 9px rgba(0,0,0,.25),inset 0 3px 4px rgba(255,255,255,.4),0 5px 0 " + tom(c, -0.45) + ",0 13px 24px " + rgba(c, 0.45) + ";" +
      "transition:transform .15s,box-shadow .15s;animation:pulo 7s ease-in-out 2s infinite}" +
      ".lancador::before,.lancador::after{content:'';position:absolute;inset:0;border-radius:50%;border:3px solid " + c + ";pointer-events:none;animation:anel 2.6s ease-out infinite}" +
      ".lancador::after{animation-delay:1.3s}" +
      ".lancador svg{width:31px;height:31px;filter:drop-shadow(0 2px 1px rgba(0,0,0,.35))}" +
      ".lancador:hover{animation:none;transform:translateY(-3px) scale(1.05)}" +
      ".lancador:active{animation:none;transform:translateY(4px);box-shadow:inset 0 -3px 6px rgba(0,0,0,.25),inset 0 3px 4px rgba(255,255,255,.4),0 1px 0 " + tom(c, -0.45) + ",0 5px 12px " + rgba(c, 0.4) + "}" +
      ".lancador.calmo{animation:none}.lancador.calmo::before,.lancador.calmo::after{display:none}" +
      "@keyframes pulo{0%,80%,100%{transform:translateY(0)}84%{transform:translateY(-12px)}88%{transform:translateY(0)}92%{transform:translateY(-5px)}96%{transform:translateY(0)}}" +
      "@keyframes anel{0%{transform:scale(1);opacity:.75}100%{transform:scale(1.75);opacity:0}}" +
      ".lancador:focus-visible,.painel button:focus-visible,.painel a:focus-visible{outline:3px solid #f2b84b;outline-offset:2px}" +
      ".dica{position:fixed;" + lado + ":100px;bottom:34px;z-index:2147483000;display:flex;gap:10px;align-items:flex-start;background:#fff;color:#1b2733;font-size:14px;line-height:1.4;padding:12px 30px 12px 12px;border-radius:14px;max-width:290px;box-shadow:0 10px 30px rgba(10,25,40,.22);border-" + lado + ":4px solid " + c + ";cursor:pointer;animation:surgir .35s ease-out}" +
      ".dica::after{content:'';position:absolute;bottom:22px;" + lado + ":-10px;border:6px solid transparent;border-" + (lado === "right" ? "left" : "right") + "-color:" + c + "}" +
      ".dica-avatar{flex:none;width:32px;height:32px;border-radius:50%;background:" + c + ";color:#fff;display:grid;place-items:center;font-weight:700;font-size:15px}" +
      ".dica-corpo{display:flex;flex-direction:column;gap:4px}.dica-acao{font-weight:700;font-size:13px;color:" + c + "}" +
      "@keyframes surgir{from{opacity:0;transform:translateY(8px) scale(.97)}to{opacity:1;transform:none}}" +
      ".fechar-dica,.fechar-guia{position:absolute;top:4px;right:6px;border:0;background:none;font-size:18px;color:#8a96a3;cursor:pointer}" +
      ".guia{position:fixed;left:50%;transform:translateX(-50%);bottom:16px;z-index:2147483002;width:min(420px,calc(100% - 32px));background:#fff8e1;border:2px solid #f2b84b;color:#1b2733;border-radius:14px;padding:12px 32px 12px 14px;box-shadow:0 10px 30px rgba(10,25,40,.25);display:flex;flex-direction:column;gap:3px;font-size:14px;line-height:1.4}" +
      ".guia strong{font-size:15px}" +
      ".painel{position:fixed;" + lado + ":20px;bottom:20px;z-index:2147483001;width:380px;height:min(640px,calc(100% - 40px));background:#f6f7f9;border-radius:16px;overflow:hidden;display:flex;flex-direction:column;box-shadow:0 18px 50px rgba(10,25,40,.3);color:#1b2733;font-size:15px}" +
      "[hidden]{display:none!important}" +
      "header{display:flex;align-items:center;gap:10px;padding:14px 12px 14px 16px;background:" + c + ";color:#fff}" +
      ".avatar{width:38px;height:38px;border-radius:50%;background:rgba(255,255,255,.16);display:grid;place-items:center;font-weight:700;font-size:18px}" +
      ".titulos{flex:1;display:flex;flex-direction:column;line-height:1.25}.titulos strong{font-size:16px}.titulos span{font-size:12.5px;opacity:.85}" +
      ".fechar{border:0;background:none;color:#fff;cursor:pointer;padding:6px;border-radius:8px;display:grid}.fechar:hover{background:rgba(255,255,255,.12)}" +
      ".nova{border:1px solid rgba(255,255,255,.45);background:none;color:#fff;cursor:pointer;padding:5px 9px;border-radius:999px;display:flex;align-items:center;gap:5px;font-size:12.5px;white-space:nowrap}.nova:hover{background:rgba(255,255,255,.12)}.nova svg{width:15px;height:15px}" +
      ".retomada{align-self:center;margin:6px auto;padding:4px 12px;border-radius:999px;background:#e7ebf0;color:#4d5966;font-size:12px;text-align:center}" +
      ".preco.saiu{color:#8a96a3;font-weight:600;font-size:13px}" +
      ".mensagens{position:relative;flex:1;overflow-y:auto;padding:16px 12px 8px;display:flex;flex-direction:column;gap:10px;overscroll-behavior:contain}" +
      ".msg{display:flex;flex-direction:column;gap:8px;max-width:88%}.msg.eu{align-self:flex-end;align-items:flex-end}.msg.bot{align-self:flex-start}" +
      ".msg.largo{max-width:100%;align-self:stretch}" +
      ".balao{padding:10px 13px;border-radius:14px;line-height:1.45;word-wrap:break-word}" +
      ".bot .balao{background:#fff;border:1px solid #e3e7ec;border-bottom-left-radius:4px}" +
      ".eu .balao{background:" + c + ";color:#fff;border-bottom-right-radius:4px}" +
      ".balao a{color:inherit;text-decoration:underline;word-break:break-all}" +
      ".imovel{display:flex;gap:10px;background:#fff;border:1px solid #e3e7ec;border-radius:12px;padding:8px;text-decoration:none;color:inherit;transition:border-color .15s,box-shadow .15s}" +
      ".imovel:hover{border-color:" + c + ";box-shadow:0 3px 12px rgba(10,25,40,.08)}" +
      ".imovel img,.sem-foto{width:84px;height:84px;border-radius:8px;object-fit:cover;flex:none;background:#e8ecf0}" +
      ".sem-foto{display:grid;place-items:center;color:#8a96a3}" +
      ".info{display:flex;flex-direction:column;gap:2px;min-width:0}" +
      ".codigo{font-size:11.5px;color:#6b7785;letter-spacing:.02em}" +
      ".titulo{font-size:13.5px;line-height:1.3;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}" +
      ".detalhes{font-size:12.5px;color:#4d5966}.preco{font-weight:700;font-size:15px;color:" + c + ";margin-top:auto}" +
      ".zap-caixa{display:flex;flex-direction:column;gap:8px}" +
      ".zap{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;border:0;cursor:pointer;background:#1f9d55;color:#fff;text-decoration:none;font-weight:600;font-size:14.5px;padding:11px 14px;border-radius:12px}" +
      ".zap:hover{background:#178547}" +
      ".zap.secundario{background:#fff;color:#178547;border:1.5px solid #1f9d55}.zap.secundario:hover{background:#eefaf3}" +
      ".digitando{display:flex;gap:4px;padding:14px}.digitando i{width:7px;height:7px;border-radius:50%;background:#9aa5b1;animation:pula 1.2s infinite}" +
      ".digitando i:nth-child(2){animation-delay:.15s}.digitando i:nth-child(3){animation-delay:.3s}" +
      ".espera{font-size:12.5px;color:#5b6773;margin:2px 0 0 4px;font-style:italic}" +
      "@keyframes pula{0%,60%,100%{transform:none;opacity:.5}30%{transform:translateY(-4px);opacity:1}}" +
      ".sugestoes{display:flex;flex-wrap:wrap;gap:6px;padding:0 12px 8px}.sugestoes:empty{display:none}" +
      ".sugestoes button{border:1px solid " + c + ";background:#fff;color:" + c + ";border-radius:999px;padding:7px 12px;font-size:13.5px;cursor:pointer}" +
      ".sugestoes button:hover{background:" + c + ";color:#fff}" +
      ".entrada{display:flex;align-items:flex-end;gap:8px;padding:10px 12px;background:#fff;border-top:1px solid #e3e7ec}" +
      ".entrada textarea{flex:1;resize:none;border:1px solid #d5dbe1;border-radius:12px;padding:10px 12px;font-size:15px;line-height:1.35;max-height:110px;outline:none;color:#1b2733;background:#fff}" +
      ".entrada textarea:focus{border-color:" + c + "}" +
      ".entrada button{width:42px;height:42px;flex:none;border:0;border-radius:50%;background:" + c + ";color:#fff;display:grid;place-items:center;cursor:pointer}" +
      ".entrada button:disabled{opacity:.5;cursor:default}" +
      ".entrada .mic{background:#fff;color:" + c + ";border:1.5px solid " + c + "}" +
      ".entrada .mic.gravando{background:" + c + ";color:#fff;animation:gravar 1.2s ease-in-out infinite}" +
      "@keyframes gravar{0%,100%{box-shadow:0 0 0 0 " + rgba(c, 0.45) + "}50%{box-shadow:0 0 0 8px " + rgba(c, 0) + "}}" +
      ".nw{white-space:nowrap}" +
      ".ajuda{margin:0;font-size:12px;line-height:1.35;color:#6b7785}" +
      ".mini .ajuda{text-align:center}" +
      ".calc{font-size:13px;font-weight:600;color:" + c + ";text-decoration:underline;margin-top:2px}" +
      ".aviso{margin:0;padding:6px 14px 10px;background:#fff;font-size:11.5px;line-height:1.35;color:#6b7785}" +
      ".ficha{background:#fff;border:1px solid #d5dbe1;border-radius:14px;padding:14px;display:flex;flex-direction:column;gap:10px}" +
      ".ficha.mini{padding:12px;border-color:#bfe5cf;background:#f7fcf9}" +
      ".ficha-titulo{margin:0;display:flex;align-items:center;gap:6px;font-weight:700;font-size:15.5px;color:" + c + "}.ficha-titulo svg{width:19px;height:19px}" +
      ".ficha-sub{margin:-4px 0 0;font-size:13px;line-height:1.4;color:#4d5966}.mini .ficha-sub{margin:0}" +
      ".ficha fieldset{border:0;margin:0;padding:0;display:flex;flex-direction:column;gap:8px;min-width:0}" +
      ".ficha legend{padding:0;margin-bottom:6px;font-size:12px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:#6b7785}" +
      ".campo{display:flex;flex-direction:column;gap:3px;min-width:0}.campo label{font-size:12.5px;color:#4d5966}.campo label b{color:#b42318;font-weight:600}" +
      ".ficha input[type=text],.ficha input[type=tel],.ficha input[type=email],.ficha select,.ficha textarea{width:100%;border:1px solid #d5dbe1;border-radius:9px;padding:8px 10px;font-size:14px;color:#1b2733;background:#fff;outline:none}" +
      ".ficha textarea{resize:vertical;line-height:1.35}" +
      ".ficha input:focus,.ficha select:focus,.ficha textarea:focus{border-color:" + c + ";box-shadow:0 0 0 2px " + rgba(c, 0.15) + "}" +
      ".ficha [aria-invalid=true]{border-color:#b42318!important}" +
      ".duas{display:grid;grid-template-columns:1fr 1fr;gap:8px;align-items:end}" +
      ".marcar label{display:flex;align-items:center;gap:7px;font-size:13.5px;color:#1b2733;cursor:pointer}.marcar input{margin:0;width:16px;height:16px;flex:none;accent-color:" + c + "}" +
      ".erro{color:#b42318;font-size:12px}.erro:empty{display:none}.erro-geral{margin:0;color:#b42318;font-size:12.5px}.erro-geral:empty{display:none}" +
      ".enviar-ficha{border:0;border-radius:12px;background:" + c + ";color:#fff;font-weight:600;font-size:15px;padding:12px;cursor:pointer}" +
      // celular: a classe "estreita" vem da largura vis\u00EDvel de verdade (e n\u00E3o da largura da p\u00E1gina)
      ".estreita .painel{inset:0;width:100%;height:100%;border-radius:0;padding-bottom:env(safe-area-inset-bottom)}" +
      ".estreita .entrada textarea,.estreita .ficha input,.estreita .ficha select,.estreita .ficha textarea{font-size:16px!important}" +
      ".estreita .lancador{bottom:22px;" + lado + ":16px}" +
      // janelinha do WhatsApp Lead aberta: o bot\u00E3o e o bal\u00E3o do chat n\u00E3o ficam por cima do "enviar" dela
      ".zap-aberto .lancador,.zap-aberto .dica{display:none!important}" +
      ".estreita .guia{bottom:100px}" +
      ".estreita .dica{" + lado + ":16px;bottom:104px;max-width:min(300px,calc(100% - 32px));border-" + lado + ":0;border-bottom:4px solid " + c + "}" +
      ".estreita .dica::after{bottom:-14px;" + lado + ":26px;border-color:transparent;border-top-color:" + c + "}" +
      "@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}"
    );
  }

  if (document.body) iniciar();
  else document.addEventListener("DOMContentLoaded", iniciar);
})();
