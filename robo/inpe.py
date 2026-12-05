"""Modelo brasileiro WRF 7 km do INPE/CPTEC nos pontos do robô.

Uso: python robo/inpe.py <pasta da branch dados>
Lê:   pontos.json
Grava: inpe/wrf.json — série por hora (fim da hora, UTC) de cada ponto: chuva na hora (mm),
       temperatura a 2 m (°C) e rajada (km/h), da rodada de 00 UTC mais nova que já chegou a +60 h.

O INPE publica um GRIB2 por hora de previsão (~200 MB) com um .inv que diz onde cada campo começa.
Baixamos só os pedaços que interessam (chuva acumulada, temperatura e rajada: ~2 MB por hora).
A chuva do arquivo é acumulada desde o início da rodada; a da hora é a diferença entre duas horas.
Idempotente: se a rodada já está no wrf.json, não baixa nada.
"""
import concurrent.futures as cf
import datetime as dt
import json
import pathlib
import sys

import eccodes

from comum import agora_utc, get, iso_min

BASE = 'https://dataserver.cptec.inpe.br/dataserver_modelos/wrf/ams_07km/brutos'
HORAS = 60          # +60 h: cobre do fim da rodada (~06 UTC) até a próxima e mais 24 h de previsão
CAMPOS = {          # trecho da linha do .inv → nome no wrf.json
    ':APCP:surface:': 'acum',
    ':TMP:2 m above ground:': 't2m',
    ':GUST:surface:': 'rajada',
}


def url_hora(rodada, h):
    alvo = rodada + dt.timedelta(hours=h)
    return f"{BASE}/{rodada:%Y/%m/%d/%H}/WRF_cpt_07KM_{rodada:%Y%m%d%H}_{alvo:%Y%m%d%H}"


def rodada_pronta(rodada):
    r = get(url_hora(rodada, HORAS) + '.inv', tentativas=2, timeout=30)
    return r.status_code == 200 and ':APCP:' in r.text


def pedacos(inv):
    """{campo: (início, fim)} a partir do .inv (cada linha: nº:início:d=...:VAR:nível:...)."""
    linhas = [l.split(':') for l in inv.strip().splitlines() if l.count(':') >= 4]
    out = {}
    for k, l in enumerate(linhas):
        texto = ':' + ':'.join(l[3:5]) + ':'
        for chave, nome in CAMPOS.items():
            if texto == chave and nome not in out:
                fim = int(linhas[k + 1][1]) - 1 if k + 1 < len(linhas) else ''
                out[nome] = (int(l[1]), fim)
    return out


def ler_hora(rodada, h, idx):
    """Valores dos campos nos índices de grade `idx` para a hora h."""
    url = url_hora(rodada, h)
    r = get(url + '.inv', timeout=40)
    r.raise_for_status()
    pos = pedacos(r.text)
    falta = set(CAMPOS.values()) - set(pos)
    if falta:
        raise RuntimeError(f'+{h} h sem {falta}')
    out = {}
    for nome, (a, b) in pos.items():
        g = get(url + '.grib2', timeout=60, headers={'Range': f'bytes={a}-{b}'})
        # 206 = o servidor respeitou o Range; 200 seria o arquivo inteiro e o 1º campo dele (outro campo, sem aviso)
        if g.status_code != 206:
            raise RuntimeError(f'+{h} h {nome}: HTTP {g.status_code} (esperado 206, pedaço do arquivo)')
        msg = eccodes.codes_new_from_message(g.content)
        try:
            if nome == 'acum':  # conferir que é acumulado desde o início (0-h)
                ini, fim = (int(x) for x in eccodes.codes_get(msg, 'stepRange').split('-'))
                if ini != 0 or fim != h:
                    raise RuntimeError(f'+{h} h: chuva acumulada em {ini}-{fim} h')
            v = eccodes.codes_get_values(msg)
        finally:
            eccodes.codes_release(msg)
        out[nome] = [float(v[i]) for i in idx]
    return out


