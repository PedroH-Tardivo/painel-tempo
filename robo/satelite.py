"""Satélite próprio (GOES-19 banda 13) e raios (GLM), direto do bucket público da NOAA (sem conta AWS).

Uso: python robo/satelite.py <pasta de saída (branch produtos)>
Gera:
  satelite/ir.png     topos de nuvem coloridos (paleta oficial da NASA GIBS), chão transparente, em Web Mercator
  satelite/temp.png   temperatura de topo codificada em cinza: °C = valor / 1,5 − 110 (0 = sem dado)
  satelite.json       hora da imagem, caixa geográfica, nuvens crescendo rápido e topos ≤ −65 °C; `crescendo` tem
                      só os 200 núcleos mais frios da caixa (o site usa); `crescendo_pontos` tem TODOS os núcleos a
                      ≤100 km de algum ponto do robô (sem o corte, que tirava os topos de −30 a −38 °C, justamente
                      as nuvens começando a crescer), para o nowcast/*.csv (Nowcast.sinais)
  raios.json          raios do GLM nos últimos 30 min: [lat, lon, segundos UTC, energia fJ]; no máximo 8000, primeiro
                      os que estão a ≤300 km dos pontos do robô (em dia de muita tempestade, 8000 cobria só ~17 min)
  raios_pontos.csv    raios por ponto do robô em blocos de 5 min (a ≤10, 15 e 30 km) e quantos arquivos do GLM havia
                      no bloco; guarda 3 dias (o workflow traz o arquivo anterior antes de rodar). O robô horário copia
                      para a branch dados (raios/AAAA/MM/DD.csv), onde o placar confere a frase "essa chuva tem raios".

Por que não a banda 2 (visível): o arquivo Full Disk tem centenas de MB a cada 10 min; para a cor real o site
já usa o GeoColor da NASA GIBS.
"""
import concurrent.futures as cf
import csv
import datetime as dt
import functools
import io
import math
import pathlib
import re
import sys
import tempfile

import h5py
import numpy as np
from PIL import Image

from comum import CAMPO_MOURAO, SESSAO, agora_utc, get, get_json, km, salvar_json

BUCKET = 'https://noaa-goes19.s3.amazonaws.com'
# Caixa: Sul do Brasil, Paraguai, nordeste da Argentina, Uruguai
LAT0, LAT1, LON0, LON1 = -34.0, -16.0, -62.0, -42.0
LARG = 1000  # px (~2,2 km por px)


def listar(prefixo):
    chaves, token = [], None
    while True:
        params = {'list-type': '2', 'prefix': prefixo}
        if token:
            params['continuation-token'] = token
        x = get(BUCKET + '/', params=params).text
        chaves += re.findall(r'<Key>([^<]+)</Key>', x)
        m = re.search(r'<NextContinuationToken>([^<]+)</NextContinuationToken>', x)
        if not m:
            return chaves
        token = m.group(1)


def inicio(chave):
    m = re.search(r'_s(\d{4})(\d{3})(\d{2})(\d{2})(\d{2})', chave)
    y, doy, h, mi, s = map(int, m.groups())
    return dt.datetime(y, 1, 1, h, mi, s, tzinfo=dt.timezone.utc) + dt.timedelta(days=doy - 1)


def arquivos_recentes(produto, horas=2):
    agora = agora_utc()
    out = []
    for k in range(horas, -1, -1):
        t = agora - dt.timedelta(hours=k)
        out += listar(f'{produto}/{t:%Y}/{t.timetuple().tm_yday:03d}/{t:%H}/')
    return sorted(out, key=inicio)


def baixar(chave):
    r = SESSAO.get(f'{BUCKET}/{chave}', timeout=120)
    r.raise_for_status()
    return r.content


def var(ds, nome):
    """Lê variável empacotada (inteiro com scale_factor/add_offset/_Unsigned/_FillValue) como float com NaN."""
    v = ds[nome]
    a = v[()]
    if v.attrs.get('_Unsigned', b'') in (b'true', 'true') and a.dtype.kind == 'i':
        a = a.view(a.dtype.str.replace('i', 'u'))
    fill = v.attrs.get('_FillValue')
    a = a.astype('float64')
    if fill is not None:
        a[a == float(np.asarray(fill).ravel()[0])] = np.nan
    a = a * float(np.asarray(v.attrs.get('scale_factor', 1.0)).ravel()[0]) + float(np.asarray(v.attrs.get('add_offset', 0.0)).ravel()[0])
    return a


