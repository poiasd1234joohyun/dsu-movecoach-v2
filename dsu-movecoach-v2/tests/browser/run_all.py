# 브라우저 전체 흐름 시험.  준비: bash tests/browser/setup.sh  →  실행: python3 tests/browser/run_all.py
# 크롬에 스쿼트 영상을 '가짜 카메라'로 물려, 모범 영상 올리기 → 링크 → 학생 촬영 → 제출 → 현황판 → 답장 → 조회를 실제로 돌린다.
# 기록 서버는 apps-script/Code.gs 를 가짜 구글 서비스(tests/gas-mock.mjs) 위에서 돌린 것이다.
import json, os, subprocess, sys, time, urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent
ROOT, RIG = HERE.parent.parent, HERE / '.rig'
WWW, SHOTS = RIG / 'www', RIG / 'shots'
CHROME = os.environ.get('CHROME', '/usr/bin/google-chrome')
BASE, GAS = 'http://127.0.0.1:8765/index.html', 'http://127.0.0.1:8766'
RESULTS = []


def check(name, cond, info=''):
    RESULTS.append((name, bool(cond)))
    print(('  통과  ' if cond else '  실패  ') + name + (('  ← ' + str(info)[:240]) if (info and not cond) else ''))


def prepare():
    if not (RIG / 'models' / 'pose_landmarker_lite.task').exists():
        sys.exit('먼저 bash tests/browser/setup.sh 를 실행하세요.')
    WWW.mkdir(exist_ok=True); SHOTS.mkdir(exist_ok=True)
    for name, target in [('index.html', ROOT / 'index.html'), ('sample1.mp4', ROOT / 'sample1.mp4'), ('sample2.mp4', ROOT / 'sample2.mp4'), ('mp', RIG / 'node_modules' / '@mediapipe' / 'tasks-vision'), ('models', RIG / 'models'), ('media', RIG / 'media')]:
        link = WWW / name
        if link.is_symlink() or link.exists(): link.unlink()
        link.symlink_to(target)
    # 시험용 설정: 라이브러리·모델·서버를 모두 이 컴퓨터 안의 것으로 (CDN·구글 없이 돌아가게)
    (WWW / 'config.js').write_text("window.MC_CONFIG = { SERVER_URL: sessionStorage.getItem('noserver') ? '' : '%s/exec', MP_BASE: './mp', MODEL_URL: './models/pose_landmarker_lite.task', DELEGATE: 'CPU', CAMERA: { width: { ideal: 360 }, height: { ideal: 640 } } };\n" % GAS, encoding='utf-8')


def servers():
    a = subprocess.Popen([sys.executable, str(HERE / 'serve.py'), str(WWW), '8765'])
    b = subprocess.Popen(['node', str(HERE.parent / 'gas-mock.mjs'), 'serve', str(ROOT / 'apps-script' / 'Code.gs'), '8766'], stdout=subprocess.DEVNULL)
    time.sleep(1.3)
    return [a, b]


def rows():
    return json.load(urllib.request.urlopen(GAS + '/dump'))


