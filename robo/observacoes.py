"""Coleta o que realmente aconteceu (chuva por hora) em cada ponto.

Uso: python robo/observacoes.py <pasta da branch dados>
Grava obs/AAAA/MM/DD.csv (alvo = fim da hora em UTC; mm na hora):
  - INMET  (/estacao/proxima/{ibge}): devolve só a ÚLTIMA hora; por isso o robô roda toda hora.
  - CEMADEN (pluviômetros): só com os segredos CEMADEN_EMAIL e CEMADEN_SENHA (cadastro grátis no PED).
            Usa acumulados históricos, então recupera horas perdidas. Em Campo Mourão, vira a verdade principal.
  - REDEMET STSC (trovoadas detectadas): só com o segredo REDEMET_API_KEY. Gravado como nº de ocorrências a até 30 km.
A chuva estimada pelo radar não é gravada aqui: verifica.py soma os quadros de radar/AAAA/MM/DD.csv.
"""
import datetime as dt
import json
import os
import pathlib
import sys
import time

from comum import SESSAO, acrescentar_csv, agora_utc, arquivo_do_dia, get, get_json, iso_min, km, ler_csvs, num

CAMPOS = ['alvo', 'ponto', 'fonte', 'mm', 'detalhe']
MAX_PEDIDOS = 30  # ~3 min por rodada no máximo


def inmet(pontos):
    out = []
    for p in pontos:
        if p['tipo'] != 'inmet':
            continue
        try:
            j = get_json(f"https://apiprevmet3.inmet.gov.br/estacao/proxima/{p['ibge']}")
        except Exception as e:
            print('INMET', p['id'], 'falhou:', e)
            continue
        est, d = j.get('estacao') or {}, j.get('dados') or {}
        if est.get('CODIGO') != p['id']:  # a "mais próxima" do município não é a estação deste ponto
            print('INMET', p['id'], 'respondeu outra estação:', est.get('CODIGO'))
            continue
        mm = num(d.get('CHUVA'))
        hr = str(d.get('HR_MEDICAO') or '').zfill(4)
        if mm is None or not d.get('DT_MEDICAO'):
            continue
        # HR_MEDICAO é UTC e marca o FIM da hora acumulada
        t = dt.datetime.strptime(f"{d['DT_MEDICAO']} {hr}", '%Y-%m-%d %H%M').replace(tzinfo=dt.timezone.utc)
        out.append({'alvo': iso_min(t), 'ponto': p['id'], 'fonte': 'inmet', 'mm': mm, 'detalhe': ''})
    return out


