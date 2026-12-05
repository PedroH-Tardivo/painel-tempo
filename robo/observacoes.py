"""Coleta o que realmente aconteceu (chuva por hora) em cada ponto.

Uso: python robo/observacoes.py <pasta da branch dados>
Grava obs/AAAA/MM/DD.csv (alvo = fim da hora em UTC; mm na hora):
  - INMET  (/estacao/proxima/{ibge}): devolve só a ÚLTIMA hora; por isso o robô roda toda hora.
           Da mesma resposta sai obs_tempo/AAAA/MM/DD.csv (alvo, ponto, t2m = TEM_INS °C no fim da hora, t2m_max/t2m_min
           da hora, rajada_kmh = VEN_RAJ máxima da hora em km/h — a API dá m/s —, vento_kmh = VEN_VEL): a verdade da
           temperatura e da rajada que o verifica.py confere contra os modelos (previsoes_tempo/).
  - Pluviômetros (fonte 'cemaden' no CSV, por compatibilidade): CEMADEN (só com os segredos CEMADEN_EMAIL e
            CEMADEN_SENHA, cadastro grátis no PED) + ANA (telemetria pública). Usa as medições de cada estação das
            últimas ~15 h, recupera horas perdidas e regrava a hora quando chega aparelho atrasado (a última linha vale).
            Em Campo Mourão e nas cidades do CEMADEN, vira a verdade principal.
  - REDEMET STSC (trovoadas detectadas): só com o segredo REDEMET_API_KEY. Gravado como nº de ocorrências a até 30 km.
A chuva estimada pelo radar não é gravada aqui: verifica.py soma os quadros de radar/AAAA/MM/DD.csv.
"""
import concurrent.futures as cf
import csv
import datetime as dt
import json
import os
import pathlib
import re
import statistics
import sys
import time
import traceback

from comum import SESSAO, acrescentar_csv, agora_utc, arquivo_do_dia, get, get_json, iso_min, km, ler_csvs, num

CAMPOS = ['alvo', 'ponto', 'fonte', 'mm', 'detalhe']
CAMPOS_PLUVIO = ['datahora', 'ponto', 'estacao', 'mm', 'km']
PLUVIO_KM = 5  # medições cruas guardadas só dos pluviômetros a ≤5 km do ponto (chegada da chuva conferida no chão)
PLUVIO = []    # preenchido por pluviometros(): {datahora, ponto, estacao, mm, km}
CAMPOS_TEMPO = ['alvo', 'ponto', 't2m', 't2m_max', 't2m_min', 'rajada_kmh', 'vento_kmh', 'vento_dir', 'pressao_hpa', 'umidade', 'orvalho']
TEMPO = []     # preenchido por inmet(): temperatura e vento da última hora da estação


def _kmh(v):
    x = num(v)
    return None if x is None or x < 0 else round(x * 3.6, 1)  # INMET dá vento em m/s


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
        tv = {'t2m': num(d.get('TEM_INS')), 't2m_max': num(d.get('TEM_MAX')), 't2m_min': num(d.get('TEM_MIN')),
              'rajada_kmh': _kmh(d.get('VEN_RAJ')), 'vento_kmh': _kmh(d.get('VEN_VEL')),
              # desde 05/12: para conferir frente fria (vento virando, pressão subindo, ar secando); pressão da estação, não ao nível do mar
              'vento_dir': num(d.get('VEN_DIR')), 'pressao_hpa': num(d.get('PRE_INS')), 'umidade': num(d.get('UMD_INS')), 'orvalho': num(d.get('PTO_INS'))}
        if tv['t2m'] is not None or tv['rajada_kmh'] is not None:
            TEMPO.append({'alvo': iso_min(t), 'ponto': p['id'], **{k: '' if v is None else v for k, v in tv.items()}})
    return out


UF_IBGE = {'11': 'RO', '12': 'AC', '13': 'AM', '14': 'RR', '15': 'PA', '16': 'AP', '17': 'TO', '21': 'MA', '22': 'PI', '23': 'CE', '24': 'RN',
           '25': 'PB', '26': 'PE', '27': 'AL', '28': 'SE', '29': 'BA', '31': 'MG', '32': 'ES', '33': 'RJ', '35': 'SP', '41': 'PR', '42': 'SC',
           '43': 'RS', '50': 'MS', '51': 'MT', '52': 'GO', '53': 'DF'}


