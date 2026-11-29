"""
Teste de ponta a ponta do Quinto Chat com réplicas dos formulários do ImobiBrasil.
Pré-requisito: node testes/servidor-e2e.mjs rodando (porta 8790).
Uso: python3 testes/e2e.py [pasta_para_prints]
"""
import asyncio
import json
import os
import sys
import urllib.parse
import urllib.request

from playwright.async_api import async_playwright

BASE = "http://127.0.0.1:8790"
PRINTS = sys.argv[1] if len(sys.argv) > 1 else None
falhas = []


def confere(cond, msg):
    print(("  ok  " if cond else "  FALHOU  ") + msg)
    if not cond:
        falhas.append(msg)


def registros():
    with urllib.request.urlopen(BASE + "/__registros") as r:
        return json.load(r)


def campos(corpo_latin1):
    return dict(urllib.parse.parse_qsl(corpo_latin1, encoding="latin-1"))


INIT = """
window.__abertos = [];
window.open = function (u) { window.__abertos.push(u); return null; };
"""

SR = "document.querySelector('#quinto-chat').shadowRoot"


async def nova_pagina(navegador, largura=1280, altura=900):
    ctx = await navegador.new_context(viewport={"width": largura, "height": altura})
    await ctx.add_init_script(INIT)
    await ctx.route("https://web.whatsapp.com/**", lambda r: r.fulfill(status=200, body="whatsapp"))
    pg = await ctx.new_page()
    pg.erros = []
    pg.on("pageerror", lambda e: pg.erros.append(str(e)))
    return pg


async def falar(pg, texto):
    await pg.locator("#quinto-chat .lancador").click() if await pg.locator("#quinto-chat .lancador").is_visible() else None
    await pg.locator("#quinto-chat .entrada textarea").fill(texto)
    await pg.keyboard.press("Enter")
    await pg.wait_for_timeout(700)


async def shot(pg, nome):
    if PRINTS:
        await pg.screenshot(path=f"{PRINTS}/{nome}.png")


async def cenario_busca(nav):
    print("\n[1] Busca personalizada -> Fale Conosco")
    pg = await nova_pagina(nav, 390, 800)
    await pg.goto(BASE + "/")
    await falar(pg, "Não achei o imóvel que procuro")
    f = "#quinto-chat .ficha "
    confere(await pg.locator(f).count() == 1, "ficha de busca aparece no chat")
    confere(await pg.locator(f + "[name=bairros]").input_value() == "Icaraí, Santa Rosa", "bairros pré-preenchidos")
    confere(await pg.locator(f + "[name=faixa]").input_value() == "800a1200", "faixa de valor pré-preenchida (900 mil -> R$ 800 mil a R$ 1,2 milhão)")
    confere(await pg.locator(f + ".calc").is_hidden(), "link da calculadora escondido com faixa escolhida")
    confere(await pg.locator(f + "[name=suite]").is_checked(), "suíte marcada")
    await shot(pg, "1a_ficha_busca_celular")
    # tenta enviar sem dados
    await pg.locator(f + ".enviar-ficha").click()
    erros = await pg.evaluate(f"[...{SR}.querySelectorAll('.ficha [aria-invalid=true]')].map(e=>e.name)")
    confere(erros == ["nome", "telefone", "email"], f"nome, telefone e e-mail obrigatórios ({erros})")
    await pg.locator(f + "[name=nome]").fill("João da Silva")
    await pg.locator(f + "[name=telefone]").type("21987654321")
    confere(await pg.locator(f + "[name=telefone]").input_value() == "(21) 98765-4321", "máscara do telefone no chat")
    await pg.locator(f + "[name=email]").fill("joao@exemplo.com")
    await pg.locator(f + "[name=permuta]").fill("apartamento de 2 quartos no Ingá")
    # faixa é obrigatória
    await pg.locator(f + "[name=faixa]").select_option("")
    await pg.locator(f + ".enviar-ficha").click()
    erros = await pg.evaluate(f"[...{SR}.querySelectorAll('.ficha [aria-invalid=true]')].map(e=>e.name)")
    confere(erros == ["faixa"], f"faixa de valor obrigatória ({erros})")
    await pg.locator(f + "[name=faixa]").select_option("nao_sei")
    confere(await pg.locator(f + ".calc").is_visible(), "'Ainda não sei' mostra o link da calculadora")
    confere(await pg.locator(f + ".calc").get_attribute("href") == "https://www.quintoimoveis.com.br/calculadora-financiamento", "link aponta para a calculadora")
    await shot(pg, "1a2_faixa_nao_sei_celular")
    await pg.locator(f + ".enviar-ficha").click()
    await pg.wait_for_url("**/contato", timeout=5000)
    await pg.wait_for_timeout(900)
    form = "#frmContato "
    confere(await pg.locator(form + "[name=nome]").input_value() == "João da Silva", "Fale Conosco: nome preenchido")
    confere(await pg.locator(form + "[name=endemail]").input_value() == "joao@exemplo.com", "Fale Conosco: e-mail preenchido")
    confere(await pg.locator(form + "[name=telefone]").input_value() == "(21) 98765-4321", "Fale Conosco: telefone no formato do site")
    msg = await pg.locator(form + "[name=mensagem]").input_value()
    confere(msg.startswith("BUSCA PERSONALIZADA (pelo assistente do site)\nProcuro: Apartamento, 3+ quartos, com suíte, em Icaraí, Santa Rosa\nQuanto pretendo investir: ainda não sei / quero simular financiamento"), f"mensagem da busca montada: {msg[:160]!r}")
    confere("Imóvel para permuta: apartamento de 2 quartos no Ingá" in msg and "Pagamento: Financiamento" in msg, "permuta e pagamento na mensagem")
    confere(await pg.evaluate(f"!{SR}.querySelector('.guia').hidden"), "aviso 'Falta só um passo' visível")
    confere(await pg.evaluate("document.activeElement && document.activeElement.name") == "chave", "cursor no campo do código")
    confere(await pg.locator(form + "[name=chave]").input_value() == "", "código NÃO é preenchido pelo chat")
    await shot(pg, "1b_fale_conosco_preenchido_celular")
    # código errado: o próprio site barra
    await pg.locator(form + "[name=chave]").fill("9999")
    await pg.locator("#btn_enviar_contato").click()
    await pg.wait_for_timeout(300)
    confere(not any("acao=gravar" in r["rota"] for r in registros()), "código errado não envia")
    await pg.locator(form + "[name=chave]").fill("0215")
    await pg.locator("#btn_enviar_contato").click()
    await pg.wait_for_url("**/contato/?acao=gravar", timeout=5000)
    await pg.wait_for_timeout(600)
    env = [r for r in registros() if r["rota"] == "/contato/?acao=gravar"]
    confere(len(env) == 1, "Fale Conosco enviado ao servidor (cai no CRM)")
    c = campos(env[-1]["corpo"])
    confere(c.get("nome") == "João da Silva" and "Icaraí" in c.get("mensagem", ""), "acentos chegam certos (ISO-8859-1)")
    await pg.locator("#quinto-chat .lancador").click()
    ultima = await pg.evaluate(f"[...{SR}.querySelectorAll('.msg.bot .balao')].at(-1).innerText")
    confere(ultima.startswith("Recebido!"), "chat confirma o envio na página seguinte")
    confere("calculadora-financiamento" in ultima, "confirmação lembra a calculadora")
    await shot(pg, "1c_confirmacao_celular")
    confere(not pg.erros, f"sem erros de JavaScript {pg.erros}")
    await pg.context.close()


