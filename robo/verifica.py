"""Verificação e aprendizado: compara o que cada fonte previu com o que aconteceu e gera placar.json.

Uso: python robo/verifica.py <pasta da branch dados>

Verdade por ponto e hora (nessa ordem de preferência): pluviômetro CEMADEN > estação INMET > radar
(média num raio de 15 km, somando os quadros de 10 min da hora; Z = 200·R^1,6).
Evento verificado: "chove ≥ 0,2 mm na hora". Só entram horas que começam depois da previsão
(a hora em andamento no momento da previsão fica de fora, porque o radar já tinha visto parte dela).

- Por fonte × prazo (0–6, 6–12, 12–24 h): Brier, Brier skill score (BSS) contra a climatologia da própria amostra,
  POD, FAR, CSI (sim = probabilidade ≥ 50%), erro absoluto em mm e viés (chove demais / de menos).
  Ensembles: fração de membros; determinísticos: 0/1; painel: a probabilidade mostrada no site.
- Pesos das famílias de ensemble por prazo: peso bruto = 1 + BSS (limitado a ×0,5…×1,5), com decaimento
  exponencial dos casos (meia-vida de 7 dias) e encolhido para ×1 quando há poucos casos.
- Calibração do painel: tabela de confiabilidade em faixas de 10% (probabilidade antes da correção × frequência
  observada), suavizada em direção à diagonal e forçada a ser crescente; só é aplicada com casos suficientes.
- Nowcast: erro do horário de chegada da chuva e acerto de "chove / não chove na próxima 1 h". "Eco novo" (chegou em
  menos da metade do tempo previsto: nasceu à frente) e "chuva sem aviso" contada por começo de chuva. Chegadas em
  sombra (nowcast.sombra: velocidade estabilizada, ×1,1 e ×1,2) conferidas com a mesma régua, lado a lado com a atual;
  e as da C3 (nowcast.sombra.c3: tendência das células e decaimento do eco fraco nos cenários), pareadas à parte.
- Frases do Resumo (narrativa.js): fim e força da chuva; "tem raios" contra os raios do GLM por ponto (raios/*.csv).
- Janelas do topo (chance de chover na próxima 1/3/6/12 h, painel_j*): evento = ≥0,2 mm em alguma das k horas
  fechadas a partir da 1ª hora cheia depois da emissão (a mesma régua de "hora em andamento não entra").
- Temperatura 2 m e rajada (previsoes_tempo/ × obs_tempo/ do INMET): erro médio absoluto e viés por fonte e prazo.
- Efeito da calibração: BSS do painel antes (painel_pb) × depois (painel_p) nos casos em que ela estava ligada;
  a banda de prazo em que ela piorou (com amostra mínima) vai para calibracao.bandas_off e o site deixa de aplicá-la ali.
- Combinação em sombra (frente D, bloco `combinacao`): radar_p, d1_p (peso do radar aprendido por prazo) e d2_p (só as
  melhores famílias) conferidos com as mesmas regras do painel; aprende combinacao.w_radar[prazo] e avalia o D2 nos
  CSVs antigos (retro_d2, dentro da amostra).
"""
import collections
import datetime as dt
import json
import math
import pathlib
import re
import sys
import traceback
from zoneinfo import ZoneInfo

from comum import agora_utc, arquivo_do_dia, ler_csvs, num, parse_iso, salvar_json

JANELA = 30          # dias usados
MEIA_VIDA = 7.0      # dias
LIMIAR = 0.2         # mm/h para "choveu"
MIN_HORAS_CHUVA = 30  # pesos por centro só com ≥30 horas de chuva…
MIN_DIAS_CHUVA = 3    # …espalhadas em ≥3 dias diferentes
BANDAS = ['0-6', '6-12', '12-24']
TZ = ZoneInfo('America/Sao_Paulo')
RAIZ = pathlib.Path(__file__).resolve().parent.parent


def banda(h):
    return '0-6' if h <= 6 else '6-12' if h <= 12 else '12-24'


def nomes_modelos():
    """Rótulos dos determinísticos lidos do próprio combina.js (uma fonte de verdade só)."""
    txt = (RAIZ / 'combina.js').read_text(encoding='utf-8')
    det = dict(re.findall(r"\['([a-z0-9_]+)', '([^']+)', (?:'[A-Z]+'|null)", txt))
    return det


# ---------------------------------------------------------------- verdade
def chuva_radar(radar_rows):
    """(ponto, fim da hora) -> mm somando quadros de 10 min (precisa de ≥5 dos 6 quadros)."""
    por = collections.defaultdict(dict)
    for r in radar_rows:
        v = num(r.get('mm_h_15km'))
        if v is None:
            continue
        t = parse_iso(r['quadro'])
        por[r['ponto']][t] = v
    out = {}
    for ponto, serie in por.items():
        horas = {(t + dt.timedelta(minutes=59)).replace(minute=0) for t in serie}  # hora cujo fim ≥ quadro
        for fim in horas:
            q = [v for t, v in serie.items() if fim - dt.timedelta(minutes=60) < t <= fim]
            if len(q) >= 5 and fim in serie:  # hora completa: precisa do quadro do fim da hora
                out[(ponto, fim)] = round(sum(q) / len(q), 2)  # média da taxa (mm/h) na hora = mm na hora
    return out


SEM_ECO_DBZ = 15   # pluviômetro com chuva e o radar sem nenhum eco ≥15 dBZ a ~4 km…
SEM_ECO_MM = 2.0   # …e menos de 2 mm na hora: provável defeito (báscula solta, orvalho, inseto), não chuva
def eco_radar(radar_rows):
    """ponto → {quadro: dBZ máximo a ~4 km} (coluna `dbz`)."""
    s = collections.defaultdict(dict)
    for r in radar_rows:
        d = num(r.get('dbz'))
        if d is not None:
            s[r['ponto']][parse_iso(r['quadro'])] = d
    return s


def sem_eco(eco, ponto, de, ate):
    """True se o radar viu o ponto (≥3 quadros) em (de, ate] e nunca passou de SEM_ECO_DBZ ali."""
    q = [d for t, d in eco.get(ponto, {}).items() if de < t <= ate]
    return len(q) >= 3 and max(q) < SEM_ECO_DBZ


def com_eco(eco, ponto, de, ate):
    """True se o radar teve eco ≥SEM_ECO_DBZ a ~4 km do ponto em (de, ate]."""
    return any(d >= SEM_ECO_DBZ for t, d in eco.get(ponto, {}).items() if de < t <= ate)


def verdades(obs_rows, radar, eco=None, descartes=None):
    """(ponto, fim) -> (mm, fonte) usando a melhor fonte disponível.
    Controle de qualidade (visto em 03–05/12/2026): pluviômetros que "chovem" 0,2–0,8 mm com o céu limpo no radar
    (Ibiporã, Mundo Novo). Hora com <SEM_ECO_MM e sem eco ≥SEM_ECO_DBZ a ~4 km entre 70 min antes do fim e 10 min
    depois fica FORA da verificação (não é chuva nem seca: não se sabe). Sem isso, 15 horas falsas em 3 dias ligaram a
    calibração. `descartes` (lista) recebe (ponto, fim, mm) das horas tiradas."""
    pri = {'cemaden': 3, 'inmet': 2}
    best = {}
    for r in obs_rows:
        if r['fonte'] not in pri:
            continue
        v = num(r['mm'])
        if v is None:
            continue
        k = (r['ponto'], parse_iso(r['alvo']))
        if k not in best or pri[r['fonte']] >= best[k][2]:  # mesma fonte: a última linha vale (pluviômetro regravado)
            best[k] = (v, r['fonte'], pri[r['fonte']])
    out = {}
    for k, v in best.items():
        if eco is not None and 0 < v[0] < SEM_ECO_MM and sem_eco(eco, k[0], k[1] - dt.timedelta(minutes=70), k[1] + dt.timedelta(minutes=10)):
            if descartes is not None:
                descartes.append((k[0], k[1], v[0]))
            out[k] = None  # fica fora (e não cai no radar abaixo)
            continue
        out[k] = (v[0], v[1])
    for k, v in radar.items():
        out.setdefault(k, (v, 'radar'))
    return {k: v for k, v in out.items() if v is not None}


# ---------------------------------------------------------------- pares previsão × verdade
def hora_em_andamento(alvo, emissao):
    """A hora que termina em `alvo` já tinha começado quando a previsão saiu (o radar já tinha visto parte dela)."""
    return alvo - dt.timedelta(minutes=60) < emissao - dt.timedelta(minutes=10)


def emissoes_calibradas(prev_rows):
    """Emissões antigas (sem a coluna painel_cal): a calibração estava ligada se alguma linha da emissão tem
    painel_p ≠ painel_pb. Antes de existir bandas_off ela era tudo ou nada por emissão."""
    out = set()
    for r in prev_rows:
        if r.get('painel_cal') is None:
            p, pb = num(r.get('painel_p')), num(r.get('painel_pb'))
            if p is not None and pb is not None and abs(p - pb) > 0.005:
                out.add(r['emissao'])
    return out


def pares(prev_rows, verd, det_nomes, agora):
    """Lista de casos: dict(fonte, tipo, banda, prazo, p, mm, o, obs, idade_d, ponto, alvo, emissao).
    No painel também pb (antes da calibração) e cal (a calibração estava ligada nesse prazo)."""
    out = []
    em_cal = emissoes_calibradas(prev_rows)
    for r in prev_rows:
        alvo, emissao = parse_iso(r['alvo']), parse_iso(r['emissao'])
        if hora_em_andamento(alvo, emissao):
            continue  # hora já em andamento quando a previsão saiu: o radar já tinha visto parte dela (vantagem injusta)
        v = verd.get((r['ponto'], alvo))
        if v is None:
            continue
        obs, fonte_v = v
        o = 1 if obs >= LIMIAR else 0
        prazo = int(r['prazo'])
        base = {'banda': banda(prazo), 'prazo': prazo, 'o': o, 'obs': obs, 'verdade': fonte_v, 'ponto': r['ponto'],
                'alvo': alvo, 'emissao': parse_iso(r['emissao']), 'idade_d': (agora - alvo).total_seconds() / 86400}
        for col, val in r.items():
            if val in ('', None):
                continue
            if col.endswith('_mm') and not col.startswith(('ens_', 'painel_')):
                mid = col[:-3]
                mm = num(val)
                if mm is not None:
                    out.append({**base, 'fonte': mid, 'nome': det_nomes.get(mid, mid), 'tipo': 'det', 'p': 1.0 if mm >= LIMIAR else 0.0, 'mm': mm})
            elif col.startswith('ens_') and col.endswith('_p'):
                fam = col[4:-2]
                p, mm = num(val), num(r.get(f'ens_{fam}_mm'))
                if p is not None:
                    out.append({**base, 'fonte': 'ens_' + fam, 'nome': f'Ensemble {fam}', 'tipo': 'ens', 'p': p, 'mm': mm})
        p, pb, mm = num(r.get('painel_p')), num(r.get('painel_pb')), num(r.get('painel_mm'))
        if p is not None:
            fl = r.get('painel_cal')
            cal = fl == '1' if fl is not None else r['emissao'] in em_cal
            out.append({**base, 'fonte': 'painel', 'nome': 'Este painel', 'tipo': 'painel', 'p': p, 'pb': pb if pb is not None else p, 'mm': mm, 'cal': cal})
    return out


def metricas(casos, peso=None):
    if not casos:
        return None
    w = [peso(c) if peso else 1.0 for c in casos]
    sw = sum(w)
    if sw <= 0:
        return None
    brier = sum(wi * (c['p'] - c['o']) ** 2 for wi, c in zip(w, casos)) / sw
    obar = sum(wi * c['o'] for wi, c in zip(w, casos)) / sw
    pbar = sum(wi * c['p'] for wi, c in zip(w, casos)) / sw
    clim = obar * (1 - obar)
    bss = 1 - brier / clim if clim > 1e-6 else None
    hit = sum(1 for c in casos if c['p'] >= .5 and c['o'])
    miss = sum(1 for c in casos if c['p'] < .5 and c['o'])
    fa = sum(1 for c in casos if c['p'] >= .5 and not c['o'])
    mae_c = [c for c in casos if c.get('mm') is not None]
    r3 = lambda x: None if x is None else round(x, 3)
    return {'n': len(casos), 'n_ef': round(sw, 1), 'chuva': sum(c['o'] for c in casos), 'brier': r3(brier), 'bss': r3(bss),
            'freq_obs': r3(obar), 'freq_prev': r3(pbar), 'acerto': r3((len(casos) - miss - fa) / len(casos)),
            'pod': r3(hit / (hit + miss)) if hit + miss else None, 'far': r3(fa / (hit + fa)) if hit + fa else None,
            'csi': r3(hit / (hit + miss + fa)) if hit + miss + fa else None,
            'mae_mm': r3(sum(abs(c['mm'] - c['obs']) for c in mae_c) / len(mae_c)) if mae_c else None}


def decaimento(c):
    return 0.5 ** (max(0.0, c['idade_d']) / MEIA_VIDA)


