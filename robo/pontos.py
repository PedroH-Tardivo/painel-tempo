"""Monta pontos.json: Campo Mourão + estações automáticas do INMET operantes até ~150 km.

Uso: python robo/pontos.py <pasta da branch dados>
Atualiza no máximo uma vez por dia (a lista do INMET muda pouco).
"""
import json
import pathlib
import sys

from comum import CAMPO_MOURAO, agora_utc, get_json, km, salvar_json

RAIO_KM = 150


def main(base):
    arq = pathlib.Path(base) / 'pontos.json'
    if arq.exists():
        atual = json.loads(arq.read_text(encoding='utf-8'))
        if atual.get('atualizado', '')[:10] == agora_utc().strftime('%Y-%m-%d'):
            print('pontos.json já é de hoje')
            return
    try:
        estacoes = get_json('https://apitempo.inmet.gov.br/estacoes/T')
    except Exception as e:  # sem a lista nova, mantém a antiga
        print('lista do INMET indisponível:', e)
        if arq.exists():
            return
        estacoes = []
    pts = [dict(CAMPO_MOURAO)]
    for s in estacoes:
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
    pts[1:] = sorted(pts[1:], key=lambda p: p['km'])
    salvar_json(arq, {'atualizado': agora_utc().isoformat(timespec='minutes'), 'raio_km': RAIO_KM, 'pontos': pts})
    print('pontos:', ', '.join(f"{p['id']} ({p['nome']})" for p in pts))


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else 'dados')