def _registros(resp):
    """dados_rede responde JSON (lista) ou CSV; devolve lista de dicts."""
    txt = resp.text.strip()
    if txt.startswith('[') or txt.startswith('{'):
        j = resp.json()
        return j.get('data', []) if isinstance(j, dict) else j
    linhas = [l for l in txt.splitlines() if l.strip()]
    k = next((i for i, l in enumerate(linhas) if 'datahora' in l), None)  # antes do cabeçalho vem "OBS.: Rede com horario UTC!"
    if k is None:
        return []
    sep = ';' if linhas[k].count(';') > linhas[k].count(',') else ','
    return [{c.replace('.', ''): v for c, v in r.items()} for r in csv.DictReader(linhas[k:], delimiter=sep)]  # cod.estacao → codestacao


def _detalhe(txt):
    """'cod:v cod:v' do campo detalhe → {cod: mm} (ignora a marca '(x)' de estação descartada)."""
    out = {}
    for par in (txt or '').split():
        cod, _, v = par.rpartition(':')
        try:
            out[cod] = float(v.replace('(x)', ''))
        except ValueError:
            pass
    return out


def pluviometros_suspeitos(horas):
    """Controle de qualidade: pluviômetro "travado em zero".
    horas = lista de {estação: mm} (uma hora de um ponto). Numa hora em que as OUTRAS estações do mesmo ponto
    (pelo menos 2) têm mediana ≥ 2 mm, a estação que marcou 0 conta como falha e a que marcou > 0 como acerto.
    Suspeita = ≥ 2 falhas e mais falhas que acertos. (Um valor alto isolado já é segurado pela mediana.)"""
    falha, ok = {}, {}
    for h in horas:
        if len(h) < 3:
            continue
        for cod, v in h.items():
            outras = [x for c, x in h.items() if c != cod]
            if statistics.median(outras) >= 2.0:
                (falha if v == 0 else ok)[cod] = (falha if v == 0 else ok).get(cod, 0) + 1
    return {c for c, n in falha.items() if n >= 2 and n > ok.get(c, 0)}


REVER_H = 12   # horas para trás em que uma hora já gravada pode ser regravada (aparelho atrasado chegou)
URL_ANA = 'https://telemetriaws1.ana.gov.br/ServiceANA.asmx/DadosHidrometeorologicos'


def ana_medicoes(cods, inicio):
    """Chuva das estações telemétricas da ANA (lista `ana` dos pontos, montada pelo pontos.py): {cod: [(t UTC, mm)]}.
    Pública, sem senha. DataHora vem na hora de Brasília (UTC−3, conferido em 05/12/2026 contra o radar e a estação do
    Simepar); cada valor é a chuva desde a medição anterior (as do setor elétrico mandam de hora em hora)."""
    ini = (inicio - dt.timedelta(hours=3)).date()
    fim = (agora_utc() - dt.timedelta(hours=3)).date() + dt.timedelta(days=1)

    def uma(cod):
        try:
            r = get(URL_ANA, params={'codEstacao': cod, 'dataInicio': f'{ini:%d/%m/%Y}', 'dataFim': f'{fim:%d/%m/%Y}'}, timeout=60)
            r.raise_for_status()
        except Exception as e:
            print('ANA', cod, 'falhou:', e)
            return cod, []
        ms = {}
        for bloco in re.findall(r'<DadosHidrometereologicos\b[^>]*>(.*?)</DadosHidrometereologicos>', r.text, re.S):
            d, c = re.search(r'<DataHora>([^<]*)</DataHora>', bloco), re.search(r'<Chuva>([^<]*)</Chuva>', bloco)
            v = num(c.group(1)) if c else None
            if not d or v is None or v < 0:
                continue
            try:
                t = dt.datetime.strptime(d.group(1).strip()[:16], '%Y-%m-%d %H:%M') + dt.timedelta(hours=3)
            except ValueError:
                continue
            ms[t.replace(tzinfo=dt.timezone.utc)] = v  # a ANA às vezes repete a linha
        return cod, sorted(ms.items())
    with cf.ThreadPoolExecutor(6) as ex:
        return dict(ex.map(uma, sorted(set(cods))))