def grade(rodada):
    """Índices da grade lat/lon regular (lidos do próprio arquivo da hora 1)."""
    url = url_hora(rodada, 1)
    pos = pedacos(get(url + '.inv', timeout=40).text)
    a, b = pos['t2m']
    r = get(url + '.grib2', timeout=60, headers={'Range': f'bytes={a}-{b}'})
    if r.status_code != 206:
        raise RuntimeError(f'grade: HTTP {r.status_code} (esperado 206, pedaço do arquivo)')
    msg = eccodes.codes_new_from_message(r.content)
    try:
        g = {k: eccodes.codes_get(msg, k) for k in ('Ni', 'Nj', 'latitudeOfFirstGridPointInDegrees', 'longitudeOfFirstGridPointInDegrees',
                                                    'iDirectionIncrementInDegrees', 'jDirectionIncrementInDegrees', 'jScansPositively',
                                                    'iScansNegatively', 'gridType')}
    finally:
        eccodes.codes_release(msg)
    if g['gridType'] != 'regular_ll' or g['iScansNegatively'] or not g['jScansPositively']:
        raise RuntimeError(f'grade inesperada: {g}')
    return g


def principal(base):
    pontos = json.loads((base / 'pontos.json').read_text(encoding='utf-8'))['pontos']
    arq = base / 'inpe' / 'wrf.json'
    atual = json.loads(arq.read_text(encoding='utf-8')) if arq.exists() else {}

    hoje = agora_utc().replace(hour=0, minute=0, second=0, microsecond=0)
    rodada = next((r for r in (hoje, hoje - dt.timedelta(days=1)) if rodada_pronta(r)), None)
    if rodada is None:
        print('WRF/INPE: nenhuma rodada pronta (hoje e ontem, 00 UTC)')
        return
    if atual.get('rodada') == iso_min(rodada):
        print(f'WRF/INPE: rodada {iso_min(rodada)} já registrada')
        return

    g = grade(rodada)
    lon0, lat0 = g['longitudeOfFirstGridPointInDegrees'], g['latitudeOfFirstGridPointInDegrees']
    di, dj = g['iDirectionIncrementInDegrees'], g['jDirectionIncrementInDegrees']
    idx, onde = [], {}
    for p in pontos:
        i = round(((p['lon'] % 360) - lon0) / di)
        j = round((p['lat'] - lat0) / dj)
        if not (0 <= i < g['Ni'] and 0 <= j < g['Nj']):
            raise RuntimeError(f"{p['id']} fora da grade do WRF")
        idx.append(j * g['Ni'] + i)
        onde[p['id']] = {'lat': round(lat0 + j * dj, 3), 'lon': round(lon0 + i * di - 360, 3)}

    with cf.ThreadPoolExecutor(6) as ex:
        res = dict(zip(range(1, HORAS + 1), ex.map(lambda h: ler_hora(rodada, h, idx), range(1, HORAS + 1))))

    horas = [iso_min(rodada + dt.timedelta(hours=h)) for h in range(1, HORAS + 1)]
    saida = {'modelo': 'WRF 7 km (INPE/CPTEC)', 'rodada': iso_min(rodada), 'gerado': iso_min(agora_utc()),
             'fonte': BASE, 'horas': horas, 'pontos': {}}
    for k, p in enumerate(pontos):
        acum = [res[h]['acum'][k] for h in range(1, HORAS + 1)]
        mm = [round(max(0.0, acum[0] if n == 0 else acum[n] - acum[n - 1]), 2) for n in range(HORAS)]
        saida['pontos'][p['id']] = {
            'nome': p['nome'], 'lat': p['lat'], 'lon': p['lon'], 'grade': onde[p['id']],
            'mm': mm,
            't2m': [round(res[h]['t2m'][k] - 273.15, 1) for h in range(1, HORAS + 1)],
            'rajada': [round(res[h]['rajada'][k] * 3.6, 1) for h in range(1, HORAS + 1)],
        }
    arq.parent.mkdir(parents=True, exist_ok=True)
    arq.write_text(json.dumps(saida, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    cm = saida['pontos'].get('campo-mourao')
    print(f"WRF/INPE: rodada {iso_min(rodada)} gravada ({len(pontos)} pontos, {HORAS} h)"
          + (f" · Campo Mourão 24 h: {sum(cm['mm'][:24]):.1f} mm" if cm else ''))


if __name__ == '__main__':
    try:
        principal(pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else 'dados'))
    except Exception as e:  # o INPE fora do ar não pode derrubar o resto do robô
        print(f'WRF/INPE: falhou ({e})')
