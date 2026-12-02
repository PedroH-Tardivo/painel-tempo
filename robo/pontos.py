"""Monta pontos.json: Campo Mourão + estações automáticas do INMET até ~150 km + cidades com pluviômetro do CEMADEN até ~200 km.

Uso: python robo/pontos.py <pasta da branch dados>
Atualiza no máximo uma vez por dia (as listas mudam pouco).

As cidades do CEMADEN existem para o placar ter muito mais casos de chuva conferidos no chão (um ponto só leva
semanas para juntar horas de chuva em dias diferentes): o robô grava nelas o nowcast e as previsões e confere com
a mediana dos pluviômetros (observacoes.py). A lista vem do arquivo público do mapa interativo do CEMADEN
(resources.cemaden.gov.br/dados/311_24.json, só a rede do CEMADEN; sem senha). Entra a cidade que tem pelo menos
um pluviômetro mandando dado; o ponto fica no pluviômetro mais perto do centro deles (num pluviômetro de verdade,
para a chegada da chuva no ponto poder ser conferida no chão).
"""
import json
import pathlib
import sys

from comum import CAMPO_MOURAO, agora_utc, get, get_json, km, salvar_json

RAIO_KM = 150          # estações do INMET
RAIO_CEMADEN_KM = 200  # cidades com pluviômetro do CEMADEN
VERSAO = 2             # muda quando a regra da lista muda: força refazer no mesmo dia
URL_CEMADEN = 'https://resources.cemaden.gov.br/dados/311_24.json'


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
    salvar_json(arq, {'atualizado': agora_utc().isoformat(timespec='minutes'), 'versao': VERSAO, 'raio_km': RAIO_KM,
                      'raio_cemaden_km': RAIO_CEMADEN_KM, 'pontos': pts})
    print(f"pontos: {len(pts)} ({len(ins)} do INMET, {len(cem)} cidades do CEMADEN)")
    print(', '.join(f"{p['id']} ({p['nome']})" for p in pts))


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else 'dados')