def cemaden(pontos, base):
    """Pluviômetros do CEMADEN (inclui estações de parceiros, como a do Simepar em Campo Mourão).
    Conta comum: no máximo 12 pedidos por minuto (passou disso, o PED responde 401). Por isso: um pedido a
    cada 5,5 s, só as horas que ainda faltam no CSV e no máximo MAX_PEDIDOS por rodada."""
    email, senha = os.environ.get('CEMADEN_EMAIL'), os.environ.get('CEMADEN_SENHA')
    if not email or not senha:
        print('CEMADEN: sem credenciais (segredos CEMADEN_EMAIL/CEMADEN_SENHA) — pulando')
        return []

    def novo_token():
        r = SESSAO.post('https://sgaa.cemaden.gov.br/SGAA/rest/controle-token/tokens', json={'email': email, 'password': senha}, timeout=40)
        r.raise_for_status()
        t = r.json().get('token')
        if not t:
            raise RuntimeError('resposta sem token')
        return t
    try:
        token = novo_token()
    except Exception as e:
        print('CEMADEN: não consegui o token:', e)
        return []
    agora = agora_utc().replace(minute=0, second=0, microsecond=0)
    ja = {(r['alvo'], r['ponto']) for r in ler_csvs(base, 'obs', 1) if r.get('fonte') == 'cemaden'}
    pedidos, ultimo, mostrou = 0, 0.0, False

    def pede(fim):
        nonlocal pedidos, ultimo, token
        for tentativa in range(2):
            espera = ultimo + 5.5 - time.monotonic()
            if espera > 0:
                time.sleep(espera)
            ultimo, pedidos = time.monotonic(), pedidos + 1
            r = get('https://sws.cemaden.gov.br/PED/rest/pcds-acum/acumulados-historicos',
                    params={'codibge': p['ibge'], 'data': fim.strftime('%Y%m%d%H%M'), 'formato': 'JSON'}, headers={'token': token})
            if r.status_code == 401 and tentativa == 0:  # limite por minuto ou token vencido: espera, renova e tenta de novo
                print('CEMADEN: 401, esperando 65 s e renovando o token')
                time.sleep(65)
                token = novo_token()
                continue
            r.raise_for_status()
            return r.json()

    out = []
    for p in pontos:
        for h in range(1, 7):  # últimas 6 horas cheias: recupera rodadas perdidas
            fim = agora - dt.timedelta(hours=h - 1)
            if (iso_min(fim), p['id']) in ja:
                continue
            if pedidos >= MAX_PEDIDOS:
                print(f'CEMADEN: limite de {MAX_PEDIDOS} pedidos nesta rodada; o resto fica para a próxima')
                return out
            try:
                lst = pede(fim)
            except Exception as e:
                print('CEMADEN', p['id'], fim, 'falhou:', e)
                break
            lst = lst if isinstance(lst, list) else []
            if lst and not mostrou:  # registra no log o formato da resposta (sem dados pessoais)
                print('CEMADEN: campos da resposta:', sorted(lst[0].keys()))
                mostrou = True
            vals = []
            for s in lst:
                v, la, lo = num(s.get('acc1hr')), num(s.get('latitude')), num(s.get('longitude'))
                if v is None or v < 0:
                    continue
                if la is not None and lo is not None and km(p['lat'], p['lon'], la, lo) > 20:
                    continue
                cod = s.get('codestacao') or s.get('nome') or '?'
                vals.append((v, cod))
                if p['tipo'] == 'cidade':
                    print('CEMADEN', p['id'], 'pedido', iso_min(fim), '|', cod, s.get('nome'), '| acc1hr', v,
                          '| horários:', {k: s[k] for k in s if 'data' in k.lower() or 'hora' in k.lower()})
            if vals:
                out.append({'alvo': iso_min(fim), 'ponto': p['id'], 'fonte': 'cemaden',
                            'mm': round(sum(v for v, _ in vals) / len(vals), 1), 'detalhe': ' '.join(f'{c}:{v:g}' for v, c in vals)[:160]})
    return out


def redemet_stsc(pontos):
    chave = os.environ.get('REDEMET_API_KEY')
    if not chave:
        print('REDEMET: sem REDEMET_API_KEY — pulando STSC')
        return []
    try:
        j = get_json('https://api-redemet.decea.mil.br/produtos/stsc', params={'api_key': chave})
    except Exception as e:
        print('REDEMET STSC falhou:', e)
        return []
    # formato: {"data": {"anima": [ [ {"la":..,"lo":..}, ...], ... ]}} — tolera variações
    pts = []
    def varre(x):
        if isinstance(x, dict):
            la, lo = num(x.get('la') or x.get('lat')), num(x.get('lo') or x.get('lon'))
            if la is not None and lo is not None:
                pts.append((la, lo))
            for v in x.values():
                varre(v)
        elif isinstance(x, list):
            for v in x:
                varre(v)
    varre(j.get('data', j))
    hora = agora_utc().replace(minute=0, second=0, microsecond=0)
    return [{'alvo': iso_min(hora), 'ponto': p['id'], 'fonte': 'stsc', 'mm': sum(1 for la, lo in pts if km(p['lat'], p['lon'], la, lo) <= 30), 'detalhe': 'ocorrencias_30km'} for p in pontos]


def main(base):
    pontos = json.loads((pathlib.Path(base) / 'pontos.json').read_text(encoding='utf-8'))['pontos']
    linhas = inmet(pontos) + cemaden(pontos, base) + redemet_stsc(pontos)
    novas = 0
    por_dia = {}
    for l in linhas:
        por_dia.setdefault(arquivo_do_dia(base, 'obs', dt.datetime.strptime(l['alvo'], '%Y-%m-%dT%H:%MZ').replace(tzinfo=dt.timezone.utc)), []).append(l)
    for arq, ls in por_dia.items():
        novas += acrescentar_csv(arq, CAMPOS, ls, ('alvo', 'ponto', 'fonte'))
    print(f'observações: {len(linhas)} lidas, {novas} novas')


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else 'dados')