def pluviometros(pontos, base):
    """Pluviômetros por hora: CEMADEN (inclui estações de parceiros, como a do Simepar em Campo Mourão) + ANA.
    CEMADEN usa /pcds/dados_rede: cada medição com data/hora (UTC) e coordenada; a soma por hora é feita aqui,
    na janela (fim − 1 h, fim]. NÃO usar /pcds-acum/acumulados-historicos: o acc1hr de lá não é a hora
    fechada (em 02/12/2026 somava duas horas da estação do Simepar).
    ANA (telemetria pública, lista `ana` de cada ponto no pontos.json): estações de PCHs/usinas que mandam de hora em
    hora. Quando o mesmo aparelho vem pelas duas, vale o da ANA (o CEMADEN repassa esses aos lotes, horas depois).
    Valor do ponto = MEDIANA das estações (CEMADEN até 20 km, ANA até 10–15 km), tirando as "travadas em zero"
    (pluviometros_suspeitos, com as horas dos últimos 14 dias + as de agora). Hora só com estações suspeitas não é gravada.
    Uma estação só entra numa hora se já mandou dado com horário ≥ fim da hora e mandava antes dela.
    **Regravação** (05/12/2026): uma hora já gravada é gravada de novo (linha nova, mesma chave alvo/ponto/fonte) quando,
    até REVER_H horas depois, aparecem mais aparelhos ou valores diferentes; quem lê fica com a ÚLTIMA linha.
    Antes disso a hora ficava para sempre só com quem tinha mandado a tempo (em Campo Mourão, só o Simepar).
    Conta comum do CEMADEN: no máximo 12 pedidos por minuto (passou disso, o PED responde 401): um pedido por ponto,
    no máximo um a cada 5,5 s; o ponto só é pedido de novo se tem hora nova ou aparelho do CEMADEN faltando.
    Guarda também, em PLUVIO, cada medição crua (inclusive zeros) dos pluviômetros do CEMADEN a ≤PLUVIO_KM do ponto:
    o verifica.py acha nelas a hora em que a chuva começou no chão e confere a chegada do nowcast."""
    email, senha = os.environ.get('CEMADEN_EMAIL'), os.environ.get('CEMADEN_SENHA')
    if not email or not senha:
        print('CEMADEN: sem credenciais (segredos CEMADEN_EMAIL/CEMADEN_SENHA) — só a ANA')
    token = None

    def novo_token():
        r = SESSAO.post('https://sgaa.cemaden.gov.br/SGAA/rest/controle-token/tokens', json={'email': email, 'password': senha}, timeout=40)
        r.raise_for_status()
        t = r.json().get('token')
        if not t:
            raise RuntimeError('resposta sem token')
        return t
    if email and senha:
        try:
            token = novo_token()
        except Exception as e:
            print('CEMADEN: não consegui o token:', e)
    agora = agora_utc()
    hora = agora.replace(minute=0, second=0, microsecond=0)
    fins_todos = [hora - dt.timedelta(hours=k) for k in range(0, REVER_H + 1)]
    antigas = [r for r in ler_csvs(base, 'obs', 14) if r.get('fonte') == 'cemaden']
    historico, gravado = {}, {}
    for r in antigas:  # em ordem de gravação: a última linha de cada hora vale
        historico.setdefault(r['ponto'], {})[r['alvo']] = _detalhe(r.get('detalhe'))
        gravado[(r['alvo'], r['ponto'])] = r.get('detalhe') or ''
    ana_cods = {p['id']: [a['cod'] for a in p.get('ana') or []] for p in pontos}
    ana_ms = ana_medicoes([c for cs in ana_cods.values() for c in cs], min(fins_todos) - dt.timedelta(hours=3)) if any(ana_cods.values()) else {}
    ultimo, mostrou, out = 0.0, False, []

    def pede(params):
        nonlocal ultimo, token
        for tentativa in range(2):
            espera = ultimo + 5.5 - time.monotonic()
            if espera > 0:
                time.sleep(espera)
            ultimo = time.monotonic()
            r = get('https://sws.cemaden.gov.br/PED/rest/pcds/dados_rede', params=params, headers={'token': token})
            if r.status_code == 401 and tentativa == 0:  # limite por minuto ou token vencido: espera, renova e tenta de novo
                print('CEMADEN: 401, esperando 65 s e renovando o token')
                time.sleep(65)
                token = novo_token()
                continue
            r.raise_for_status()
            return r

    def falta_cemaden(pid):
        """Algum aparelho do CEMADEN (fora os que vêm pela ANA) que mandou nas últimas 24 h falta numa hora recente?"""
        h = historico.get(pid, {})
        ult = [iso_min(f) for f in fins_todos[1:]]
        vistos = {c for a, d in h.items() if a >= iso_min(hora - dt.timedelta(hours=24)) for c in d} - set(ana_cods.get(pid, []))
        return any(a in h and not vistos <= set(h[a]) for a in ult)

    for p in pontos:
        uf = UF_IBGE.get(str(p.get('ibge', ''))[:2])
        novas_h = [f for f in fins_todos[:7] if (iso_min(f), p['id']) not in gravado]
        por_est = {}
        if token and uf and (novas_h or falta_cemaden(p['id'])):
            inicio = min(fins_todos) - dt.timedelta(hours=3)  # 3 h a mais: para saber se cada aparelho estava mandando dado antes da hora
            try:
                r = pede({'uf': uf, 'municipio': p['ibge'], 'sensor': 10, 'inicio': inicio.strftime('%Y%m%d%H%M'), 'fim': agora.strftime('%Y%m%d%H%M')})
                regs = _registros(r)
            except Exception as e:
                print('CEMADEN', p['id'], 'falhou:', e)
                regs = []
            if regs and not mostrou:  # registra no log o formato da resposta (dados públicos de estações)
                print('CEMADEN: formato:', r.headers.get('content-type'), '| exemplo:', regs[:1])
                mostrou = True
            for s in regs:
                v, la, lo = num(s.get('valor')), num(s.get('latitude')), num(s.get('longitude'))
                try:
                    t = dt.datetime.strptime(str(s.get('datahora')).replace('T', ' ')[:16], '%Y-%m-%d %H:%M').replace(tzinfo=dt.timezone.utc)
                except ValueError:
                    continue
                d = km(p['lat'], p['lon'], la, lo) if la is not None and lo is not None else None
                if v is None or v < 0 or (d is not None and d > 20):
                    continue
                cod = s.get('codestacao') or s.get('nome') or '?'
                por_est.setdefault(cod, []).append((t, v))
                if d is not None and d <= PLUVIO_KM:
                    PLUVIO.append({'datahora': iso_min(t), 'ponto': p['id'], 'estacao': cod, 'mm': v, 'km': round(d, 1)})
        for cod in ana_cods.get(p['id'], []):
            if ana_ms.get(cod):
                por_est[cod] = ana_ms[cod]  # a ANA manda completo; o CEMADEN, aos lotes
        if not por_est and not historico.get(p['id']):
            continue
        agora_h, ana_set, velho = {}, set(ana_cods.get(p['id'], [])), historico.get(p['id'], {})
        for fim in fins_todos:
            h = {cod: round(sum(v for t, v in ms if fim - dt.timedelta(hours=1) < t <= fim), 1)
                 for cod, ms in por_est.items()
                 if max(t for t, _ in ms) >= fim  # só estação que já mandou dado até o fim da hora…
                 and any(fim - dt.timedelta(minutes=150) <= t <= fim - dt.timedelta(hours=1) for t, _ in ms)}  # …e mandava antes dela
            # (há aparelhos que mandam 1 valor por dia, o acumulado: ex. 64802150 em Goioerê, ~22 mm às 01:45 UTC;
            #  somado numa hora viraria um temporal que não houve)
            # o que já estava gravado nessa hora (aparelhos do CEMADEN não pedidos agora) continua valendo
            h = {**{c: v for c, v in velho.get(iso_min(fim), {}).items() if c not in ana_set}, **h}
            if h:
                agora_h[iso_min(fim)] = h
        hist = {**historico.get(p['id'], {}), **agora_h}
        fora = pluviometros_suspeitos(hist.values())
        if fora:
            print('PLUVIÔMETROS', p['id'], 'fora da mediana (travado em zero quando os vizinhos marcam chuva):', ', '.join(sorted(fora)))
        for fim in fins_todos:
            a = iso_min(fim)
            h = agora_h.get(a, {})
            bons = [v for c, v in h.items() if c not in fora]
            if not bons:  # sem aparelho confiável nessa hora (ou só os travados em zero): não grava
                continue
            det = ' '.join(f'{c}:{v:g}' + ('(x)' if c in fora else '') for c, v in sorted(h.items()))[:160]
            antes = gravado.get((a, p['id']))
            if antes is not None:  # já gravada: só regrava com mais aparelhos ou valor mudado, e nunca com menos
                if det == antes or len(h) < len(_detalhe(antes)):
                    continue
            if p['tipo'] == 'cidade':
                print('PLUVIÔMETROS', p['id'], a, det, '(regravada)' if antes is not None else '')
            out.append({'alvo': a, 'ponto': p['id'], 'fonte': 'cemaden', 'mm': round(statistics.median(bons), 1), 'detalhe': det})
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