async def cenario_imovel(nav):
    print("\n[2] Visita a um imóvel -> formulário da página do imóvel")
    pg = await nova_pagina(nav)
    await pg.goto(BASE + "/imovel/4383031/apartamento-venda-niteroi-rj-santa-rosa")
    await falar(pg, "Quero agendar uma visita")
    f = "#quinto-chat .ficha "
    msg = await pg.locator(f + "[name=mensagem]").input_value()
    confere(msg.startswith("Olá! Tenho interesse no imóvel #QI1626 (Apartamento 2 quartos com suíte em Santa Rosa) e gostaria de agendar uma visita."), "mensagem do imóvel pré-preenchida")
    await pg.locator(f + "[name=nome]").fill("Maria")
    await pg.locator(f + "[name=telefone]").fill("(21) 99876-5432")
    await pg.locator(f + "[name=email]").fill("maria@exemplo.com")
    await shot(pg, "2a_ficha_imovel_desktop")
    await pg.locator(f + ".enviar-ficha").click()
    await pg.wait_for_timeout(1200)
    confere(await pg.locator("form[name=frmcon1] [name=nome]").input_value() == "Maria", "formulário do imóvel preenchido na mesma página")
    confere(await pg.locator("form[name=frmcon1] [name=telefone1]").input_value() == "(21) 99876-5432", "telefone no formato aceito pelo site")
    confere("sábado de manhã" in await pg.locator("form[name=frmcon1] [name=mensagem]").input_value(), "resumo da conversa na mensagem")
    confere(await pg.evaluate(f"{SR}.querySelector('.painel').hidden"), "chat fecha para mostrar o formulário")
    await shot(pg, "2b_formulario_imovel_desktop")
    await pg.locator("form[name=frmcon1] [name=chave]").fill("7884")
    await pg.locator("#btnenviar3").click()
    await pg.wait_for_timeout(800)
    env = [r for r in registros() if r["rota"].startswith("/imovel-mais-info/")]
    confere(len(env) == 1, "pedido do imóvel enviado (cai no CRM como Informações do Imóvel)")
    confere(campos(env[-1]["corpo"]).get("email") == "maria@exemplo.com", "e-mail correto no envio")
    dl = await pg.evaluate("(window.dataLayer||[]).filter(e=>e.event==='quinto_chat').map(e=>e.quinto_chat_acao)")
    confere("lead_enviado" in dl and "ficha_preenchida" in dl, f"eventos GA4 ({dl})")
    confere(not pg.erros, f"sem erros de JavaScript {pg.erros}")
    await pg.context.close()


async def cenario_venda_e_whatsapp(nav):
    print("\n[3] Venda + WhatsApp pelo chat (registra no WhatsApp Lead)")
    pg = await nova_pagina(nav)
    await pg.goto(BASE + "/")
    await falar(pg, "Quero vender meu imóvel")
    f = "#quinto-chat .ficha "
    confere(await pg.locator(f + "[name=tipo]").input_value() == "Cobertura", "ficha de venda pré-preenchida (tipo)")
    confere(await pg.locator(f + "[name=aceita_permuta]").input_value() == "Talvez", "permuta pré-preenchida")
    await shot(pg, "3a_ficha_venda_desktop")
    # prefere WhatsApp, já com nome e telefone na ficha
    await pg.locator(f + "[name=nome]").fill("Conceição")
    await pg.locator(f + "[name=telefone]").fill("21 98111-2222")
    await pg.locator(f + ".zap").click()
    await pg.wait_for_timeout(800)
    abertos = await pg.evaluate("window.__abertos")
    confere(len(abertos) == 1 and abertos[0].startswith("https://web.whatsapp.com/send?phone=5521981036246&text="), "no computador abre direto o WhatsApp Web")
    texto = urllib.parse.unquote(abertos[0].split("text=")[1])
    confere(texto.startswith("Olá, Antônio! Aqui é Conceição. Vim pelo assistente do site.\nQUERO VENDER MEU IMÓVEL"), "mensagem do WhatsApp com nome e ficha")
    confere("Imóvel: Cobertura, 3 quartos, 2 vagas, 150 m², em Icaraí" in texto and "Aceita permuta: Talvez" in texto, "dados da venda na mensagem")
    zap = [r for r in registros() if "acao=whats" in r["rota"]]
    confere(len(zap) == 1, "contato registrado no WhatsApp Lead (CRM)")
    c = campos(zap[-1]["corpo"])
    confere(c.get("nome") == "Conceição" and c.get("telefone") == "(21) 98111-2222", f"nome com acento e telefone corretos ({c.get('nome')}, {c.get('telefone')})")
    confere("%C3" not in zap[-1]["corpo"], "codificado em ISO-8859-1, como o formulário nativo")
    # segunda ida ao WhatsApp não pede os dados de novo
    await falar(pg, "prefiro whatsapp")
    await pg.locator("#quinto-chat .zap-caixa .zap").last.click()
    await pg.wait_for_timeout(500)
    confere(len(await pg.evaluate("window.__abertos")) == 2, "segunda vez abre direto (dados lembrados)")
    confere(not pg.erros, f"sem erros de JavaScript {pg.erros}")
    await pg.context.close()


CELULAR = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"

MIC_FALSO = """
// Imita o celular: o reconhecimento para sozinho a cada pausa na fala, e cada resultado repete o anterior.
window.__micSessoes = 0;
window.SpeechRecognition = window.webkitSpeechRecognition = function () {
  var r = this;
  r.start = function () {
    var n = ++window.__micSessoes;
    window.__micContinuo = r.continuous;
    setTimeout(function () {
      if (n === 1) {
        r.onresult({ results: [[{ transcript: "apartamento" }], [{ transcript: "apartamento de 2 quartos" }]] });
      } else if (n === 2) {
        r.onresult({ results: [[{ transcript: "em Icaraí" }]] });
      }
      r.onend && r.onend();
    }, n <= 2 ? 200 : 600);
  };
  r.stop = function () { r.onend && r.onend(); };
};
"""