# ------------------------------------------------------------------ grade Web Mercator
def grade():
    merc = lambda la: math.log(math.tan(math.pi / 4 + math.radians(la) / 2))
    topo, base = merc(LAT1), merc(LAT0)  # LAT1 é a borda norte
    alt = round(LARG * (topo - base) / math.radians(LON1 - LON0))
    lon = np.linspace(LON0, LON1, LARG, endpoint=False) + (LON1 - LON0) / LARG / 2
    ym = np.linspace(topo, base, alt, endpoint=False) + (base - topo) / alt / 2  # linha 0 = norte
    lat = np.degrees(2 * np.arctan(np.exp(ym)) - math.pi / 2)
    return np.meshgrid(lon, lat)


def indices_goes(ds, LON, LAT):
    p = ds['goes_imager_projection'].attrs
    a, b = float(p['semi_major_axis'][0]), float(p['semi_minor_axis'][0])
    H = float(p['perspective_point_height'][0]) + a
    l0 = math.radians(float(p['longitude_of_projection_origin'][0]))
    phi, lam = np.radians(LAT), np.radians(LON)
    e2 = (a * a - b * b) / (a * a)
    pc = np.arctan(b * b / (a * a) * np.tan(phi))
    rc = b / np.sqrt(1 - e2 * np.cos(pc) ** 2)
    sx = H - rc * np.cos(pc) * np.cos(lam - l0)
    sy = -rc * np.cos(pc) * np.sin(lam - l0)
    sz = rc * np.sin(pc)
    vis = H * (H - sx) >= sy ** 2 + (a * a / (b * b)) * sz ** 2
    x = np.arcsin(-sy / np.sqrt(sx ** 2 + sy ** 2 + sz ** 2))
    y = np.arctan(sz / sx)
    xs, ys = ds['x'], ds['y']
    def idx(v, d):
        esc, off = float(d.attrs['scale_factor'][0]), float(d.attrs['add_offset'][0])
        return np.rint((v - off) / esc).astype(int)
    return idx(x, xs), idx(y, ys), vis


def temperatura(conteudo, LON, LAT):
    with h5py.File(io.BytesIO(conteudo), 'r') as ds:
        ix, iy, vis = indices_goes(ds, LON, LAT)
        ny, nx = ds['CMI'].shape
        ok = vis & (ix >= 0) & (iy >= 0) & (ix < nx) & (iy < ny)
        x0, x1, y0, y1 = ix[ok].min(), ix[ok].max() + 1, iy[ok].min(), iy[ok].max() + 1
        cmi = ds['CMI']
        bruto = cmi[y0:y1, x0:x1].astype('float64')  # só o recorte da região
        fill = cmi.attrs.get('_FillValue')
        if fill is not None:
            bruto[bruto == float(np.asarray(fill).ravel()[0])] = np.nan
        K = bruto * float(cmi.attrs['scale_factor'][0]) + float(cmi.attrs['add_offset'][0])
        T = np.full(LON.shape, np.nan)
        T[ok] = K[iy[ok] - y0, ix[ok] - x0] - 273.15
        return T


# ------------------------------------------------------------------ paleta oficial (mesma do site)
def paleta():
    x = get('https://gibs.earthdata.nasa.gov/colormaps/v1.3/Clean_Longwave_Infrared_Window_Band.xml').text
    ent = [(tuple(map(int, m[0].split(','))), (float(m[1]) + float(m[2])) / 2)
           for m in re.findall(r'rgb="([\d,]+)"[^>]*?value="\(([-\d.]+),([-\d.]+)\]"', x)]
    ent.sort(key=lambda e: e[1])
    vals = np.array([v for _, v in ent])
    cores = np.array([c for c, _ in ent], dtype=np.uint8)
    return vals, cores