# ---------------------------------------------------------------- pesos e calibração
def pesos_familias(cs):
    pesos, detalhe = {}, {}
    fams = sorted({c['fonte'][4:] for c in cs if c['tipo'] == 'ens'})
    for fam in fams:
        for b in BANDAS:
            sub = [c for c in cs if c['fonte'] == 'ens_' + fam and c['banda'] == b]
            m = metricas(sub, decaimento)
            if not m or m['bss'] is None:
                continue
            chuva_ef = sum(decaimento(c) * c['o'] for c in sub)
            # horas com chuva (ponto × hora, sem repetir emissões) e em quantos dias diferentes:
            # um único temporal não basta para dizer que um centro é melhor que outro.
            horas_chuva = {(c['ponto'], c['alvo']) for c in sub if c['o']}
            dias_chuva = len({a.astimezone(TZ).date() for _, a in horas_chuva})
            bruto = min(1.5, max(0.5, 1 + m['bss']))
            basta = chuva_ef >= 5 and len(horas_chuva) >= MIN_HORAS_CHUVA and dias_chuva >= MIN_DIAS_CHUVA
            k = m['n_ef'] / (m['n_ef'] + 150) if basta else 0.0   # encolhimento pelo nº de casos
            detalhe.setdefault(fam, {})[b] = {'bss': m['bss'], 'n_ef': m['n_ef'], 'chuva_ef': round(chuva_ef, 1),
                                              'horas_chuva': len(horas_chuva), 'dias_chuva': dias_chuva,
                                              'bruto': round(bruto, 3), 'confianca': round(k, 3)}
            if k >= 0.25:  # abaixo disso o site continua usando a verificação de 2 h contra o radar
                pesos.setdefault(fam, {})[b] = round(1 + k * (bruto - 1), 3)
    return pesos, detalhe


def pav(xs, ws):
    """Regressão isotônica (crescente) por pool-adjacent-violators."""
    blocos = [[x, w, 1] for x, w in zip(xs, ws)]
    i = 0
    while i < len(blocos) - 1:
        if blocos[i][0] > blocos[i + 1][0]:
            a, b = blocos[i], blocos[i + 1]
            w = a[1] + b[1]
            blocos[i] = [(a[0] * a[1] + b[0] * b[1]) / w, w, a[2] + b[2]]
            del blocos[i + 1]
            i = max(i - 1, 0)
        else:
            i += 1
    out = []
    for x, _, n in blocos:
        out += [x] * n
    return out


def faixa10(v, k):
    return k / 10 <= v < (k + 1) / 10 or (k == 9 and v == 1)


def confiabilidade(casos, chave='p'):
    """Tabela de confiabilidade em faixas de 10% da probabilidade `chave`: n, prevista (média) e observada (frequência)."""
    faixas = []
    for k in range(10):
        sub = [c for c in casos if faixa10(c[chave], k)]
        if sub:
            faixas.append({'de': k / 10, 'ate': (k + 1) / 10, 'n': len(sub), 'prevista': round(sum(c[chave] for c in sub) / len(sub), 3),
                           'observada': round(sum(c['o'] for c in sub) / len(sub), 3)})
    return faixas


def calibracao(cs):
    pn = [c for c in cs if c['fonte'] == 'painel']
    faixas = confiabilidade(pn, 'pb')
    for f in faixas:  # o que o site mostrou nessas horas (depois da calibração, quando ligada)
        sub = [c for c in pn if faixa10(c['pb'], round(f['de'] * 10))]
        f['mostrada'] = round(sum(c['p'] for c in sub) / len(sub), 3)
    usaveis = [f for f in faixas if f['n'] >= 20]
    pontos = []
    if len(usaveis) >= 2:
        K = 30  # suavização: com poucos casos fica perto da diagonal
        corr = [(f['n'] * f['observada'] + K * f['prevista']) / (f['n'] + K) for f in usaveis]
        corr = pav(corr, [f['n'] for f in usaveis])
        pontos = [{'prevista': f['prevista'], 'corrigida': round(c, 3)} for f, c in zip(usaveis, corr)]
    # mesma régua dos pesos: horas com chuva contadas uma vez (ponto × hora, sem repetir emissões) e em ≥3 dias
    # diferentes. Antes contava casos (cada hora aparece em ~12 emissões) e um único dia de chuva já ligava a correção.
    n, chuva = len(pn), sum(c['o'] for c in pn)
    horas_chuva = {(c['ponto'], c['alvo']) for c in pn if c['o']}
    dias_chuva = len({a.astimezone(TZ).date() for _, a in horas_chuva})
    aplicar = bool(pontos) and n >= 300 and len(horas_chuva) >= MIN_HORAS_CHUVA and dias_chuva >= MIN_DIAS_CHUVA
    return {'aplicar': aplicar, 'n': n, 'chuva': chuva, 'horas_chuva': len(horas_chuva), 'dias_chuva': dias_chuva,
            'faixas': faixas, 'pontos': pontos,
            'regra': f'aplica só com ≥300 casos e ≥{MIN_HORAS_CHUVA} horas com chuva (ponto × hora) em ≥{MIN_DIAS_CHUVA} dias diferentes; faixas com ≥20 casos'}


CAL_EFEITO_MIN_N = 100       # bandas_off só com ≥100 casos calibrados na banda…
CAL_EFEITO_MIN_HORAS = 10    # …≥10 horas com chuva (ponto × hora)…
CAL_EFEITO_MIN_DIAS = 3      # …em ≥3 dias diferentes


def aplica_tabela(pontos, p):
    """A mesma interpolação do Combina.calibra (site): (0,0) + pontos + (1,1)."""
    P = [(0.0, 0.0)] + sorted((x['prevista'], x['corrigida']) for x in pontos) + [(1.0, 1.0)]
    for i in range(1, len(P)):
        if p <= P[i][0]:
            (x0, y0), (x1, y1) = P[i - 1], P[i]
            return y0 + (y1 - y0) * (p - x0) / (x1 - x0) if x1 > x0 else y1
    return p


def _antes_depois(sub, depois):
    """BSS antes (pb) × depois (depois(c)) num conjunto de casos do painel."""
    if not sub:
        return None
    ma, md = metricas([{**c, 'p': c['pb']} for c in sub]), metricas([{**c, 'p': depois(c)} for c in sub])
    horas = {(c['ponto'], c['alvo']) for c in sub if c['o']}
    return {'bss_antes': ma['bss'], 'bss_depois': md['bss'], 'brier_antes': ma['brier'], 'brier_depois': md['brier'],
            'n': len(sub), 'n_chuva': sum(c['o'] for c in sub), 'horas_chuva': len(horas),
            'dias_chuva': len({a.astimezone(TZ).date() for _, a in horas})}


def efeito_calibracao(cs, cal):
    """A4. Efeito da calibração no BSS do painel, por banda de prazo.
    - efeito: só os casos REAIS em que a calibração estava ligada (painel_cal = 1; nas linhas antigas, emissão com
      painel_p ≠ painel_pb): BSS de painel_pb (antes) × painel_p (o que o site mostrou). É a medida que decide.
    - efeito_retro: a tabela de AGORA aplicada a painel_pb de todos os casos. É dentro da amostra (a tabela foi ajustada
      nesses mesmos casos), então tende a parecer melhor do que é: só para acompanhar.
    bandas_off: banda com ≥CAL_EFEITO_MIN_N casos calibrados, ≥CAL_EFEITO_MIN_HORAS horas com chuva em ≥CAL_EFEITO_MIN_DIAS dias
    e BSS depois < BSS antes. O site (Combina.calibra) não aplica a calibração nessas bandas. Como os casos novos dessa
    banda saem sem calibração, a decisão vale até os casos antigos saírem da janela de 30 dias; aí a banda volta e é medida de novo."""
    pn = [c for c in cs if c['fonte'] == 'painel']
    efeito, retro, off = {}, {}, []
    for b in BANDAS:
        e = _antes_depois([c for c in pn if c['banda'] == b and c.get('cal')], lambda c: c['p'])
        if e:
            efeito[b] = e
            if (e['n'] >= CAL_EFEITO_MIN_N and e['horas_chuva'] >= CAL_EFEITO_MIN_HORAS and e['dias_chuva'] >= CAL_EFEITO_MIN_DIAS
                    and e['bss_antes'] is not None and e['bss_depois'] is not None and e['bss_depois'] < e['bss_antes']):
                off.append(b)
        if cal.get('pontos'):
            r = _antes_depois([c for c in pn if c['banda'] == b], lambda c: aplica_tabela(cal['pontos'], c['pb']))
            if r:
                retro[b] = r
    return {'efeito': efeito, 'efeito_retro': retro, 'bandas_off': off,
            'regra_bandas': f'a calibração é desligada numa banda de prazo se, nos casos em que estava ligada (≥{CAL_EFEITO_MIN_N} casos, '
                            f'≥{CAL_EFEITO_MIN_HORAS} horas com chuva em ≥{CAL_EFEITO_MIN_DIAS} dias), o BSS depois ficou menor que o antes; '
                            'efeito_retro (tabela atual aplicada a todos os casos, dentro da amostra) é só para acompanhar'}


JANELAS = (1, 3, 6, 12)


def casos_janelas(prev_rows, verd, agora):
    """A2. Casos das janelas do topo: painel_j{k} (gravado na linha prazo=1 de cada emissão × ponto).
    O site calcula a janela de k horas a partir de agora (radar: k h depois do quadro; ensembles: a hora em andamento
    e as k−1 seguintes). A verdade é por hora fechada e a hora em andamento não entra (mesma régua do resto), então a
    janela conferida são as k horas cheias a partir da 1ª hora que começa depois de (emissão − 10 min): fica atrasada
    em relação à mostrada de 0 a 50 min (mais sentido na de 1 h). Evento = ≥0,2 mm em alguma dessas horas; só conta
    com verdade em TODAS as k horas."""
    out = {k: [] for k in JANELAS}
    vistos = set()
    for r in prev_rows:
        if r.get('prazo') != '1' or not any(r.get(f'painel_j{k}') for k in JANELAS):
            continue
        chave = (r['ponto'], r['emissao'])
        if chave in vistos:
            continue
        vistos.add(chave)
        e = parse_iso(r['emissao']) - dt.timedelta(minutes=10)
        ini = e if e.minute == 0 else e.replace(minute=0) + dt.timedelta(hours=1)  # 1ª hora que começa depois
        for k in JANELAS:
            p = num(r.get(f'painel_j{k}'))
            if p is None:
                continue
            alvos = [ini + dt.timedelta(hours=h) for h in range(1, k + 1)]
            vs = [verd.get((r['ponto'], a)) for a in alvos]
            if any(v is None for v in vs):
                continue  # falta verdade em alguma hora (ou a janela ainda não fechou)
            chuva = [a for a, v in zip(alvos, vs) if v[0] >= LIMIAR]
            out[k].append({'p': p, 'o': 1 if chuva else 0, 'ponto': r['ponto'], 'alvo': alvos[-1], 'emissao': parse_iso(r['emissao']),
                           'idade_d': (agora - alvos[-1]).total_seconds() / 86400, 'chuva_em': chuva})
    return out


def janelas(prev_rows, verd, agora):
    res = {}
    for k, cs in casos_janelas(prev_rows, verd, agora).items():
        if not cs:
            continue
        j = {}
        for nome_j, dias in (('7d', 7), ('30d', 30)):
            sj = [c for c in cs if c['idade_d'] <= dias]
            m = metricas(sj)
            if m:
                horas = {(c['ponto'], a) for c in sj for a in c['chuva_em']}
                m['dias_chuva'] = len({a.astimezone(TZ).date() for _, a in horas})
            j[nome_j] = m
        j['confiabilidade'] = confiabilidade([c for c in cs if c['idade_d'] <= 30])
        res[str(k)] = j
    res['nota'] = ('chance de chover (≥0,2 mm em alguma hora) na próxima 1/3/6/12 h, como o topo do site mostra; '
                   'conferida nas k horas cheias a partir da 1ª hora que começa depois da emissão (a hora em andamento não entra); '
                   'n = emissões × pontos com verdade em todas as horas da janela')
    return res


CHUVA_FORTE_MM = 20  # "chance de ≥20 mm em 12 h" (Combina.blend: heavy; gravada como painel_h20 na linha prazo=1)
def chuva_forte(prev_rows, verd, agora, janela_d=30):
    """Mesmas 12 horas cheias da janela de 12 h (casos_janelas); evento = soma da verdade ≥ CHUVA_FORTE_MM, só com
    verdade em todas as 12 horas. Poucos eventos: a nota só diz algo com vários dias de chuva forte."""
    cs, vistos = [], set()
    for r in prev_rows:
        if r.get('prazo') != '1' or not r.get('painel_h20'):
            continue
        chave = (r['ponto'], r['emissao'])
        if chave in vistos:
            continue
        vistos.add(chave)
        p = num(r['painel_h20'])
        e = parse_iso(r['emissao']) - dt.timedelta(minutes=10)
        ini = e if e.minute == 0 else e.replace(minute=0) + dt.timedelta(hours=1)
        alvos = [ini + dt.timedelta(hours=h) for h in range(1, 13)]
        vs = [verd.get((r['ponto'], a)) for a in alvos]
        if p is None or any(v is None for v in vs) or (agora - alvos[-1]).days > janela_d:
            continue
        mm = sum(v[0] for v in vs)
        cs.append({'p': p, 'o': 1 if mm >= CHUVA_FORTE_MM else 0, 'soma': mm, 'dia': alvos[-1].astimezone(TZ).date(), 'ponto': r['ponto']})
    m = metricas(cs) if cs else None
    return {'nota': f'chance de ≥{CHUVA_FORTE_MM} mm em 12 h (o site mostra), conferida na soma das 12 horas cheias a partir da 1ª hora '
                    'que começa depois da emissão; n = emissões × pontos com verdade nas 12 horas',
            'casos': len(cs), 'eventos': sum(c['o'] for c in cs), 'dias_evento': len({c['dia'] for c in cs if c['o']}),
            'maior_mm': round(max((c['soma'] for c in cs), default=0), 1), '30d': m,
            'confiabilidade': confiabilidade(cs) if cs else []}