async def cenario_v12(nav):
    print("\n[v1.2] Cartões sem lista, valores sem quebra, WhatsApp direto, microfone, valor indefinido")
    ctx = await nav.new_context(viewport={"width": 390, "height": 800}, user_agent=CELULAR, is_mobile=True, has_touch=True,
                                extra_http_headers={"X-Teste-IP": "10.9.9.9"})
    await ctx.add_init_script(INIT + MIC_FALSO)
    pg = await ctx.new_page()
    pg.erros = []
    pg.on("pageerror", lambda e: pg.erros.append(str(e)))
    await pg.goto(BASE + "/?mic=2")
    # cartões no lugar da lista
    await falar(pg, "me mostra a lista de imóveis")
    baloes = await pg.evaluate(f"[...{SR}.querySelectorAll('.msg.bot')].at(-1).querySelectorAll('.balao').length")
    cartoes = await pg.evaluate(f"[...{SR}.querySelectorAll('.msg.bot')].at(-1).querySelectorAll('.imovel').length")
    texto = await pg.evaluate(f"[...{SR}.querySelectorAll('.msg.bot')].at(-1).innerText")
    confere(cartoes == 2 and baloes == 2, f"frase, 2 cartões e frase final ({baloes} balões, {cartoes} cartões)")
    confere("— Santa Rosa, 2 quartos —" not in texto, "a lista em texto não aparece")
    ordem = await pg.evaluate(f"[...[...{SR}.querySelectorAll('.msg.bot')].at(-1).children].map(e=>e.className)")
    confere(ordem[:4] == ["balao", "imovel", "imovel", "balao"], f"ordem: frase, cartões, frase ({ordem})")
    hist = await pg.evaluate("JSON.parse(localStorage.getItem('quintoChat.v3')).dados.historico.at(-1).content")
    confere("#QI1626" in hist, "histórico guarda os códigos mostrados")
    await shot(pg, "v12a_cartoes_celular")
    # valores e telefone sem quebra
    await falar(pg, "quanto custa o condomínio")
    nw = await pg.evaluate(f"[...[...{SR}.querySelectorAll('.msg.bot')].at(-1).querySelectorAll('.nw')].map(e=>e.textContent)")
    confere(nw == ["R$ 1.128", "R$ 113", "(21) 98103-6246"], f"R$ e telefone sem quebra de linha ({nw})")
    # WhatsApp: nome e telefone direto
    await falar(pg, "prefiro whatsapp")
    ultima = f"[...{SR}.querySelectorAll('.msg.bot')].at(-1)"
    confere(await pg.evaluate(f"!!{ultima}.querySelector('.mini [name=nome]')"), "nome e telefone aparecem direto, sem clique a mais")
    botao = await pg.evaluate(f"{ultima}.querySelector('.mini .zap').innerText.trim()")
    confere(botao == "Enviar mensagem pelo WhatsApp", f"botão diz o que faz ({botao!r})")
    confere("mensagem pronta" in await pg.evaluate(f"{ultima}.querySelector('.mini .ajuda').innerText"), "explica que a mensagem vai pronta")
    await shot(pg, "v12b_whatsapp_direto_celular")
    await pg.locator("#quinto-chat .mini [name=nome]").last.fill("Maria")
    await pg.locator("#quinto-chat .mini [name=telefone]").last.fill("21 97777-6666")
    await pg.locator("#quinto-chat .mini .zap").last.click()
    await pg.wait_for_timeout(400)
    abertos = await pg.evaluate("window.__abertos")
    confere(len(abertos) == 1 and abertos[0].startswith("https://wa.me/5521981036246?text="), "no celular abre o aplicativo (wa.me)")
    confere(await pg.evaluate(f"!{ultima}.querySelector('.mini') && !!{ultima}.querySelector('.zap')"), "depois de enviar, fica só o botão")
    # microfone
    confere(await pg.locator("#quinto-chat .mic").is_visible(), "botão de microfone aparece")
    await pg.locator("#quinto-chat .mic").click()
    await pg.wait_for_timeout(500)
    await pg.wait_for_timeout(700)
    confere(await pg.locator("#quinto-chat .entrada textarea").input_value() == "apartamento de 2 quartos em Icaraí", "fala com pausa: o texto continua de onde parou, sem repetir palavras")
    confere(await pg.evaluate("window.__micContinuo === true && window.__micSessoes >= 2"), "o microfone retoma sozinho depois da pausa")
    confere(await pg.evaluate(SR + ".querySelector('.mic').classList.contains('gravando')"), "continua ouvindo depois da pausa")
    await pg.wait_for_timeout(2600)
    confere(not await pg.evaluate(SR + ".querySelector('.mic').classList.contains('gravando')"), "para sozinho depois do silêncio longo")
    sess = await pg.evaluate("window.__micSessoes")
    await pg.wait_for_timeout(1000)
    confere(await pg.evaluate("window.__micSessoes") == sess, "depois de parar, não volta a ouvir")
    confere(await pg.locator("#quinto-chat .entrada textarea").input_value() == "apartamento de 2 quartos em Icaraí", "o texto fica no campo para conferir antes de enviar")
    # segundo toque no microfone para na hora
    await pg.locator("#quinto-chat .mic").click()
    await pg.wait_for_timeout(100)
    await pg.locator("#quinto-chat .mic").click()
    confere(not await pg.evaluate(SR + ".querySelector('.mic').classList.contains('gravando')"), "tocar de novo no microfone para de ouvir")
    await shot(pg, "v12c_microfone_celular")
    # visitante não sabe quanto pode investir
    await pg.locator("#quinto-chat .entrada textarea").fill("")
    await falar(pg, "não sei quanto posso gastar")
    f = "#quinto-chat .ficha:not(.mini) "
    confere(await pg.locator(f + "[name=faixa]").last.input_value() == "nao_sei", "ficha já marca 'Ainda não sei'")
    confere(await pg.locator(f + ".calc").last.is_visible(), "e mostra o link da calculadora")
    confere(not pg.erros, f"sem erros de JavaScript {pg.erros}")
    await ctx.close()


def ultimo_pedido():
    with urllib.request.urlopen(BASE + "/__ultimo") as r:
        return json.loads(r.read())


async def cenario_v13(nav):
    print("\n[v1.3] Ficha não repete, sugestões, WhatsApp pela ficha, título, resumo do WhatsApp")
    ctx = await nav.new_context(viewport={"width": 390, "height": 800}, user_agent=CELULAR, is_mobile=True, has_touch=True,
                                extra_http_headers={"X-Teste-IP": "10.9.9.13"})
    await ctx.add_init_script(INIT)
    pg = await ctx.new_page()
    pg.erros = []
    pg.on("pageerror", lambda e: pg.erros.append(str(e)))
    await pg.goto(BASE + "/")
    # título do cartão sem "| Quinto"
    await falar(pg, "me mostra a lista de imóveis")
    titulos = await pg.evaluate(f"[...{SR}.querySelectorAll('.imovel .titulo')].map(e=>e.textContent)")
    confere(titulos and all("| Quinto" not in t for t in titulos), f"títulos sem '| Quinto' ({titulos})")
    # ficha aberta; o "modelo" abre a mesma ficha de novo: fica só uma
    await falar(pg, "não achei o que procuro")
    confere(await pg.evaluate(f"{SR}.querySelectorAll('.ficha:not(.mini)').length") == 1, "uma ficha aberta")
    await falar(pg, "obrigado, vou encerrar")
    confere(ultimo_pedido().get("fichas") == ["ficha_busca"], f"o chat avisa o servidor que a ficha está aberta ({ultimo_pedido().get('fichas')})")
    confere(await pg.evaluate(f"{SR}.querySelectorAll('.ficha:not(.mini)').length") == 1, "a ficha repetida substitui a anterior (continua uma só)")
    confere(await pg.locator("#quinto-chat .ficha [name=bairros]").input_value() == "Icaraí", "a ficha que fica é a mais recente")
    confere(await pg.evaluate(f"{SR}.querySelector('.sugestoes').children.length") == 0, "sem sugestões por cima da ficha")
    # "Prefiro falar no WhatsApp" usa nome e telefone da própria ficha
    f = "#quinto-chat .ficha "
    await pg.locator(f + "[name=nome]").fill("Antônio Barbosa")
    await pg.locator(f + ".zap").click()
    confere(await pg.evaluate(f"{SR}.querySelectorAll('.mini').length") == 0, "não abre outro quadro de nome e telefone")
    erro = await pg.locator(f + "[data-erro=telefone]").inner_text()
    confere("para abrir o WhatsApp" in erro, f"destaca o telefone na própria ficha ({erro})")
    confere(await pg.evaluate(f"{SR}.activeElement && {SR}.activeElement.name") == "telefone", "cursor vai para o telefone")
    confere(await pg.locator(f + "[data-erro=email]").inner_text() == "", "não cobra o e-mail para o WhatsApp")
    await pg.locator(f + "[name=telefone]").fill("21 97777-6666")
    await pg.locator(f + ".zap").click()
    await pg.wait_for_timeout(300)
    abertos = await pg.evaluate("window.__abertos")
    confere(len(abertos) == 1 and "Aqui%20%C3%A9%20Ant%C3%B4nio" in abertos[0], "abre o WhatsApp com o nome da ficha")
    # recarregar a página: a ficha substituída não volta
    await pg.reload()
    await pg.locator("#quinto-chat .lancador").click()
    await pg.wait_for_timeout(300)
    confere(await pg.evaluate(f"{SR}.querySelectorAll('.ficha:not(.mini)').length") == 1, "depois de recarregar, continua uma ficha só")
    await shot(pg, "v13a_ficha_unica_celular")
    confere(not pg.erros, f"sem erros de JavaScript {pg.erros}")
    await ctx.close()

    # WhatsApp sem o "quero falar com o corretor"
    ctx = await nav.new_context(viewport={"width": 390, "height": 800}, user_agent=CELULAR, is_mobile=True, has_touch=True,
                                extra_http_headers={"X-Teste-IP": "10.9.9.14"})
    await ctx.add_init_script(INIT)
    pg = await ctx.new_page()
    await pg.goto(BASE + "/")
    await falar(pg, "só oi")
    await pg.locator("#quinto-chat .mini [name=nome]").last.fill("Maria")
    await pg.locator("#quinto-chat .mini [name=telefone]").last.fill("21 97777-6666")
    await pg.locator("#quinto-chat .mini .zap").last.click()
    await pg.wait_for_timeout(300)
    from urllib.parse import unquote
    msg = unquote((await pg.evaluate("window.__abertos"))[0].split("text=")[1])
    confere(msg == "Olá, Antônio! Aqui é Maria. Vim pelo assistente do site e gostaria de atendimento.", f"mensagem do WhatsApp limpa ({msg!r})")
    # na página de um imóvel: o código e o link vão junto
    await pg.goto(BASE + "/imovel/4383031/apartamento-venda-niteroi-rj-santa-rosa")
    await pg.evaluate("window.__abertos = []")
    await falar(pg, "só oi")
    await pg.locator("#quinto-chat .zap").last.click()
    await pg.wait_for_timeout(300)
    msg = unquote((await pg.evaluate("window.__abertos"))[0].split("text=")[1])
    confere("#QI1626" in msg and "/imovel/4383031/" in msg, f"na página do imóvel, a mensagem leva o código e o link ({msg!r})")
    # ficha de contato do imóvel -> WhatsApp: leva o link do imóvel
    await pg.evaluate("window.__abertos = []")
    await falar(pg, "quero agendar uma visita")
    f = "#quinto-chat .ficha:not(.mini) "
    await pg.locator(f + ".zap").last.click()
    await pg.wait_for_timeout(300)
    msg = unquote((await pg.evaluate("window.__abertos"))[0].split("text=")[1])
    confere("#QI1626" in msg and "/imovel/4383031/" in msg, f"ficha do imóvel pelo WhatsApp leva código e link ({msg[:120]!r})")
    await ctx.close()