def png_ir(T, vals, cores):
    i = np.clip(np.searchsorted(vals, np.nan_to_num(T, nan=99)), 0, len(vals) - 1)
    rgba = np.zeros(T.shape + (4,), np.uint8)
    rgba[..., :3] = cores[i]
    # só nuvens: transparente acima de 5 °C, opaco abaixo de −15 °C
    alfa = np.clip((5 - T) / 20, 0, 1) * 235
    rgba[..., 3] = np.where(np.isfinite(T), alfa, 0).astype(np.uint8)
    b = io.BytesIO()
    Image.fromarray(rgba, 'RGBA').save(b, 'PNG', optimize=True)
    return b.getvalue()


def png_temp(T):
    v = np.where(np.isfinite(T), np.clip(np.rint((T + 110) * 1.5), 1, 255), 0).astype(np.uint8)
    b = io.BytesIO()
    Image.fromarray(v, 'L').save(b, 'PNG', optimize=True)
    return b.getvalue()


# ------------------------------------------------------------------ análise
def min_disco(F, r):
    out = np.full(F.shape, np.inf)
    G = np.where(np.isfinite(F), F, np.inf)
    for dy in range(-r, r + 1):
        for dx in range(-r, r + 1):
            if dx * dx + dy * dy > r * r:
                continue
            S = np.full(F.shape, np.inf)
            ys, yd = (slice(dy, None), slice(None, -dy or None)) if dy >= 0 else (slice(None, dy), slice(-dy, None))
            xs, xd = (slice(dx, None), slice(None, -dx or None)) if dx >= 0 else (slice(None, dx), slice(-dx, None))
            S[ys, xs] = G[yd, xd]
            np.minimum(out, S, out=out)
    return out


def componentes(mask, T, extra, LON, LAT, kmpx, limite=200):
    vistos = np.zeros(mask.shape, bool)
    out = []
    ny, nx = mask.shape
    for y0, x0 in zip(*np.nonzero(mask)):
        if vistos[y0, x0]:
            continue
        pilha, pts = [(y0, x0)], []
        vistos[y0, x0] = True
        while pilha:
            y, x = pilha.pop()
            pts.append((y, x))
            for yy, xx in ((y + 1, x), (y - 1, x), (y, x + 1), (y, x - 1)):
                if 0 <= yy < ny and 0 <= xx < nx and mask[yy, xx] and not vistos[yy, xx]:
                    vistos[yy, xx] = True
                    pilha.append((yy, xx))
        if len(pts) < 3:
            continue
        ys, xs = np.array(pts).T
        item = {'lat': round(float(LAT[ys, xs].mean()), 3), 'lon': round(float(LON[ys, xs].mean()), 3),
                'topo': round(float(np.nanmin(T[ys, xs])), 1), 'area_km2': round(len(pts) * kmpx ** 2)}
        if extra is not None:
            item['esfriou'] = round(float(np.nanmax(extra[ys, xs])), 1)
        out.append(item)
    return sorted(out, key=lambda c: c['topo'])[:limite]


# ------------------------------------------------------------------ raios (GLM)
def raios(minutos=30):
    chaves = [k for k in arquivos_recentes('GLM-L2-LCFA', 1) if inicio(k) >= agora_utc() - dt.timedelta(minutes=minutos)]
    out = []
    def um(k):
        try:
            with h5py.File(io.BytesIO(baixar(k)), 'r') as ds:
                if 'flash_lat' not in ds or ds['flash_lat'].shape[0] == 0:
                    return []
                la, lo = var(ds, 'flash_lat'), var(ds, 'flash_lon')
                off = var(ds, 'flash_time_offset_of_first_event')
                en = var(ds, 'flash_energy') if 'flash_energy' in ds else np.zeros_like(la)
                u = ds['flash_time_offset_of_first_event'].attrs.get('units', b'')
                u = u.decode() if isinstance(u, bytes) else str(u)
                m = re.search(r'since (\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2}(?:\.\d+)?)', u)
                base = dt.datetime.fromisoformat(f'{m.group(1)}T{m.group(2)}+00:00') if m else inicio(k)
                sel = (la >= LAT0 - 2) & (la <= LAT1 + 2) & (lo >= LON0 - 2) & (lo <= LON1 + 2) & np.isfinite(off)
                b = base.timestamp()
                return [[round(float(a), 3), round(float(o), 3), round(b + float(t), 1), round(float(e) * 1e15, 1)]
                        for a, o, t, e in zip(la[sel], lo[sel], off[sel], np.nan_to_num(en[sel]))]
        except Exception as e:  # um arquivo ruim não derruba o resto
            print('GLM', k[-60:], 'falhou:', e)
            return []
    with cf.ThreadPoolExecutor(8) as ex:
        for r in ex.map(um, chaves):
            out += r
    out.sort(key=lambda r: r[2])
    return chaves, out