def browser(p, cam='squat_cam.mjpeg', extra=None):
    args = ['--no-sandbox', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required']
    args += extra if extra is not None else ['--use-fake-ui-for-media-stream', '--use-file-for-fake-video-capture=' + str(RIG / 'media' / cam)]
    return p.chromium.launch(executable_path=CHROME, headless=True, args=args)


def page(b, w=390, h=844, perms=True, judge=False):
    ctx = b.new_context(viewport={'width': w, 'height': h}, device_scale_factor=2, locale='ko-KR', accept_downloads=True, permissions=['camera', 'clipboard-read', 'clipboard-write'] if perms else [])
    pg = ctx.new_page(); pg.errs = []
    if judge: pg.add_init_script("sessionStorage.setItem('mc2_judge','1')")
    pg.on('pageerror', lambda e: pg.errs.append('pageerror: ' + str(e)))
    pg.on('console', lambda m: pg.errs.append(m.text[:200]) if m.type == 'error' and 'XNNPACK' not in m.text and 'favicon' not in m.text and '404' not in m.text else None)
    return pg


def make(pg, mode, title, n, motion='squat', exam=False):
    """준비된 동작으로 링크를 만든다. mode: p(연습) a(과제·시험) g(게임)"""
    pg.goto(BASE + '?v=preset'); pg.wait_for_selector(f'[data-motion="{motion}"]'); pg.click(f'[data-motion="{motion}"]'); pg.wait_for_selector('#mGo')
    pg.click(f'[data-mode="{mode}"]')
    if exam: pg.check('#mExam'); pg.wait_for_selector('#mTries')
    pg.fill('#mTitle', title); pg.fill('#mN', str(n)); pg.click('#mGo'); pg.wait_for_selector('#qr', timeout=60000)
    return pg.inner_text('.url'), pg.get_attribute('a.btn.main', 'href')


def watch(pg, shot=None, max_s=120):
    """촬영 화면이 끝날 때까지 지켜보며 (단계, 횟수, 단계 표시, 안내 문구)의 변화를 돌려준다"""
    t0, log, last, took = time.time(), [], None, False
    while time.time() - t0 < max_s:
        st = pg.evaluate("({stage: Run.stage, on: Run.on, cue: document.getElementById('cue').textContent, n: document.getElementById('hudN').textContent, step: document.getElementById('hudStep').textContent})")
        k = (st['stage'], st['n'], st['step'], st['cue'])
        if k != last: last = k; log.append(k)
        if shot and not took and st['stage'] == 'go' and st['n'] not in ('0', ''): took = True; pg.screenshot(path=str(SHOTS / shot))
        if not st['on'] and st['stage'] == 'end': break
        if not pg.evaluate("document.getElementById('runMsg').hidden"): raise RuntimeError('촬영 화면 오류: ' + pg.inner_text('#runMsg'))
        pg.wait_for_timeout(150)
    return log


def run(pg, link, name, sid, shot=None, max_s=120, patch=None):
    """학생 화면에서 카메라로 한 세트를 끝까지 한다"""
    pg.goto(link); pg.wait_for_selector('#jGo')
    if patch: pg.evaluate(patch)
    pg.fill('#jName', name); pg.fill('#jSid', sid); pg.click('#jGo')
    return watch(pg, shot, max_s)


def sent(pg):
    pg.wait_for_function("/접수번호|못했|없어|없습니다/.test(document.getElementById('rSent').textContent)", timeout=60000)
    return pg.inner_text('#rSent').replace('\n', ' ')


def learned(pg, timeout=180000):
    pg.wait_for_selector('#lfOk, #lfRe', timeout=timeout)
    return pg.inner_text('.learned').replace('\n', ' ') if pg.locator('.learned').count() else pg.inner_text('.modal-in')


def main():
    prepare(); S = servers()
    try:
        with sync_playwright() as p:
            b = browser(p); t = page(b, 1100, 820); errs = []
            def qr_ok(text):        # 앱이 그린 QR을 다른 프로그램(jsQR)으로 읽어 같은 글자가 나오는지
                if not t.evaluate("typeof jsQR === 'function'"): t.add_script_tag(path=str(RIG / 'node_modules' / 'jsqr' / 'dist' / 'jsQR.js'))
                return t.evaluate("(x) => { const c = document.createElement('canvas'); if (!drawQR(c, x)) return 'no-qr'; const d = c.getContext('2d').getImageData(0, 0, c.width, c.height); const r = jsQR(d.data, c.width, c.height); return r ? r.data : 'unreadable'; }", text) == text

            print('1. 첫 화면')
            m = page(b); m.goto(BASE); m.wait_for_selector('#hUp'); m.wait_for_timeout(700); m.screenshot(path=str(SHOTS / '01_home.png'), full_page=True)
            t.goto(BASE); t.wait_for_selector('#hUp'); t.wait_for_timeout(1200); t.screenshot(path=str(SHOTS / '01_home_wide.png'), full_page=True)
            hero = m.inner_text('.hero')
            check('핵심 문구와 설명, [모범 영상 올리기], [심사위원용 안내]', '모범 영상이' in hero and '채점 기준' in hero and '횟수로 인정' in hero and m.locator('#hUp').count() == 1 and m.locator('#hJudge').count() == 1, hero)
            check('방식은 세 가지(연습, 과제·시험, 게임)', [x.inner_text() for x in m.locator('.mcard b').all()] == ['연습', '과제·시험', '게임'], [x.inner_text() for x in m.locator('.mcard b').all()])
            check('순서 그림 세 장', m.locator('.strip li svg').count() == 3 and '1분 체험' not in m.inner_text('#main'))
            with m.expect_file_chooser() as fc: m.click('[data-start="g"]')
            check('방식 카드를 누르면 영상 고르는 창이 열림', fc.value is not None and m.evaluate('Make.mode') == 'g'); m.evaluate("Make.mode = 'p'")
            for v, word in [('guide', '만드는 사람'), ('uses', '다른 학과로 넓히는 길')]:
                m.click(f'#nav a[data-nav="{v}"]'); m.wait_for_function("document.querySelector('#main h1') && document.querySelector('#main h1').textContent.length > 0"); m.wait_for_timeout(700)
                check(f'머리줄 메뉴 → {v} 화면', word in m.inner_text('#main')); m.screenshot(path=str(SHOTS / f'02_{v}.png'), full_page=True)
            check('사용법 영상이 없으면 "준비 중" 안내', '준비 중' in m.evaluate("(async () => { nav('guide'); await new Promise(r => setTimeout(r, 900)); return document.getElementById('gVideos').textContent; })()"))
            errs += m.errs

            print('2. 심사위원용 안내: 예시 영상을 내려받아 다시 올려 보기')
            j = page(b); j.goto(BASE + '?v=judge'); j.wait_for_selector('[data-sample]'); j.wait_for_timeout(600); j.screenshot(path=str(SHOTS / '03_judge.png'), full_page=True)
            check('주소(?v=judge)로 바로 열리고 예시 영상 2개가 보임', j.locator('.sample').count() == 2 and j.locator('.jsteps > li').count() == 5)
            with j.expect_download() as dl: j.click('.sample >> nth=0 >> a[download]')
            got = Path(dl.value.path()); check('예시 영상 내려받기: 원본과 같은 파일', dl.value.suggested_filename == 'sample1.mp4' and got.read_bytes() == (ROOT / 'sample1.mp4').read_bytes())
            with j.expect_file_chooser() as fc: j.click('#jUp')
            fc.value.set_files(str(got)); txt = learned(j)
            check('내려받은 영상을 올리면 무릎·5번 반복으로 읽음', '무릎' in txt and '5번 반복' in txt and '168°' in txt, txt)
            chips = {c.inner_text().split(' ')[0]: c.get_attribute('aria-pressed') for c in j.locator('[data-chk]').all()}
            check('비교 관절 기본값: 다리와 상체만 켜짐(팔은 꺼짐)', chips.get('고관절') == 'true' and chips.get('상체') == 'true' and chips.get('팔꿈치') == 'false' and chips.get('팔') == 'false', chips)
            check('읽은 결과 창에 실제 장면 사진과 뼈대 그림', j.locator('#lfFlip').count() == 1 and j.evaluate("document.getElementById('lfFlip').src.startsWith('data:image/jpeg')"))
            j.wait_for_timeout(500); j.locator('.modal-in').screenshot(path=str(SHOTS / '04_learned.png'))
            j.fill('#lfName', '스쿼트'); j.click('#lfOk'); j.wait_for_selector('#mGo')
            check('만들기 화면: 목표 기본값이 모범의 반복 수(5)', j.input_value('#mN') == '5' and '모범: 스쿼트' in j.inner_text('.chosen')); j.screenshot(path=str(SHOTS / '05_make.png'), full_page=True)
            j.fill('#mTitle', '심사 시연'); j.click('#mGo'); j.wait_for_selector('#qr', timeout=60000); jlink = j.inner_text('.url'); jtlink = j.get_attribute('a.btn.main', 'href')
            cfg = t.evaluate("(x) => { const c = readCfg(new URL(x).searchParams.get('c')); return [c.mode, c.target, c.flip, c.def.demo.length, c.def.pri.j]; }", jlink)
            check('링크에 모범이 담김(연습, 5회, 무릎, 그림 여러 장면)', cfg[0] == 'p' and cfg[1] == 5 and cfg[2] == 1 and cfg[3] >= 3 and cfg[4] == 'knee', cfg)
            check('모범으로 만든 링크의 QR이 읽힘 (%d자)' % len(jlink), qr_ok(jlink)); j.screenshot(path=str(SHOTS / '06_share.png'), full_page=True)
            with j.context.expect_page() as np: j.click('#sTry')
            w = np.value; w.wait_for_selector('#jGo'); w.wait_for_selector('[data-sv]', timeout=15000)
            check('[학생 화면 열어 보기]로 연 새 탭에도 예시 영상 바로 보기가 있음', w.locator('[data-sv]').count() == 2 and w.input_value('#jName') == '심사위원'); w.close()
            j.click('#brand'); j.wait_for_selector('#hJudge'); j.click('#hJudge'); j.wait_for_selector('[data-sample]'); j.click('[data-sample="1"]'); txt = learned(j)
            check('[바로 올려 보기]로도 읽힘 (앞에서 찍은 영상, 이름 미리 채움)', '무릎' in txt and '5번 반복' in txt and j.input_value('#lfName') == '스쿼트', txt); j.click('#lfNo')

            print('3. 심사위원: 학생이 되어 보기 (일어서지 않고, 다른 예시 영상으로)')
            s = page(b, judge=True); s.goto(jlink); s.wait_for_selector('#jGo'); s.wait_for_selector('[data-sv]')
            s.wait_for_function("!document.getElementById('jFlip').hidden", timeout=20000); s.wait_for_timeout(500); s.screenshot(path=str(SHOTS / '10_join.png'), full_page=True)
            check('학생 화면: 모범 장면이 먼저 보이고 준비 안내가 있음', '먼저 모범을 보세요' in s.inner_text('.model') and '3m' in s.inner_text('.setup') and s.input_value('#jName') == '심사위원')
            s.click('[data-sv="1"]'); log = watch(s, shot='11_run_file.png')
            check('옆에서 찍은 모범으로 앞에서 찍은 영상을 채점: 맞을 때마다 "좋아요"', sum(1 for l in log if l[3] == '좋아요') >= 1 and [l[0] for l in log].count('pos') == 0, log)
            s.wait_for_selector('.score'); sc = s.inner_text('.score').replace('\n', ' '); msg = sent(s)
            check('5회 모두 정확, 100점', '100' in sc and '정확 5회 / 5회' in sc, sc)
            check('영상으로 한 결과임을 밝히고 서버로 전송', '찍어 둔 영상' in s.inner_text('#main') and '전송했습니다' in msg); s.screenshot(path=str(SHOTS / '12_report_file.png'), full_page=True)
            with s.expect_file_chooser() as fc:
                s.click('#rAgain'); s.wait_for_function("Run.on"); s.click('#btnEnd'); s.wait_for_selector('#jFile'); s.click('#jFile')
            fc.value.set_files(str(ROOT / 'sample1.mp4')); watch(s); s.wait_for_selector('.score')
            check('[찍어 둔 영상으로 해 보기]에서 파일을 골라도 됨', '정확 5회 / 5회' in s.inner_text('.score').replace('\n', ' '), s.inner_text('.score'))
            t.goto(jtlink); t.wait_for_selector('tr.r'); check('현황판에 "찍어 둔 영상으로" 표시', '찍어 둔 영상으로' in t.inner_text('tr.r >> nth=0')); errs += j.errs + s.errs

            print('4. 학생: 연습 (준비된 스쿼트, 실제 스쿼트 영상을 카메라로)')
            link, tlink = make(t, 'p', '웨이트트레이닝 3주차', 3)
            notice = t.input_value('#sNotice'); t.click('#sCopy')
            check('공지문에 링크와 "모범을 먼저 보고"가 들어 있음', link in notice and '스쿼트 3회' in notice and '모범을 먼저' in notice)
            check('[링크 복사]가 클립보드에 넣음, QR이 읽힘', t.evaluate('navigator.clipboard.readText()') == link and qr_ok(link))
            fetched = []; s = page(b); s.on('request', lambda q: fetched.append(q.url) if q.url.endswith('.task') else None)
            log = run(s, link, '김가상', '0123456', shot='13_run.png')
            stages = [l[0] for l in log]
            check('온몸 인식 → 3초 카운트 → 시작 순서', stages.index('pos') < stages.index('count') < stages.index('go'), stages)
            s.wait_for_selector('.score'); msg = sent(s); score = s.inner_text('.score').replace('\n', ' ')
            check('3회를 세고 모두 정확 (100점)', '100' in score and '정확 3회 / 3회' in score, score)
            check('결과가 서버로 가고 접수번호를 받음', '전송했습니다' in msg and '접수번호' in msg, msg)
            s.screenshot(path=str(SHOTS / '14_report.png'), full_page=True)
            r = rows()['rows'][-1]; rid = r[2]
            check('시트에 한 줄이 쌓임 (학번 앞자리 0 유지)', r[4] == '김가상' and r[5] == '0123456' and r[6] == 'p' and r[8] == 100, r[:12])
            n1 = len(fetched); s.reload(); s.wait_for_selector('#jGo'); s.fill('#jName', '김가상'); s.fill('#jSid', '0123456'); s.click('#jGo'); s.wait_for_function("Run.stage === 'pos' || Run.stage === 'count'", timeout=60000)
            check('촬영 중에도 모범이 작게 같이 보임', s.evaluate("!document.getElementById('pip').hidden")); s.click('#btnEnd'); s.wait_for_selector('#jGo')
            check('모델은 한 번만 내려받고 다음부터는 저장된 것을 씀', n1 == 1 and len(fetched) == 1, fetched); errs += s.errs

            print('5. 현황판, 답장, 엑셀용 파일, 접수번호 조회')
            t.goto(tlink); t.wait_for_selector('tr.r'); t.wait_for_timeout(300); t.screenshot(path=str(SHOTS / '20_dash.png'), full_page=True)
            t.click('tr.r'); t.wait_for_selector('#shDraft'); t.click('#shDraft'); draft = t.input_value('#shReply')
            check('답장 초안이 기록에서 만들어짐', '김가상 학생, 스쿼트 3회 가운데 3회' in draft, draft)
            t.click('#shSave'); t.wait_for_function("document.getElementById('toast').textContent.includes('저장')", timeout=10000)
            check('답장이 시트에 저장됨', rows()['rows'][-1][14] == draft); t.click('#shX')
            with t.expect_download() as dl: t.click('#dCsv')
            csv = Path(dl.value.path()).read_bytes()
            check('엑셀용 파일: 한글이 깨지지 않게 BOM 포함, 학생 줄 포함', csv[:3] == b'\xef\xbb\xbf' and '김가상' in csv.decode('utf-8-sig'))
            lk = page(b); lk.goto(BASE + '?r=' + rid.lower()); lk.wait_for_selector('.spec', timeout=10000)
            check('학생이 접수번호로 결과와 답장을 봄', draft[:20] in lk.inner_text('.spec') and lk.locator('.score').count() == 1); errs += lk.errs

            print('6. 기준에 못 미친 반복 (기준을 일부러 엄하게 바꿈)')
            s = page(b)
            log = run(s, link, '나얕음', '20260009', patch="App.cfg.def = Object.assign({}, App.cfg.def, { pri: { j: 'knee', rest: 165, peak: 60 }, tempo: 4 });")
            check('그 자리에서 "더 깊이 앉으세요"가 뜸', any(l[3] == '더 깊이 앉으세요' for l in log), [l[3] for l in log])
            s.wait_for_selector('.score'); sent(s); fix = s.inner_text('.fix')
            check('결과에 고칠 점(깊이 부족·너무 빠름)과 감점이 나옴', '깊이 부족 3회' in fix and '너무 빠름 3회' in fix and '정확 0회' in s.inner_text('.score'), fix)
            t.goto(tlink); t.wait_for_selector('tr.r'); t.wait_for_timeout(300)
            check('현황판: 점수 낮은 학생이 위, 가장 흔한 실수 표시', t.inner_text('tr.r >> nth=0').startswith('나얕음') and '깊이 부족' in t.inner_text('#dSum'), t.inner_text('#dSum')); errs += s.errs

            print('7. 과제·시험 (시험처럼: 점수 숨김, 영상 제출, 학번당 한 번)')
            elink, etlink = make(t, 'a', '기말 실기', 2, exam=True)
            check('과제·시험에서 "시험처럼"을 켜면 시험 링크', t.evaluate("(x) => readCfg(new URL(x).searchParams.get('c')).mode", elink) == 'e')
            s = page(b); log = run(s, elink, '이시험', '20260001'); s.wait_for_selector('.verdict')
            check('학생에게는 제출 가능 여부만 (점수·판정 없음)', '제출할 수 있습니다' in s.inner_text('.verdict') and s.locator('.score').count() == 0 and s.locator('.reps').count() == 0)
            check('시험 중에는 교정 문구가 뜨지 않음', all(l[3] in ('시작하세요', '곧 시작합니다', '좋아요, 그대로 계세요') or l[0] in ('load', 'pos') for l in log), [l[3] for l in log])
            s.on('dialog', lambda d: d.accept()); s.click('#rSubmit'); msg = sent(s)
            d = rows(); r = d['rows'][-1]
            check('제출과 함께 영상이 올라감', '영상도 함께' in msg and r[6] == 'e' and bool(r[17]), msg)
            s.goto(elink); s.wait_for_selector('.sent'); check('같은 폰으로 다시 들어오면 잠김', '이미 제출했습니다' in s.inner_text('.sent') and s.locator('#jGo').count() == 0)
            lk = page(b); lk.goto(BASE + '?r=' + r[2]); lk.wait_for_selector('.verdict'); check('접수번호 조회에서도 시험 점수는 숨김', lk.locator('.score').count() == 0)
            t.goto(etlink); t.wait_for_selector('tr.r'); t.click('tr.r'); t.wait_for_selector('#shVid'); t.click('#shVid'); t.wait_for_selector('#shVbox video', timeout=30000)
            t.wait_for_function("document.querySelector('#shVbox video').readyState >= 1", timeout=15000)
            v = t.evaluate("(() => { const v = document.querySelector('#shVbox video'); return [v.videoWidth, v.videoHeight, v.duration]; })()")
            check('링크를 만든 사람이 현황판에서 제출 영상을 재생', v[0] > 0 and v[2] > 2, v); errs += s.errs + lk.errs

            print('8. 게임: 대기실에 모여 한 명이 시작을 누르면 동시에 시작')
            glink, gtlink = make(t, 'g', '몸풀기 게임', 2)
            g1, g2 = page(b), page(b)
            for g, nm in [(g1, '박빠름'), (g2, '최정확')]:
                g.goto(glink); g.wait_for_selector('#jGo'); g.fill('#jName', nm); g.click('#jGo')
            for g in (g1, g2): g.wait_for_function("Run.stage === 'lobby' && document.querySelectorAll('#lobbyList li').length === 2", timeout=60000)
            g1.wait_for_function("document.getElementById('lobbyList').textContent.split('준비 완료').length === 3", timeout=30000)
            lob = g1.inner_text('#lobbyList'); check('대기실에 두 사람과 캐릭터, 준비 상태가 보임', '박빠름' in lob and '최정확' in lob and '🐯' in lob and '🐰' in lob, lob); g1.screenshot(path=str(SHOTS / '50_lobby.png'))
            g2.click('#btnStart')
            for g in (g1, g2): g.wait_for_function("Run.stage === 'count' || Run.stage === 'go'", timeout=20000)
            st = [g.evaluate("Date.now() + (Run.roomT0 - performance.now() / 1000) * 1000") for g in (g1, g2)]
            check('한 명이 누르면 두 폰이 같은 시각에 시작 (차이 %.2f초)' % (abs(st[0] - st[1]) / 1000), abs(st[0] - st[1]) < 400, st)
            g1.wait_for_function("Run.stage === 'go' && document.querySelectorAll('#race .lane').length === 2", timeout=30000); g1.wait_for_timeout(2500); g1.screenshot(path=str(SHOTS / '51_race.png'))
            check('달리는 동안 상대의 캐릭터와 진행이 보임', '최정확' in g1.inner_text('#race') and '🐰' in g1.inner_text('#race'), g1.inner_text('#race'))
            for g in (g1, g2): watch(g); g.wait_for_selector('#rRoom')
            g1.wait_for_function("document.querySelectorAll('#rRoom li .tm').length === 2 && !document.getElementById('rRoom').textContent.includes('회째')", timeout=30000)
            rank = g1.inner_text('#rRoom'); check('끝나면 이번 판 순위에 두 사람의 시간이 나옴', '박빠름' in rank and '최정확' in rank and rank.count('초') == 2, rank)
            g1.screenshot(path=str(SHOTS / '52_game_report.png'), full_page=True)
            g1.click('#rAgain'); g1.wait_for_function("Run.stage === 'lobby'", timeout=30000); check('[한 판 더]를 누르면 다시 대기실', g1.evaluate("!document.getElementById('lobby').hidden")); g1.click('#btnEnd'); g1.wait_for_selector('#jGo')
            t.goto(gtlink); t.wait_for_selector('.rank.big li'); check('만든 사람 화면에 큰 순위판', t.locator('.rank.big li').count() == 2); t.screenshot(path=str(SHOTS / '53_game_dash.png')); errs += g1.errs + g2.errs

            print('9. 심폐소생술 절차 (단계 흐름만 확인: 단계 시간을 줄이고, 스쿼트 영상의 위아래 움직임을 압박 대신 셈)')
            clink, ctlink = make(t, 'a', '응급처치 실습', 2, motion='cpr')
            c = page(b); log = run(c, clink, '정절차', '20260002', patch="MC.MOTIONS.cpr.steps.forEach(s => { if (s.sec) s.sec = 1.5; }); App.cfg.def.pre = [];")
            steps = [l[2] for l in log if '단계' in l[2]]
            check('1~6단계를 순서대로 지나감', [x for i, x in enumerate(steps) if i == 0 or steps[i - 1] != x] == [f'{i}/6 단계' for i in range(1, 7)], steps)
            c.wait_for_selector('.tries'); check('과제: 학생에게 점수가 보이고, 골라서 제출', c.locator('.score').count() == 1 and c.locator('#rSubmit').count() == 1); c.click('#rSubmit'); sent(c)
            t.goto(ctlink); t.wait_for_selector('tr.r'); t.click('tr.r'); t.wait_for_selector('[data-chk]')
            t.check('[data-chk="resp"]'); t.check('[data-chk="aed"]'); t.fill('#shReply', '반응 확인 목소리를 더 크게.'); t.click('#shSave')
            t.wait_for_function("document.getElementById('toast').textContent.includes('저장')", timeout=10000)
            check('교수 확인 칸 5개, 체크와 답장이 저장됨', t.locator('[data-chk]').count() == 5 and json.loads(rows()['rows'][-1][16]) == {'resp': 1, 'call': 0, 'breath': 0, 'vent': 0, 'aed': 1}); errs += c.errs

            print('10. 다른 영상으로도: 대각선에서 찍은 스쿼트 영상, 사람이 없는 영상, 사진')
            m = page(b); m.goto(BASE); m.wait_for_selector('#hUp')
            with m.expect_file_chooser() as fc: m.click('#hUp')
            fc.value.set_files(str(RIG / 'media' / 'squat_demo.mp4')); txt = learned(m)
            check('첫 화면 [모범 영상 올리기] → 무릎·3번 반복으로 읽음', '무릎' in txt and '3번 반복' in txt, txt)
            m.fill('#lfName', '밴드 스쿼트'); m.fill('#lfPts', '밴드를 벌린 채로 앉기\n손은 가슴 앞에 모으기'); m.click('[data-chk]:has-text("상체")'); m.click('#lfOk'); m.wait_for_selector('#mGo')
            spec = m.inner_text('.chosen'); check('끈 관절(상체)은 기준에서 빠짐', '밴드 스쿼트' in spec and '상체' not in spec and '고관절' in spec, spec)
            m.fill('#mTitle', '밴드 운동'); m.fill('#mN', '2'); m.click('#mGo'); m.wait_for_selector('#qr', timeout=60000); ulink = m.inner_text('.url')
            s = page(b); s.goto(ulink); s.wait_for_selector('#jGo'); s.wait_for_function("!document.getElementById('jFlip').hidden", timeout=20000)
            check('학생 화면에 올린 사람이 쓴 핵심이 보임', '밴드를 벌린 채로 앉기' in s.inner_text('.model'))
            run(s, ulink, '한따라', '20260003', shot='60_custom_run.png'); s.wait_for_selector('.score'); sent(s)
            check('같은 동작을 카메라 앞에서 하면 2회 모두 정확', '정확 2회 / 2회' in s.inner_text('.score').replace('\n', ' '), s.inner_text('.score'))
            m.goto(BASE + '?v=preset'); m.wait_for_selector('[data-motion]'); check('전에 올린 모범이 목록에 남음', m.locator('[data-saved]').count() >= 1)
            with m.expect_file_chooser() as fc: m.click('#pUp')
            fc.value.set_files(str(RIG / 'media' / 'blank.mp4')); m.wait_for_selector('#lfRe', timeout=90000)
            check('사람이 없는 영상은 이유를 알려 줌', '사람을 찾지 못했습니다' in m.inner_text('.modal-in')); m.click('#lfNo')
            with m.expect_file_chooser() as fc: m.click('#pUp')
            fc.value.set_files(str(RIG / 'media' / 'pose.jpg')); m.wait_for_selector('#lfOk, #lfRe', timeout=90000)
            check('사진 한 장은 유지 자세로 읽음', '유지 자세' in m.inner_text('.modal-in')); errs += m.errs + s.errs

            print('11. 기록 서버를 연결하지 않았을 때')
            n = page(b); n.add_init_script("sessionStorage.setItem('noserver','1')")
            n.goto(BASE); n.wait_for_selector('#hUp'); check('첫 화면에 연결 전 안내', '아직 연결되지 않았습니다' in n.inner_text('.foot'))
            t.goto(BASE); t.wait_for_function("document.getElementById('srvMsg') && document.getElementById('srvMsg').textContent.includes('연결됨')", timeout=15000); check('서버가 연결돼 있으면 실제로 불러 보고 "연결됨"', t.locator('#srvDot.on').count() == 1)
            run(n, link, '서버없음', '1'); n.wait_for_selector('.score'); n.wait_for_selector('#rSent:not([hidden])')
            check('교정·점수는 그대로, 결과는 폰에만 있다고 알려 줌', '이 폰에만' in n.inner_text('#rSent') and '100' in n.inner_text('.score'))
            n.goto(ulink); n.wait_for_selector('#jGo'); n.wait_for_timeout(900); check('서버가 없으면 모범은 뼈대 그림으로 보임', n.evaluate("document.getElementById('jFlip').hidden && !document.getElementById('jFig').hidden"))
            log = run(n, glink, '혼자', ''); n.wait_for_selector('.score')
            check('게임은 혼자 하는 기록 도전으로 동작', 'lobby' not in [l[0] for l in log] and '초' in n.inner_text('.score') and n.locator('#rRoom').count() == 0, [l[0] for l in log])
            n.goto(tlink); n.wait_for_selector('.empty'); check('현황판에 연결 방법 안내', '연결되지 않았습니다' in n.inner_text('.empty'))
            n.evaluate("sessionStorage.removeItem('noserver'); CONFIG.SERVER_URL = 'http://127.0.0.1:8799/exec'; viewHome()")
            n.wait_for_function("document.getElementById('srvMsg').textContent.includes('응답이 없습니다')", timeout=30000); check('주소가 틀리면 "응답 없음"과 확인할 곳 안내', n.locator('#srvDot.off').count() == 1)
            n.errs[:] = [e for e in n.errs if 'CONNECTION_REFUSED' not in e]; errs += n.errs      # 일부러 틀린 주소를 넣어 생긴 오류는 뺀다

            print('12. 잘못된 주소, 중간에 나가기')
            x = page(b)
            x.goto(BASE + '?c=zzzz'); x.wait_for_selector('h1'); a1 = x.inner_text('h1')
            x.goto(BASE + '?c=' + link.split('c=')[1][:-9]); x.wait_for_selector('h1'); check('깨지거나 잘린 링크는 안내 화면', a1 == x.inner_text('h1') == '링크를 읽지 못했습니다')
            x.goto(BASE + '?r=NOPE1234'); x.wait_for_function("!document.getElementById('lkMsg').textContent.includes('불러오는')"); check('없는 접수번호', '찾지 못했습니다' in x.inner_text('#lkMsg'))
            x.goto(link + '&k=wrongkeywrongkeywrong'); x.wait_for_selector('.empty'); check('틀린 현황판 주소로는 기록을 못 봄', '올바르지 않습니다' in x.inner_text('.empty') and x.locator('tr.r').count() == 0)
            x.goto(link); x.wait_for_selector('#jGo'); x.fill('#jName', '뒤로'); x.fill('#jSid', '2'); x.click('#jGo'); x.wait_for_function("Run.stage === 'count' || Run.stage === 'go'", timeout=60000)
            x.go_back(); x.wait_for_selector('#jGo'); check('촬영 중 뒤로 가기: 입장 화면으로, 카메라 꺼짐', x.evaluate("!Run.on && Run.stream === null && document.getElementById('run').hidden"))
            x.click('#jGo'); x.wait_for_function("Run.stage === 'pos' || Run.stage === 'count'", timeout=60000); x.click('#btnEnd'); x.wait_for_selector('#jGo')
            check('시작 전 [끝내기]: 결과 없이 입장 화면으로', x.evaluate("!Run.on && document.getElementById('run').hidden")); errs += x.errs + t.errs
            b.close()

            print('13. 폰을 가로로 눕혔을 때, 카메라를 거부했을 때')
            b = browser(p, cam='squat_land.mjpeg'); w = page(b, 844, 390); w.goto(link); w.wait_for_selector('#jGo'); w.evaluate("CONFIG.CAMERA = { width: { ideal: 640 }, height: { ideal: 360 } }")
            w.fill('#jName', '가로'); w.fill('#jSid', '3'); w.click('#jGo'); w.wait_for_function("Run.stage === 'go' && Run.runner.state.count >= 1", timeout=90000); w.screenshot(path=str(SHOTS / '80_landscape.png'))
            check('가로 영상에서도 셈', w.evaluate("vid.videoWidth > vid.videoHeight && Run.runner.state.count >= 1")); errs += w.errs; b.close()
            b = browser(p, extra=['--deny-permission-prompts']); d = page(b, perms=False); d.goto(link); d.wait_for_selector('#jGo'); d.fill('#jName', '거부'); d.fill('#jSid', '4'); d.click('#jGo')
            d.wait_for_selector('#runMsg:not([hidden])', timeout=60000); check('카메라 거부: 켜는 방법 안내와 [다시 시도]', '카메라가 꺼져 있습니다' in d.inner_text('#runMsg') and d.locator('#rmRetry').count() == 1)
            d.click('#rmBack'); d.wait_for_selector('#jGo'); check('카메라가 안 될 때 [찍어 둔 영상으로 해 보기]가 남아 있음', d.locator('#jFile').count() == 1); b.close()

            check('브라우저 오류 기록 없음', not errs, errs)
    finally:
        for x in S: x.terminate()
    bad = [n for n, ok in RESULTS if not ok]
    print(f'\n{len(RESULTS) - len(bad)} / {len(RESULTS)} 통과' + (('  실패: ' + ', '.join(bad)) if bad else ''))
    print('화면 캡처:', SHOTS)
    sys.exit(1 if bad else 0)


if __name__ == '__main__':
    main()