async def cenario_pagina_larga(nav):
    print("\n[v1.3] Site mais largo que a tela do celular (carrossel passando da borda)")
    ctx = await nav.new_context(viewport={"width": 375, "height": 812}, user_agent=CELULAR, is_mobile=True, has_touch=True,
                                extra_http_headers={"X-Teste-IP": "10.9.9.15"})
    await ctx.add_init_script(INIT + """
document.addEventListener('DOMContentLoaded', function () {
  var m = document.createElement('meta'); m.name = 'viewport'; m.content = 'width=device-width, initial-scale=1.0'; document.head.appendChild(m);
  var d = document.createElement('div'); d.style.cssText = 'width:420px;height:20px;background:#ccc'; document.body.prepend(d);
});""")
    pg = await ctx.new_page()
    await pg.goto(BASE + "/")
    await pg.wait_for_timeout(600)
    m = await pg.evaluate(f"""(() => {{ const vv = visualViewport; const r = {SR}.querySelector('.lancador').getBoundingClientRect();
      return {{ iw: innerWidth, vw: vv.width, ol: vv.offsetLeft, ot: vv.offsetTop, vh: vv.height, l: r.left, r: r.right, b: r.bottom }}; }})()""")
    confere(m["iw"] > m["vw"], f"página mais larga que a tela ({m['iw']} > {m['vw']})")
    dentro = m["l"] >= m["ol"] and m["r"] <= m["ol"] + m["vw"] + 0.5 and m["b"] <= m["ot"] + m["vh"] + 0.5
    confere(dentro, f"botão do chat inteiro dentro da área visível ({m})")
    await pg.locator("#quinto-chat .lancador").click()
    await pg.wait_for_timeout(300)
    p = await pg.evaluate(f"(() => {{ const vv = visualViewport; const r = {SR}.querySelector('.painel').getBoundingClientRect(); return {{ w: r.width, vw: vv.width, l: r.left, ol: vv.offsetLeft }}; }})()")
    confere(abs(p["w"] - p["vw"]) < 1 and abs(p["l"] - p["ol"]) < 1, f"painel ocupa exatamente a tela visível ({p})")
    await shot(pg, "v13b_pagina_larga_celular")
    await ctx.close()


async def cenario_v15(nav):
    print("\n[v1.5] Balões por tipo de página e textos sem cidade")
    esperado = {
        "/": "Procurando um imóvel? Posso ajudar.",
        "/imovel/?finalidade=venda&cidade=marica": "Não achou o que procura? O corretor Antônio Quinto busca no mercado para você.",
        "/seu-imovel": "Pensando em vender seu imóvel? O corretor Antônio Quinto cuida de tudo para você.",
        "/financiamento": "Dúvidas sobre financiamento? O corretor Antônio Quinto tem parceria com correspondentes bancários credenciados.",
        "/calculadora-financiamento": "Dúvidas sobre financiamento? O corretor Antônio Quinto tem parceria com correspondentes bancários credenciados.",
        "/correspondente": "Dúvidas sobre financiamento? O corretor Antônio Quinto tem parceria com correspondentes bancários credenciados.",
        "/sobre": "Quer conhecer o trabalho do corretor Antônio Quinto? Posso te ajudar a encontrar seu imóvel.",
        "/noticias": "Gostou do nosso blog? Posso te ajudar a encontrar um imóvel.",
        "/bairro/santa-rosa-niteroi-como-e-morar-no-bairro-id-4145": "Está pesquisando sobre Santa Rosa? Temos 1 imóvel à venda no bairro. Quer ver?",
    }
    for caminho, texto in esperado.items():
        pg = await nova_pagina(nav, 390, 800)
        sep = "&" if "?" in caminho else "?"
        await pg.goto(BASE + caminho + sep + "balao=1")
        await pg.wait_for_timeout(1800)
        t = await balao(pg)
        confere(t == texto, f"{caminho.split('?')[0]}: {t}")
        if caminho == "/seu-imovel":
            await pg.evaluate(SR + ".querySelector('.dica').click()")
            await pg.wait_for_timeout(300)
            sug = await pg.evaluate("[..." + SR + ".querySelectorAll('.sugestoes button')].map(e=>e.textContent)")
            confere(sug == ["Quero vender meu imóvel", "Aceito permuta", "Falar com o corretor"], f"Venda seu Imóvel: botões do assunto ({sug})")
        if caminho == "/":
            await pg.locator("#quinto-chat .lancador").click()
            await pg.wait_for_timeout(300)
            ola = await pg.evaluate("[..." + SR + ".querySelectorAll('.msg.bot .balao')].map(e=>e.textContent).join(' ')")
            confere("Niterói" not in ola, f"abertura do chat sem cidade ({ola[:90]!r})")
        await pg.context.close()

    # link no formato [texto](url) aparece como texto clicável, sem colchetes
    pg = await nova_pagina(nav, 390, 800)
    await pg.goto(BASE + "/")
    await falar(pg, "é seguro comprar imóvel de inventário?")
    links = await pg.evaluate("[...[..." + SR + ".querySelectorAll('.msg.bot')].at(-1).querySelectorAll('a')].map(a=>[a.textContent,a.href])")
    txt = await pg.evaluate("[..." + SR + ".querySelectorAll('.msg.bot')].at(-1).innerText")
    confere(links == [["Leia mais sobre imóvel de inventário", "https://www.quintoimoveis.com.br/noticias/imovel-de-inventario-30260"], ["https://www.quintoimoveis.com.br/financiamento", "https://www.quintoimoveis.com.br/financiamento"]], f"links do agente ({links})")
    confere("[" not in txt and "](" not in txt, f"sem colchetes na mensagem ({txt[:80]!r})")
    await pg.context.close()

    # o chat manda ao agente um trecho do texto da página em que o visitante está
    pg = await nova_pagina(nav, 390, 800)
    await pg.goto(BASE + "/noticia/77/as-ruas-mais-charmosas-de-icarai")
    await falar(pg, "do que fala esta página?")
    t = (ultimo_pedido().get("pagina") or {}).get("texto", "")
    confere("uma das mais arborizadas de Icaraí" in t and "Bairros: Icaraí, Santa Rosa" not in t, f"trecho da página vai para o agente, sem o rodapé ({t[:70]!r})")
    await pg.context.close()