CAMPOS_RAIOS = ['bin', 'ponto', 'n10', 'n15', 'n30', 'arquivos']
def raios_pontos(base):
    """Copia os raios por ponto (blocos de 5 min, arquivo rolante da branch produtos) para raios/AAAA/MM/DD.csv.
    Só blocos com mais de 40 min: depois disso o robô de satélite não os vê mais (janela de 30 min do GLM)."""
    try:
        txt = get('https://raw.githubusercontent.com/PedroH-Tardivo/painel-tempo/produtos/raios_pontos.csv', tentativas=2).text
    except Exception as e:
        print('raios por ponto: falhou', e)
        return 0
    linhas = list(csv.DictReader(txt.splitlines()))
    if not linhas or 'bin' not in linhas[0]:
        print('raios por ponto: ainda sem arquivo')
        return 0
    limite = agora_utc() - dt.timedelta(minutes=40)
    por_dia, novas = {}, 0
    for l in linhas:
        t = dt.datetime.strptime(l['bin'], '%Y-%m-%dT%H:%MZ').replace(tzinfo=dt.timezone.utc)
        if t <= limite:
            por_dia.setdefault(arquivo_do_dia(base, 'raios', t), []).append(l)
    for arq, ls in por_dia.items():
        novas += acrescentar_csv(arq, CAMPOS_RAIOS, ls, ('bin', 'ponto'))
    print(f'raios por ponto: {novas} blocos novos')
    return novas


