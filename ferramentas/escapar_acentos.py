"""
Deixa o widget só com caracteres ASCII: cada letra acentuada vira \\uXXXX.
O site do ImobiBrasil é ISO-8859-1 e a Cloudflare não informa a codificação do arquivo;
sem isso, o navegador embaralha os acentos. Rode depois de editar o widget:
    python ferramentas/escapar_acentos.py widget/quinto-chat.js
"""
import sys

MARCA = "  // arquivo so com caracteres ASCII (acentos escritos como \\u00E1): aparece certo mesmo em site ISO-8859-1\n"


def escapar(c):
    if ord(c) < 128:
        return c
    b = c.encode("utf-16-be")
    return "".join("\\u%02X%02X" % (b[i], b[i + 1]) for i in range(0, len(b), 2))


for caminho in sys.argv[1:]:
    s = open(caminho, encoding="utf-8").read()
    if MARCA not in s:
        s = s.replace('(function () {\n  "use strict";\n', '(function () {\n  "use strict";\n' + MARCA, 1)
    novo = "".join(escapar(c) for c in s)
    open(caminho, "w", encoding="ascii").write(novo)
    print(caminho, "ok:", sum(1 for c in s if ord(c) > 127), "caracteres convertidos")