async def cenario_sem_mic(nav):
    print("\n[v1.2] Navegador sem reconhecimento de voz")
    ctx = await nav.new_context(viewport={"width": 1280, "height": 900})
    await ctx.add_init_script("delete window.webkitSpeechRecognition; delete window.SpeechRecognition;")
    pg = await ctx.new_page()
    await pg.goto(BASE + "/")
    await pg.locator("#quinto-chat .lancador").click()
    confere(await pg.locator("#quinto-chat .mic").is_hidden(), "sem suporte, o botão de microfone não aparece")
    await ctx.close()


async def cenario_tag(nav):
    print("\n[4] Tag GTM WhatsApp Inteligente v3")
    if not os.path.exists(os.path.join(os.path.dirname(__file__), "..", "gtm", "whatsapp-inteligente-v3.html")):
        print("  (pulado: a pasta gtm não está neste repositório)")
        return
    pg = await nova_pagina(nav)
    await pg.goto(BASE + "/imovel/4383031/apartamento-venda-niteroi-rj-santa-rosa")
    await pg.wait_for_timeout(500)
    antes = len([r for r in registros() if "acao=whats" in r["rota"]])
    # link direto do rodapé -> mensagem personalizada
    await pg.locator("#link-rodape").click()
    abertos = await pg.evaluate("window.__abertos")
    t = urllib.parse.unquote(abertos[-1].split("text=")[1]) if abertos else ""
    confere(t.startswith("Olá, Antônio! Vi o apartamento #QI1626 de 2 quartos em Santa Rosa (na Rua Doutor Mário Viana), Niterói no site da Quinto Imóveis e gostaria de mais informações."), f"link direto com mensagem personalizada: {t!r}")
    confere(t.endswith("/imovel/4383031/apartamento-venda-niteroi-rj-santa-rosa"), "link do imóvel no fim da mensagem")
    # compartilhar não é sequestrado
    prevenido = await pg.evaluate("""(()=>{const a=document.getElementById('compartilhar');let p=null;
      document.addEventListener('click',e=>{p=e.defaultPrevented;e.preventDefault();},{once:true});
      a.click();return p;})()""")
    confere(prevenido is False and len(await pg.evaluate("window.__abertos")) == 1, "botão Compartilhar volta a funcionar normalmente")
    # botão flutuante abre a janelinha nativa
    await pg.locator("#btwhatsapp").click()
    confere(await pg.locator(".chat_window").is_visible(), "botão verde abre a janelinha do WhatsApp Lead")
    await pg.locator("#frmAPPWhats [name=nome]").fill("João Pedro")
    await pg.locator("#frmAPPWhats [name=telefone]").fill("(21) 97777-6666")
    await pg.locator("#frmAPPWhats_btnsend").click()
    await pg.wait_for_timeout(800)
    abertos = await pg.evaluate("window.__abertos")
    t = urllib.parse.unquote(abertos[-1].split("text=")[1])
    confere(t.startswith("Olá, Antônio! Aqui é João. Vi o apartamento #QI1626"), "WhatsApp Lead abre com mensagem personalizada e nome")
    zap = [r for r in registros() if "acao=whats" in r["rota"]]
    confere(len(zap) == antes + 1 and campos(zap[-1]["corpo"]).get("imovel") == "4383031", "contato gravado no CRM, ligado ao imóvel")
    confere(pg.url.endswith("santa-rosa"), "a página não sai do lugar")
    # validação nativa continua valendo
    await pg.locator("#btwhatsapp").click()
    await pg.locator("#frmAPPWhats [name=nome]").fill("Ana")
    await pg.locator("#frmAPPWhats [name=telefone]").fill("(21) 9999")
    await pg.locator("#frmAPPWhats_btnsend").click()
    await pg.wait_for_timeout(400)
    confere(len([r for r in registros() if "acao=whats" in r["rota"]]) == antes + 1, "telefone incompleto é barrado pelo próprio ImobiBrasil")
    dl = await pg.evaluate("(window.dataLayer||[]).filter(e=>e.event==='whatsapp_click').map(e=>e.whatsapp_origem)")
    confere(dl == ["link_direto", "whatsapp_lead"], f"evento whatsapp_click para o GA4 ({dl})")
    confere(not pg.erros, f"sem erros de JavaScript {pg.erros}")
    await pg.context.close()


async def balao(pg):
    return await pg.evaluate(SR + ".querySelector('.dica').hidden ? null : " + SR + ".querySelector('.dica-texto').textContent")