TEMPO_VARS = (('t2m', '_t2m', 't2m'), ('rajada', '_raj', 'rajada_kmh'))  # (nome no placar, sufixo da previsão, coluna da obs)


def tempo(prev_t_rows, obs_t_rows, det_nomes, agora):
    """A3. Temperatura 2 m (°C) e rajada (km/h) previstas (previsoes_tempo/) × estação do INMET no ponto (obs_tempo/).
    Temperatura: instantânea no fim da hora (TEM_INS × temperature_2m do modelo na mesma hora UTC). Rajada: máxima da hora
    (VEN_RAJ × wind_gusts_10m, que no Open-Meteo é o máximo da hora anterior). Mesma régua da chuva: a hora em
    andamento na emissão não entra. Erro = previsto − observado (viés positivo = previu mais quente / mais vento)."""
    obs = {(r['ponto'], r['alvo']): r for r in obs_t_rows}
    erros = {v: collections.defaultdict(list) for v, _, _ in TEMPO_VARS}  # var → fonte → [(banda, erro, idade_d)]
    vistos = set()
    for r in prev_t_rows:
        chave = (r['emissao'], r['ponto'], r['alvo'])
        if chave in vistos:
            continue
        vistos.add(chave)
        o = obs.get((r['ponto'], r['alvo']))
        alvo, emissao = parse_iso(r['alvo']), parse_iso(r['emissao'])
        if o is None or hora_em_andamento(alvo, emissao):
            continue
        b, idade = banda(int(r['prazo'])), (agora - alvo).total_seconds() / 86400
        for v, suf, col_o in TEMPO_VARS:
            ob = num(o.get(col_o))
            if ob is None:
                continue
            for col, val in r.items():
                if col.endswith(suf):
                    pv = num(val)
                    if pv is not None:
                        erros[v][col[:-len(suf)]].append((b, pv - ob, idade))

    def m(lst):
        if not lst:
            return None
        return {'mae': round(sum(abs(e) for _, e, _ in lst) / len(lst), 2), 'vies': round(sum(e for _, e, _ in lst) / len(lst), 2), 'n': len(lst)}
    out = {}
    for v, por in erros.items():
        fs = {}
        for fonte, lst in sorted(por.items()):
            f = {'nome': 'Este painel (mediana dos modelos)' if fonte == 'painel' else det_nomes.get(fonte, fonte)}
            for nome_j, dias in (('7d', 7), ('30d', 30)):
                sj = [x for x in lst if x[2] <= dias]
                f[nome_j] = {'todas': m(sj), **{b: m([x for x in sj if x[0] == b]) for b in BANDAS}}
            if f['30d']['todas']:
                fs[fonte] = f
        out[v] = fs
    out['horas_obs'] = len(obs)
    out['nota'] = ('erro médio absoluto (mae) e viés (previsto − observado) contra a estação do INMET do ponto; '
                   't2m em °C (instantânea no fim da hora), rajada em km/h (máxima da hora)')
    return out


