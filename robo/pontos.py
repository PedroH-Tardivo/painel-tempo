"""Monta pontos.json: Campo Mourão + estações automáticas do INMET até ~150 km + cidades com pluviômetro do CEMADEN até ~200 km.

Uso: python robo/pontos.py <pasta da branch dados>
Atualiza no máximo uma vez por dia (as listas mudam pouco).

As cidades do CEMADEN existem para o placar ter muito mais casos de chuva conferidos no chão (um ponto só leva
semanas para juntar horas de chuva em dias diferentes): o robô grava nelas o nowcast e as previsões e confere com
a mediana dos pluviômetros (observacoes.py). A lista vem do arquivo público do mapa interativo do CEMADEN
(resources.cemaden.gov.br/dados/311_24.json, só a rede do CEMADEN; sem senha). Entra a cidade que tem pelo menos
um pluviômetro mandando dado; o ponto fica no pluviômetro mais perto do centro deles (num pluviômetro de verdade,
para a chegada da chuva no ponto poder ser conferida no chão).

Pluviômetros da ANA (telemetria, público e sem senha): em Campo Mourão e nas cidades do CEMADEN, cada ponto ganha a lista
`ana` = estações telemétricas da ANA a ≤ANA_KM que mandaram chuva nos últimos 2 dias (as de PCHs/usinas do setor
elétrico mandam de hora em hora, completas e em ~1 h). Três delas (64670011, 64671600, 64671850) já chegavam pelo
CEMADEN em Campo Mourão, mas o CEMADEN as repassa aos lotes, horas depois: o robô gravava a hora sem elas (05/12/2026).
Os pontos do INMET não recebem a lista (lá a estação do próprio ponto é a verdade).
"""
import concurrent.futures as cf
import datetime as dt
import json
import pathlib
import re
import sys

from comum import CAMPO_MOURAO, agora_utc, get, get_json, km, salvar_json

RAIO_KM = 150          # estações do INMET
RAIO_CEMADEN_KM = 200  # cidades com pluviômetro do CEMADEN
VERSAO = 5             # muda quando a regra da lista muda: força refazer no mesmo dia (3: pluviômetros da ANA; 4: 17 km em Campo Mourão; 5: posição dos da ANA, para o mapa)
URL_CEMADEN = 'https://resources.cemaden.gov.br/dados/311_24.json'
URL_ANA = 'https://telemetriaws1.ana.gov.br/ServiceANA.asmx/'
ANA_KM = {'cidade': 17, 'cemaden': 10}  # raio dos pluviômetros da ANA por tipo de ponto (o do CEMADEN fica em cima de um pluviômetro)


def inmet():
    pts = []
    for s in get_json('https://apitempo.inmet.gov.br/estacoes/T'):
        try:
            lat, lon = float(s['VL_LATITUDE']), float(s['VL_LONGITUDE'])
        except (KeyError, TypeError, ValueError):
            continue
        d = km(CAMPO_MOURAO['lat'], CAMPO_MOURAO['lon'], lat, lon)
        wsi = str(s.get('CD_WSI') or '').split('-')
        if s.get('CD_SITUACAO') != 'Operante' or d > RAIO_KM or len(wsi) < 4:
            continue
        nome = str(s.get('DC_NOME') or s['CD_ESTACAO']).title()
        pts.append({'id': s['CD_ESTACAO'], 'nome': nome, 'lat': round(lat, 4), 'lon': round(lon, 4),
                    'ibge': wsi[3][:7], 'tipo': 'inmet', 'km': round(d)})
    return pts


def cemaden(ja_ibge):
    """Cidades com pluviômetro do CEMADEN até RAIO_CEMADEN_KM (as que já têm ponto ficam de fora)."""
    r = get(URL_CEMADEN, timeout=60)
    r.raise_for_status()
    txt = r.text.strip()
    j = json.loads(txt[txt.index('(') + 1:txt.rindex(')')])  # JSONP: estacoes([...])
    por_cidade = {}
    for bloco in j:
        for e in bloco.get('estacao') or []:
            try:
                lat, lon, ibge = float(e['latitude']), float(e['longitude']), str(int(e['codibge']))
            except (KeyError, TypeError, ValueError):
                continue
            if e.get('tipoestacao') != 'Pluviométrica' or e.get('acumulado') is None:  # sem dado nas últimas 24 h
                continue
            if km(CAMPO_MOURAO['lat'], CAMPO_MOURAO['lon'], lat, lon) > RAIO_CEMADEN_KM or ibge in ja_ibge:
                continue
            por_cidade.setdefault(ibge, {'cidade': e.get('cidade') or ibge, 'uf': e.get('uf'), 'est': []})['est'].append((lat, lon))
    pts = []
    for ibge, c in por_cidade.items():
        cla = sum(x for x, _ in c['est']) / len(c['est'])
        clo = sum(y for _, y in c['est']) / len(c['est'])
        la, lo = min(c['est'], key=lambda e: km(cla, clo, *e))
        pts.append({'id': f'cem-{ibge}', 'nome': str(c['cidade']).title(), 'lat': round(la, 4), 'lon': round(lo, 4),
                    'ibge': ibge, 'tipo': 'cemaden', 'km': round(km(CAMPO_MOURAO['lat'], CAMPO_MOURAO['lon'], la, lo)),
                    'pluviometros': len(c['est'])})
    return pts