async def cenario_baloes(nav):
    print("\n[balões de convite]")
    # 1a. descrição chega antes dos 20 s
    pg = await nova_pagina(nav)
    await pg.goto(BASE + "/imovel/4383031/apartamento-venda-niteroi-rj-santa-rosa")
    await pg.wait_for_timeout(1500)
    confere(await balao(pg) is None, "nada aparece logo ao chegar")
    await pg.evaluate("document.getElementById('desc_descricao').scrollIntoView({block:'center'})")
    await pg.wait_for_timeout(700)
    t = await balao(pg)
    confere(t == "Gostou deste imóvel? Tiro suas dúvidas e agendo sua visita.", f"ao chegar na descrição: balão do imóvel ({t})")
    await shot(pg, "balao-computador")
    # clicar abre o chat continuando o assunto
    await pg.evaluate(SR + ".querySelector('.dica').click()")
    await pg.wait_for_timeout(300)
    msgs = await pg.evaluate("[..." + SR + ".querySelectorAll('.msg.bot .balao')].map(e=>e.textContent)")
    sug = await pg.evaluate("[..." + SR + ".querySelectorAll('.sugestoes button')].map(e=>e.textContent)")
    confere(msgs == ["Olá! Sou o assistente virtual da Quinto Imóveis. Por onde prefere começar?"], f"clique no balão abre o chat com a pergunta ({msgs})")
    confere(sug == ["Quero conhecer o imóvel", "Tenho uma pergunta", "Ver opções semelhantes"], f"sugestões do balão aparecem ({sug})")
    dl = await pg.evaluate("(window.dataLayer||[]).filter(e=>e.event==='quinto_chat').map(e=>e.quinto_chat_acao)")
    confere("balao_exibido" in dl and "balao_clicado" in dl, f"eventos do balão no GA4 ({dl})")
    # depois de abrir o chat, o balão continua acompanhando nas próximas páginas
    await pg.goto(BASE + "/imovel/4378274/apartamento-venda-niteroi-rj-icarai?balao=1")
    await pg.wait_for_timeout(2000)
    t = await balao(pg)
    confere((t or "").startswith("Gostou deste imóvel"), f"depois de abrir o chat, o balão volta na próxima página ({t})")
    # abriu o chat nesta página e voltou a ela depois (ou recarregou): o balão aparece de novo
    await pg.goto(BASE + "/imovel/4383031/apartamento-venda-niteroi-rj-santa-rosa?balao=1")
    await pg.wait_for_timeout(1800)
    confere(await balao(pg) is not None, "voltar a uma página onde já abriu o chat: o balão aparece de novo")
    await pg.goto(BASE + "/imovel/4378274/apartamento-venda-niteroi-rj-icarai?balao=1")
    await pg.wait_for_timeout(1800)
    # com a conversa já começada, o clique no balão não repete o "Olá! Sou o assistente"
    await pg.evaluate(SR + ".querySelector('.dica').click()")
    await pg.wait_for_timeout(300)
    ultima = await pg.evaluate("[..." + SR + ".querySelectorAll('.msg.bot .balao')].at(-1).textContent")
    confere(ultima == "Por onde prefere começar?", f"no meio da conversa, sem nova apresentação ({ultima[:40]!r})")
    await pg.context.close()

    # 1b. sem rolar: aparece pelo tempo (aqui 2 s no lugar de 20 s)
    pg = await nova_pagina(nav, 390, 800)
    await pg.goto(BASE + "/imovel/4383031/apartamento-venda-niteroi-rj-santa-rosa?balao=2")
    await pg.wait_for_timeout(1200)
    confere(await balao(pg) is None, "antes do tempo, nada")
    await pg.wait_for_timeout(1500)
    confere((await balao(pg) or "").startswith("Gostou deste imóvel"), "sem rolar, aparece pelo tempo (celular)")
    caixa = await pg.evaluate("(()=>{const d=" + SR + ".querySelector('.dica').getBoundingClientRect(); const z=document.getElementById('btwhatsapp').getBoundingClientRect(); const l=" + SR + ".querySelector('.lancador').getBoundingClientRect(); const sobre=(a,b)=>!(a.right<=b.left||b.right<=a.left||a.bottom<=b.top||b.bottom<=a.top); return {zap:sobre(d,z), botao:sobre(d,l), dentro: d.left>=0 && d.right<=innerWidth}})()")
    confere(caixa == {"zap": False, "botao": False, "dentro": True}, f"no celular o balão não cobre o WhatsApp nem o botão do chat ({caixa})")
    await shot(pg, "balao-celular")
    # 2. terceiro imóvel: convite para a busca personalizada
    await pg.goto(BASE + "/imovel/1111111/apartamento-venda-niteroi-rj-inga?balao=1")
    await pg.wait_for_timeout(1600)
    await pg.goto(BASE + "/imovel/2222222/apartamento-venda-niteroi-rj-centro?balao=1")
    await pg.wait_for_timeout(1600)
    t = await balao(pg)
    confere(t == "Ainda não achou o ideal? Me diga o que procura que o corretor Antônio Quinto busca no mercado para você.", f"no 3º imóvel: convite para a busca ({t})")
    # sem limite por visita: o 4º imóvel também tem balão
    await pg.goto(BASE + "/imovel/3333333/apartamento-venda-niteroi-rj-centro?balao=1")
    await pg.wait_for_timeout(1600)
    confere((await balao(pg) or "").startswith("Gostou deste imóvel"), "balão em toda página nova (4º imóvel)")
    await pg.wait_for_timeout(2500)
    confere(await balao(pg) is not None, "o balão fica na tela até a pessoa clicar ou fechar")
    await pg.context.close()

    # 3. fechar no X encerra os convites; aviso de cookies segura o balão
    pg = await nova_pagina(nav)
    await pg.add_init_script("document.addEventListener('DOMContentLoaded',()=>{const a=document.createElement('div');a.id='aviso_privacidade';a.style.cssText='position:fixed;bottom:60px;left:20px;right:20px;height:60px;background:#222;display:flex';document.body.appendChild(a);})")
    await pg.goto(BASE + "/imovel/4383031/apartamento-venda-niteroi-rj-santa-rosa?balao=1")
    await pg.wait_for_timeout(2000)
    confere(await balao(pg) is not None, "com o aviso de cookies na tela, o balão aparece no tempo normal (sem esperar o aviso)")
    pos = await pg.evaluate("(()=>{const d=" + SR + ".querySelector('.dica').getBoundingClientRect(); const a=document.getElementById('aviso_privacidade').getBoundingClientRect(); return d.bottom <= a.top})()")
    confere(pos, "e fica acima do aviso")
    await pg.evaluate(SR + ".querySelector('.fechar-dica').click()")
    confere(await balao(pg) is None, "fechou no X: some")
    await pg.goto(BASE + "/imovel/1111111/apartamento-venda-niteroi-rj-inga?balao=1")
    await pg.evaluate("document.getElementById('aviso_privacidade').style.display='none'")  # cookies já aceitos
    await pg.wait_for_timeout(1800)
    confere(await balao(pg) is not None, "fechou no X: volta na próxima página")
    await pg.context.close()

    # 3a. aviso de cookies escondido fora da tela (já aceito) não segura o balão (computador)
    pg = await nova_pagina(nav)
    await pg.add_init_script("document.addEventListener('DOMContentLoaded',()=>{const a=document.createElement('div');a.id='aviso_privacidade';a.style.cssText='position:fixed;bottom:0;left:0;right:0;height:80px;background:#222;transform:translateY(200%)';document.body.appendChild(a);})")
    await pg.goto(BASE + "/imovel/4383031/apartamento-venda-niteroi-rj-santa-rosa?balao=1")
    await pg.wait_for_timeout(1800)
    confere(await balao(pg) is not None, "aviso de cookies escondido fora da tela: o balão aparece no computador")
    await pg.context.close()
    # 3a2. aviso de cookies que nunca é aceito: depois do tempo máximo, o balão aparece acima dele
    pg = await nova_pagina(nav)
    await pg.add_init_script("document.addEventListener('DOMContentLoaded',()=>{const a=document.createElement('div');a.id='aviso_privacidade';a.style.cssText='position:fixed;bottom:0;left:0;right:0;height:90px;background:#222;z-index:99999';document.body.appendChild(a);})")
    await pg.goto(BASE + "/imovel/4383031/apartamento-venda-niteroi-rj-santa-rosa?balao=1")
    await pg.wait_for_timeout(1800)
    confere(await balao(pg) is not None, "aviso que não some: o balão aparece no tempo normal")
    pos = await pg.evaluate("(()=>{const d=" + SR + ".querySelector('.dica').getBoundingClientRect(); const a=document.getElementById('aviso_privacidade').getBoundingClientRect(); return {d:d.bottom, a:a.top}})()")
    confere(pos["d"] <= pos["a"], f"e fica acima do aviso, sem ser coberto ({pos})")
    await shot(pg, "v142_balao_acima_cookies")
    await pg.evaluate("document.getElementById('aviso_privacidade').style.display='none'")
    await pg.wait_for_timeout(1300)
    volta = await pg.evaluate(SR + ".querySelector('.dica').style.bottom")
    confere(volta == "", f"aviso aceito: o balão volta para o lugar normal ({volta!r})")
    await pg.context.close()

    # 3b. fechou no X e continuou na mesma página: volta depois do tempo (aqui 3 s no lugar de 3 min)
    pg = await nova_pagina(nav, 390, 800)
    await pg.goto(BASE + "/imovel/4383031/apartamento-venda-niteroi-rj-santa-rosa?balao=1&volta=0.05")
    await pg.wait_for_timeout(1500)
    await pg.evaluate(SR + ".querySelector('.fechar-dica').click()")
    await pg.wait_for_timeout(1500)
    confere(await balao(pg) is None, "na mesma página, não volta logo")
    await pg.reload()
    await pg.wait_for_timeout(1300)
    confere(await balao(pg) is None, "recarregar a página não traz o balão antes do tempo")
    await pg.wait_for_timeout(2500)
    confere(await balao(pg) is not None, "na mesma página, volta depois do tempo")
    await pg.context.close()

    # 5. notícias: cita os imóveis da rua (ou do bairro) de que o texto fala; o rodapé não conta
    pg = await nova_pagina(nav, 390, 800)
    await pg.goto(BASE + "/noticia/77/as-ruas-mais-charmosas-de-icarai?balao=1")
    await pg.wait_for_timeout(1800)
    t = await balao(pg)
    confere(t == "Temos 1 imóvel à venda na Rua Otávio Carneiro, em Icaraí. Quer ver?", f"notícia sobre uma rua: cita o imóvel da rua ({t})")
    await shot(pg, "v14_balao_noticia_celular")
    await pg.evaluate(SR + ".querySelector('.dica').click()")
    await pg.wait_for_timeout(300)
    sug = await pg.evaluate("[..." + SR + ".querySelectorAll('.sugestoes button')].map(e=>e.textContent)")
    confere(sug == ["Mostrar os imóveis da Rua Otávio Carneiro", "Imóveis em Icaraí", "Falar com o corretor"], f"sugestões da rua ({sug})")
    await pg.context.close()
    pg = await nova_pagina(nav, 390, 800)
    await pg.goto(BASE + "/noticia/78/morar-em-santa-rosa?balao=1")
    await pg.wait_for_timeout(1800)
    t = await balao(pg)
    confere(t == "Está pesquisando sobre Santa Rosa? Temos 1 imóvel à venda no bairro. Quer ver?", f"notícia sobre um bairro ({t})")
    # 6. lista de imóveis
    await pg.goto(BASE + "/cat/apartamentos?balao=1")
    await pg.wait_for_timeout(1600)
    t = await balao(pg)
    confere(t == "Não achou o que procura? O corretor Antônio Quinto busca no mercado para você.", f"lista de imóveis ({t})")
    await pg.context.close()

    # 4. saída (computador) e quem já chamou no WhatsApp
    pg = await nova_pagina(nav)
    await pg.goto(BASE + "/")
    await pg.wait_for_timeout(5300)
    await pg.mouse.move(600, 300)
    await pg.mouse.move(600, -5)
    await pg.evaluate("document.dispatchEvent(new MouseEvent('mouseout',{clientY:-1,relatedTarget:null,bubbles:true}))")
    await pg.wait_for_timeout(300)
    t = await balao(pg)
    confere(t == "Antes de ir: quer que eu te avise de imóveis parecidos?", f"intenção de saída no computador ({t})")
    await pg.context.close()
    pg = await nova_pagina(nav)
    await pg.goto(BASE + "/imovel/4383031/apartamento-venda-niteroi-rj-santa-rosa?balao=2")
    await pg.locator("#btwhatsapp").click()
    await pg.locator("#frmAPPWhats [name=nome]").fill("Teste")
    await pg.locator("#frmAPPWhats [name=telefone]").fill("(21) 97777-6666")
    await pg.locator("#frmAPPWhats_btnsend").click()
    await pg.wait_for_timeout(2600)
    confere(await balao(pg) is None, "quem já mandou WhatsApp não recebe convite")
    confere(not pg.erros, f"sem erros de JavaScript {pg.erros}")
    await pg.context.close()