@functools.lru_cache(maxsize=1)  # satélite e raios usam a mesma lista: baixa uma vez
def carregar_pontos():
    try:
        return get_json('https://raw.githubusercontent.com/PedroH-Tardivo/painel-tempo/dados/pontos.json', tentativas=2)['pontos']
    except Exception as e:
        print('pontos.json falhou, usando só Campo Mourão:', e)
        return [CAMPO_MOURAO]


def perto_dos_pontos(itens, pontos, raio=100, limite=1000):
    """Núcleos a ≤ `raio` km (centro) de algum ponto do robô, os mais frios primeiro."""
    return [c for c in itens if min(km(c['lat'], c['lon'], p['lat'], p['lon']) for p in pontos) <= raio][:limite]


def priorizar(rs, pontos, limite=8000, raio=300):
    """No máximo `limite` raios: primeiro os mais novos a ≤ `raio` km de algum ponto do robô, depois os mais novos do resto."""
    if len(rs) <= limite:
        return rs
    perto, longe = [], []
    for r in rs:
        (perto if min(km(r[0], r[1], p['lat'], p['lon']) for p in pontos) <= raio else longe).append(r)
    fica = perto[-limite:] + (longe[-(limite - len(perto)):] if len(perto) < limite else [])
    return sorted(fica, key=lambda r: r[2])