def main(base):
    raios_pontos(base)
    pontos = json.loads((pathlib.Path(base) / 'pontos.json').read_text(encoding='utf-8'))['pontos']
    try:
        pluv = pluviometros(pontos, base)
    except Exception:  # um erro nos pluviômetros não pode derrubar o resto da rodada (previsões, placar)
        traceback.print_exc()
        pluv = []
    linhas = inmet(pontos) + pluv + redemet_stsc(pontos)
    novas = 0
    por_dia = {}
    for l in linhas:
        por_dia.setdefault(arquivo_do_dia(base, 'obs', dt.datetime.strptime(l['alvo'], '%Y-%m-%dT%H:%MZ').replace(tzinfo=dt.timezone.utc)), []).append(l)
    for arq, ls in por_dia.items():
        novas += acrescentar_csv(arq, CAMPOS, [l for l in ls if l['fonte'] != 'cemaden'], ('alvo', 'ponto', 'fonte'))
        # pluviômetros: a mesma hora pode ser regravada (aparelho atrasado chegou); quem lê fica com a última linha
        novas += acrescentar_csv(arq, CAMPOS, [l for l in ls if l['fonte'] == 'cemaden'], ('alvo', 'ponto', 'fonte', 'detalhe'))
    print(f'observações: {len(linhas)} lidas, {novas} novas')
    por_dia, novas = {}, 0
    for l in PLUVIO:
        por_dia.setdefault(arquivo_do_dia(base, 'pluvio', dt.datetime.strptime(l['datahora'], '%Y-%m-%dT%H:%MZ').replace(tzinfo=dt.timezone.utc)), []).append(l)
    for arq, ls in por_dia.items():
        novas += acrescentar_csv(arq, CAMPOS_PLUVIO, sorted(ls, key=lambda l: (l['datahora'], l['ponto'])), ('datahora', 'ponto', 'estacao'))
    if PLUVIO:
        print(f'pluviômetros a ≤{PLUVIO_KM} km (medições cruas): {len(PLUVIO)} lidas, {novas} novas')
    por_dia, novas = {}, 0
    for l in TEMPO:
        por_dia.setdefault(arquivo_do_dia(base, 'obs_tempo', dt.datetime.strptime(l['alvo'], '%Y-%m-%dT%H:%MZ').replace(tzinfo=dt.timezone.utc)), []).append(l)
    for arq, ls in por_dia.items():
        novas += acrescentar_csv(arq, CAMPOS_TEMPO, ls, ('alvo', 'ponto'))
    print(f'temperatura e rajada do INMET: {len(TEMPO)} lidas, {novas} novas')


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else 'dados')
