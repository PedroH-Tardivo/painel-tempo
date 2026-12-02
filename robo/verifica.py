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
- Nowcast: erro do horário de chegada da chuva e acerto de "chove / não chove na próxima 1 h".
- Frases do Resumo (narrativa.js): fim e força da chuva; "tem raios" contra os raios do GLM por ponto (raios/*.csv).
"""
import collections
import datetime as dt
import json
import math
import pathlib
import re
import sys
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


def verdades(obs_rows, radar):
    """(ponto, fim) -> (mm, fonte) usando a melhor fonte disponível."""
    pri = {'cemaden': 3, 'inmet': 2}
    best = {}
    for r in obs_rows:
        if r['fonte'] not in pri:
            continue
        v = num(r['mm'])
        if v is None:
            continue
        k = (r['ponto'], parse_iso(r['alvo']))
        if k not in best or pri[r['fonte']] > best[k][2]:
            best[k] = (v, r['fonte'], pri[r['fonte']])
    out = {k: (v[0], v[1]) for k, v in best.items()}
    for k, v in radar.items():
        out.setdefault(k, (v, 'radar'))
    return out


# ---------------------------------------------------------------- pares previsão × verdade
def pares(prev_rows, verd, det_nomes, agora):
    """Lista de casos: dict(fonte, tipo, banda, prazo, p, mm, o, obs, idade_d, ponto, alvo, emissao)."""
    out = []
    for r in prev_rows:
        alvo, emissao = parse_iso(r['alvo']), parse_iso(r['emissao'])
        if alvo - dt.timedelta(minutes=60) < emissao - dt.timedelta(minutes=10):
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
            out.append({**base, 'fonte': 'painel', 'nome': 'Este painel', 'tipo': 'painel', 'p': p, 'pb': pb if pb is not None else p, 'mm': mm})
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


def calibracao(cs):
    pn = [c for c in cs if c['fonte'] == 'painel']
    faixas = []
    for k in range(10):
        lo, hi = k / 10, (k + 1) / 10
        sub = [c for c in pn if lo <= c['pb'] < hi or (k == 9 and c['pb'] == 1)]
        if not sub:
            continue
        faixas.append({'de': lo, 'ate': hi, 'n': len(sub), 'prevista': round(sum(c['pb'] for c in sub) / len(sub), 3),
                       'observada': round(sum(c['o'] for c in sub) / len(sub), 3),
                       'mostrada': round(sum(c['p'] for c in sub) / len(sub), 3)})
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


# ---------------------------------------------------------------- nowcast
def nowcast(now_rows, radar_rows, raios_rows=(), agora=None):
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
                if p10 is not None and p90 is not None:
                    com_faixa += 1
                    na_faixa += int(p10 - 10 <= real <= p90)  # o quadro de radar é de 10 em 10 min
        elif num(r.get('p_chega')) is not None:
            sem_aviso_casos += 1
            sem_aviso += int(ini is not None and ini <= t0 + dt.timedelta(minutes=120))
    erros_eta.sort()
    med = lambda a: a[len(a) // 2] if a else None
    fim, forca = fim_e_forca(now_rows, serie)
    ra = frase_raios(now_rows, raios_rows, agora or agora_utc())
    return {'casos_1h': total, 'acerto_1h': round(acertos / total, 3) if total else None, 'brier_1h': round(brier / total, 3) if total else None,
            'casos_chegada': len(erros_eta), 'chegada_erro_mediano_min': round(med([abs(e) for e in sorted(erros_eta, key=abs)]), 0) if erros_eta else None,
            'chegada_vies_min': round(sum(erros_eta) / len(erros_eta), 0) if erros_eta else None, 'chegada_falso_alarme': falsos,
            'chegada_casos_faixa': com_faixa, 'chegada_na_faixa': round(na_faixa / com_faixa, 3) if com_faixa else None,
            'chuva_sem_aviso': sem_aviso, 'casos_sem_horario': sem_aviso_casos, **fim, **forca, **ra,
            'nota': 'viés positivo = a chuva chegou (ou parou) depois do previsto'}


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


# ---------------------------------------------------------------- histórico diário (cresce devagar)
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

    verd = verdades(obs, chuva_radar(radar_rows))
    cs = [c for c in pares(prev, verd, det_nomes, agora) if c['idade_d'] <= JANELA]
    print(f'previsões lidas: {len(prev)} · horas com verdade: {len(verd)} · casos verificados: {len(cs)}')

    pesos, pesos_det = pesos_familias(cs)
    cal = calibracao(cs)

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
        'casos': len(painel), 'casos_chuva': sum(c['o'] for c in painel),
        'janela_dias': JANELA, 'meia_vida_dias': MEIA_VIDA, 'limiar_mm': LIMIAR,
        'pesos': pesos, 'pesos_detalhe': pesos_det, 'calibracao': cal, 'fontes': fontes,
        'nowcast': nowcast(now_rows, radar_rows, raios_rows, agora), 'erros': erros_recentes(cs, nomes_ponto),
        'pontos': [{'id': p['id'], 'nome': p['nome'], 'verdade': {f: n for (pid, f), n in verdade_por_ponto.items() if pid == p['id']}} for p in pontos],
        'nota': 'O placar só fica confiável depois de algumas semanas com chuva. Pesos por centro só valem com ≥30 horas de chuva em ≥3 dias diferentes; até lá o site usa a verificação de 2 h contra o radar, e a calibração não é aplicada.'
    }
    salvar_json(pathlib.Path(base) / 'placar.json', placar)
    historico_diario(base, cs, agora)
    print(f"placar: {len(fontes)} fontes · pesos: {json.dumps(pesos)} · calibração aplicada: {cal['aplicar']} · erros listados: {len(placar['erros'])}")


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else 'dados')