async def cenario_conversa_longa(nav):
    print("\n[conversa longa: limite de 30 mensagens]")
    pg = await nova_pagina(nav, 390, 800)
    enviados = []
    pg.on("request", lambda r: enviados.append(json.loads(r.post_data)) if r.url.endswith("/chat") and r.method == "POST" else None)
    await pg.goto(BASE + "/")
    for i in range(1, 31):
        await falar(pg, f"pergunta numero {i} sobre apartamentos")
    rodadas = [e.get("rodada") for e in enviados]
    confere(rodadas == list(range(1, 31)), f"o chat informa o número da mensagem ({rodadas[:3]}...{rodadas[-1:]})")
    confere(all(e.get("contato") is False for e in enviados), "e que ainda não houve contato")
    confere(await pg.locator("#quinto-chat .entrada textarea").is_disabled(), "depois da 30ª o campo de mensagem trava")
    f = "#quinto-chat .ficha "
    titulo = await pg.locator(f + ".ficha-titulo").inner_text()
    confere(titulo.strip() == "Falar com o corretor", f"ficha para falar com o corretor ({titulo.strip()})")
    msg = await pg.locator(f + "[name=mensagem]").input_value()
    confere(msg.startswith("Conversei com o assistente do site e quero falar com o corretor.\nO que eu procuro: pergunta numero 27"), "mensagem com o resumo do que a pessoa perguntou")
    zap = await pg.evaluate("[..." + SR + ".querySelectorAll('.zap')].map(b=>b.textContent.trim())")
    confere(zap == ["Prefiro falar no WhatsApp"], f"botão do WhatsApp na ficha ({zap})")
    dl = await pg.evaluate("(window.dataLayer||[]).filter(e=>e.event==='quinto_chat').map(e=>e.quinto_chat_acao)")
    confere("limite_conversa" in dl, "evento limite_conversa no GA4")
    await shot(pg, "limite_conversa_celular")
    # nova mensagem não sai mais
    antes = len(enviados)
    await pg.evaluate(SR + ".querySelector('.entrada textarea').disabled=false")
    await pg.locator("#quinto-chat .entrada textarea").fill("mais uma")
    await pg.keyboard.press("Enter")
    await pg.wait_for_timeout(500)
    confere(len(enviados) == antes, "nenhuma chamada nova à IA depois do limite")
    # a ficha leva ao Fale Conosco
    await pg.locator(f + "[name=nome]").fill("Paula Souza")
    await pg.locator(f + "[name=telefone]").type("21988887777")
    await pg.locator(f + "[name=email]").fill("paula@exemplo.com")
    await pg.locator(f + ".enviar-ficha").click()
    await pg.wait_for_url("**/contato", timeout=5000)
    await pg.wait_for_timeout(900)
    m = await pg.locator("#frmContato [name=mensagem]").input_value()
    confere(m.startswith("Conversei com o assistente do site"), "Fale Conosco preenchido com o resumo")
    await pg.locator("#quinto-chat .lancador").click()
    confere(await pg.locator("#quinto-chat .entrada textarea").is_disabled(), "em outra página o chat continua encerrado")
    confere(not pg.erros, f"sem erros de JavaScript {pg.erros}")
    await pg.context.close()


async def cenario_janela_zap(nav):
    print("\n[janelinha do WhatsApp] Janelinha do WhatsApp Lead no celular: o chat sai da frente do enviar")
    pg = await nova_pagina(nav, 375, 700)
    await pg.goto(BASE + "/imovel/4383031/apartamento-venda-niteroi-rj-santa-rosa")
    await pg.wait_for_timeout(500)
    # como no site real no celular: janelinha na largura da tela, com o enviar no canto inferior direito
    await pg.add_style_tag(content=".chat_window{left:0!important;right:0!important;bottom:0!important;height:150px;z-index:10001!important}"
                           "#frmAPPWhats_btnsend{position:absolute;right:18px;bottom:24px;width:56px;height:56px}")
    lanc = pg.locator("#quinto-chat .lancador")
    # site em ISO-8859-1 e widget servido sem charset (Cloudflare): os acentos têm de aparecer certos
    txt = await pg.evaluate(SR + ".querySelector('.mensagens').textContent")
    confere("Olá! Sou o assistente virtual" in txt and "Ã" not in txt, f"acentos legíveis no chat ({txt[:50]!r})")
    confere(await lanc.is_visible(), "botão do chat visível antes de abrir o WhatsApp")
    # janelinha visível sem ninguém tocar no WhatsApp (ex.: o site deixa ela montada): o chat NÃO some
    await pg.evaluate("document.querySelector('.chat_window').style.display='block'")
    await pg.wait_for_timeout(400)
    confere(await lanc.is_visible(), "sem toque no botão do WhatsApp, o chat continua na tela")
    await pg.evaluate("document.querySelector('.chat_window').style.display='none'")
    await pg.locator("#btwhatsapp").click()
    await pg.wait_for_timeout(300)
    confere(not await lanc.is_visible(), "com a janelinha do WhatsApp aberta, o botão do chat some")
    frente = await pg.evaluate("(()=>{const b=document.getElementById('frmAPPWhats_btnsend').getBoundingClientRect(); const e=document.elementFromPoint(b.left+b.width/2,b.top+b.height/2); return e&&e.id})()")
    confere(frente == "frmAPPWhats_btnsend", f"o enviar do WhatsApp fica livre para o toque ({frente})")
    await pg.locator("#frmAPPWhats [name=nome]").fill("Rita Lima")
    await pg.locator("#frmAPPWhats [name=telefone]").fill("(21) 97777-5555")
    await pg.locator("#frmAPPWhats_btnsend").click()
    await pg.wait_for_timeout(600)
    confere(not await pg.locator(".chat_window").is_visible(), "a janelinha fecha depois de enviar")
    confere(await lanc.is_visible(), "o botão do chat volta quando a janelinha fecha")
    confere(not pg.erros, f"sem erros de JavaScript {pg.erros}")
    await pg.context.close()