def _xml_linhas(txt, tag):
    """Linhas <tag>…</tag> de uma resposta XML (DataSet .NET) da ANA → lista de dicts {campo: texto}."""
    out = []
    for bloco in re.findall(rf'<{tag}\b[^>]*>(.*?)</{tag}>', txt, re.S):
        out.append({k: v.strip() for k, v in re.findall(r'<([A-Za-z-]+)>([^<]*)</\1>', bloco)})
    return out


def ana_chuva(cod, dias=2):
    """Medições de chuva de uma estação telemétrica da ANA: lista de (DataHora local de Brasília, mm). Pública."""
    hoje = (agora_utc() - dt.timedelta(hours=3)).date()
    ini = hoje - dt.timedelta(days=dias)
    r = get(URL_ANA + 'DadosHidrometeorologicos', params={'codEstacao': cod, 'dataInicio': f'{ini:%d/%m/%Y}',
            'dataFim': f'{hoje + dt.timedelta(days=1):%d/%m/%Y}'}, timeout=60)
    r.raise_for_status()
    return [(l['DataHora'], l['Chuva']) for l in _xml_linhas(r.text, 'DadosHidrometereologicos') if l.get('Chuva')]


SIGLAS = {'Pch', 'Cgh', 'Uhe', 'Eta', 'Ete', 'Km', 'Mte', 'Capt', 'Sanepar', 'Iv', 'Ii', 'Iii', 'Est'}


def _nome_ana(n):
    """'PCH SALTO NATAL JUSANTE' → 'PCH Salto Natal Jusante' (siglas em maiúsculas)."""
    out = []
    for w in ' '.join(n.split()).title().split(' '):
        base = w.rstrip('.')
        out.append(w.upper() if base in SIGLAS and base not in ('Capt', 'Est', 'Mte', 'Km') else w)
    return ' '.join(out)


def ana(pts):
    """Acrescenta `ana` (pluviômetros telemétricos da ANA mandando chuva) aos pontos de Campo Mourão e do CEMADEN."""
    r = get(URL_ANA + 'ListaEstacoesTelemetricas', params={'statusEstacoes': 0, 'origem': ''}, timeout=120)
    r.raise_for_status()
    est = []
    for l in _xml_linhas(r.text, 'Table'):
        try:
            est.append((l['CodEstacao'], l.get('NomeEstacao', ''), float(l['Latitude']), float(l['Longitude'])))
        except (KeyError, ValueError):
            continue
    cand = {}
    for p in pts:
        lim = ANA_KM.get(p.get('tipo'))
        if lim:
            p['_ana'] = sorted({(round(km(p['lat'], p['lon'], la, lo), 1), c, n, round(la, 4), round(lo, 4)) for c, n, la, lo in est
                                if km(p['lat'], p['lon'], la, lo) <= lim})
            cand.update({c: n for _, c, n, _, _ in p['_ana']})

    def tem_chuva(c):
        try:
            return c, bool(ana_chuva(c))
        except Exception:
            return c, False
    with cf.ThreadPoolExecutor(6) as ex:
        ok = {c for c, b in ex.map(tem_chuva, cand) if b}
    for p in pts:
        if '_ana' in p:
            lst = [{'cod': c, 'nome': _nome_ana(n), 'km': d, 'lat': la, 'lon': lo} for d, c, n, la, lo in p.pop('_ana') if c in ok]
            if lst:
                p['ana'] = lst
    print(f'ANA: {len(est)} estações telemétricas, {len(cand)} perto dos pontos, {len(ok)} mandando chuva')


def main(base):
    arq = pathlib.Path(base) / 'pontos.json'
    atual = json.loads(arq.read_text(encoding='utf-8')) if arq.exists() else {}
    if atual.get('atualizado', '')[:10] == agora_utc().strftime('%Y-%m-%d') and atual.get('versao') == VERSAO:
        print('pontos.json já é de hoje')
        return
    antigos = atual.get('pontos', [])
    try:
        ins = inmet()
    except Exception as e:  # sem a lista nova, mantém a antiga
        print('lista do INMET indisponível:', e)
        ins = [p for p in antigos if p.get('tipo') == 'inmet']
    pts = [dict(CAMPO_MOURAO)] + sorted(ins, key=lambda p: p['km'])
    try:
        cem = cemaden({p['ibge'] for p in pts})
    except Exception as e:
        print('lista do CEMADEN indisponível:', e)
        cem = [p for p in antigos if p.get('tipo') == 'cemaden']
    pts += sorted(cem, key=lambda p: p['km'])
    try:
        ana(pts)
    except Exception as e:  # sem a lista nova, mantém a de antes
        print('lista da ANA indisponível:', e)
        velhos = {p['id']: p.get('ana') for p in antigos if p.get('ana')}
        for p in pts:
            p.pop('_ana', None)
            if velhos.get(p['id']):
                p['ana'] = velhos[p['id']]
    salvar_json(arq, {'atualizado': agora_utc().isoformat(timespec='minutes'), 'versao': VERSAO, 'raio_km': RAIO_KM,
                      'raio_cemaden_km': RAIO_CEMADEN_KM, 'pontos': pts})
    print(f"pontos: {len(pts)} ({len(ins)} do INMET, {len(cem)} cidades do CEMADEN)")
    print(', '.join(f"{p['id']} ({p['nome']})" for p in pts))


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else 'dados')