# ---------------------------------------------------------------- nowcast
def nowcast(now_rows, radar_rows, raios_rows=(), agora=None, pluvio_rows=()):
    """Confere o nowcast contra os quadros de radar seguintes no próprio ponto.
    Verdade = eco ≥20 dBZ num raio de ~2 km (`dbz_2km`; linhas antigas sem ela usam `dbz`, ~4,5 km) — a mesma
    régua do site para "chovendo" e "chegada". Chegada: erro e viés da mediana, fração das chegadas dentro da faixa
    10–90% dos cenários (meta ~80%), falso alarme (disse que chegava e não veio em 3 h) e chuva sem aviso
    (não deu horário, a maioria dos cenários não trazia chuva, e ela veio em até 2 h)."""
    serie = collections.defaultdict(dict)
    for r in radar_rows:
        d = num(r.get('dbz_2km'))
        if d is None:
            d = num(r.get('dbz'))
        if d is not None:
            serie[r['ponto']][parse_iso(r['quadro'])] = d
    acertos, total, brier, erros_eta, falsos = 0, 0, 0.0, [], 0
    por_prazo = []  # (eta previsto, erro real − previsto, dentro da faixa ou None) — para o erro por prazo
    na_faixa, com_faixa, sem_aviso, sem_aviso_casos = 0, 0, 0, 0
    vistos = set()
    for r in now_rows:
        k = (r['ponto'], r['quadro'])
        if k in vistos:  # duas rodadas com o mesmo quadro: conta uma vez
            continue
        vistos.add(k)
        t0, s = parse_iso(r['quadro']), serie.get(r['ponto'], {})
        prox = [d for t, d in s.items() if t0 < t <= t0 + dt.timedelta(minutes=60)]
        if len(prox) >= 5 and r.get('movimento') == '1':
            choveu = any(d >= 20 for d in prox)
            disse = r['chovendo'] == '1' or (r['eta_min'] not in ('', None) and float(r['eta_min']) <= 60)
            p = 1.0 if r['chovendo'] == '1' else (num(r.get('p60')) or 0.0)
            total += 1
            acertos += int(disse == choveu)
            brier += (p - choveu) ** 2
        if r['chovendo'] != '0' or r.get('movimento') != '1':
            continue
        janela = [t for t in s if t0 < t <= t0 + dt.timedelta(minutes=180)]
        if len(janela) < 15:
            continue  # ainda não há radar suficiente depois da previsão
        ini = min((t for t in janela if s[t] >= 20), default=None)
        if r['eta_min'] not in ('', None):
            eta = float(r['eta_min'])
            if ini is None:
                falsos += 1
            else:
                real = (ini - t0).total_seconds() / 60
                erros_eta.append(real - eta)
                p10, p90 = num(r.get('eta_p10')), num(r.get('eta_p90'))
                dentro = None
                if p10 is not None and p90 is not None:
                    com_faixa += 1
                    dentro = p10 - 10 <= real <= p90  # o quadro de radar é de 10 em 10 min
                    na_faixa += int(dentro)
                por_prazo.append((eta, real - eta, dentro))
        elif num(r.get('p_chega')) is not None:
            sem_aviso_casos += 1
            sem_aviso += int(ini is not None and ini <= t0 + dt.timedelta(minutes=120))
    erros_eta.sort()
    med = lambda a: a[len(a) // 2] if a else None
    fim, forca = fim_e_forca(now_rows, serie)
    ra = frase_raios(now_rows, raios_rows, agora or agora_utc())
    eco, casos_chao = eco_radar(radar_rows), []
    chao = chegada_chao(now_rows, pluvio_rows, eco, casos_chao)
    # campos novos (B1): "eco novo" e "chuva sem aviso" por começo de chuva (ponto × hora do começo), não por rodada
    cr = casos_radar(now_rows, serie)
    nr, nc = resumo_chegadas(cr), resumo_chegadas(casos_chao)
    novos = {'chegada_eco_novo': nr['eco_novo'], 'chegada_sem_eco_novo': nr['sem_eco_novo'],
             'chuva_sem_aviso_eventos': nr['sem_aviso_eventos'], 'chuva_sem_aviso_eventos_nenhum': nr['sem_aviso_eventos_nenhum'],
             'comecos_conferidos': nr['eventos'],
             'chao_eco_novo': nc['eco_novo'], 'chao_sem_eco_novo': nc['sem_eco_novo'],
             'chao_chuva_sem_aviso_eventos': nc['sem_aviso_eventos'], 'chao_chuva_sem_aviso_eventos_nenhum': nc['sem_aviso_eventos_nenhum'],
             'chao_comecos_conferidos': nc['eventos']}
    return {'casos_1h': total, 'acerto_1h': round(acertos / total, 3) if total else None, 'brier_1h': round(brier / total, 3) if total else None,
            'casos_chegada': len(erros_eta), 'chegada_erro_mediano_min': round(med([abs(e) for e in sorted(erros_eta, key=abs)]), 0) if erros_eta else None,
            'chegada_vies_min': round(sum(erros_eta) / len(erros_eta), 0) if erros_eta else None, 'chegada_falso_alarme': falsos,
            'chegada_casos_faixa': com_faixa, 'chegada_na_faixa': round(na_faixa / com_faixa, 3) if com_faixa else None,
            'chuva_sem_aviso': sem_aviso, 'casos_sem_horario': sem_aviso_casos, 'chegada_por_prazo': por_faixa_de_prazo(por_prazo),
            **fim, **forca, **ra, **chao, **novos, 'sombra': chegada_sombra(now_rows, serie, pluvio_rows, eco),
            'chegada_ajuste': chegada_ajuste(cr),
            'talvez': chuva_talvez(now_rows, serie),
            'nota': 'viés positivo = a chuva chegou (ou parou) depois do previsto'}


# ---------------------------------------------------------------- chuva sem aviso (C2, sombra)
NASCE_LIMIAR = 0.5  # p ≥ 0,5 conta como "avisou" (para alarme falso e chuva sem aviso)
def chuva_nasce(now_rows, radar_rows, verd):
    """Confere p_nasce / p_nasce_lg (Nowcast.pNasce, gravadas só quando o nowcast não avisava: não chovia e sem chegada
    em ≤60 min) contra duas réguas: radar = algum quadro com ≥20 dBZ a ~2 km de (quadro, emissão + 60 min];
    hora = pluviômetro/INMET (não o radar) com ≥0,2 mm na 1ª hora cheia que começa depois de (emissão − 10 min).
    Compara com o p60 do nowcast (o que o site já tinha) e com a combinação 1 − (1 − p60)(1 − p_nasce).
    Aceite do PLANO para ligar no site: ≥20 casos de chuva sem aviso em ≥3 dias, BSS > 0 e a FAR (fração dos avisos
    que erram) sem dobrar. Aqui só se mede."""
    serie = {}
    for r in radar_rows:
        d = num(r.get('dbz_2km')) if r.get('dbz_2km') not in ('', None) else num(r.get('dbz'))
        if d is not None:
            serie.setdefault(r['ponto'], {})[parse_iso(r['quadro'])] = d
    ult_r = {p: max(s) for p, s in serie.items()}
    casos, vistos = {'radar': [], 'hora': []}, set()
    for r in now_rows:
        pn = num(r.get('p_nasce'))
        k = (r['ponto'], r['emissao'])
        if pn is None or k in vistos:
            continue
        vistos.add(k)
        t0, te = parse_iso(r['quadro']), parse_iso(r['emissao'])
        base = {'pn': pn, 'pl': num(r.get('p_nasce_lg')), 'p60': num(r.get('p60')) or 0.0, 'dia': r['emissao'][:10], 'ponto': r['ponto'],
                'pv': num(r.get('p_nasce_vem')), 'plv': num(r.get('p_nasce_lg_vem')), 'rv': num(r.get('rumo_v')) or 0}
        s = serie.get(r['ponto'], {})
        if r['ponto'] in ult_r and ult_r[r['ponto']] >= te + dt.timedelta(minutes=60):
            casos['radar'].append({**base, 'ev': any(v >= 20 for t, v in s.items() if t0 < t <= te + dt.timedelta(minutes=60))})
        ini = (te - dt.timedelta(minutes=10)).replace(minute=0, second=0, microsecond=0) + dt.timedelta(hours=1)
        v = verd.get((r['ponto'], ini + dt.timedelta(hours=1)))
        if v is not None and v[1] != 'radar':
            casos['hora'].append({**base, 'ev': v[0] >= LIMIAR})
    def bs(xs, f):
        return sum((f(c) - c['ev']) ** 2 for c in xs) / len(xs)
    out = {'nota': 'chance de chuva sem aviso em 60 min (C2, sombra; o site ainda não usa): p_nasce = regra, p_nasce_lg = '
                   'logística; comb = 1 − (1 − p60)(1 − p_nasce); bss contra a climatologia da amostra; '
                   f'aviso = p ≥ {NASCE_LIMIAR}'}
    def metricas(xs, fs):
        clim = sum(c['ev'] for c in xs) / len(xs)
        ref = sum((clim - c['ev']) ** 2 for c in xs) / len(xs)
        bss = lambda b: round(1 - b / ref, 3) if ref > 0 else None
        m = {'casos': len(xs), 'eventos': sum(c['ev'] for c in xs), 'dias': len({c['dia'] for c in xs}),
             'dias_com_evento': len({c['dia'] for c in xs if c['ev']}), 'freq_obs': round(clim, 3)}
        for nome, f in fs:
            b = bs(xs, f)
            av = [c for c in xs if f(c) >= NASCE_LIMIAR]
            m[nome] = {'brier': round(b, 4), 'bss': bss(b), 'avisos': len(av), 'alarme_falso': sum(1 for c in av if not c['ev']),
                       'far': round(sum(1 for c in av if not c['ev']) / len(av), 3) if av else None,
                       'sem_aviso': sum(1 for c in xs if c['ev'] and f(c) < NASCE_LIMIAR)}
        return m
    lg = lambda c: c['pl'] if c['pl'] is not None else c['pn']
    for regua, xs in casos.items():
        if not xs:
            out[regua] = {'casos': 0}
            continue
        m = metricas(xs, (('p60', lambda c: c['p60']), ('p_nasce', lambda c: c['pn']), ('p_nasce_lg', lg),
                          ('comb', lambda c: 1 - (1 - c['p60']) * (1 - c['pn']))))
        # variante "vem" (06/12): só a nuvem crescendo que não passa de lado nem vai embora; pareada, nas rodadas que a gravaram
        xv = [c for c in xs if c['pv'] is not None and c['rv'] >= RUMO_V]
        if xv:
            m['vem'] = metricas(xv, (('p_nasce', lambda c: c['pn']), ('p_nasce_vem', lambda c: c['pv']), ('p_nasce_lg', lg),
                                     ('p_nasce_lg_vem', lambda c: c['plv'] if c['plv'] is not None else c['pv'])))
            m['vem']['difere'] = sum(1 for c in xv if c['pv'] != c['pn'])
        m['confiabilidade'] = [{'p': v, 'n': len(g), 'observada': round(sum(c['ev'] for c in g) / len(g), 3)}
                               for v in sorted({c['pn'] for c in xs}) for g in [[c for c in xs if c['pn'] == v]]]
        out[regua] = m
    return out


# ---------------------------------------------------------------- rumo das nuvens crescendo
RUMO_V = 2  # só linhas com rumo_v ≥ 2 (07/12: hora da chegada aqui e classe longe; as de 06/12 tinham a hora da entrada nos 15 km)
RUMO_GRUPO = {'perto': 'perto', 'vem': 'vem', 'talvez': 'talvez', 'parado': 'parado', 'passa': 'vai', 'afasta': 'vai', 'longe': 'longe',
              'nenhum': 'nenhum', 'sem_rumo': 'sem_rumo'}
def cresc_rumo(now_rows, radar_rows):
    """A pergunta do Pedro (06/12): nuvem crescendo vindo para cá chove mais aqui do que a que passa de lado? Rodadas sem
    chuva no ponto, agrupadas pela coluna cresc_rumo (Nowcast.SINAIS_VEM: a classe da nuvem crescendo que mais importa;
    vai = passa de lado ou se afasta; longe = chegaria perto só depois de 3 h; nenhum = nenhuma nuvem crescendo conta;
    só linhas com rumo_v ≥ RUMO_V). Choveu = algum quadro do radar com ≥20 dBZ a
    ~2 km em (quadro, emissão + 1 h] e (quadro, emissão + 2 h]. sem_aviso = só as rodadas em que o radar não previa chegada
    em até 2 h (eta_min vazio ou > 120): o que o satélite acrescenta. O site cita a frequência com ≥30 casos em ≥3 dias."""
    serie = {}
    for r in radar_rows:
        d = num(r.get('dbz_2km')) if r.get('dbz_2km') not in ('', None) else num(r.get('dbz'))
        if d is not None:
            serie.setdefault(r['ponto'], {})[parse_iso(r['quadro'])] = d
    ult = {p: max(s) for p, s in serie.items()}
    tab = {'todas': {}, 'sem_aviso': {}}
    vistos = set()
    for r in now_rows:
        g = RUMO_GRUPO.get(r.get('cresc_rumo') or '')
        k = (r['ponto'], r['emissao'])
        if (num(r.get('rumo_v')) or 0) < RUMO_V:
            continue
        if not g or r.get('chovendo') == '1' or k in vistos:
            continue
        vistos.add(k)
        t0, te = parse_iso(r['quadro']), parse_iso(r['emissao'])
        if ult.get(r['ponto']) is None or ult[r['ponto']] < te + dt.timedelta(hours=2):
            continue
        s = serie[r['ponto']]
        e1 = any(v >= 20 for t, v in s.items() if t0 < t <= te + dt.timedelta(hours=1))
        e2 = e1 or any(v >= 20 for t, v in s.items() if t0 < t <= te + dt.timedelta(hours=2))
        eta = num(r.get('eta_min'))
        for nome in ('todas',) + (('sem_aviso',) if eta is None or eta > 120 else ()):
            tab[nome].setdefault(g, []).append((r['emissao'][:10], e1, e2))
    def resumo(xs):
        return {'casos': len(xs), 'dias': len({d for d, _, _ in xs}), 'choveu_1h': sum(a for _, a, _ in xs),
                'choveu_2h': sum(b for _, _, b in xs), 'freq_1h': round(sum(a for _, a, _ in xs) / len(xs), 3),
                'freq_2h': round(sum(b for _, _, b in xs) / len(xs), 3)}
    return {'nota': 'rumo das nuvens crescendo (satélite) e chuva no radar a ~2 km em até 1 h e 2 h, rodadas sem chuva no '
                    'ponto; vai = passa de lado ou se afasta; longe = chegaria perto só depois de 3 h; sem_aviso = o radar não previa chegada em 2 h; '
                    f'só rodadas com rumo_v ≥ {RUMO_V}',
            **{nome: {g: resumo(xs) for g, xs in grupos.items()} for nome, grupos in tab.items()}}


# ---------------------------------------------------------------- chegada em sombra (B1)
ECO_NOVO_RAZAO = 2.0  # "eco novo": velocidade implícita (vel × previsto ÷ real) > 2× o vetor, ou seja, previsto > 2× real…
ECO_NOVO_MIN = 20     # …e chegou ≥20 min antes do previsto (com quadros de 10 min, chegadas curtas têm ±10 min de ruído)
def eco_novo(c):
    """A chuva chegou cedo demais para ter vindo andando com o vetor: nasceu (ou cresceu) entre a chuva e o ponto.
    Como vel_implicita = vel_kmh × previsto ÷ real, "vel_implicita > 2 × vel_kmh" é o mesmo que previsto > 2 × real
    (não depende da velocidade). Nenhuma correção de velocidade ou de tempo pega esses casos (diagnóstico B0)."""
    return (c['eta'] is not None and c['real'] is not None and c['real'] > 0
            and c['eta'] > ECO_NOVO_RAZAO * c['real'] and c['eta'] - c['real'] >= ECO_NOVO_MIN)


def casos_radar(now_rows, serie):
    """As mesmas chegadas que o nowcast() confere contra o radar (mesmas regras), uma por (ponto, quadro), com o
    detalhe de cada uma: eta (None = não deu horário), real (min até o 1º quadro ≥20 dBZ em 3 h; None = não choveu),
    dentro (da faixa 10–90%), sem (sem horário com os cenários calculados, e a chuva veio em até 2 h), calc (cenários
    calculados) e ini (hora do começo da chuva: com o ponto, a chave do "evento")."""
    out, vistos = [], set()
    for r in now_rows:
        k = (r['ponto'], r['quadro'])
        if k in vistos:
            continue
        vistos.add(k)
        if r['chovendo'] != '0' or r.get('movimento') != '1':
            continue
        t0, s = parse_iso(r['quadro']), serie.get(r['ponto'], {})
        janela = [t for t in s if t0 < t <= t0 + dt.timedelta(minutes=180)]
        if len(janela) < 15:
            continue
        ini = min((t for t in janela if s[t] >= 20), default=None)
        real = (ini - t0).total_seconds() / 60 if ini is not None else None
        eta = float(r['eta_min']) if r.get('eta_min') not in ('', None) else None
        p10, p90, calc = num(r.get('eta_p10')), num(r.get('eta_p90')), num(r.get('p_chega')) is not None
        out.append({'ponto': r['ponto'], 't0': t0, 'eta': eta, 'real': real, 'ini': ini, 'calc': calc, 'vel': num(r.get('vel_kmh')), 'p10': p10, 'p90': p90,
                    'dentro': p10 - 10 <= real <= p90 if None not in (eta, real, p10, p90) else None,
                    'sem': eta is None and calc and real is not None and real <= 120})
    return out


def resumo_chegadas(casos, ref=None):
    """Resumo de uma lista de chegadas (casos_radar ou chegada_chao): erro, viés, faixa, por prazo, falso alarme,
    "eco novo" e "chuva sem aviso" por rodada (chuva_sem_aviso, a régua antiga) e por começo de chuva:
    sem_aviso_eventos = começos com ≥1 rodada sem aviso; sem_aviso_eventos_nenhum = começos que nenhuma rodada avisou;
    eventos = começos conferidos (a chuva começou até 2 h depois de uma rodada conferida).
    ref = (eco, com_eta) da chegada atual, para marcar o eco novo igual em todas as variantes (comparação pareada):
    rodada em que a atual deu horário segue a marcação dela; nas outras, marca pela própria variante."""
    com = [c for c in casos if c['eta'] is not None and c['real'] is not None]
    def marca(c):
        k = (c['ponto'], c['t0'])
        return k in ref[0] if ref is not None and k in ref[1] else eco_novo(c)
    def mets(sub):
        e = [c['real'] - c['eta'] for c in sub]
        ab = sorted(abs(x) for x in e)
        return {'casos': len(sub), 'erro_mediano_min': round(ab[len(ab) // 2]) if ab else None,
                'erro_medio_min': round(sum(ab) / len(ab), 1) if ab else None, 'vies_min': round(sum(e) / len(e), 1) if e else None,
                'por_prazo': por_faixa_de_prazo([(c['eta'], c['real'] - c['eta'], c['dentro']) for c in sub])}
    fx = [c['dentro'] for c in com if c['dentro'] is not None]
    eventos = {(c['ponto'], c['ini']) for c in casos if c['real'] is not None and c['real'] <= 120}
    avisados = {(c['ponto'], c['ini']) for c in com}
    sem = {(c['ponto'], c['ini']) for c in casos if c['sem']}
    return {**mets(com), 'casos_faixa': len(fx), 'na_faixa': round(sum(fx) / len(fx), 3) if fx else None,
            'falso_alarme': sum(1 for c in casos if c['eta'] is not None and c['real'] is None),
            'chuva_sem_aviso': sum(1 for c in casos if c['sem']), 'casos_sem_horario': sum(1 for c in casos if c['eta'] is None and c['calc']),
            'sem_aviso_eventos': len(sem), 'sem_aviso_eventos_nenhum': len(eventos - avisados), 'eventos': len(eventos),
            'eco_novo': sum(1 for c in com if marca(c)), 'sem_eco_novo': mets([c for c in com if not marca(c)]),
            # o B1 viu a velocidade estabilizada ajudar com chuva andando rápido e piorar com chuva lenta (05/12)
            'por_velocidade': {nome: mets([c for c in com if c.get('vel') is not None and f(c['vel'])])
                               for nome, f in (('lenta', lambda v: v < VEL_RAPIDA), ('rapida', lambda v: v >= VEL_RAPIDA))}}


VEL_RAPIDA = 20  # km/h (vel_kmh da rodada): divide as chegadas em "lenta" e "rapida" em por_velocidade

# (nome, eta, p10, p90, coluna que diz "cenários calculados") de cada chegada gravada; k11/k12 não têm faixa
SOMBRA_VARIANTES = (('atual', 'eta_min', 'eta_p10', 'eta_p90', 'p_chega'),
                    ('estab', 'eta_estab', 'eta_estab_p10', 'eta_estab_p90', 'estab_p_chega'),
                    ('k11', 'eta_k11', None, None, 'p_chega'),
                    ('k12', 'eta_k12', None, None, 'p_chega'))
def chegada_sombra(now_rows, serie, pluvio_rows=(), eco=None):
    """Confere as chegadas gravadas em sombra (nowcast.js, chegadaSombra) com a mesma régua da atual (radar e chão,
    por prazo), só nas rodadas que gravaram a sombra: a "atual" daqui é a chegada do site nessas mesmas rodadas
    (comparação pareada). estab = velocidade estabilizada com os pares de quadros dos últimos ~60 min; k11/k12 =
    velocidade ×1,1/×1,2. O eco novo é marcado pela atual e tirado de todas as variantes em sem_eco_novo."""
    rows = [r for r in now_rows if 'eta_k11' in r]
    out = {'nota': ('chegadas em sombra (o site ainda não mostra), conferidas como a atual: radar (≥20 dBZ a ~2 km) e chão '
                    '(pluviômetros a ≤5 km); estab = velocidade estabilizada com os pares de quadros dos últimos ~60 min, '
                    'k11/k12 = velocidade ×1,1/×1,2; sem_eco_novo tira as chegadas marcadas como eco novo pela atual'),
           'rodadas': len({r['emissao'] for r in rows}), 'desde': min((r['emissao'] for r in rows), default=None),
           'radar': {}, 'chao': {}}
    out['c3'] = chegada_c3(now_rows, serie, pluvio_rows, eco)  # C3: outras rodadas (desde 05/12), pareado à parte
    if not rows:
        return out
    vista = lambda e, a, b, p: [{**r, 'eta_min': r.get(e) or '', 'eta_p10': (r.get(a) or '') if a else '',
                                 'eta_p90': (r.get(b) or '') if b else '', 'p_chega': r.get(p) or ''} for r in rows]
    ref = {}
    for nome, e, a, b, p in SOMBRA_VARIANTES:
        v = vista(e, a, b, p)
        cs = {'radar': casos_radar(v, serie), 'chao': []}
        chegada_chao(v, pluvio_rows, eco, cs['chao'])
        for onde, lst in cs.items():
            if onde not in ref:  # a 1ª variante (atual) define o eco novo
                ref[onde] = ({(c['ponto'], c['t0']) for c in lst if eco_novo(c)},
                             {(c['ponto'], c['t0']) for c in lst if c['eta'] is not None and c['real'] is not None})
            out[onde][nome] = resumo_chegadas(lst, ref[onde])
    return out


# C3 (sombra): tendência das células nos cenários (cel) e decaimento do eco fraco (dec), nas mesmas colunas da atual
C3_VARIANTES = (('atual', 'eta_min', 'eta_p10', 'eta_p90', 'p_chega'),
                ('cel', 'eta_cel', 'eta_cel_p10', 'eta_cel_p90', 'cel_p_chega'),
                ('dec', 'eta_dec', 'eta_dec_p10', 'eta_dec_p90', 'dec_p_chega'))
def chegada_c3(now_rows, serie, pluvio_rows=(), eco=None):
    """Confere as chegadas da C3 (nowcast.js, chegadaTendencia) como as da B1, só nas rodadas que as gravaram (as
    colunas vieram depois das da B1, então o grupo é outro e a "atual" daqui é a das mesmas rodadas). Sem célula com
    tendência a cel é igual à atual, e o efeito fica diluído no total: por isso também os grupos em que os cenários
    passam por célula com tendência (cel_toca > 0), separados pelo sinal da taxa (cel_taxa > 0 crescendo, < 0
    enfraquecendo), cada um com a sua atual pareada. difere = rodadas (sem chuva no ponto) em que cel ≠ atual."""
    rows = [r for r in now_rows if 'cel_p_chega' in r]
    out = {'nota': ('chegadas em sombra da C3 (o site ainda não mostra), conferidas como a atual nas mesmas rodadas: '
                    'cel = cenários com o dBZ das células crescendo/enfraquecendo mudando (taxa medida, ±3 dBZ/10 min, '
                    'meia-vida de 30 min, só na célula e a ≤2 px dela); dec = eco <35 dBZ perde 1 dBZ/10 min; '
                    'celula_crescendo/celula_enfraquecendo = só as rodadas em que os cenários passam por essas células'),
           'rodadas': len({r['emissao'] for r in rows}), 'desde': min((r['emissao'] for r in rows), default=None),
           'difere': 0, 'radar': {}, 'chao': {},
           'celula_crescendo': {'linhas': 0, 'radar': {}, 'chao': {}}, 'celula_enfraquecendo': {'linhas': 0, 'radar': {}, 'chao': {}}}
    if not rows:
        return out
    seco = [r for r in rows if r.get('chovendo') == '0' and r.get('cel_p_chega') not in ('', None)]
    out['difere'] = sum(1 for r in seco if (r.get('eta_cel') or '') != (r.get('eta_min') or '')
                        or num(r.get('cel_p_chega')) != num(r.get('p_chega')))
    toca = lambda r: (num(r.get('cel_toca')) or 0) > 0
    grupos = (('', rows, C3_VARIANTES),
              ('celula_crescendo', [r for r in seco if toca(r) and (num(r.get('cel_taxa')) or 0) > 0], C3_VARIANTES[:2]),
              ('celula_enfraquecendo', [r for r in seco if toca(r) and (num(r.get('cel_taxa')) or 0) < 0], C3_VARIANTES[:2]))
    for chave, lst, variantes in grupos:
        alvo = out[chave] if chave else out
        if chave:
            alvo['linhas'] = len(lst)
        if lst:
            alvo['radar'], alvo['chao'] = _confere_variantes(lst, variantes, serie, pluvio_rows, eco)
    return out


def _confere_variantes(rows, variantes, serie, pluvio_rows, eco):
    """(radar, chão) de cada variante: as mesmas contas da chegada_sombra (B1), com o eco novo marcado pela 1ª
    variante (a atual) e tirado de todas em sem_eco_novo (comparação pareada)."""
    vista = lambda e, a, b, p: [{**r, 'eta_min': r.get(e) or '', 'eta_p10': (r.get(a) or '') if a else '',
                                 'eta_p90': (r.get(b) or '') if b else '', 'p_chega': r.get(p) or ''} for r in rows]
    res, ref = {'radar': {}, 'chao': {}}, {}
    for nome, e, a, b, p in variantes:
        v = vista(e, a, b, p)
        cs = {'radar': casos_radar(v, serie), 'chao': []}
        chegada_chao(v, pluvio_rows, eco, cs['chao'])
        for onde, lst in cs.items():
            if onde not in ref:
                ref[onde] = ({(c['ponto'], c['t0']) for c in lst if eco_novo(c)},
                             {(c['ponto'], c['t0']) for c in lst if c['eta'] is not None and c['real'] is not None})
            res[onde][nome] = resumo_chegadas(lst, ref[onde])
    return res['radar'], res['chao']


PRAZOS_CHEGADA = ((0, 30), (30, 60), (60, 120), (120, 181))  # minutos da chegada prevista
def por_faixa_de_prazo(itens):
    """itens = (eta previsto, erro, dentro da faixa ou None) → erro por faixa de prazo ("disse 120 min: errou quanto?")."""
    out = []
    for a, b in PRAZOS_CHEGADA:
        sub = [(e, d) for eta, e, d in itens if a <= eta < b]
        if not sub:
            continue
        ab = sorted(abs(e) for e, _ in sub)
        fx = [d for _, d in sub if d is not None]
        out.append({'de': a, 'ate': min(b, 180), 'casos': len(sub), 'erro_mediano_min': round(ab[len(ab) // 2]),
                    'vies_min': round(sum(e for e, _ in sub) / len(sub)), 'na_faixa': round(sum(fx) / len(fx), 3) if fx else None})
    return out


# "Pode chegar chuva por volta das…, mas sem certeza" (frase do Resumo, narrativa.js, REGRAS.talvezMin): rodadas sem
# chuva no ponto, com movimento, sem horário (<50% dos cenários) e p_chega ≥ TALVEZ_MIN. Choveu (≥20 dBZ a ~2 km)
# em até 2 h / 3 h? Comparado com as rodadas em que nenhum cenário trazia chuva (p_chega = 0).
TALVEZ_MIN = 0.05


def chuva_talvez(now_rows, serie):
    g = {'talvez': [0, 0, 0, set()], 'nenhum': [0, 0, 0, set()]}  # casos, choveu 2 h, choveu 3 h, dias
    vistos = set()
    for r in now_rows:
        k = (r['ponto'], r['quadro'])
        if k in vistos or r['chovendo'] != '0' or r.get('movimento') != '1' or r.get('eta_min') not in ('', None):
            continue
        vistos.add(k)
        pc = num(r.get('p_chega'))
        if pc is None or 0 < pc < TALVEZ_MIN or pc >= 0.5:
            continue
        t0, s = parse_iso(r['quadro']), serie.get(r['ponto'], {})
        jan = [t for t in s if t0 < t <= t0 + dt.timedelta(minutes=180)]
        if len(jan) < 15:
            continue
        ini = min((t for t in jan if s[t] >= 20), default=None)
        x = g['talvez' if pc > 0 else 'nenhum']
        x[0] += 1; x[3].add(t0.date())
        if ini is not None:
            x[2] += 1; x[1] += (ini - t0) <= dt.timedelta(minutes=120)
    fr = lambda a, n: round(a / n, 3) if n else None
    return {'nota': f'rodadas sem horário de chegada com ≥{TALVEZ_MIN:.0%} e <50% dos cenários trazendo chuva (frase "pode chegar chuva") '
                    'e, para comparar, com nenhum cenário; choveu = ≥20 dBZ a ~2 km do ponto',
            **{k: {'casos': v[0], 'choveu_2h': v[1], 'choveu_3h': v[2], 'freq_2h': fr(v[1], v[0]), 'freq_3h': fr(v[2], v[0]), 'dias': len(v[3])}
               for k, v in g.items()}}


# Chegada que aprende (B1, passo 3 do IDEIAS; sombra: o site ainda não usa). Por faixa de prazo da chegada prevista:
#   fator_tempo = mediana de real ÷ previsto, encolhido para 1 por n/(n+AJ_K) (n = chegadas conferidas na faixa);
#   fator_faixa = menor multiplicador da largura (p10…p90 em volta da chegada corrigida) que põe ≥AJ_ALVO das
#                 chegadas dentro (mesma tolerância de 10 min antes do p10 da régua "na faixa"), também encolhido.
# Só "liberado" com ≥AJ_N chegadas em ≥AJ_DIAS dias. na_faixa_antes/depois são dentro da amostra (otimista).
AJ_K, AJ_ALVO, AJ_N, AJ_DIAS = 20, 0.8, 30, 3
AJ_FAIXA = tuple(round(1 + 0.25 * i, 2) for i in range(13))  # ×1 … ×4


def chegada_ajuste(casos):
    out = {}
    for a, b in PRAZOS_CHEGADA:
        sub = [c for c in casos if c['eta'] is not None and c['real'] is not None and c['p10'] is not None
               and c['p90'] is not None and a <= c['eta'] < b and c['eta'] > 0]
        if not sub:
            continue
        n, dias = len(sub), len({c['t0'].date() for c in sub})
        def dentro(c, k, f):
            e = c['eta'] * f
            return e - k * (c['eta'] - c['p10']) * f - 10 <= c['real'] <= e + k * (c['p90'] - c['eta']) * f
        def aprende(xs):
            m = len(xs); rz = sorted(c['real'] / c['eta'] for c in xs); enc = m / (m + AJ_K)
            ft = 1 + (rz[m // 2] - 1) * enc
            kk = next((k for k in AJ_FAIXA if sum(dentro(c, k, ft) for c in xs) >= AJ_ALVO * m), AJ_FAIXA[-1])
            return ft, 1 + (kk - 1) * enc
        ft, ff = aprende(sub)
        # fora da amostra: cada dia conferido com os fatores aprendidos nos outros dias (régua honesta para ligar)
        fora_a, fora_d, fora_e0, fora_e1 = 0, 0, [], []
        for d in {c['t0'].date() for c in sub}:
            treino, teste = [c for c in sub if c['t0'].date() != d], [c for c in sub if c['t0'].date() == d]
            if not treino:
                continue
            f1, k1 = aprende(treino)
            fora_a += sum(dentro(c, 1, 1) for c in teste); fora_d += sum(dentro(c, k1, f1) for c in teste)
            fora_e0 += [abs(c['real'] - c['eta']) for c in teste]; fora_e1 += [abs(c['real'] - c['eta'] * f1) for c in teste]
        nf = len(fora_e0)
        out[f'{a}-{min(b, 180)}'] = {'casos': n, 'dias': dias, 'fator_tempo': round(ft, 3), 'fator_faixa': round(ff, 2),
                                     'na_faixa_antes': round(sum(dentro(c, 1, 1) for c in sub) / n, 3),
                                     'na_faixa_depois': round(sum(dentro(c, ff, ft) for c in sub) / n, 3),
                                     'fora': {'casos': nf, 'na_faixa_antes': round(fora_a / nf, 3) if nf else None,
                                              'na_faixa_depois': round(fora_d / nf, 3) if nf else None,
                                              'erro_mediano_antes': round(sorted(fora_e0)[nf // 2]) if nf else None,
                                              'erro_mediano_depois': round(sorted(fora_e1)[nf // 2]) if nf else None},
                                     'liberado': n >= AJ_N and dias >= AJ_DIAS}
    return {'nota': f'chegada corrigida por faixa de prazo (sombra; o site ainda não usa): previsto × fator_tempo, faixa × fator_faixa '
                    f'em volta dela; encolhidos para 1 por n/(n+{AJ_K}); liberado com ≥{AJ_N} chegadas em ≥{AJ_DIAS} dias; '
                    'na_faixa_depois é dentro da amostra (otimista); fora = cada dia conferido com os fatores dos outros dias (a régua para ligar no site)', 'faixas': out}


CHAO_KM = 5         # pluviômetros a ≤5 km do ponto
CHAO_GAP = 20       # a 1ª medição com chuva só vale se a anterior foi ≤20 min antes (sabe-se quando começou)
def chegada_chao(now_rows, pluvio_rows, eco=None, casos=None):
    """Confere a chegada do nowcast no CHÃO, com as medições cruas dos pluviômetros do CEMADEN a ≤5 km do ponto
    (pluvio/AAAA/MM/DD.csv, gravado pelo observacoes.py). Começo real = horário da 1ª medição > 0 depois da previsão.
    Só conta a previsão em que:
      - o nowcast não dizia "chovendo" e o pluviômetro estava seco nos 30 min antes;
      - há medição antes (até 90 min antes) e depois do fim da janela de 3 h (o pluviômetro estava mandando dado);
      - dá para saber quando começou: o aparelho é "fino" (já mandou dado fora da hora cheia) ou a medição com
        chuva veio ≤CHAO_GAP min depois da anterior do mesmo aparelho.
    Como os pluviômetros do CEMADEN mandam (visto em 02/12/2026): seco, 1 medição por hora (sempre no mesmo minuto,
    ex. :10); quando a báscula vira, mandam no bloco de 10 min em que virou (ex. 20:40). Então nesses aparelhos o
    começo é conhecido com ~10 min de precisão mesmo com a medição seca anterior 50 min antes. Já os que só mandam de
    hora em hora (estações de outras redes) não dizem quando começou: a chuva desses só conta se a anterior era recente.
    E a chuva no pluviômetro só conta se o radar confirmou eco ≥15 dBZ a ~4 km na meia hora (há aparelhos que
    "chovem" com o céu limpo: Ibiporã e Mundo Novo em 03–05/12/2026). O horário continua sendo o do pluviômetro.
    Atenção: o pluviômetro marca a partir de 0,2 mm (uma "báscula"); chuva fraca leva alguns minutos para chegar
    nisso, então espera-se um viés positivo de alguns minutos contra o radar. E o pluviômetro é um ponto: chuva que
    passou a 2 km (o radar conta) pode não cair nele — por isso o "alarme falso" daqui é mais alto que o do radar.
    casos (lista, opcional): recebe o detalhe de cada chegada conferida, no formato de casos_radar (o retorno não muda)."""
    med = collections.defaultdict(set)  # ponto → {(t, mm, aparelho)}
    for r in pluvio_rows:
        v, d = num(r.get('mm')), num(r.get('km'))
        if v is None or (d is not None and d > CHAO_KM):
            continue
        t = parse_iso(r['datahora'])
        if v > 0 and eco is not None and not com_eco(eco, r['ponto'], t - dt.timedelta(minutes=30), t + dt.timedelta(minutes=10)):
            v = 0.0  # báscula sem eco ≥15 dBZ no radar (ou radar sem quadro): não dá para dizer que a chuva começou
        med[r['ponto']].add((t, v, r.get('estacao') or '?'))
    med = {k: sorted(v) for k, v in med.items()}
    por_ap = collections.defaultdict(list)  # aparelho → [(t, mm)]
    for ms in med.values():
        for t, v, e in ms:
            por_ap[e].append((t, v))
    gaps, finos, anterior = [], set(), {}  # anterior[(aparelho, t)] = minutos desde a medição anterior do aparelho
    for e, ms in por_ap.items():
        ms = sorted(set(ms))
        for a, b in zip(ms, ms[1:]):
            g = (b[0] - a[0]).total_seconds() / 60
            anterior[(e, b[0])] = g
            if g < 55:
                finos.add(e)
            if a[1] > 0 and b[1] > 0:
                gaps.append(g)  # intervalo durante a chuva
    vistos, itens, falsos, sem_aviso, casos_sem, descartados = set(), [], 0, 0, 0, 0
    for r in now_rows:
        k = (r['ponto'], r['quadro'])
        if k in vistos or r.get('movimento') != '1' or r.get('chovendo') != '0' or r['ponto'] not in med:
            continue
        vistos.add(k)
        t0, ms = parse_iso(r['quadro']), med[r['ponto']]
        mins = lambda t: (t - t0).total_seconds() / 60
        if not any(-90 <= mins(t) <= 0 for t, _, _ in ms) or not any(mins(t) >= 180 for t, _, _ in ms):
            continue  # pluviômetro sem dado em volta da previsão (ou a janela ainda não fechou)
        if any(-30 < mins(t) <= 0 and v > 0 for t, v, _ in ms):
            continue  # já chovia no chão
        mol = next(((t, e) for t, v, e in ms if 0 < mins(t) <= 180 and v > 0), None)
        ini = None
        if mol is not None:
            t, e = mol
            if e not in finos and anterior.get((e, t), 1e9) > CHAO_GAP:
                descartados += 1
                continue
            ini = mins(t)
        if casos is not None:
            eta_c = float(r['eta_min']) if r['eta_min'] not in ('', None) else None
            p10c, p90c, calc = num(r.get('eta_p10')), num(r.get('eta_p90')), num(r.get('p_chega')) is not None
            casos.append({'ponto': r['ponto'], 't0': t0, 'eta': eta_c, 'real': ini, 'ini': mol[0] if ini is not None else None, 'calc': calc, 'vel': num(r.get('vel_kmh')),
                          'dentro': p10c - 10 <= ini <= p90c + 10 if None not in (eta_c, ini, p10c, p90c) else None,
                          'sem': eta_c is None and calc and ini is not None and ini <= 120})
        if r['eta_min'] not in ('', None):
            eta = float(r['eta_min'])
            if ini is None:
                falsos += 1
            else:
                p10, p90 = num(r.get('eta_p10')), num(r.get('eta_p90'))
                dentro = p10 - 10 <= ini <= p90 + 10 if p10 is not None and p90 is not None else None
                itens.append((eta, ini - eta, dentro))
        elif num(r.get('p_chega')) is not None:
            casos_sem += 1
            sem_aviso += int(ini is not None and ini <= 120)
    gaps.sort()
    erros = sorted(abs(e) for _, e, _ in itens)
    fx = [d for _, _, d in itens if d is not None]
    return {'chao_casos': len(itens), 'chao_erro_mediano_min': round(erros[len(erros) // 2]) if erros else None,
            'chao_vies_min': round(sum(e for _, e, _ in itens) / len(itens)) if itens else None,
            'chao_na_faixa': round(sum(fx) / len(fx), 3) if fx else None, 'chao_falso_alarme': falsos,
            'chao_chuva_sem_aviso': sem_aviso, 'chao_casos_sem_horario': casos_sem, 'chao_descartados': descartados,
            'chao_intervalo_min': round(gaps[len(gaps) // 2]) if gaps else None, 'chao_por_prazo': por_faixa_de_prazo(itens),
            'chao_pontos': len(med), 'chao_aparelhos': len(por_ap), 'chao_aparelhos_finos': len(finos)}


FORCA_DBZ = (20, 30, 40, 50)  # mesma régua do nowcast.js: 1 fraca, 2 moderada, 3 forte, 4 muito forte
def classe_forca(d):
    return sum(1 for x in FORCA_DBZ if d >= x)


def fim_e_forca(now_rows, serie):
    """Confere duas frases do Resumo contra o radar no ponto (≥20 dBZ a ~2 km):
    - fim da chuva pelos cenários: o fim real é o 1º quadro sem chuva seguido de outro sem chuva (o site usa 10 min
      sem chuva; o radar é de 10 em 10 min). "Mais de 3 h" (fim_med = inf) acerta se a chuva não parou em 3 h.
      Faixa: p10 − 10 ≤ real ≤ p90 (p90 vazio = depois de 3 h), como na chegada.
    - força do pico: classe do maior dBZ observado na janela (já chovendo: próxima 1 h; chegando: 30 min depois da
      chegada real) contra a classe prevista. Conta acerto exato e "errou por uma classe no máximo"."""
    vistos = set()
    erros, na_faixa, n_faixa, mais3_n, mais3_ok = [], 0, 0, 0, 0
    f_n, f_ok, f_perto, f_vies = 0, 0, 0, 0
    for r in now_rows:
        k = (r['ponto'], r['quadro'])
        if k in vistos or r.get('movimento') != '1':
            continue
        vistos.add(k)
        t0, s = parse_iso(r['quadro']), serie.get(r['ponto'], {})
        ts = sorted(t for t in s if t0 < t <= t0 + dt.timedelta(minutes=180))
        if len(ts) < 15:
            continue  # ainda não há radar suficiente depois da previsão
        mins = lambda t: (t - t0).total_seconds() / 60
        if r.get('chovendo') == '1' and r.get('fim_med') not in ('', None):
            real = next((mins(t) for i, t in enumerate(ts) if s[t] < 20 and (i + 1 == len(ts) or s[ts[i + 1]] < 20)), float('inf'))
            if r['fim_med'] == 'inf':
                mais3_n += 1
                mais3_ok += int(real == float('inf'))
            else:
                fm = float(r['fim_med'])
                p10 = num(r.get('fim_p10'))
                p90 = num(r.get('fim_p90'))
                p90 = float('inf') if p90 is None else p90
                if real != float('inf'):
                    erros.append(real - fm)
                if p10 is not None:
                    n_faixa += 1
                    na_faixa += int(p10 - 10 <= real <= p90)
        fp = num(r.get('forca_prev'))
        if fp is None:
            continue
        if r.get('chovendo') == '1':
            jan = [s[t] for t in ts if mins(t) <= 60]
        else:
            ini = next((t for t in ts if s[t] >= 20), None)
            if ini is None:
                continue  # não choveu: isso é falso alarme da chegada, não erro de força
            jan = [s[t] for t in ts if ini <= t <= ini + dt.timedelta(minutes=30)]
        if not jan:
            continue
        obs = classe_forca(max(jan))
        f_n += 1
        f_ok += int(obs == int(fp))
        f_perto += int(abs(obs - int(fp)) <= 1)
        f_vies += int(fp) - obs
    erros.sort(key=abs)
    return ({'fim_casos_faixa': n_faixa, 'fim_na_faixa': round(na_faixa / n_faixa, 3) if n_faixa else None,
             'fim_casos_erro': len(erros), 'fim_erro_mediano_min': round(abs(erros[len(erros) // 2]), 0) if erros else None,
             'fim_vies_min': round(sum(erros) / len(erros), 0) if erros else None,
             'fim_mais3h_casos': mais3_n, 'fim_mais3h_acerto': round(mais3_ok / mais3_n, 3) if mais3_n else None},
            {'forca_casos': f_n, 'forca_acerto': round(f_ok / f_n, 3) if f_n else None,
             'forca_ate1classe': round(f_perto / f_n, 3) if f_n else None,
             'forca_vies_classes': round(f_vies / f_n, 2) if f_n else None})


RAIOS_ARQ_MIN = 10   # bloco de 5 min só vale com ≥10 arquivos do GLM (são ~15; menos = o robô de satélite perdeu parte)
RAIOS_COBERTURA = 0.8  # e a janela só é conferida com ≥80% dos blocos válidos
def frase_raios(now_rows, raios_rows, agora):
    """Confere "essa chuva tem raios" (diz_raios = 1 disse, 0 a chuva estava aqui ou vindo e a frase não saiu) contra
    os raios do GLM a ≤15 km do ponto (n15 do raios/*.csv, blocos de 5 min). Janela: da emissão até +60 min se já chovia;
    até a chegada prevista + 60 min se a chuva vinha. Houve trovoada = algum bloco com n15 > 0.
    Métricas: avisos certos (disse e houve), trovoada sem aviso (não disse e houve) e quantas trovoadas foram avisadas."""
    blocos = {}
    for r in raios_rows:
        n, a = num(r.get('n15')), num(r.get('arquivos'))
        if n is not None and a is not None:
            blocos[(r['ponto'], parse_iso(r['bin']))] = (n, a)
    vistos = set()
    av_n = av_ok = sem_n = sem_tro = 0
    cinco = dt.timedelta(minutes=5)
    for r in now_rows:
        d = r.get('diz_raios')
        if d not in ('0', '1'):
            continue
        k = (r['ponto'], r['quadro'])
        if k in vistos:
            continue
        vistos.add(k)
        t0 = parse_iso(r['emissao'])
        if r.get('chovendo') == '1':
            fim = t0 + dt.timedelta(minutes=60)
        else:
            eta = num(r.get('eta_min'))
            if eta is None:
                continue
            fim = parse_iso(r['quadro']) + dt.timedelta(minutes=eta + 60)
        if fim + dt.timedelta(minutes=45) > agora:
            continue  # os blocos só chegam à branch dados ~40 min depois
        b = t0.replace(minute=t0.minute - t0.minute % 5)
        esperados = validos = 0
        houve = False
        while b < fim:
            esperados += 1
            x = blocos.get((r['ponto'], b))
            if x and x[1] >= RAIOS_ARQ_MIN:
                validos += 1
                houve = houve or x[0] > 0
            b += cinco
        if not esperados or validos < RAIOS_COBERTURA * esperados:
            continue  # faltou dado de raios na janela: não dá para conferir
        if d == '1':
            av_n += 1
            av_ok += int(houve)
        else:
            sem_n += 1
            sem_tro += int(houve)
    tro = av_ok + sem_tro
    return {'raios_casos_aviso': av_n, 'raios_aviso_certo': round(av_ok / av_n, 3) if av_n else None,
            'raios_casos_sem_aviso': sem_n, 'raios_trovoada_sem_aviso': sem_tro,
            'raios_trovoadas': tro, 'raios_trovoadas_avisadas': round(av_ok / tro, 3) if tro else None}


# ---------------------------------------------------------------- erros relevantes
def fmt_mm(v):
    return f'{v:.1f}'.replace('.', ',')


def erros_recentes(cs, nomes_ponto):
    pn = {(c['ponto'], c['alvo'], c['emissao']): c for c in cs if c['fonte'] == 'painel' and c['prazo'] <= 6}
    outras = collections.defaultdict(list)
    for c in cs:
        if c['fonte'] != 'painel' and c['prazo'] <= 6:
            outras[(c['ponto'], c['alvo'], c['emissao'])].append(c)
    errs = []
    for k, c in pn.items():
        perdeu = c['p'] <= .3 and c['obs'] >= 2
        exagerou = c['p'] >= .7 and c['obs'] < LIMIAR
        if not (perdeu or exagerou):
            continue
        e_loc, a_loc = c['emissao'].astimezone(TZ), c['alvo'].astimezone(TZ)
        ini = (a_loc - dt.timedelta(hours=1)).strftime('%Hh')
        onde = nomes_ponto.get(c['ponto'], c['ponto'])
        aconteceu = f"choveu {fmt_mm(c['obs'])} mm" if perdeu else 'não choveu'
        txt = f"Às {e_loc:%Hh%M} de {e_loc:%d/%m} o painel deu {round(c['p'] * 100)}% de chance de chuva para {ini}–{a_loc:%Hh} em {onde}; {aconteceu} ({c['verdade']})."
        certos = [o for o in outras[k] if (o['p'] >= .5 if perdeu else o['p'] < .3)]
        certos.sort(key=lambda o: -o['p'] if perdeu else o['p'])
        if certos:
            def desc(o):
                if o['tipo'] == 'det':
                    return f"{o['nome']} previa {fmt_mm(o['mm'])} mm" if perdeu else f"{o['nome']} previa tempo seco"
                return f"{o['nome']} dava {round(o['p'] * 100)}%"
            txt += ' Acertaram: ' + '; '.join(desc(o) for o in certos[:3]) + '.'
        errs.append({'alvo': c['alvo'].isoformat(), 'ponto': c['ponto'], 'tipo': 'não previu a chuva' if perdeu else 'chuva que não veio',
                     'p': c['p'], 'obs_mm': c['obs'], 'prazo': c['prazo'], 'texto': txt})
    errs.sort(key=lambda e: e['alvo'], reverse=True)
    return errs[:30]


# ---------------------------------------------------------------- D. combinação da chance hora a hora (modo sombra)
COMB_D2_MIN_N = 100     # = D2_MIN_N do combina.js: família só concorre ao D2 com ≥100 casos na banda (30 dias)
COMB_D2_K = (2, 3)      # retro: média das 2 e das 3 melhores famílias (o robô grava d2_p com 3 = D2_K do combina.js)
COMB_W_ENCOLHE = 150    # peso do radar aprendido encolhido para o de sempre por n/(n+150), n = horas com chuva
COMB_W_PRAZOS = range(1, 13)


def _r3(x):
    return None if x is None else round(x, 3)


def _clip01(x):
    return min(1.0, max(0.0, x))


def casos_combinacao(prev_rows, verd, agora):
    """Frente D. Um caso por linha do previsoes/*.csv com as variantes da chance da hora, com as MESMAS regras do
    painel em pares(): hora em andamento fora, verdade com o controle de qualidade de pluviômetro, janela de 30 dias.
    Campos: painel (painel_p, o que o site mostra), painel_pb (antes da calibração), wradar, radar (radar_p), ens_mix
    (mix_ens_p; nas linhas sem ela, reconstruída de (painel_pb − wradar·radar_p)/(1 − wradar)), d1, d2,
    fams = {família: ens_<FAM>_p} e sombra = a linha já tem as colunas da frente D (mesmo período para todas as variantes)."""
    out = []
    for r in prev_rows:
        pb = num(r.get('painel_pb'))
        if pb is None:
            continue
        alvo, emissao = parse_iso(r['alvo']), parse_iso(r['emissao'])
        if hora_em_andamento(alvo, emissao):
            continue
        v = verd.get((r['ponto'], alvo))
        if v is None:
            continue
        idade = (agora - alvo).total_seconds() / 86400
        if idade > JANELA:
            continue
        prazo = int(r['prazo'])
        p = num(r.get('painel_p'))
        w = num(r.get('painel_wradar')) or 0.0
        rad, mix = num(r.get('radar_p')), num(r.get('mix_ens_p'))
        if mix is None and rad is not None and w < 0.99:
            mix = _clip01((pb - w * rad) / (1 - w))
        fams = {}
        for col, val in r.items():
            if col.startswith('ens_') and col.endswith('_p'):
                x = num(val)
                if x is not None:
                    fams[col[4:-2]] = x
        out.append({'banda': banda(prazo), 'prazo': prazo, 'o': 1 if v[0] >= LIMIAR else 0, 'ponto': r['ponto'], 'alvo': alvo,
                    'emissao': emissao, 'idade_d': idade, 'painel': p if p is not None else pb, 'painel_pb': pb, 'wradar': w,
                    'radar': rad, 'ens_mix': mix, 'd1': num(r.get('d1_p')), 'd2': num(r.get('d2_p')), 'fams': fams,
                    'sombra': 'd2_p' in r})
    return out


def _metrica_comb(sub, chave):
    """Brier, BSS (climatologia da própria amostra), n, n_chuva e horas/dias com chuva da probabilidade `chave`."""
    m = metricas([{'p': c[chave], 'o': c['o']} for c in sub])
    if not m:
        return None
    horas = {(c['ponto'], c['alvo']) for c in sub if c['o']}
    return {'brier': m['brier'], 'bss': m['bss'], 'n': m['n'], 'n_chuva': m['chuva'], 'horas_chuva': len(horas),
            'dias_chuva': len({a.astimezone(TZ).date() for _, a in horas})}


def sombra_combinacao(cc):
    """(a) Conferência em sombra, por banda de prazo, só nas linhas que gravaram a frente D.
    painel / painel_pb: todos esses casos; ens (mix_ens_p), radar, d1, d2: os casos em que a variante existe, e em cada
    um o painel_pb e o painel NOS MESMOS CASOS (comparação pareada: a climatologia do BSS muda com a amostra).
    melhor_familia: a família de ensemble de maior BSS nos casos do painel (a régua do aceite)."""
    sb = [c for c in cc if c['sombra']]
    res = {}
    for nome, chave in (('painel', 'painel'), ('painel_pb', 'painel_pb'), ('ens', 'ens_mix'), ('radar', 'radar'), ('d1', 'd1'), ('d2', 'd2')):
        porb = {}
        for b in BANDAS:
            sub = [c for c in sb if c['banda'] == b and c[chave] is not None]
            m = _metrica_comb(sub, chave)
            if not m:
                continue
            if nome not in ('painel', 'painel_pb'):
                for ref in ('painel_pb', 'painel'):
                    mr = metricas([{'p': c[ref], 'o': c['o']} for c in sub])
                    m[ref] = {'brier': mr['brier'], 'bss': mr['bss']}
            porb[b] = m
        res[nome] = porb
    melhor = {}
    for b in BANDAS:
        sub = [c for c in sb if c['banda'] == b]
        best = None
        for fam in sorted({f for c in sub for f in c['fams']}):
            sf = [{'p': c['fams'][fam], 'o': c['o']} for c in sub if fam in c['fams']]
            m = metricas(sf)
            if m and m['bss'] is not None and m['n'] >= len(sub) * 0.9 and (best is None or m['bss'] > best['bss']):
                best = {'fonte': 'ens_' + fam, 'bss': m['bss'], 'brier': m['brier'], 'n': m['n']}
        if best:
            melhor[b] = best
    res['melhor_familia'] = melhor
    return res


def aprende_w_radar(cc):
    """(b) Peso do radar por prazo (1–12 h) que minimiza o Brier de w·radar_p + (1 − w)·ens_mix nos casos com radar_p.
    Mínimos quadrados com casos pesados pelo decaimento (meia-vida de 7 dias): w = Σ d(o − e) / Σ d², d = radar − ens,
    limitado a 0…1. Encolhido para o peso de sempre (média do painel_wradar desses casos = exp(−t/120) como aplicado)
    por n/(n + 150), n = horas com chuva (ponto × hora; num prazo fixo cada hora aparece uma vez). Publicado em w_radar
    só com ≥MIN_HORAS_CHUVA horas com chuva em ≥MIN_DIAS_CHUVA dias (mesma régua dos pesos); o detalhe sai sempre."""
    pub, det = {}, {}
    for h in COMB_W_PRAZOS:
        sub = [c for c in cc if c['prazo'] == h and c['radar'] is not None and c['ens_mix'] is not None]
        if not sub:
            continue
        ws = [decaimento(c) for c in sub]
        sw = sum(ws)
        num_ = sum(wi * (c['radar'] - c['ens_mix']) * (c['o'] - c['ens_mix']) for wi, c in zip(ws, sub))
        den = sum(wi * (c['radar'] - c['ens_mix']) ** 2 for wi, c in zip(ws, sub))
        prior = sum(wi * c['wradar'] for wi, c in zip(ws, sub)) / sw if sw > 0 else math.exp(-(h - 0.5) / 2)
        bruto = _clip01(num_ / den) if den > 1e-9 else None
        horas = {(c['ponto'], c['alvo']) for c in sub if c['o']}
        dias = len({a.astimezone(TZ).date() for _, a in horas})
        k = len(horas) / (len(horas) + COMB_W_ENCOLHE)
        w = prior + k * (bruto - prior) if bruto is not None else prior
        brier = lambda f: sum(wi * (f(c) - c['o']) ** 2 for wi, c in zip(ws, sub)) / sw
        det[str(h)] = {'n': len(sub), 'horas_chuva': len(horas), 'dias_chuva': dias, 'w_atual': _r3(prior), 'w_bruto': _r3(bruto),
                       'confianca': _r3(k), 'w': _r3(w),
                       'brier_atual': _r3(brier(lambda c: c['wradar'] * c['radar'] + (1 - c['wradar']) * c['ens_mix'])),
                       'brier_w': _r3(brier(lambda c: w * c['radar'] + (1 - w) * c['ens_mix']))}
        if len(horas) >= MIN_HORAS_CHUVA and dias >= MIN_DIAS_CHUVA:
            pub[str(h)] = round(w, 3)
    return pub, det


def _ranking_familias(fontes, b):
    """Mesma regra do Combina.melhoresFamilias: famílias com BSS de 30 dias na banda e ≥COMB_D2_MIN_N casos, do maior BSS."""
    fs = []
    for f in fontes:
        m = (f.get('30d') or {}).get(b) or {}
        if f.get('tipo') == 'ens' and m.get('bss') is not None and (m.get('n') or 0) >= COMB_D2_MIN_N:
            fs.append((m['bss'], f['id'][4:]))
    return [fam for _, fam in sorted(fs, reverse=True)]


def retro_d2(cc, fontes, pesos):
    """(c) D2 retroativo em TODAS as linhas da janela (as colunas ens_<FAM>_p já existiam): média das k melhores famílias
    (ranking pelo BSS de 30 dias das fontes desta mesma rodada, ou seja, DENTRO DA AMOSTRA: otimista) com os pesos atuais
    do placar (1 sem peso), no lugar da média de todas. Com radar na hora (wradar > 0) troca só a parte dos ensembles:
    d2 = painel_pb + (1 − wradar)·(média das k − média de todas, com os mesmos pesos); sem radar, d2 = média das k.
    Aproximação: os pesos por família da hora da emissão não foram gravados (podiam ser os do placar daquela hora ou a
    verificação de 2 h). Comparado com painel_pb (antes da calibração) e painel_p nos mesmos casos."""
    res = {}
    for b in BANDAS:
        rank = _ranking_familias(fontes, b)
        sub = [c for c in cc if c['banda'] == b and c['fams']]
        if len(rank) < 2 or not sub:
            continue
        pw = lambda fam: ((pesos.get(fam) or {}).get(b) or 1.0)
        f0 = next(f for f in fontes if f['id'] == 'ens_' + rank[0])
        rb = {'familias': rank, 'melhor_familia': {'fonte': f0['id'], 'bss': f0['30d'][b]['bss']}}  # a régua do aceite
        for k in COMB_D2_K:
            top = rank[:k]
            casos = []
            for c in sub:
                if any(f not in c['fams'] for f in top):
                    continue
                topk = sum(pw(f) * c['fams'][f] for f in top) / sum(pw(f) for f in top)
                todas = sum(pw(f) * x for f, x in c['fams'].items()) / sum(pw(f) for f in c['fams'])
                w = c['wradar']
                d2 = topk if w < 0.005 else _clip01(c['painel_pb'] + (1 - w) * (topk - todas))
                casos.append({**c, 'd2r': d2})
            m = _metrica_comb(casos, 'd2r')
            if not m:
                continue
            for ref in ('painel_pb', 'painel'):
                mr = metricas([{'p': c[ref], 'o': c['o']} for c in casos])
                m[ref] = {'brier': mr['brier'], 'bss': mr['bss']}
            m['familias'] = top
            rb[f'k{k}'] = m
        res[b] = rb
    res['nota'] = ('DENTRO DA AMOSTRA (otimista): o ranking das famílias saiu dos mesmos casos em que é medido, e os pesos são os '
                   'do placar atual (os da hora da emissão não foram gravados). Serve para decidir se vale gravar o D2; '
                   'quem decide é a conferência em sombra (combinacao.sombra.d2).')
    return res


def combinacao(prev_rows, verd, agora, fontes, pesos):
    """Bloco `combinacao` do placar (frente D do PLANO, modo sombra; o site ainda não usa)."""
    cc = casos_combinacao(prev_rows, verd, agora)
    w_pub, w_det = aprende_w_radar(cc)
    return {
        'nota': ('Frente D em sombra: variantes da chance hora a hora gravadas pelo robô (radar_p, mix_ens_p, d1_p, d2_p), todas '
                 'ANTES da calibração (comparar com painel_pb). d1 = peso do radar aprendido por prazo (w_radar); d2 = só as '
                 'melhores famílias de ensemble por banda. Aceite para ligar no site: BSS ≥ melhor fonte isolada em 0–6 e '
                 '6–12 h, em ≥5 dias de chuva.'),
        'casos_sombra': sum(1 for c in cc if c['sombra']),
        'sombra': sombra_combinacao(cc),
        'w_radar': w_pub,
        'w_radar_detalhe': w_det,
        'regra_w_radar': (f'w que minimiza o Brier de w·radar_p + (1 − w)·mix_ens_p por prazo (h), encolhido para o peso de sempre '
                          f'por n/(n+{COMB_W_ENCOLHE}) (n = horas com chuva); publicado só com ≥{MIN_HORAS_CHUVA} horas com chuva '
                          f'em ≥{MIN_DIAS_CHUVA} dias'),
        'd2_familias': {b: _ranking_familias(fontes, b)[:3] for b in BANDAS},
        'retro_d2': retro_d2(cc, fontes, pesos),
    }


# ---------------------------------------------------------------- histórico diário (cresce devagar)
# ---------------------------------------------------------------- Fase 3: milímetros do radar × pluviômetros
# Só conferência (o site ainda usa a média a ~4 km para "~X mm até agora"). Três contas por hora × ponto:
#   media    = média da taxa num disco de ~4 km (`mm_h_4km`, a do site; Z = 200·R^1,6, dBZ limitado a 55)
#   maximo   = taxa do dBZ máximo a ~4 km (`dbz`), mesma Z-R — a média dilui os núcleos dos temporais
#   ajustado = media × fator recente (ajuste "mean field bias"): soma dos pluviômetros ÷ soma do radar nas horas com
#              chuva nos dois, em todos os pontos, nas RADAR_MM_H horas ANTES desta (só o que já se sabia na hora),
#              encolhido para 1 por n/(n+RADAR_MM_K) e limitado a ×1/3…×3.
# Análise de 02–05/12 no IDEIAS.md: o fator variou de 0,4 a 2,7 entre dias, por isso um fator fixo não serve.
RADAR_MM_H, RADAR_MM_K, RADAR_MM_MIN = 6, 10, 0.2


def _taxa_dbz(d):
    return 0.0 if d is None or d < 15 else (10 ** (min(d, 55) / 10) / 200) ** (1 / 1.6)


def _horas_radar(radar_rows):
    """(ponto, fim) -> {'media': mm, 'maximo': mm}; mesma regra de hora completa da chuva_radar."""
    por = collections.defaultdict(dict)
    for r in radar_rows:
        m, d = num(r.get('mm_h_4km')), num(r.get('dbz'))
        if m is None and d is None:
            continue
        por[r['ponto']][parse_iso(r['quadro'])] = (m, d)
    out = {}
    for ponto, serie in por.items():
        for fim in {(t + dt.timedelta(minutes=59)).replace(minute=0) for t in serie}:
            q = [v for t, v in serie.items() if fim - dt.timedelta(minutes=60) < t <= fim]
            if len(q) < 5 or fim not in serie:
                continue
            med = [m for m, _ in q if m is not None]
            out[(ponto, fim)] = {'media': sum(med) / len(med) if med else None,
                                 'maximo': sum(_taxa_dbz(d) for _, d in q) / len(q)}
    return out


def radar_mm(radar_rows, verd, agora, janela_d=30):
    hr = _horas_radar(radar_rows)
    pares = []  # (fim, ponto, G, {metodo: R})
    for (ponto, fim), v in verd.items():
        if v[1] == 'radar' or (ponto, fim) not in hr or (agora - fim).days > janela_d:
            continue
        pares.append((fim, ponto, v[0], dict(hr[(ponto, fim)])))
    pares.sort()
    # fator recente (só horas anteriores): soma G / soma R da média, pares com chuva nos dois
    molhados = [(f, g, r['media']) for f, _, g, r in pares if r['media'] is not None and g >= RADAR_MM_MIN and r['media'] >= RADAR_MM_MIN]
    for f, _, g, r in pares:
        ant = [(gg, rr) for ff, gg, rr in molhados if f - dt.timedelta(hours=RADAR_MM_H) <= ff < f]
        n, sg, sr = len(ant), sum(x[0] for x in ant), sum(x[1] for x in ant)
        fat = 1.0 if not n or sr <= 0 else 1 + (min(3, max(1 / 3, sg / sr)) - 1) * n / (n + RADAR_MM_K)
        r['fator'] = fat
        r['ajustado'] = None if r['media'] is None else r['media'] * fat
    # mesmas horas para as três contas (comparação pareada): todas existem e alguma delas ou o pluviômetro tem chuva
    comuns = [(f, g, r) for f, _, g, r in pares if r['media'] is not None
              and max(g, r['media'], r['maximo'], r['ajustado']) >= RADAR_MM_MIN]
    def met(nome):
        xs = [(f, g, r[nome]) for f, g, r in comuns]
        if not xs:
            return {'n': 0}
        ambos = [(g, rr) for _, g, rr in xs if g >= RADAR_MM_MIN and rr >= RADAR_MM_MIN]
        fortes = [(g, rr) for _, g, rr in xs if g >= 5]
        sr = sum(rr for _, rr in ambos)
        return {'n': len(xs), 'mae': round(sum(abs(rr - g) for _, g, rr in xs) / len(xs), 2),
                'vies': round(sum(rr - g for _, g, rr in xs) / len(xs), 2),
                'razao_g_r': round(sum(g for g, _ in ambos) / sr, 2) if sr > 0 else None, 'n_ambos': len(ambos),
                'horas_fortes': len(fortes), 'fortes_vistas': sum(1 for _, rr in fortes if rr >= 5),
                'dias': len({f.date() for f, g, _ in xs if g >= RADAR_MM_MIN})}
    por_dia = collections.defaultdict(lambda: [0.0, 0.0, 0])
    for f, _, g, r in pares:
        if r['media'] is not None and g >= RADAR_MM_MIN and r['media'] >= RADAR_MM_MIN:
            d = por_dia[f.date().isoformat()]; d[0] += g; d[1] += r['media']; d[2] += 1
    return {'nota': 'milímetros do radar por hora × pluviômetros (CEMADEN, ANA) e estações do INMET no mesmo ponto; só horas com '
                    f'≥{RADAR_MM_MIN} mm no pluviômetro ou em alguma das contas (as mesmas horas para as três); media = a do site (média a ~4 km), maximo = dBZ máximo a ~4 km, '
                    f'ajustado = media × fator das {RADAR_MM_H} h anteriores (pluviômetros ÷ radar, encolhido por n/(n+{RADAR_MM_K})); '
                    'vies = radar − pluviômetro (mm); razao_g_r = soma dos pluviômetros ÷ soma do radar nas horas com chuva nos dois',
            'janela_dias': janela_d, 'metodos': {k: met(k) for k in ('media', 'maximo', 'ajustado')},
            'por_dia': {d: {'razao_g_r': round(v[0] / v[1], 2) if v[1] else None, 'horas': v[2]} for d, v in sorted(por_dia.items())}}


def historico_diario(base, cs, agora):
    arq = pathlib.Path(base) / 'historico' / 'diario.csv'
    ontem = (agora - dt.timedelta(days=1)).date()
    if arq.exists() and f'\n{ontem.isoformat()},' in '\n' + arq.read_text(encoding='utf-8'):
        return
    sub = [c for c in cs if c['alvo'].date() == ontem]
    if not sub:
        return
    linhas = []
    for (fonte, b), grupo in sorted(_agrupa(sub).items()):
        m = metricas(grupo)
        linhas.append(f"{ontem.isoformat()},{fonte},{b},{m['n']},{m['chuva']},{m['brier']},{'' if m['bss'] is None else m['bss']},{m['freq_prev']},{m['freq_obs']},{'' if m['mae_mm'] is None else m['mae_mm']}")
    arq.parent.mkdir(parents=True, exist_ok=True)
    novo = not arq.exists()
    with open(arq, 'a', encoding='utf-8') as f:
        if novo:
            f.write('data,fonte,banda,n,horas_chuva,brier,bss,freq_prevista,freq_observada,mae_mm\n')
        f.write('\n'.join(linhas) + '\n')


def _agrupa(cs):
    g = collections.defaultdict(list)
    for c in cs:
        g[(c['fonte'], c['banda'])].append(c)
    return g


# ---------------------------------------------------------------- principal
def texto_vies(m):
    if not m or m['freq_obs'] is None or m['n'] < 30:
        return None
    d = m['freq_prev'] - m['freq_obs']
    if d > .08:
        return 'costuma prever chuva demais'
    if d < -.08:
        return 'costuma prever chuva de menos'
    return 'sem tendência clara'


def main(base):
    agora = agora_utc()
    det_nomes = nomes_modelos()
    pontos = json.loads((pathlib.Path(base) / 'pontos.json').read_text(encoding='utf-8'))['pontos']
    nomes_ponto = {p['id']: p['nome'] for p in pontos}
    prev = ler_csvs(base, 'previsoes', JANELA + 1)
    radar_rows = ler_csvs(base, 'radar', JANELA + 1)
    obs = ler_csvs(base, 'obs', JANELA + 1)
    now_rows = ler_csvs(base, 'nowcast', JANELA + 1)
    raios_rows = ler_csvs(base, 'raios', JANELA + 1)
    pluvio_rows = ler_csvs(base, 'pluvio', JANELA + 1)
    prev_tempo = ler_csvs(base, 'previsoes_tempo', JANELA + 1)
    obs_tempo = ler_csvs(base, 'obs_tempo', JANELA + 1)

    eco, sem_eco_h = eco_radar(radar_rows), []
    verd = verdades(obs, chuva_radar(radar_rows), eco, sem_eco_h)
    if sem_eco_h:
        print(f'horas tiradas (chuva no pluviômetro sem eco no radar): {len(sem_eco_h)} —', ', '.join(f'{p} {t:%d %H}h {mm:g} mm' for p, t, mm in sem_eco_h[-12:]))
    cs = [c for c in pares(prev, verd, det_nomes, agora) if c['idade_d'] <= JANELA]
    print(f'previsões lidas: {len(prev)} · horas com verdade: {len(verd)} · casos verificados: {len(cs)}')

    pesos, pesos_det = pesos_familias(cs)
    cal = calibracao(cs)
    cal.update(efeito_calibracao(cs, cal))

    fontes = []
    for fonte in sorted({c['fonte'] for c in cs}):
        sub = [c for c in cs if c['fonte'] == fonte]
        f = {'id': fonte, 'nome': sub[0]['nome'], 'tipo': sub[0]['tipo']}
        for nome_j, dias in (('7d', 7), ('30d', 30)):
            sj = [c for c in sub if c['idade_d'] <= dias]
            f[nome_j] = {'todas': metricas(sj), **{b: metricas([c for c in sj if c['banda'] == b]) for b in BANDAS}}
        f['tendencia'] = texto_vies(f['30d']['todas'])
        fontes.append(f)
    chave = lambda f: (f['30d']['todas'] or {}).get('bss') if (f['30d']['todas'] or {}).get('bss') is not None else -9
    fontes.sort(key=chave, reverse=True)

    painel = [c for c in cs if c['fonte'] == 'painel']
    verdade_por_ponto = collections.Counter((c['ponto'], c['verdade']) for c in painel)
    placar = {
        'versao': 1, 'gerado': agora.isoformat(timespec='minutes'),
        'horas_sem_eco': len(sem_eco_h),  # horas de pluviômetro tiradas por chuva sem eco no radar (controle de qualidade)
        'casos': len(painel), 'casos_chuva': sum(c['o'] for c in painel),
        'janela_dias': JANELA, 'meia_vida_dias': MEIA_VIDA, 'limiar_mm': LIMIAR,
        'pesos': pesos, 'pesos_detalhe': pesos_det, 'calibracao': cal, 'fontes': fontes,
        'janelas': janelas(prev, verd, agora), 'tempo': tempo(prev_tempo, obs_tempo, det_nomes, agora),
        'nowcast': {**nowcast(now_rows, radar_rows, raios_rows, agora, pluvio_rows), 'nasce': chuva_nasce(now_rows, radar_rows, verd),
                    'cresc_rumo': cresc_rumo(now_rows, radar_rows)},
        'erros': erros_recentes(cs, nomes_ponto),
        'pontos': [{'id': p['id'], 'nome': p['nome'], 'tipo': p.get('tipo'), 'verdade': {f: n for (pid, f), n in verdade_por_ponto.items() if pid == p['id']}} for p in pontos],
        'nota': 'O placar só fica confiável depois de algumas semanas com chuva. Pesos por centro só valem com ≥30 horas de chuva em ≥3 dias diferentes; até lá o site usa a verificação de 2 h contra o radar, e a calibração não é aplicada.'
    }
    try:  # frente D (sombra): uma falha aqui não pode derrubar o placar
        placar['combinacao'] = combinacao(prev, verd, agora, fontes, pesos)
    except Exception:
        traceback.print_exc()
        placar['combinacao'] = {'nota': 'falhou nesta rodada', 'casos_sombra': 0, 'w_radar': {}, 'retro_d2': {}}
    try:
        placar['chuva_forte'] = chuva_forte(prev, verd, agora)
    except Exception:
        traceback.print_exc()
    try:  # Fase 3 (só conferência): falha aqui não derruba o placar
        placar['radar_mm'] = radar_mm(radar_rows, verd, agora)
    except Exception:
        traceback.print_exc()
    salvar_json(pathlib.Path(base) / 'placar.json', placar)
    historico_diario(base, cs, agora)
    print(f"placar: {len(fontes)} fontes · pesos: {json.dumps(pesos)} · calibração aplicada: {cal['aplicar']} "
          f"(desligada em: {', '.join(cal['bandas_off']) or 'nenhuma banda'}) · erros listados: {len(placar['erros'])}")
    jn = placar['janelas']
    print('janelas:', ' · '.join(f"{k} h: n={jn[k]['30d']['n']} bss={jn[k]['30d']['bss']}" for k in map(str, JANELAS) if k in jn and jn[k].get('30d')) or 'sem casos ainda')
    cb = placar['combinacao']
    print(f"combinação (sombra): {cb.get('casos_sombra')} casos · w_radar publicado: {cb.get('w_radar') or 'nenhum'} · retro D2:",
          ' · '.join(f"{b} k3 bss={cb['retro_d2'][b].get('k3', {}).get('bss')} (painel_pb {cb['retro_d2'][b].get('k3', {}).get('painel_pb', {}).get('bss')})"
                     for b in BANDAS if b in cb.get('retro_d2', {})) or 'sem casos')
    rm = placar.get('radar_mm', {}).get('metodos', {})
    print('mm do radar × pluviômetros:', ' · '.join(f"{k} MAE={v.get('mae')} viés={v.get('vies')} G/R={v.get('razao_g_r')} (n={v.get('n')})" for k, v in rm.items()) or 'sem casos')
    print('temperatura/rajada:', ' · '.join(f"{v} {len(placar['tempo'][v])} fontes" for v, _, _ in TEMPO_VARS), f"· {placar['tempo']['horas_obs']} horas observadas")


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else 'dados')
