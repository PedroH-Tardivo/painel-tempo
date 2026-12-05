"""Funções comuns do robô: HTTP com novas tentativas, datas, distâncias e arquivos CSV por dia."""
import csv
import datetime as dt
import json
import math
import os
import pathlib
import time

import requests

UA = 'Mozilla/5.0 (compatible; robo-meteo/1.0)'
SESSAO = requests.Session()
SESSAO.headers['User-Agent'] = UA

# Ponto principal do painel
CAMPO_MOURAO = {'id': 'campo-mourao', 'nome': 'Campo Mourão', 'lat': -24.0458, 'lon': -52.3831, 'ibge': '4104303', 'tipo': 'cidade'}


def get(url, tentativas=3, timeout=40, **kw):
    """GET com novas tentativas em falha de rede, 5xx e 429. Devolve requests.Response (ou levanta)."""
    erro = None
    for k in range(tentativas):
        try:
            r = SESSAO.get(url, timeout=timeout, **kw)
            if r.status_code < 500 and r.status_code != 429:
                return r
            erro = RuntimeError(f'HTTP {r.status_code} em {url[:90]}')
        except requests.RequestException as e:
            erro = e
        time.sleep(2 * (k + 1))
    raise erro


def get_json(url, **kw):
    r = get(url, **kw)
    r.raise_for_status()
    return r.json()


def km(lat1, lon1, lat2, lon2):
    """Distância aproximada (equiretangular), igual à do site."""
    R = math.pi / 180
    x = (lon2 - lon1) * R * math.cos((lat1 + lat2) / 2 * R)
    y = (lat2 - lat1) * R
    return 6371 * math.hypot(x, y)


def agora_utc():
    return dt.datetime.now(dt.timezone.utc)


def iso_min(t):
    """'2026-12-02T07:00Z' — mesmo formato do previsao.mjs."""
    return t.astimezone(dt.timezone.utc).strftime('%Y-%m-%dT%H:%MZ')


def parse_iso(s):
    return dt.datetime.strptime(s, '%Y-%m-%dT%H:%MZ').replace(tzinfo=dt.timezone.utc)


def arquivo_do_dia(base, pasta, t):
    t = t.astimezone(dt.timezone.utc)
    return pathlib.Path(base) / pasta / f'{t:%Y}' / f'{t:%m}' / f'{t:%d}.csv'


def ler_csvs(base, pasta, dias):
    """Lê as linhas (dicts) dos últimos `dias` dias de uma pasta de CSVs diários (inclui arquivos _2, _3…)."""
    hoje = agora_utc().date()
    linhas = []
    for d in range(dias + 1):
        dia = hoje - dt.timedelta(days=d)
        pasta_mes = pathlib.Path(base) / pasta / f'{dia:%Y}' / f'{dia:%m}'
        for arq in sorted(pasta_mes.glob(f'{dia:%d}*.csv')):
            with open(arq, newline='', encoding='utf-8') as f:
                linhas.extend(csv.DictReader(f))
    return linhas


def acrescentar_csv(arq, campos, linhas, chave):
    """Acrescenta linhas a um CSV diário sem repetir a chave (tupla de campos).
    Se o arquivo do dia já existe com OUTRO cabeçalho (colunas novas), grava num irmão DD_2.csv, DD_3.csv…
    com o cabeçalho certo (ler_csvs lê todos); a chave não se repete entre os irmãos."""
    if not linhas:
        return 0
    arq = pathlib.Path(arq)
    arq.parent.mkdir(parents=True, exist_ok=True)
    ja, destino = set(), None
    for k in range(1, 50):
        irmao = arq if k == 1 else arq.with_name(f'{arq.stem}_{k}{arq.suffix}')
        if not irmao.exists():
            destino = destino or irmao
            break
        with open(irmao, newline='', encoding='utf-8') as f:
            leitor = csv.DictReader(f)
            if leitor.fieldnames == campos and destino is None:
                destino = irmao
            for r in leitor:
                if all(c in r for c in chave):
                    ja.add(tuple(r[c] for c in chave))
    novas = [l for l in linhas if tuple(str(l[c]) for c in chave) not in ja]
    if not novas or destino is None:
        return 0
    novo = not destino.exists()
    with open(destino, 'a', newline='', encoding='utf-8') as f:
        w = csv.DictWriter(f, fieldnames=campos, lineterminator='\n')
        if novo:
            w.writeheader()
        w.writerows(novas)
    return len(novas)


def salvar_json(arq, obj):
    arq = pathlib.Path(arq)
    arq.parent.mkdir(parents=True, exist_ok=True)
    tmp = arq.with_suffix('.tmp')
    tmp.write_text(json.dumps(obj, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    os.replace(tmp, arq)


def num(v):
    try:
        x = float(v)
        return x if math.isfinite(x) else None
    except (TypeError, ValueError):
        return None
