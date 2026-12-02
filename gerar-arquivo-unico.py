#!/usr/bin/env python3
"""Gera tempo-agora.html (versão arquivo único, JS embutido) a partir de
index.html + thermo.js + nowcast.js + combina.js + narrativa.js + app.js + como.js, para as duas versões nunca divergirem.

Uso: python3 gerar-arquivo-unico.py
"""
import base64
import pathlib
import re

RAIZ = pathlib.Path(__file__).resolve().parent


def main():
    html = (RAIZ / 'index.html').read_text(encoding='utf-8')

    # Sem PWA no arquivo único: tira manifest e ícone da tela inicial; ícone da aba vira data URI.
    html = re.sub(r'<link rel="manifest"[^>]*>\n?', '', html)
    html = re.sub(r'<link rel="apple-touch-icon"[^>]*>\n?', '', html)
    svg = base64.b64encode((RAIZ / 'icon.svg').read_bytes()).decode()
    html = html.replace('href="icon.svg"', f'href="data:image/svg+xml;base64,{svg}"')

    def embutir(m):
        js = (RAIZ / m.group(1)).read_text(encoding='utf-8').replace('</script', '<\\/script')
        return f'<script>\n{js}\n</script>'

    html, n = re.subn(r'<script src="([a-z]+\.js)"></script>', embutir, html)
    if n != 6:
        raise SystemExit(f'esperava 6 scripts locais em index.html, achei {n}')

    (RAIZ / 'tempo-agora.html').write_text(html, encoding='utf-8')
    print(f'tempo-agora.html gerado ({len(html.encode()) // 1024} KB)')


if __name__ == '__main__':
    main()