async def cenario_conversa_guardada(nav):
    print("\n[conversa guardada 30 dias, em todas as abas]")
    pg = await nova_pagina(nav, 390, 800)
    enviados = []
    pg.on("request", lambda r: enviados.append(json.loads(r.post_data)) if r.url.endswith("/chat") and r.method == "POST" else None)
    await pg.goto(BASE + "/")
    await falar(pg, "quero ver a lista de imóveis")
    await falar(pg, "prefiro whatsapp")
    await pg.locator("#quinto-chat .mini [name=nome]").last.fill("Maria")
    await pg.locator("#quinto-chat .mini [name=telefone]").last.fill("21 97777-6666")
    await pg.locator("#quinto-chat .mini .zap").last.click()
    await pg.wait_for_timeout(400)
    guardada = await pg.evaluate("localStorage.getItem('quintoChat.v3')")
    confere("97777" not in guardada and "Maria" not in guardada, "nome e telefone NÃO ficam guardados por 30 dias")
    confere("97777" in (await pg.evaluate("sessionStorage.getItem('quintoChat.sessao')") or ""), "nome e telefone ficam só na aba (para preencher as fichas)")
    confere(await pg.locator("#quinto-chat .nova").is_visible(), "botão Nova conversa aparece quando há conversa")
    await shot(pg, "conversa_cabecalho_nova_celular")
    # outra aba (cartão de imóvel aberto em aba nova): a conversa continua lá
    pg2 = await pg.context.new_page()
    pg2.erros = []
    pg2.on("pageerror", lambda e: pg2.erros.append(str(e)))
    pg2.on("request", lambda r: enviados.append(json.loads(r.post_data)) if r.url.endswith("/chat") and r.method == "POST" else None)
    await pg2.goto(BASE + "/imovel/4383031/apartamento-venda-niteroi-rj-santa-rosa")
    await pg2.wait_for_timeout(500)
    await pg2.locator("#quinto-chat .lancador").click()
    txt = await pg2.evaluate(SR + ".querySelector('.mensagens').innerText")
    confere("quero ver a lista de imóveis" in txt and "#QI1626" in txt, "em outra aba, a conversa aparece inteira")
    await pg2.locator("#quinto-chat .entrada textarea").fill("e esse aqui, quanto custa o condomínio?")
    await pg2.keyboard.press("Enter")
    await pg2.wait_for_timeout(700)
    ult = enviados[-1]
    confere(len(ult["mensagens"]) >= 5 and ult["mensagens"][0]["content"] == "quero ver a lista de imóveis", f"a IA recebe a conversa anterior ({len(ult['mensagens'])} mensagens)")
    confere(ult["rodada"] == 3 and ult.get("voltou_horas", 0) < 1, f"continua a contagem ({ult['rodada']}) e sabe que não houve pausa")
    # a primeira aba, ao abrir o chat, mostra o que foi dito na outra
    await pg.locator("#quinto-chat .fechar").click()
    await pg.locator("#quinto-chat .lancador").click()
    confere("quanto custa o condomínio" in await pg.evaluate(SR + ".querySelector('.mensagens').innerText"), "a primeira aba se atualiza ao reabrir o chat")
    # Nova conversa
    await pg2.locator("#quinto-chat .nova").click()
    bal = await pg2.evaluate("[..." + SR + ".querySelectorAll('.mensagens .msg')].length")
    confere(bal == 1 and await pg2.locator("#quinto-chat .nova").is_hidden(), "Nova conversa limpa tudo e volta à saudação")
    confere(json.loads(await pg2.evaluate("localStorage.getItem('quintoChat.v3')"))["dados"]["historico"] == [], "e apaga a conversa guardada")
    # voltou 3 dias depois: marca de retomada, cartões conferidos com o catálogo, IA avisada
    tres_dias = "Date.now()-3*24*3600*1000"
    await pg2.evaluate("""(()=>{const g=JSON.parse(localStorage.getItem('quintoChat.v3'));
      g.dados.historico=[{role:'user',content:'apartamento em santa rosa'},{role:'assistant',content:'Veja: #QI1626 #QI9999'}];
      g.dados.vistas=[{de:'eu',texto:'apartamento em santa rosa'},{de:'bot',texto:'Veja:',imoveis:[{id:'4383031',codigo:'QI1626',titulo:'Velho',preco:350000,url:'/x'},{id:'1',codigo:'QI9999',titulo:'Vendido',preco:500000,url:'/y'}]}];
      g.dados.rodada=1; g.dados.ultimaMsg=""" + tres_dias + """; g.dados.cartoesEm=0; g.salvoEm=Date.now();
      localStorage.setItem('quintoChat.v3', JSON.stringify(g));})()""")
    await pg2.reload()
    await pg2.wait_for_timeout(1200)
    await pg2.locator("#quinto-chat .lancador").click()
    marca = await pg2.evaluate("(" + SR + ".querySelector('.retomada')||{}).textContent||''")
    confere(marca.startswith("Conversa de") and "continue de onde parou" in marca, f"marca de conversa retomada ({marca!r})")
    precos = await pg2.evaluate("[..." + SR + ".querySelectorAll('.imovel .preco')].map(e=>e.textContent)")
    confere(precos == ["R$ 400.000", "Saiu do site"], f"cartões atualizados pelo catálogo ({precos})")
    await shot(pg2, "conversa_retomada_celular")
    await pg2.locator("#quinto-chat .entrada textarea").fill("voltei, ainda tem?")
    await pg2.keyboard.press("Enter")
    await pg2.wait_for_timeout(700)
    confere(70 <= enviados[-1].get("voltou_horas", 0) <= 74, f"a IA sabe que ele voltou depois de 3 dias ({enviados[-1].get('voltou_horas')} h)")
    # passou de 30 dias: a conversa some
    await pg2.evaluate("(()=>{const g=JSON.parse(localStorage.getItem('quintoChat.v3')); g.dados.ultimaMsg=Date.now()-31*24*3600*1000; localStorage.setItem('quintoChat.v3', JSON.stringify(g));})()")
    await pg2.reload()
    await pg2.wait_for_timeout(600)
    confere(await pg2.evaluate("[..." + SR + ".querySelectorAll('.mensagens .msg')].length") == 1, "depois de 30 dias sem mensagem, a conversa é apagada")
    confere(not pg.erros and not pg2.erros, f"sem erros de JavaScript {pg.erros + pg2.erros}")
    await pg.context.close()


async def main():
    async with async_playwright() as p:
        nav = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        for c in (cenario_busca, cenario_imovel, cenario_venda_e_whatsapp, cenario_tag, cenario_baloes, cenario_conversa_longa, cenario_v12, cenario_v13, cenario_pagina_larga, cenario_v15, cenario_sem_mic, cenario_janela_zap, cenario_conversa_guardada):
            try:
                await c(nav)
            except Exception as e:  # noqa: BLE001
                falhas.append(f"{c.__name__}: {e}")
                print("  ERRO", c.__name__, e)
        await nav.close()
    print(f"\n{'TUDO CERTO' if not falhas else str(len(falhas)) + ' FALHA(S)'}")
    sys.exit(1 if falhas else 0)


asyncio.run(main())