CAMPOS_RP = ['bin', 'ponto', 'n10', 'n15', 'n30', 'arquivos']
def raios_por_ponto(chaves, rs, pontos, arq):
    """Conta raios por ponto em blocos de 5 min (só blocos já fechados) e junta com o arquivo anterior (3 dias).
    Um bloco visto de novo numa rodada posterior fica com a versão que leu mais arquivos do GLM."""
    if not chaves:
        return 0
    ini = [inicio(k).timestamp() for k in chaves]
    ultimo = max(ini)
    arqs = {}
    for t in ini:
        b = int(t // 300 * 300)
        arqs[b] = arqs.get(b, 0) + 1
    novos = {}
    for b, n in arqs.items():
        if b + 300 > ultimo:
            continue  # bloco ainda aberto
        for p in pontos:
            novos[(b, p['id'])] = {'n10': 0, 'n15': 0, 'n30': 0, 'arquivos': n}
    for la, lo, t, _ in rs:
        b = int(t // 300 * 300)
        for p in pontos:
            c = novos.get((b, p['id']))
            if c is None:
                continue
            d = km(la, lo, p['lat'], p['lon'])
            if d <= 30:
                c['n30'] += 1
                c['n15'] += d <= 15
                c['n10'] += d <= 10
    tab = {}
    arq = pathlib.Path(arq)
    if arq.exists() and arq.stat().st_size:
        with open(arq, newline='', encoding='utf-8') as f:
            for r in csv.DictReader(f):
                tab[(int(dt.datetime.strptime(r['bin'], '%Y-%m-%dT%H:%MZ').replace(tzinfo=dt.timezone.utc).timestamp()), r['ponto'])] = {k: int(r[k]) for k in CAMPOS_RP[2:]}
    for k, v in novos.items():
        if k not in tab or v['arquivos'] >= tab[k]['arquivos']:
            tab[k] = v
    corte = agora_utc().timestamp() - 3 * 86400
    with open(arq, 'w', newline='', encoding='utf-8') as f:
        w = csv.writer(f, lineterminator='\n')
        w.writerow(CAMPOS_RP)
        for (b, pid), v in sorted(tab.items()):
            if b >= corte:
                w.writerow([dt.datetime.fromtimestamp(b, dt.timezone.utc).strftime('%Y-%m-%dT%H:%MZ'), pid, v['n10'], v['n15'], v['n30'], v['arquivos']])
    return len(novos)


# ------------------------------------------------------------------ principal
def main(saida):
    saida = pathlib.Path(saida)
    (saida / 'satelite').mkdir(parents=True, exist_ok=True)
    LON, LAT = grade()
    kmpx = 40075 * math.cos(math.radians((LAT0 + LAT1) / 2)) * (LON1 - LON0) / 360 / LARG
    resumo = {'gerado': agora_utc().isoformat(timespec='minutes'), 'caixa': [LAT0, LON0, LAT1, LON1], 'largura': LON.shape[1], 'altura': LON.shape[0],
              'temp_codificacao': '°C = valor/1,5 − 110 (0 = sem dado)'}
    try:
        cs = arquivos_recentes('ABI-L2-CMIPF', 1)
        cs = [k for k in cs if 'M6C13_' in k or 'C13_' in k]
        novo = cs[-1]
        antigo = min(cs, key=lambda k: abs((inicio(novo) - inicio(k)).total_seconds() - 1200))
        print('ABI:', novo.split('/')[-1], '| antigo:', antigo.split('/')[-1])
        with cf.ThreadPoolExecutor(2) as ex:
            bn, ba = ex.map(baixar, [novo, antigo])
        T = temperatura(bn, LON, LAT)
        T20 = temperatura(ba, LON, LAT) if antigo != novo else None
        vals, cores = paleta()
        (saida / 'satelite' / 'ir.png').write_bytes(png_ir(T, vals, cores))
        (saida / 'satelite' / 'temp.png').write_bytes(png_temp(T))
        crescendo = []
        if T20 is not None:
            rN = max(1, round(13 / kmpx))  # mesmo critério do site: −30 °C, esfriou ≥ 6 °C em 20 min num raio de ~13 km
            velho = min_disco(T20, rN)
            dT = np.where(np.isfinite(velho), velho - T, np.nan)
            todos = componentes((T <= -30) & (dT >= 6), T, dT, LON, LAT, kmpx, limite=None)
            crescendo = todos[:200]
            resumo['crescendo_pontos'] = perto_dos_pontos(todos, carregar_pontos())
            resumo['crescendo_total'] = len(todos)
        frios = componentes(T <= -65, T, None, LON, LAT, kmpx)
        resumo.update({'tempo': inicio(novo).isoformat(timespec='minutes'), 'tempo_antigo': inicio(antigo).isoformat(timespec='minutes'),
                       'km_px': round(kmpx, 2), 'crescendo': crescendo, 'topos_frios': frios})
        print(f'satélite ok: {len(crescendo)} de {resumo.get("crescendo_total", 0)} núcleos crescendo '
              f'({len(resumo.get("crescendo_pontos", []))} a ≤100 km dos pontos), {len(frios)} áreas ≤ −65 °C')
    except Exception as e:
        print('satélite falhou:', e)
        resumo['erro_satelite'] = str(e)
    try:
        chaves, rs = raios()
        pontos = carregar_pontos()
        try:
            print('raios por ponto: %d blocos novos' % raios_por_ponto(chaves, rs, pontos, saida / 'raios_pontos.csv'))
        except Exception as e:  # não derruba o raios.json
            print('raios por ponto falhou:', e)
        total = len(rs)
        rs = priorizar(rs, pontos)
        salvar_json(saida / 'raios.json', {'gerado': resumo['gerado'], 'arquivos': len(chaves),
                                           'de': chaves and inicio(chaves[0]).isoformat(timespec='minutes'),
                                           'campos': ['lat', 'lon', 'segundos_utc', 'energia_fJ'], 'raios': rs})
        resumo['raios'] = len(rs)
        print(f'raios: {len(rs)} de {total} em {len(chaves)} arquivos GLM')
    except Exception as e:
        print('GLM falhou:', e)
        resumo['erro_raios'] = str(e)
    salvar_json(saida / 'satelite.json', resumo)


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else 'produtos')
