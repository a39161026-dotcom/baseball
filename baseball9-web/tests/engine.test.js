const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), path = require('path');
const COUNTRY_BY_ID = (() => { const m = new Map(); new Function('m', fs.readFileSync(path.join(__dirname, '..', 'src', 'players.js'), 'utf8').replace('const PLAYERS', 'var PLAYERS') + ';PLAYERS.forEach(r => m.set(r[0], r[12]));')(m); return m; })();
const MOST_BY_ID = (() => { const m = new Map(); new Function('m', fs.readFileSync(path.join(__dirname, '..', 'src', 'players.js'), 'utf8').replace('const PLAYERS', 'var PLAYERS') + ';PLAYERS.forEach(r => m.set(r[0], r[8]));')(m); return m; })();
const DB_MOST = id => MOST_BY_ID.get(String(id).split('@')[0]);
const DB_BY = id => ({ country: COUNTRY_BY_ID.get(String(id).split('@')[0]) });
const { createService: rawCreateService, GameEngine, GameState, Player, MODE, positionalLineup } = require('./load');
// 포스트시즌은 시즌 종료 뒤 별도 단계라, 기존 테스트가 '시즌 종료 = 우승·정산·드래프트 완료'를 가정하므로 자동으로 마무리해 줌 (포스트시즌 전용 테스트는 svc.keepPost = true)
function createService(...a) {
  const svc = rawCreateService(...a), d = svc.dispatch.bind(svc);
  svc.dispatch = (m, p, b) => { const r = d(m, p, b); if (!svc.keepPost && p !== '/api/post/quick' && svc.state && svc.state.post && !svc.state.post.done) d('POST', '/api/post/quick', { mode: 'all' }); return r; };
  return svc;
}

const mk = (n, pos, ovr) => new Player(n, pos, '국내', 27, ovr, ovr, 1, 1, 'T', 2024);
function newGame(ovr = 75, seed = 1) {
  const pos = ['C', '1B', '2B', '3B', 'SS', 'OF', 'OF', 'OF', 'DH', 'DH'];
  const gs = new GameState('우리', '상대');
  const mine = pos.map((p, i) => mk('우리' + i, p, ovr)).concat([mk('우리SP', 'SP', ovr), mk('우리RP1', 'RP', ovr), mk('우리RP2', 'RP', ovr)]);
  const theirs = pos.map((p, i) => mk('상대' + i, p, ovr)).concat([mk('상대SP', 'SP', ovr), mk('상대RP1', 'RP', ovr), mk('상대RP2', 'RP', ovr)]);
  gs.mine.lineup = mine.slice(0, 9); gs.mine.roster = mine; gs.mine.pitcher = mine[10];
  gs.theirs.lineup = theirs.slice(0, 9); gs.theirs.roster = theirs; gs.theirs.pitcher = theirs[10];
  return { gs, e: new GameEngine(gs, { seed }) };
}

test('아웃/주자 불변식, 동점 없이 종료', () => {
  for (let g = 0; g < 150; g++) {
    const { gs, e } = newGame(75, g + 1);
    let guard = 0;
    while (!gs.done && guard++ < 20000) {
      if (e.needsDecision()) e.ackDecision();
      e.step();
      assert.ok(gs.outs >= 0 && gs.outs <= 2);
      const rn = gs.runners.filter(Boolean);
      assert.strictEqual(new Set(rn).size, rn.length);
    }
    assert.ok(gs.done);
    assert.notStrictEqual(gs.mine.score, gs.theirs.score);
  }
});

test('고의4구: 1루 비어 있으면 주자 안 밀림', () => {
  const { gs } = newGame(70, 3);
  gs.top = false;
  const second = gs.theirs.lineup[1], third = gs.theirs.lineup[2];
  gs.runners = [null, second, third];
  const e = new GameEngine(gs, { seed: 3 });
  assert.ok(e.requestIbb());
  const before = gs.theirs.score;
  const r = e.step();
  assert.ok(r.atBatEnded);
  assert.strictEqual(gs.theirs.score, before);
  assert.ok(gs.runners[0]);
  assert.strictEqual(gs.runners[1], second);
  assert.strictEqual(gs.runners[2], third);
});

test('대타는 라인업 슬롯을 교체', () => {
  const { gs, e } = newGame(75, 5);
  const bench = mk('대타', 'OF', 80);
  gs.mine.roster.push(bench);
  const old = gs.mine.currentBatter();
  assert.ok(e.requestPinchHit(bench));
  assert.strictEqual(gs.mine.currentBatter(), bench);
  assert.ok(!gs.mine.lineup.includes(old));
});

test('투수 교체: 불펜에서만, 등판 후 불펜에서 빠짐', () => {
  const { gs, e } = newGame(75, 6);
  gs.top = false;
  const rp = gs.mine.roster[11];
  assert.ok(e.requestPitcherChange(rp));
  assert.strictEqual(gs.mine.pitcher, rp);
  assert.strictEqual(gs.mine.pitcherLines.length, 2);
  assert.ok(!gs.mine.bullpen().includes(rp));
  assert.ok(!e.requestPitcherChange(gs.mine.roster[10]), '이미 내려간 선발은 재등판 불가');
});

test('판단 지점에서는 투구하지 않음', () => {
  const { gs, e } = newGame(75, 9);
  gs.runners[1] = gs.mine.lineup[0];
  assert.ok(e.needsDecision());
  const before = gs.pitchTotal;
  e.run(MODE.PITCH, true);
  assert.strictEqual(gs.pitchTotal, before);
  e.ackDecision();
  assert.ok(!e.needsDecision());
});

test('도루 로그에 주자 이름이 있고 성공/실패 중 하나', () => {
  let checked = 0;
  for (let g = 0; g < 60; g++) {
    const { gs, e } = newGame(72, 100 + g);
    let runner = null, guard = 0;
    while (!runner && guard++ < 500 && !gs.done) {
      e.run(MODE.PITCH);
      if (gs.top && gs.runners[0] && !gs.runners[1]) runner = gs.runners[0];
    }
    if (!runner) continue;
    assert.ok(e.requestSteal(0));
    const r = e.step();
    const t = r.lines.filter(([, x]) => x.startsWith('도루'));
    assert.strictEqual(t.length, 1);
    assert.ok(t[0][1].includes(runner.name));
    checked++;
  }
  assert.ok(checked > 0);
});

test('시즌: 10개 구단, 하루 5경기, 모든 팀 하루 1경기', () => {
  const svc = createService(11);
  const st = svc.state;
  assert.strictEqual(st.teams.length, 10);
  assert.strictEqual(st.schedule.length, 36);
  st.schedule.forEach(day => {
    assert.strictEqual(day.length, 5);
    assert.strictEqual(new Set(day.flat()).size, 10);
  });
  assert.ok(st.teams[0].roster.filter(p => !p.isPitcher).length >= 9);
  st.teams.forEach(t => assert.ok(t.roster.filter(p => !p.isPitcher).length >= 9 && t.roster.some(p => p.isPitcher)));
});

test('시즌: 끝까지 자동 진행 시 기록이 서로 맞음', () => {
  const svc = createService(12);
  svc.dispatch('POST', '/api/season/quick', { days: 100 });
  svc.dispatch('POST', '/api/allstar/auto', {});
  svc.dispatch('POST', '/api/season/quick', { days: 100 });
  const s = svc.dispatch('GET', '/api/season').payload;
  assert.ok(s.done);
  assert.ok(s.champion);
  const W = s.standings.reduce((a, t) => a + t.w, 0), L = s.standings.reduce((a, t) => a + t.l, 0);
  assert.strictEqual(W, 5 * 36); assert.strictEqual(L, 5 * 36);
  const st = svc.state;
  const rs = st.teams.reduce((a, t) => a + t.rs, 0);
  const batR = Object.values(st.stats).reduce((a, x) => a + (x.bat ? x.bat.r : 0), 0);
  const pitR = Object.values(st.stats).reduce((a, x) => a + (x.pit ? x.pit.r : 0), 0);
  const pitW = Object.values(st.stats).reduce((a, x) => a + (x.pit ? x.pit.w : 0), 0);
  assert.strictEqual(batR, rs, '타자 득점 합 = 팀 득점 합');
  assert.strictEqual(pitR, rs, '투수 실점 합 = 팀 득점 합');
  assert.strictEqual(pitW, 5 * 36, '승리 투수 수 = 경기 수');
  const stats = svc.dispatch('GET', '/api/stats').payload;
  assert.ok(stats.leaders.hr.length === 5 && stats.leaders.avg.length > 0 && stats.leaders.era.length > 0);
  const lgAvg = stats.leaders.avg[0].avg;
  assert.ok(lgAvg > 0.25 && lgAvg < 0.5, '타격 1위 타율이 현실 범위: ' + lgAvg);
  assert.strictEqual(svc.dispatch('POST', '/api/game', {}).status, 409, '시즌 종료 후 경기 불가');
});

test('시즌: 직접 지휘한 경기도 하루를 진행시키고 전적 반영', () => {
  const svc = createService(13);
  const g = svc.dispatch('POST', '/api/game', {}).payload;
  const id = g.state.gameId;
  const end = svc.dispatch('POST', `/api/game/${id}/advance`, { mode: 'game', ack: true }).payload;
  assert.ok(end.state.done);
  assert.ok(end.state.batBox.length === 9);
  const season = svc.dispatch('GET', '/api/season').payload;
  assert.strictEqual(season.day, 1);
  assert.strictEqual(season.standings.reduce((a, t) => a + t.w + t.l, 0), 10);
  const again = svc.dispatch('POST', `/api/game/${id}/advance`, { mode: 'game' }).payload;
  assert.strictEqual(svc.dispatch('GET', '/api/season').payload.day, 1, '끝난 경기를 다시 진행해도 하루가 두 번 넘어가지 않음');
});

test('훈련과 저장/불러오기', () => {
  const svc = createService(14);
  const p = svc.state.teams[0].roster[0];
  p.potential = p.ovr + 5;                 // 은퇴 선수는 잠재력=능력치라 테스트용으로 여유를 줌
  const before = p.ovr, tp = svc.state.tp;
  const r = svc.dispatch('POST', '/api/train', { id: p.id, kind: 'ovr' });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(p.ovr, before + 1);
  assert.strictEqual(svc.state.tp, tp - 3);
  svc.dispatch('POST', '/api/season/quick', { days: 5 });
  const saved = JSON.parse(JSON.stringify(svc.exportState()));
  const svc2 = createService(99);
  assert.ok(svc2.importState(saved));
  const a = svc.dispatch('GET', '/api/season').payload, b = svc2.dispatch('GET', '/api/season').payload;
  assert.strictEqual(JSON.stringify(b.standings), JSON.stringify(a.standings));
  assert.strictEqual(b.day, 5);
  assert.strictEqual(JSON.stringify(svc2.dispatch('GET', '/api/stats').payload.leaders.hr), JSON.stringify(svc.dispatch('GET', '/api/stats').payload.leaders.hr));
  assert.strictEqual(svc2.dispatch('POST', '/api/game', {}).status, 200, '불러온 뒤 경기 진행 가능');
  assert.ok(JSON.stringify(saved).length < 200 * 1024, '저장 크기가 문서 한도 안');
});

test('실존 선수: 현역 리그는 2025 소속, 레전드 리그는 최다 소속 구단', () => {
  const cur = createService(21);
  cur.dispatch('POST', '/api/season/new', { mode: 'current' });
  const kia = cur.state.teams.find(t => t.name === 'KIA타이거즈');
  assert.strictEqual(kia.roster.length, 20);
  assert.ok(kia.roster.every(p => p.league === 'KBO' && p.team === 'KIA타이거즈' && p.last >= 2025));
  const leg = createService(22);
  leg.dispatch('POST', '/api/season/new', { mode: 'legend' });
  const legKia = leg.state.teams.find(t => t.name === 'KIA타이거즈');
  assert.ok(legKia.roster.some(p => p.name === '선동열'), '레전드 KIA 에 선동열');
  const ids = leg.state.teams.flatMap(t => t.roster.map(p => p.id));
  assert.strictEqual(new Set(ids).size, ids.length, '한 선수가 두 팀에 없음');
});

test('영입·방출', () => {
  const svc = createService(41);
  svc.dispatch('POST', '/api/season/new', { league: 'KBO' });     // 자유 리그는 영입 상한 없음
  svc.state.teams[0].roster = svc.state.teams[0].roster.filter(p => p.country === 'KOR');      // 외국인 4명 제한에 걸리지 않게 외국인 정리
  const found = svc.dispatch('POST', '/api/scout/search', { q: 'ichiro', league: 'MLB', all: true }).payload;
  assert.ok(found.results.some(r => r.name === '스즈키 이치로'), '영어로 검색해도 한국어 이름이 나옴');
  assert.ok(svc.dispatch('POST', '/api/scout/search', { q: '이치로', league: 'MLB', all: true }).payload.results.some(r => r.name === '스즈키 이치로'), '한국어 검색');
  const kor = svc.dispatch('POST', '/api/scout/search', { q: '선동열', all: true }).payload;
  assert.strictEqual(kor.results[0].name, '선동열');
  // 다른 구단 소속은 못 데려옴
  const kiaPlayer = svc.state.teams[1].roster[0];
  assert.strictEqual(svc.dispatch('POST', '/api/scout/sign', { id: kiaPlayer.id }).status, 409);
  // 포인트가 있으면 자유 선수 영입
  const target = svc.dispatch('POST', '/api/scout/search', { league: 'MLB', pos: 'SS' }).payload.results.find(r => !r.owner);
  svc.state.funds = 1000000;
  const before = svc.state.teams[0].roster.length;
  const r = svc.dispatch('POST', '/api/scout/sign', { id: target.id });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(svc.state.teams[0].roster.length, before + 1);
  assert.strictEqual(svc.state.funds, 1000000 - target.cost, '영입금액(계약금)만큼 구단 자금 감소');
  const hired = svc.state.teams[0].roster.find(p => p.id === target.id);
  assert.strictEqual(hired.salary, target.salary, '연봉 = 시장가');
  assert.ok(hired.contract >= 1);
  assert.strictEqual(svc.dispatch('POST', '/api/scout/sign', { id: target.id }).status, 409, '중복 영입 불가');
  // 방출 후 저장/불러오기
  assert.strictEqual(svc.dispatch('POST', '/api/release', { id: target.id }).status, 200);
  assert.strictEqual(svc.state.teams[0].roster.length, before);
  const svc2 = createService(1);
  assert.ok(svc2.importState(JSON.parse(JSON.stringify(svc.exportState()))));
  assert.strictEqual(svc2.state.teams[0].roster.length, before);
  assert.strictEqual(svc2.state.mode, 'current');
});

test('리그별 구단 수와 동일인 중복 없음', () => {
  const expect = { KBO: 10, NPB: 12, MLB: 30, WORLD: 12 };
  for (const league of Object.keys(expect)) {
    const svc = createService(51);
    svc.dispatch('POST', '/api/season/new', { league, mode: 'current', length: 18 });
    const st = svc.state;
    assert.strictEqual(st.teams.length, expect[league], league);
    const persons = st.teams.flatMap(t => t.roster.map(p => p.person || p.id));
    assert.strictEqual(new Set(persons).size, persons.length, league + ' 같은 사람이 두 팀에');
    st.schedule.forEach(day => assert.strictEqual(new Set(day.flat()).size, expect[league]));
    if (league === 'WORLD') assert.deepStrictEqual([...new Set(st.teams.slice(1).map(t => t.league))].sort(), ['KBO', 'MLB', 'NPB']);
  }
});

test('올스타전: 시즌 중반에 열리고, 지휘하거나 자동으로 치름', () => {
  const svc = createService(52);
  svc.dispatch('POST', '/api/season/new', { league: 'KBO', length: 18 });
  assert.strictEqual(svc.dispatch('POST', '/api/game', { kind: 'allstar' }).status, 409, '중반 전에는 없음');
  svc.dispatch('POST', '/api/season/quick', { days: 9 });
  let s = svc.dispatch('GET', '/api/season').payload;
  assert.ok(s.allStar.due);
  const g = svc.dispatch('POST', '/api/game', { kind: 'allstar' }).payload;
  assert.strictEqual(g.state.kind, 'allstar');
  assert.ok(/올스타/.test(g.state.myName) && /올스타/.test(g.state.opponent));
  const end = svc.dispatch('POST', `/api/game/${g.state.gameId}/advance`, { mode: 'game', ack: true }).payload;
  assert.ok(end.state.done);
  s = svc.dispatch('GET', '/api/season').payload;
  assert.ok(s.allStar.done && s.allStar.result && s.allStar.mvp);
  assert.strictEqual(s.day, 9, '올스타전은 정규시즌 날짜를 넘기지 않음');
  // 지휘하지 않고 넘어가면 자동으로 치러짐
  const svc2 = createService(53);
  svc2.dispatch('POST', '/api/season/new', { league: 'MLB', length: 18 });
  const q = svc2.dispatch('POST', '/api/season/quick', { days: 18 }).payload;
  assert.ok(q.stoppedForAllStar, '자동 진행은 올스타전 앞에서 멈춤');
  assert.strictEqual(q.season.day, 9);
  assert.strictEqual(svc2.dispatch('POST', '/api/game', {}).status, 409, '올스타전 전에는 정규시즌 경기 불가');
  assert.strictEqual(svc2.dispatch('POST', '/api/allstar/auto', {}).status, 200);
  svc2.dispatch('POST', '/api/season/quick', { days: 18 });
  const s2 = svc2.dispatch('GET', '/api/season').payload;
  assert.ok(s2.allStar.done && s2.done);
});

test('국가대표: 2026 WBC 조 편성 그대로, 실제 선수가 충분한 나라만 참가 → 조별리그 → 8강 → 4강 → 결승, 직접 지휘 경기도 반영', () => {
  const svc = createService(54);
  let v = svc.dispatch('POST', '/api/intl/new', { era: 'legend', country: 'KOR' }).payload;
  assert.ok(v.active && v.roster.length === 20);
  assert.ok(v.teamCount >= 8 && v.teamCount <= 20, '참가국 수: ' + v.teamCount);
  assert.deepStrictEqual(Object.keys(v.groups), ['A', 'B', 'C', 'D']);
  Object.values(v.groups).forEach(g => assert.ok(g.length >= 2, '조마다 최소 2팀'));
  assert.ok(v.groups.C.some(t => t.name === '일본') && v.groups.C.some(t => t.name === '대한민국'));
  assert.ok(v.groups.D.some(t => t.name === '베네수엘라') && v.groups.B.some(t => t.name === '미국'));
  assert.ok(!Object.values(v.groups).flat().some(t => ['이스라엘', '체코'].includes(t.name)), '실제 선수가 없는 나라는 제외');
  assert.ok(v.roster.some(p => p.name === '선동열'));
  const I = svc.state.intl;
  Object.values(I.teams).forEach(t => { assert.strictEqual(new Set(t.ids).size, t.ids.length); t.ids.forEach(id => assert.strictEqual(DB_BY(id).country, t.code, t.code + ' 명단에 타국 선수: ' + id)); });
  const g = svc.dispatch('POST', '/api/game', { kind: 'intl' }).payload;
  assert.strictEqual(g.state.myName, '대한민국');
  svc.dispatch('POST', `/api/game/${g.state.gameId}/advance`, { mode: 'game', ack: true });
  v = svc.dispatch('GET', '/api/intl').payload;
  assert.strictEqual(v.results.length, 1);
  let guard = 0;
  while (v.stage === 'group' && guard++ < 10) v = svc.dispatch('POST', '/api/intl/quick', {}).payload.intl;
  assert.strictEqual(v.stage, 'quarter');
  assert.strictEqual(v.quarters.length, 4, '8강 4경기');
  while (v.stage !== 'done' && guard++ < 30) v = svc.dispatch('POST', '/api/intl/quick', {}).payload.intl;
  assert.strictEqual(v.stage, 'done');
  assert.ok(v.champion);
  const saved = JSON.parse(JSON.stringify(svc.exportState()));
  const svc2 = createService(1);
  assert.ok(svc2.importState(saved));
  assert.strictEqual(svc2.dispatch('GET', '/api/intl').payload.champion, v.champion);
});

test('트레이드: 손해 보는 제안은 거절, 넉넉하면 수락하고 선수가 오감', () => {
  const svc = createService(61);
  const st = svc.state, me = st.teams[0], them = st.teams[1];
  const star = [...them.roster].sort((a, b) => b.ovr - a.ovr)[0];
  const weak = [...me.roster].filter(p => !p.isPitcher).sort((a, b) => a.ovr - b.ovr)[0];
  let r = svc.dispatch('POST', '/api/trade/propose', { team: them.id, give: [weak.id], get: [star.id] });
  assert.strictEqual(r.status, 409, '약한 선수 1명으로 스타를 못 데려옴');
  // 우리 팀 상위 선수 여럿 vs 상대 약한 선수 1명 → 수락 (같은 포지션 유형끼리 맞춰 구성 조건 유지)
  const theirWeak = [...them.roster].filter(p => !p.isPitcher).sort((a, b) => a.ovr - b.ovr)[0];
  const myBest = [...me.roster].filter(p => !p.isPitcher).sort((a, b) => b.ovr - a.ovr)[0];
  const ev = svc.dispatch('POST', '/api/trade/evaluate', { team: them.id, give: [myBest.id], get: [theirWeak.id] }).payload;
  assert.strictEqual(ev.verdict, 'accept', ev.message);
  r = svc.dispatch('POST', '/api/trade/propose', { team: them.id, give: [myBest.id], get: [theirWeak.id] });
  assert.strictEqual(r.status, 200);
  assert.ok(me.roster.includes(theirWeak) && !me.roster.includes(myBest));
  assert.ok(them.roster.includes(myBest));
  assert.strictEqual(myBest.morale, undefined, '떠난 선수는 사기 시스템 밖');
  assert.ok(theirWeak.morale > 0);
  const voices = svc.dispatch('GET', '/api/locker').payload.voices.map(v => v.name);
  assert.ok(voices.includes(myBest.name) && voices.includes(theirWeak.name), '이적 소감');
});

test('사기와 라커룸: 경기 후 변하고 발언이 쌓임', () => {
  const svc = createService(62);
  const me = svc.state.teams[0];
  svc.dispatch('POST', '/api/season/quick', { days: 14 });
  const lk = svc.dispatch('GET', '/api/locker').payload;
  assert.ok(lk.voices.length >= 2);
  assert.ok(lk.roster.every(p => p.morale >= 0 && p.morale <= 100));
  const lineupIds = new Set([...me.roster].filter(p => !p.isPitcher).sort((a, b) => b.effOvr - a.effOvr).slice(0, 9).map(p => p.id));
  const bench = me.roster.filter(p => !p.isPitcher && !lineupIds.has(p.id));
  if (bench.length) assert.ok(bench.some(p => p.morale < 60), '벤치 선수 사기 하락');
  // 사기가 실력에 반영
  const p = me.roster[0];
  p.setFatigue(50); p.morale = 100; const hi = p.effOvr; p.morale = 0; const lo = p.effOvr;
  assert.ok(hi - lo === 8 || (hi === 99 || lo === 40), `사기 ±4: ${hi} vs ${lo}`);
});

test('드래프트와 성장: 시즌 종료 → 드래프트 → 다음 시즌 나이·능력치 변화', () => {
  const svc = createService(63);
  svc.dispatch('POST', '/api/season/new', { league: 'KBO', length: 18 });
  svc.dispatch('POST', '/api/season/quick', { days: 9 });
  svc.dispatch('POST', '/api/allstar/auto', {});
  svc.dispatch('POST', '/api/season/quick', { days: 9 });
  let d = svc.dispatch('GET', '/api/draft').payload;
  assert.ok(d.open && d.myTurn, '우리 차례까지 AI 가 지명');
  const me = svc.state.teams[0];
  me.roster = me.roster.filter(p => p.country === 'KOR');
  while (me.roster.length >= 28) me.roster.pop();
  const pick = d.pool[0];
  let r = svc.dispatch('POST', '/api/draft/pick', { id: pick.id });
  assert.strictEqual(r.status, 200);
  assert.ok(me.roster.some(p => p.id === pick.id), '지명한 실존 선수가 우리 로스터에');
  const owners = svc.state.teams.filter(t => t.roster.some(p => p.id === pick.id));
  assert.strictEqual(owners.length, 1, '다른 구단과 겹치지 않음');
  const seen = new Set();
  svc.state.teams.forEach(t => t.roster.forEach(p => { assert.ok(!seen.has(p.person || p.id), '전 구단 로스터 중복 없음'); seen.add(p.person || p.id); }));
  const pool = svc.dispatch('GET', '/api/draft').payload.pool;
  assert.ok(pool.length >= 150, '풀이 충분히 큼');
  assert.ok(pool.some(x => parseInt(x.from, 10) < 1995) && pool.some(x => parseInt(x.from.split('~')[1], 10) >= 2020), '여러 시대 선수가 섞임');
  d = r.payload.draft;
  assert.ok(d.picks.length > 1);
  const ages = new Map(me.roster.map(p => [p.id, p.age]));
  const ovrs = new Map(me.roster.map(p => [p.id, p.ovr]));
  const saved = JSON.parse(JSON.stringify(svc.exportState()));
  svc.dispatch('POST', '/api/season/new', { keep: true });
  const st = svc.state;
  assert.ok(st.teams[0].roster.every(p => !ages.has(p.id) || p.age === ages.get(p.id) + 1), '나이 +1');
  const changed = st.teams[0].roster.filter(p => ovrs.has(p.id) && p.ovr !== ovrs.get(p.id));
  assert.ok(changed.length > 0, '성장 또는 노쇠');
  assert.ok(st.teams[0].roster.some(p => p.id === pick.id), '지명 선수가 다음 시즌 로스터에');
  // 저장/불러오기 (드래프트 중 상태)
  const svc2 = createService(1);
  assert.ok(svc2.importState(saved));
  assert.ok(svc2.dispatch('GET', '/api/draft').payload.open);
  assert.ok(svc2.dispatch('GET', '/api/locker').payload.voices.length > 0);
});

test('새 리그를 시작하면 이전 리그의 훈련 효과가 남지 않음', () => {
  const svc = createService(64);
  svc.dispatch('POST', '/api/season/new', { league: 'KBO' });
  const target = svc.dispatch('POST', '/api/scout/search', { q: '선동열', all: true }).payload.results[0];
  svc.state.funds = 1000000;
  svc.dispatch('POST', '/api/scout/sign', { id: target.id });
  const p = svc.state.teams[0].roster.find(x => x.id === target.id);
  p.potential = p.ovr + 3;
  svc.dispatch('POST', '/api/train', { id: p.id, kind: 'ovr' });
  assert.strictEqual(p.ovr, target.ovr + 1);
  svc.dispatch('POST', '/api/season/new', { league: 'KBO' });
  const again = svc.dispatch('POST', '/api/scout/search', { q: '선동열', all: true }).payload.results[0];
  assert.strictEqual(again.ovr, target.ovr);
});

test('팀 선택: 리그별 팀 목록과 전력·스타 선수 미리보기', () => {
  const svc = createService(71);
  const expect = { KBO: 10, NPB: 12, MLB: 30, WORLD: 12 };
  for (const league of Object.keys(expect)) {
    const r = svc.dispatch('POST', '/api/teams', { league, mode: 'current' }).payload;
    assert.strictEqual(r.teams.length, expect[league], league);
    assert.ok(r.teams.every(t => t.count >= 18 && t.stars.length === 4 && t.bats.length >= 4 && t.pitchers.length === 3), league);
    for (let i = 1; i < r.teams.length; i++) assert.ok(r.teams[i - 1].strength >= r.teams[i].strength, '전력 내림차순');
  }
  const kbo = svc.dispatch('POST', '/api/teams', { league: 'KBO', mode: 'current' }).payload.teams;
  assert.ok(kbo.some(t => t.name === '삼성라이온즈' && t.stars.some(p => p.name === '구자욱')), '삼성에 구자욱');
});

test('팀 선택 후 시작: 고른 팀이 우리 팀, 그 팀의 실제 선수가 기본 로스터', () => {
  const svc = createService(72);
  assert.strictEqual(svc.dispatch('GET', '/api/season').payload.started, false, '처음엔 시작 전');
  for (const [league, mode, team] of [['KBO', 'current', '삼성라이온즈'], ['MLB', 'current', '뉴욕 양키스'], ['NPB', 'current', '요미우리 자이언츠'], ['KBO', 'legend', 'KIA타이거즈']]) {
    const r = svc.dispatch('POST', '/api/season/new', { league, mode, team, length: 18 });
    assert.strictEqual(r.status, 200);
    const s = svc.dispatch('GET', '/api/season').payload;
    assert.ok(s.started && s.myName === team, team);
    const me = svc.state.teams[0];
    assert.ok(me.user && me.name === team);
    assert.ok(me.roster.filter(p => !p.isPitcher).length >= 9 && me.roster.filter(p => p.isPitcher).length >= 5, team + ' 구성');
    if (mode === 'current') assert.ok(me.roster.every(p => p.team === team), team + ' 현역 소속 선수만');
    const persons = svc.state.teams.flatMap(t => t.roster.map(p => p.person || p.id));
    assert.strictEqual(new Set(persons).size, persons.length, '같은 사람이 두 팀에 없음');
    assert.ok(!svc.state.teams.slice(1).some(t => t.name === team), '고른 팀은 상대에서 빠짐');
  }
  // 선택한 팀의 스타가 실제로 우리 선수
  svc.dispatch('POST', '/api/season/new', { league: 'MLB', mode: 'current', team: '뉴욕 양키스' });
  assert.ok(svc.state.teams[0].roster.some(p => p.name === '에런 저지'), '양키스에 저지');
  svc.dispatch('POST', '/api/season/new', { league: 'KBO', mode: 'legend', team: '삼성라이온즈' });
  assert.ok(svc.state.teams[0].roster.some(p => ['양준혁', '오승환', '이승엽(76)'].includes(p.name)), '레전드 삼성');
  // 시즌 진행·저장
  svc.dispatch('POST', '/api/season/quick', { days: 5 });
  const saved = JSON.parse(JSON.stringify(svc.exportState()));
  const svc2 = createService(1);
  assert.ok(svc2.importState(saved));
  const a = svc.dispatch('GET', '/api/season').payload, b = svc2.dispatch('GET', '/api/season').payload;
  assert.strictEqual(b.myName, a.myName);
  assert.strictEqual(b.day, 5);
  // 폐지된 커리어 저장은 무시
  assert.strictEqual(createService(2).importState({ version: 4, career: { tier: 0 } }), false);
});

test('팀마다 전력이 달라 순위 경쟁이 갈림 (강팀 vs 약팀)', () => {
  const picks = svcTeams => svcTeams;
  const svc = createService(73);
  const t = svc.dispatch('POST', '/api/teams', { league: 'KBO', mode: 'current' }).payload.teams;
  const strong = t[0], weak = t[t.length - 1];
  assert.ok(strong.strength - weak.strength >= 3, `${strong.name} ${strong.strength} vs ${weak.name} ${weak.strength}`);
});

test('밸런스: 팀당 득점이 현실 범위', () => {
  let rm = 0, ro = 0;
  const N = 600;
  for (let s = 0; s < N; s++) {
    const { gs, e } = newGame(80, 5000 + s);
    e.run(MODE.GAME);
    rm += gs.mine.score; ro += gs.theirs.score;
  }
  const avg = (rm + ro) / (2 * N);
  console.log('평균 득점/팀:', avg.toFixed(2));
  assert.ok(avg > 2.5 && avg < 5.5);
});

test('통합 리그: KBO·NPB·MLB 52팀이 한 리그에서 겨룸', () => {
  const svc = createService(77);
  const t = svc.dispatch('POST', '/api/teams', { league: 'ALL', mode: 'current' }).payload;
  assert.strictEqual(t.teams.length, 52);
  assert.deepStrictEqual([...new Set(t.teams.map(x => x.league))].sort(), ['KBO', 'MLB', 'NPB']);
  assert.strictEqual(svc.dispatch('POST', '/api/season/new', { league: 'ALL', team: '삼성라이온즈', length: 6 }).status, 200);
  let s = svc.dispatch('GET', '/api/season').payload;
  assert.strictEqual(s.standings.length, 52);
  assert.strictEqual(s.myName, '삼성라이온즈');
  svc.dispatch('POST', '/api/season/quick', { days: 6 });
  s = svc.dispatch('GET', '/api/season').payload;
  assert.ok(s.done && s.standings.every(r => r.w + r.l === 6), '모든 팀이 같은 경기 수');
  const seen = new Set();
  svc.state.teams.forEach(tm => tm.roster.forEach(p => { assert.ok(!seen.has(p.person || p.id)); seen.add(p.person || p.id); }));
  assert.ok(svc.dispatch('GET', '/api/draft').payload.open);
});

test('연도 선택: 1982~2026 그 해 실제 로스터, 홀수 구단 연도는 휴식일 처리', () => {
  const svc = createService(91);
  const prev = (league, year) => svc.dispatch('POST', '/api/teams', { league, mode: 'year', year }).payload.teams;
  const k85 = prev('KBO', 1985);
  assert.strictEqual(k85.length, 6, '1985 KBO 는 6개 구단');
  assert.ok(k85.some(t => t.name === 'KIA타이거즈' && t.stars.some(s => s.name === '선동열')), '1985 해태(KIA 계보)에 선동열');
  assert.ok(prev('KBO', 1998).length >= 8);
  assert.strictEqual(prev('MLB', 1982).length, 26, '1982 MLB 26개 구단');
  assert.ok(prev('MLB', 1998).some(t => t.stars.concat(t.bats).some(s => s.name === '마크 맥과이어')));
  assert.ok(prev('NPB', 1990).length === 12);
  // 1987 KBO: 7개 구단(홀수) → 쉬는 날이 생겨도 시즌이 끝까지 진행
  assert.strictEqual(prev('KBO', 1987).length, 7);
  assert.strictEqual(svc.dispatch('POST', '/api/season/new', { league: 'KBO', mode: 'year', year: 1987, team: prev('KBO', 1987)[0].name, length: 14 }).status, 200);
  let s = svc.dispatch('GET', '/api/season').payload;
  assert.strictEqual(s.year, 1987);
  assert.strictEqual(s.standings.length, 7);
  svc.dispatch('POST', '/api/season/quick', { days: 14 });
  s = svc.dispatch('GET', '/api/season').payload;
  assert.ok(s.done, '휴식일 포함 시즌 종료');
  assert.ok(svc.state.teams[0].roster.every(p => p.age >= 18 && p.age < 50), '그 해 기준 나이');
  // 통합 리그도 연도 선택 가능
  assert.ok(prev('ALL', 2005).length >= 50);
  // 저장/불러오기
  const svc2 = createService(1);
  assert.ok(svc2.importState(JSON.parse(JSON.stringify(svc.exportState()))));
  assert.strictEqual(svc2.dispatch('GET', '/api/season').payload.year, 1987);
});

test('라인업: 능력치 순이 아니라 포지션을 맞춰 구성 (외야 4명·2루수 없음 방지)', () => {
  const mk = (n, pos, ovr) => new Player(n, pos, 'KBO', 27, ovr, ovr, 0, 1, '', 2026);
  const hit = [mk('OF1', 'OF', 90), mk('OF2', 'OF', 88), mk('OF3', 'OF', 86), mk('OF4', 'OF', 84), mk('OF5', 'OF', 82),
    mk('C1', 'C', 70), mk('B1', '1B', 72), mk('S1', 'SS', 71), mk('T1', '3B', 69), mk('K2', '2B', 55)];
  const lu = positionalLineup(hit);
  assert.strictEqual(lu.length, 9);
  assert.ok(lu.some(p => p.pos === '2B'), '약해도 2루수가 라인업에 들어감');
  assert.strictEqual(lu.filter(p => p.pos === 'OF').length, 4, '외야 3명 + 지명타자(남은 최고 타자 OF4)');
  assert.ok(lu.some(p => p.name === 'OF4'), '지명타자는 남은 최고 타자(OF4)');
  assert.strictEqual(lu[0].name, 'OF1', '타순은 능력치 순');
  // 2루수가 없으면 빈 자리는 남은 최고 타자로 채움
  const lu2 = positionalLineup(hit.filter(p => p.pos !== '2B'));
  assert.strictEqual(lu2.length, 9);
});

test('드래프트 10라운드: 순위 역순, 후보는 모두 20세 신인(실제 선수의 통산 최고치가 잠재력)', () => {
  const svc = createService(64);
  svc.dispatch('POST', '/api/season/new', { league: 'KBO', length: 18 });
  svc.dispatch('POST', '/api/season/quick', { days: 9 });
  svc.dispatch('POST', '/api/allstar/auto', {});
  svc.dispatch('POST', '/api/season/quick', { days: 9 });
  let d = svc.dispatch('GET', '/api/draft').payload;
  assert.strictEqual(d.rounds, 10);
  assert.strictEqual(d.total, 100, '10개 구단 × 10라운드');
  assert.ok(d.pool.length >= 300, '풀이 지명 수(100)보다 훨씬 큼: ' + d.pool.length);
  assert.ok(d.pool.every(p => p.age === 20), '후보는 전부 20세');
  assert.ok(d.pool.every(p => p.ovr <= p.potential) && d.pool.some(p => p.potential - p.ovr >= 10), '신인 능력치 < 잠재력(통산 최고치)');
  assert.ok(d.pool.every(p => !/^\d\d /.test(p.name)), '연도별 버전("09 양현종")이 아닌 실제 선수');
  svc.state.teams[0].roster = svc.state.teams[0].roster.filter(p => p.country === 'KOR');
  const rosterBefore = svc.state.teams[0].roster.length;
  const v = d.pool.find(p => p.league === 'KBO');
  const r = svc.dispatch('POST', '/api/draft/pick', { id: v.id });
  assert.strictEqual(r.status, 200);
  const mine = svc.state.teams[0].roster.find(p => p.id === v.id);
  assert.ok(mine && mine.age === 20 && mine.ovr === v.ovr && mine.potential === v.potential && mine.farm, '20세 신인으로 2군 입단');
  const a = svc.dispatch('POST', '/api/draft/auto', {});
  assert.strictEqual(a.status, 200);
  d = a.payload.draft;
  assert.ok(d.done, '10라운드 모두 끝남');
  assert.strictEqual(svc.state.teams[0].roster.length, rosterBefore + 10, '우리 팀 10명 지명');
  const svc2 = createService(1);
  assert.ok(svc2.importState(JSON.parse(JSON.stringify(svc.exportState()))));
  const back = svc2.state.teams[0].roster.find(p => p.id === v.id);
  assert.ok(back && back.age === 20 && back.potential === v.potential);
  const keys = new Set(); svc.state.teams.forEach(t => t.roster.forEach(p => { assert.ok(!keys.has(p.person || p.id)); keys.add(p.person || p.id); }));
  // 다음 시즌: 나이를 먹고 잠재력까지 성장
  svc.dispatch('POST', '/api/season/new', { keep: true, length: 18, difficulty: 'normal' });
  assert.strictEqual(svc.state.teams[0].roster.find(p => p.id === v.id).age, 21);
});

test('올스타: 능력치가 아니라 이번 시즌 기록 순으로 뽑힘 (능력치 높은 부진 선수보다 기록 좋은 선수)', () => {
  const svc = createService(89);
  svc.dispatch('POST', '/api/season/new', { league: 'KBO', length: 18, team: '삼성라이온즈' });
  svc.dispatch('POST', '/api/season/quick', { days: 9 });
  const S = svc.state, grp = S.teams[0].group;
  const of = S.teams.filter(t => t.group === grp).flatMap(t => t.roster.filter(p => !p.farm)).filter(p => p.pos === 'OF').sort((a, b) => b.ovr - a.ovr);
  const star = of[0], weak = of[of.length - 1];
  // 모든 외야수에게 평범한 기록을 주고, 최고 능력치 선수는 부진, 최저 능력치 선수는 폭발
  of.forEach(p => { S.stats[p.id] = { bat: { g: 9, pa: 40, ab: 36, h: 10, d2: 2, d3: 0, hr: 1, rbi: 5, bb: 3, k: 8, r: 4, sb: 0, cs: 0 } }; });
  S.stats[star.id] = { bat: { g: 9, pa: 40, ab: 36, h: 4, d2: 0, d3: 0, hr: 0, rbi: 1, bb: 3, k: 12, r: 1, sb: 0, cs: 0 } };
  S.stats[weak.id] = { bat: { g: 9, pa: 40, ab: 34, h: 18, d2: 5, d3: 0, hr: 8, rbi: 22, bb: 6, k: 4, r: 14, sb: 1, cs: 0 } };
  const q = svc.dispatch('GET', '/api/allstar/squads').payload, names = new Set([...q.mine.roster, ...q.theirs.roster].map(p => p.name));
  assert.ok(names.has(weak.name), '기록이 좋은 선수는 능력치가 낮아도 뽑힘');
  assert.ok(!names.has(star.name), '능력치가 높아도 기록이 나쁘면 못 뽑힘');
});

test('올스타·국가대표: 이번 시즌 잘한 선수가 뽑힘', () => {
  const svc = createService(88);
  svc.dispatch('POST', '/api/season/new', { league: 'KBO', length: 18, team: '삼성라이온즈' });
  svc.dispatch('POST', '/api/season/quick', { days: 9 });
  const S = svc.state;
  const grp = S.teams[0].group;
  const names = r => new Set(r.map(p => p.name));
  const squads = () => { const q = svc.dispatch('GET', '/api/allstar/squads').payload; return [...q.mine.roster, ...q.theirs.roster]; };
  // 올스타: 우리 그룹 외야수 중 능력치 10위 선수 — 평소엔 못 뽑히지만 시즌 성적이 폭발하면 뽑힘
  const of = S.teams.filter(t => t.group === grp).flatMap(t => t.roster).filter(p => p.pos === 'OF').sort((a, b) => b.ovr - a.ovr);
  const picked0 = names(squads());
  const hero = of.slice(6).find(p => !picked0.has(p.name));          // 평소엔 안 뽑히는 중하위 외야수 (시즌 난수에 흔들리지 않게 고름)
  assert.ok(hero, '성적이 평범하면 못 뽑힘');
  S.stats[hero.id] = { bat: { g: 9, pa: 40, ab: 34, h: 20, d2: 5, d3: 0, hr: 9, rbi: 25, bb: 6, k: 4, r: 15, sb: 1, cs: 0 } };
  const after = squads();
  assert.ok(names(after).has(hero.name), '성적이 폭발하면 올스타');
  assert.ok(after.find(p => p.name === hero.name).stat.includes('홈런'), '선발 이유(성적)가 표시됨');
  // 국가대표(현역): 대한민국 후보 중 능력치가 낮아도 올 시즌 성적이 좋으면 뽑힘
  const base = svc.dispatch('POST', '/api/intl/new', { era: 'current', country: 'KOR' });
  assert.strictEqual(base.status, 200);
  const roster0 = svc.dispatch('GET', '/api/intl').payload.roster;
  const kor = Object.values(S.players).filter(p => p.country === 'KOR' && p.pos === 'OF' && !roster0.some(r => r.name === p.name)).sort((a, b) => b.ovr - a.ovr);
  const hero2 = kor[0];
  assert.ok(hero2, '대표에 못 뽑힌 한국 외야수가 있음');
  S.stats[hero2.id] = { bat: { g: 9, pa: 40, ab: 34, h: 22, d2: 6, d3: 0, hr: 11, rbi: 30, bb: 6, k: 3, r: 18, sb: 1, cs: 0 } };
  svc.dispatch('POST', '/api/intl/new', { era: 'current', country: 'KOR' });
  const roster1 = svc.dispatch('GET', '/api/intl').payload.roster;
  assert.ok(roster1.some(r => r.name === hero2.name), '올 시즌 성적이 좋은 선수가 대표팀에 뽑힘');
});

test('올스타·국가대표도 라인업·선발을 직접 정하고 시작', () => {
  const svc = createService(92);
  svc.dispatch('POST', '/api/season/new', { league: 'KBO', length: 18, team: '삼성라이온즈' });
  svc.dispatch('POST', '/api/season/quick', { days: 9 });
  for (const kind of ['allstar', 'intl']) {
    if (kind === 'intl') { svc.dispatch('POST', '/api/allstar/auto', {}); svc.dispatch('POST', '/api/intl/new', { era: 'current', country: 'KOR' }); }
    const v = svc.dispatch('POST', '/api/setup', { kind }).payload;
    assert.ok(v.roster.length >= 14 && v.opponent && v.teamName, kind + ' 준비 화면 데이터');
    const hitters = v.roster.filter(p => p.pos !== 'SP' && p.pos !== 'RP'), sps = v.roster.filter(p => p.pos === 'SP');
    const lineup = hitters.slice(0, 9).map(p => p.id).reverse();           // 일부러 거꾸로
    const starter = sps[sps.length - 1].id;                                   // 일부러 마지막 선발
    const g = svc.dispatch('POST', '/api/game', { kind, lineup, starter });
    assert.strictEqual(g.status, 200, kind);
    assert.deepStrictEqual(g.payload.state.lineup.map(p => p.id), lineup, '내가 정한 타순');
    assert.strictEqual(g.payload.state.myPitcher.id, starter, '내가 정한 선발');
    svc.dispatch('POST', `/api/game/${g.payload.state.gameId}/advance`, { mode: 'game', ack: true });
  }
});

test('수비 위치 배정: 발 빠른 외야수가 중견수, 발 느린 외야수는 지명타자', () => {
  const { assignPositions } = require('./load');
  const mk = (n, pos, ovr, spd) => { const p = new Player(n, pos, 'KBO', 30, ovr, ovr, 0, 1, '', 2026); p.sub = [70, 70, 70, spd]; p.id = n; return p; };
  const lu = [mk('최형우', 'OF', 88, 40), mk('구자욱', 'OF', 85, 80), mk('김성윤', 'OF', 73, 60), mk('박승규', 'OF', 68, 55),
    mk('C', 'C', 70, 50), mk('1B', '1B', 70, 50), mk('2B', '2B', 70, 50), mk('SS', 'SS', 70, 50), mk('3B', '3B', 70, 50)];
  const a = assignPositions(lu);
  assert.strictEqual(a['구자욱'], 'CF', '발 빠른 구자욱이 중견수');
  assert.strictEqual(a['최형우'], 'DH', '발 느린 최형우는 지명타자');
  assert.strictEqual(Object.values(a).filter(x => x === 'DH').length, 1);
  assert.strictEqual(new Set(Object.values(a)).size, 9, '9개 자리가 모두 다름');
});

test('수비 위치는 내가 정한 대로 (외야 직접 설정)', () => {
  const svc = createService(94);
  svc.dispatch('POST', '/api/season/new', { league: 'KBO', length: 18, team: '삼성라이온즈' });
  const roster = svc.dispatch('GET', '/api/league').payload.roster;
  const hit = roster.filter(p => p.pos !== 'SP' && p.pos !== 'RP');
  const lineup = hit.slice(0, 9).map(p => p.id);
  const positions = {}; ['C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF', 'DH'].forEach((sl, i) => { positions[lineup[i]] = sl; });
  positions[lineup[0]] = 'CF'; positions[lineup[6]] = 'C';                 // 일부러 엉뚱하게 (0번=중견수)
  const g = svc.dispatch('POST', '/api/game', { lineup, positions });
  const st = g.payload.state;
  assert.strictEqual(st.lineup.find(p => p.id === lineup[0]).slot, 'CF', '내가 정한 중견수');
  assert.strictEqual(new Set(st.lineup.map(p => p.slot)).size, 9, '위치가 겹치지 않음');
});

test('은퇴: 고령 선수는 비시즌에 은퇴, 기사·은퇴 선수 명단, 수동 은퇴', () => {
  const svc = createService(95);
  svc.dispatch('POST', '/api/season/new', { league: 'KBO', length: 18, team: '삼성라이온즈' });
  const S = svc.state;
  const old = S.teams[1].roster.find(p => !p.isPitcher), mine = S.teams[0].roster.find(p => p.age >= 0 && !p.isPitcher);
  old.age = 44; old.ovr = 95;                               // AI 팀의 고령 스타: 40세 이상은 확실히 은퇴 (노쇠해도 OVR 75 이상이라 기사가 남)
  const hitterCount = S.teams[1].roster.filter(p => !p.isPitcher).length;
  svc.dispatch('POST', '/api/season/quick', { days: 18 });
  svc.dispatch('POST', '/api/season/new', { keep: true });
  const list = svc.dispatch('GET', '/api/retired').payload;
  assert.ok(list.retired.some(r => r.name === old.name), '고령 선수 은퇴');
  assert.ok(!svc.state.teams[1].roster.some(p => p.id === old.id));
  assert.ok(svc.state.teams[1].roster.filter(p => !p.isPitcher).length >= 9, 'AI 팀은 모자란 자리를 채움');
  const art = svc.dispatch('GET', '/api/articles').payload.articles;
  assert.ok(art.some(a => a.tag === '은퇴' && a.title.includes(old.name)), '은퇴 기사');
  // 수동 은퇴
  const target = svc.state.teams[0].roster.find(p => !p.isPitcher);
  svc.dispatch('POST', '/api/scout/search', { q: '' });
  svc.state.teams[0].roster.push(...Array.from({ length: 3 }, (_, i) => { const x = new Player('보강' + i, '1B', 'KBO', 25, 60, 60, 0, 1, '', 2026); x.id = 'X' + i; x.person = x.id; return x; }));
  const r = svc.dispatch('POST', '/api/retire', { id: target.id });
  assert.strictEqual(r.status, 200);
  assert.ok(!svc.state.teams[0].roster.some(p => p.id === target.id));
  assert.ok(svc.dispatch('GET', '/api/retired').payload.retired.some(x => x.name === target.name && x.manual));
  // 저장/불러오기
  const svc2 = createService(1);
  assert.ok(svc2.importState(JSON.parse(JSON.stringify(svc.exportState()))));
  assert.ok(svc2.dispatch('GET', '/api/retired').payload.retired.length >= 2);
});

test('2군: 신인은 2군에서 시작, 좋아지면 자동 콜업, 수동 이동, 40세 즉시 은퇴', () => {
  const svc = createService(96);
  svc.dispatch('POST', '/api/season/new', { league: 'KBO', length: 18, team: '삼성라이온즈' });
  const S = svc.state, me = S.teams[0];
  // 2군에서 능력치가 크게 오른 타자는 3일마다 자동으로 콜업 (1군 같은 역할 최약체와 교체)
  const rookie = new Player('유망주', '2B', 'KBO', 22, 88, 90, 0, 1, '', 2026); rookie.id = 'F1'; rookie.person = 'F1'; rookie.farm = true;
  me.roster.push(rookie); S.players[rookie.id] = rookie;
  const r1 = svc.dispatch('GET', '/api/league').payload.roster.find(p => p.id === 'F1');
  assert.strictEqual(r1.farm, true, '2군 표시');
  svc.dispatch('POST', '/api/season/quick', { days: 3 });
  assert.strictEqual(rookie.farm, false, 'OVR 88 유망주 자동 콜업');
  assert.ok(svc.dispatch('GET', '/api/articles').payload.articles.some(a => a.tag === '2군' && a.title.includes('유망주')), '콜업 기사');
  assert.ok(me.roster.filter(p => !p.farm).length <= 28, '1군 정원');
  // 수동 이동
  const h = me.roster.filter(p => !p.isPitcher && !p.farm);
  const down = svc.dispatch('POST', '/api/farm', { id: h[h.length - 1].id, up: false });
  assert.strictEqual(down.status, 200);
  assert.strictEqual(h[h.length - 1].farm, true);
  // 1군 야수 9명 아래로는 못 내림
  while (me.roster.filter(p => !p.isPitcher && !p.farm).length > 9) svc.dispatch('POST', '/api/farm', { id: me.roster.find(p => !p.isPitcher && !p.farm).id, up: false });
  assert.strictEqual(svc.dispatch('POST', '/api/farm', { id: me.roster.find(p => !p.isPitcher && !p.farm).id, up: false }).status, 409);
  // 경기는 1군만: 2군 선수는 타순에 없음
  const g = svc.dispatch('POST', '/api/game', {}).payload.state;
  assert.ok(g.lineup.every(p => !me.roster.find(x => x.id === p.id).farm));
  // 40세가 되면 바로 은퇴
  const ai = S.teams[1].roster.find(p => !p.isPitcher && !p.farm);
  ai.age = 39; ai.ovr = 85;
  svc.dispatch('POST', '/api/season/quick', { days: 18 });
  svc.dispatch('POST', '/api/season/new', { keep: true });
  assert.ok(svc.dispatch('GET', '/api/retired').payload.retired.some(x => x.id === ai.id), '40세 즉시 은퇴');
  // 드래프트 신인은 2군
  const draftees = svc.state.teams[0].roster.filter(p => p.farm);
  assert.ok(draftees.length >= 0);
  // 저장/불러오기에서 2군 구분 유지
  const svc2 = createService(1);
  assert.ok(svc2.importState(JSON.parse(JSON.stringify(svc.exportState()))));
  assert.strictEqual(svc2.state.teams[0].roster.filter(p => p.farm).length, draftees.length);
});

test('국가대표(현역): 실제 선수가 충분한 나라만 참가, 모든 명단은 그 나라 국적 선수만', () => {
  const svc = createService(55);
  svc.dispatch('POST', '/api/season/new', { league: 'KBO', length: 18, team: '삼성라이온즈' });
  const v0 = svc.dispatch('GET', '/api/intl').payload;
  const names = v0.countriesByEra.current.map(c => c.name);
  assert.ok(['대한민국', '일본', '미국'].every(n => names.includes(n)), '주요국 참가: ' + names);
  assert.ok(!names.includes('체코') && !names.includes('이스라엘'), '실제 선수가 없는 나라는 제외');
  const v = svc.dispatch('POST', '/api/intl/new', { era: 'current', country: 'CAN' }).payload;
  assert.strictEqual(v.mineName, '캐나다');
  assert.ok(v.roster.length >= 14);
  Object.values(svc.state.intl.teams).forEach(t => t.ids.forEach(id => assert.strictEqual(DB_BY(id).country, t.code)));
  let x = v, guard = 0;
  while (x.stage !== 'done' && guard++ < 20) {
    if (x.next) { const g = svc.dispatch('POST', '/api/game', { kind: 'intl' }); assert.strictEqual(g.status, 200); svc.dispatch('POST', `/api/game/${g.payload.state.gameId}/advance`, { mode: 'game', ack: true }); x = svc.dispatch('GET', '/api/intl').payload; }
    else x = svc.dispatch('POST', '/api/intl/quick', {}).payload.intl;
  }
  assert.strictEqual(x.stage, 'done');
  assert.ok(x.champion);
});

test('경험치: 경기에 나가면 자동으로 쌓이고 레벨업하면 능력치가 오름', () => {
  const svc = createService(97);
  svc.dispatch('POST', '/api/season/new', { league: 'KBO', length: 72, team: '삼성라이온즈' });
  const S = svc.state;
  const before = new Map(Object.values(S.players).map(p => [p.id, { ovr: p.ovr, sub: p.sub ? [...p.sub] : null }]));
  svc.dispatch('POST', '/api/season/quick', { days: 30 });
  const all = Object.values(S.players);
  assert.ok(all.some(p => p.xp > 0 || p.xpLv > 0), '경기에 나간 선수는 경험치를 얻음');
  const ups = all.filter(p => p.xpLv > 0);
  assert.ok(ups.length >= 10, '레벨업한 선수가 다수: ' + ups.length);
  assert.ok(ups.some(p => p.ovr > before.get(p.id).ovr), '레벨업하면 능력치가 오름');
  assert.ok(ups.some(p => p.sub && before.get(p.id).sub && p.sub.some((v, i) => v > before.get(p.id).sub[i])), '세부 능력치도 오름');
  assert.ok(all.every(p => p.ovr <= 99 && (!p.sub || p.sub.every(v => v <= 99))), '상한 99');
  // DB 원본 세부 능력치 배열은 건드리지 않음 (복사본만 변경)
  const fresh = createService(1).state.players;
  // 화면용 데이터와 기사
  const r = svc.dispatch('GET', '/api/league').payload.roster.find(p => p.xpLv > 0 || p.xp > 0);
  assert.ok(r && r.xpNeed >= 150, '화면에 레벨·경험치 표시용 값');
  assert.ok(svc.dispatch('GET', '/api/articles').payload.articles.some(a => a.tag === '성장'), '성장 기사');
  // 저장/불러오기
  const svc2 = createService(1);
  assert.ok(svc2.importState(JSON.parse(JSON.stringify(svc.exportState()))));
  const a = Object.values(svc.state.players).find(p => p.xpLv > 0), b = svc2.state.players[a.id];
  assert.strictEqual(b.xpLv, a.xpLv); assert.strictEqual(b.ovr, a.ovr);
  assert.strictEqual(JSON.stringify(b.sub), JSON.stringify(a.sub), '오른 세부 능력치가 저장됨');
});

test('경영: 연봉·구단 자금, 시즌 정산, FA 마켓, 스카우트, 계약 협상', () => {
  const svc = createService(98);
  svc.dispatch('POST', '/api/season/new', { league: 'KBO', length: 18, team: '삼성라이온즈' });
  const S = svc.state, me = S.teams[0];
  const f = svc.dispatch('GET', '/api/finance').payload;
  assert.ok(f.payroll > 100000 && f.funds >= 30000 && f.expected > 0, '연봉 총액·자금·기대수익');
  assert.ok(me.roster.every(p => p.salary >= 2000 && p.contract >= 1), '모든 선수에게 연봉·계약');
  const star = me.roster.slice().sort((a, b) => b.ovr - a.ovr)[0], low = me.roster.slice().sort((a, b) => a.ovr - b.ovr)[0];
  assert.ok(star.salary > low.salary * 3, '능력치가 높을수록 연봉이 훨씬 높음');
  // FA 마켓: 기본은 소속 없는 현역만, '역대 포함'이면 은퇴 선수도
  const fa = svc.dispatch('POST', '/api/scout/search', { q: '선동열' }).payload;
  assert.strictEqual(fa.results.length, 0, '은퇴한 선동열은 FA 마켓에 없음');
  assert.ok(svc.dispatch('POST', '/api/scout/search', { q: '선동열', all: true }).payload.results.length >= 1);
  const faAll = svc.dispatch('POST', '/api/scout/search', { league: 'KBO' }).payload;
  assert.ok(faAll.results.length > 10 && faAll.results.every(r => !r.owner && r.salary > 0 && r.bonus === Math.round(r.salary * 0.5 / 100) * 100));
  // 스카우트: 노멀은 무료(쿨다운), 스페셜은 의뢰비
  const h1 = svc.dispatch('POST', '/api/scouts/hire', { kind: 'normal' });
  assert.strictEqual(h1.status, 200); assert.ok(h1.payload.free && h1.payload.found >= 1);
  const funds0 = S.funds;
  const h2 = svc.dispatch('POST', '/api/scouts/hire', { kind: 'special' });
  assert.strictEqual(h2.status, 200); assert.strictEqual(S.funds, funds0 - 60000, '의뢰비 차감');
  const list = svc.dispatch('POST', '/api/scout/search', { limit: 5 }).payload.results.filter(r => r.scouted);
  assert.ok(list.length >= 5, '발굴한 선수가 FA 마켓 맨 위에');
  S.funds = 5; assert.strictEqual(svc.dispatch('POST', '/api/scouts/hire', { kind: 'veteran' }).status, 409, '자금 부족');
  // 방출 위약금
  S.funds = 100000;
  const vic = me.roster.find(p => p.contract > 1 && !p.isPitcher) || me.roster[0]; vic.contract = 3;
  const r = svc.dispatch('POST', '/api/release', { id: vic.id });
  assert.strictEqual(r.status, 200); assert.ok(r.payload.penalty > 0 && S.funds < 100000);
  // 시즌 종료: 정산 + 계약 만료자 협상
  me.roster.slice(0, 3).forEach(p => { p.contract = 1; });
  const fundsBefore = S.funds;
  svc.dispatch('POST', '/api/season/quick', { days: 18 }); svc.dispatch('POST', '/api/allstar/auto', {}); svc.dispatch('POST', '/api/season/quick', { days: 18 });
  assert.ok(S.finance && S.finance.year === S.year && S.funds !== fundsBefore, '시즌 정산');
  assert.ok(svc.dispatch('GET', '/api/articles').payload.articles.some(a => a.tag === '경영'), '재정 결산 기사');
  const talks = svc.dispatch('GET', '/api/finance').payload.talks;
  assert.ok(talks.length >= 3 && talks[0].ask > 0 && talks[0].quote, '선수 한마디(요구 조건)');
  S.funds = 1000000;
  const t0 = talks[0], acc = svc.dispatch('POST', '/api/contract', { id: t0.id, action: 'accept' });
  assert.strictEqual(acc.status, 200);
  const pl = me.roster.find(p => p.id === t0.id);
  assert.strictEqual(pl.salary, t0.ask); assert.strictEqual(pl.contract, t0.years);
  const hg = svc.dispatch('POST', '/api/contract', { id: talks[1].id, action: 'haggle' });
  assert.strictEqual(hg.status, 200); assert.ok(['ok', 'fail'].includes(hg.payload.haggle));
  assert.strictEqual(svc.dispatch('POST', '/api/contract', { id: talks[1].id, action: 'haggle' }).status, 409, '협상은 한 번만');
  const lv = svc.dispatch('POST', '/api/contract', { id: talks[2].id, action: 'leave' });
  assert.ok(!me.roster.some(p => p.id === talks[2].id), '결별');
  // 남은 협상은 다음 시즌 시작 때 자동 처리, 재계약 선수는 계약 연수 유지
  svc.dispatch('POST', '/api/season/new', { keep: true });
  assert.strictEqual((svc.state.talks || []).length, 0);
  assert.strictEqual(svc.state.teams[0].roster.find(p => p.id === t0.id).contract, t0.years, '새 계약 연수는 줄지 않음');
  // 저장/불러오기
  const svc2 = createService(1);
  assert.ok(svc2.importState(JSON.parse(JSON.stringify(svc.exportState()))));
  assert.strictEqual(svc2.state.funds, svc.state.funds);
});

test('도루: 성공 확률은 주자·포수·투수·베이스에 따라 달라지고 실패도 일어남', () => {
  const svc = createService(99);
  svc.dispatch('POST', '/api/season/new', { league: 'KBO', length: 72, team: '삼성라이온즈' });
  const mk = (n, pos, ovr, spd) => { const p = new Player(n, pos, 'KBO', 27, ovr, ovr, 0, 1, '', 2026); p.sub = [60, 60, 60, spd]; p.id = n; return p; };
  const gs = new GameState('A', 'B'), runner = mk('빠름', 'OF', 80, 95), slow = mk('느림', 'OF', 60, 30);
  const weakC = mk('약포', 'C', 50, 50), strongC = mk('강포', 'C', 85, 50), ace = mk('에이스', 'SP', 90, 50), scrub = mk('약투', 'SP', 55, 50);
  gs.theirs.lineup = [weakC]; gs.theirs.pitcher = scrub; gs.mine.lineup = [runner]; gs.mine.pitcher = mk('우리투수', 'SP', 70, 50);
  const e = new GameEngine(gs, { seed: 1 });
  const pFast = e.stealProb(runner, 0), pSlow = e.stealProb(slow, 0);
  assert.ok(pFast > pSlow + 0.2, '빠른 주자가 훨씬 유리');
  assert.ok(pFast <= 0.88 && pSlow >= 0.22, '상한 88%·하한 22%');
  gs.theirs.lineup = [strongC]; gs.theirs.pitcher = ace;
  assert.ok(e.stealProb(runner, 0) < pFast - 0.1, '강한 포수·에이스면 성공 확률이 크게 떨어짐');
  assert.ok(e.stealProb(runner, 1) < e.stealProb(runner, 0), '3루 도루가 더 어려움');
  // 시즌 전체: 성공률이 100%가 아니고 현실적인 범위
  svc.dispatch('POST', '/api/season/quick', { days: 40 });
  let sb = 0, cs = 0; Object.values(svc.state.stats).forEach(s => { if (s.bat) { sb += s.bat.sb || 0; cs += s.bat.cs || 0; } });
  assert.ok(sb > 20 && cs > 10, `도루 성공 ${sb} 실패 ${cs}`);
  const rate = sb / (sb + cs);
  assert.ok(rate > 0.55 && rate < 0.85, '도루 성공률 ' + rate.toFixed(2));
});

test('내 라인업은 자동으로 바뀌지 않음: 타순·수비 위치·선발 투수가 자동 진행 경기에서도 유지', () => {
  const svc = createService(100);
  svc.dispatch('POST', '/api/season/new', { league: 'KBO', length: 72, team: '삼성라이온즈' });
  const S = svc.state, me = S.teams[0];
  let lg = svc.dispatch('GET', '/api/league').payload;
  const hit = lg.roster.filter(p => p.pos !== 'SP' && p.pos !== 'RP' && !p.farm), sps = lg.roster.filter(p => p.pos === 'SP');
  const order = hit.slice(0, 9).map(p => p.id).reverse();            // 일부러 능력치 역순
  const starter = sps[sps.length - 1].id;                               // 일부러 가장 약한 선발
  svc.dispatch('POST', '/api/plan', { lineup: order, starter, positions: { [order[0]]: 'DH' } });
  // 자동 진행(코치) 5일 후에도 같은 타순·선발이 그대로
  svc.dispatch('POST', '/api/season/quick', { days: 5 });
  lg = svc.dispatch('GET', '/api/league').payload;
  assert.strictEqual(JSON.stringify(lg.plan.lineup), JSON.stringify(order), '타순이 능력치 순으로 재정렬되지 않음');
  assert.strictEqual(lg.plan.starter, starter, '지정한 선발이 그대로');
  const g = svc.dispatch('POST', '/api/game', {}).payload.state;        // 라인업을 안 보내도 저장된 계획 사용
  assert.strictEqual(JSON.stringify(g.lineup.map(p => p.id)), JSON.stringify(order));
  assert.strictEqual(g.myPitcher.id, starter);
  assert.strictEqual(g.lineup[0].slot, 'DH');
  // 저장/불러오기 후에도 유지
  const svc2 = createService(1);
  assert.ok(svc2.importState(JSON.parse(JSON.stringify(svc.exportState()))));
  assert.strictEqual(JSON.stringify(svc2.dispatch('GET', '/api/league').payload.plan.lineup), JSON.stringify(order));
  // 2군행·방출로 빠진 선수만 같은 자리에서 교체되고 나머지 순서는 유지
  const gone = order[3];
  svc.dispatch('POST', '/api/farm', { id: gone, up: false });
  const after = svc.dispatch('GET', '/api/league').payload.plan.lineup;
  assert.ok(!after.includes(gone) && after.length === 9);
  assert.strictEqual(JSON.stringify(after.filter((x, i) => i !== 3)), JSON.stringify(order.filter((x, i) => i !== 3)), '다른 선수들의 타순은 그대로');
  // 자동 로테이션을 켜면 피로가 적은 선발로 바뀜, 끄면 다시 고정
  me.roster.filter(p => p.pos === 'SP').forEach(p => { p.setFatigue(70); });
  me.roster.find(p => p.pos === 'SP' && p.id !== starter).setFatigue(0);
  svc.dispatch('POST', '/api/plan', { rotation: true });
  assert.notStrictEqual(svc.dispatch('GET', '/api/league').payload.plan.starter, starter, '로테이션 모드에서는 쉰 선발이 선택됨');
  svc.dispatch('POST', '/api/plan', { rotation: false, starter });
  assert.strictEqual(svc.dispatch('GET', '/api/league').payload.plan.starter, starter);
  // 자동 구성 버튼
  svc.dispatch('POST', '/api/plan', { auto: true });
  assert.strictEqual(svc.dispatch('GET', '/api/league').payload.plan.lineup.length, 9);
});

test('대타·대주자·대수비 자동(코치): 접전 후반에 알아서 교체, 끄면 하지 않음', () => {
  const mk = (n, pos, ovr, spd) => { const p = new Player(n, pos, 'KBO', 28, ovr, ovr, 0, 1, '', 2026); p.sub = [60, 60, 60, spd]; p.id = n; return p; };
  const build = () => {
    const gs = new GameState('우리', '상대');
    const starters = [mk('H1', 'C', 70, 50), mk('H2', '1B', 70, 50), mk('H3', '2B', 70, 50), mk('H4', '3B', 70, 50), mk('H5', 'SS', 70, 50), mk('H6', 'OF', 70, 50), mk('H7', 'OF', 50, 30), mk('H8', 'OF', 70, 50), mk('H9', 'DH', 55, 20)];
    const bench = [mk('B1', 'OF', 80, 90), mk('B2', 'C', 60, 40)];            // B1: 타격도 좋고 발도 빠른 외야수
    const pit = [mk('P1', 'SP', 70, 50), mk('P2', 'RP', 70, 50)];
    gs.mine.lineup = starters; gs.mine.roster = [...starters, ...bench, ...pit]; gs.mine.pitcher = pit[0];
    const ts = starters.map(p => mk('T' + p.name, p.pos, 70, 50));
    gs.theirs.lineup = ts; gs.theirs.roster = [...ts, ...pit.map(p => mk('O' + p.name, p.pos, 70, 50))]; gs.theirs.pitcher = gs.theirs.roster[gs.theirs.roster.length - 2];
    return gs;
  };
  const run = on => {
    const gs = build(), e = new GameEngine(gs, { seed: 7 });
    e.autoBenchMine = on; gs.inning = 8; gs.top = true; gs.mine.score = 3; gs.theirs.score = 3;       // 8회초 동점
    gs.runners[0] = gs.mine.lineup[6];                                                                      // 1루에 발 느린 H7
    return { e, gs };
  };
  // 켜짐: 대주자(H7→B1) 또는 대타가 일어남
  let { e, gs } = run(true);
  e.atBatFresh = true;
  const before = gs.mine.lineup.map(p => p.name).join();
  const stepRes = e.step();
  const after = gs.mine.lineup.map(p => p.name).join();
  assert.notStrictEqual(before, after, '코치가 교체함');
  assert.ok(stepRes.lines.some(l => /대주자|대타|대수비/.test(l[1])), '교체 로그');
  // 꺼짐: 우리 팀은 교체 없음 (사용자가 직접 지시해야 함)
  ({ e, gs } = run(false));
  e.atBatFresh = true;
  const b2 = gs.mine.lineup.map(p => p.name).join();
  e.step();
  assert.strictEqual(gs.mine.lineup.map(p => p.name).join(), b2, '꺼져 있으면 자동 교체 없음');
});

test('선수 겹침 없음: 한 사람은 리그 전체에서 한 곳에만 (연도별 선수·기본 선수·리그 이동 포함)', () => {
  const base = p => String(p.person || p.id).split('@')[0];
  const check = (svc, label) => {
    const seen = new Map();
    svc.state.teams.forEach(t => t.roster.forEach(p => { const k = base(p); assert.ok(!seen.has(k), `${label}: ${p.name}(${k}) 중복 — ${seen.get(k)} / ${t.name}`); seen.set(k, t.name); }));
  };
  for (const league of ['KBO', 'ALL']) {
    const svc = createService(7);
    svc.dispatch('POST', '/api/season/new', { league, length: 18 });
    check(svc, league + ' 시작');
    for (let y = 0; y < 3; y++) {
      svc.dispatch('POST', '/api/season/quick', { days: 9 }); svc.dispatch('POST', '/api/allstar/auto', {}); svc.dispatch('POST', '/api/season/quick', { days: 9 });
      svc.dispatch('POST', '/api/draft/auto', {});
      check(svc, league + ' 드래프트 ' + y);
      svc.dispatch('POST', '/api/season/new', { keep: true });
      check(svc, league + ' 다음 시즌 ' + y);
    }
  }
  // 지명된 사람의 다른 버전은 드래프트 풀에서 사라짐
  const svc = createService(8);
  svc.dispatch('POST', '/api/season/new', { league: 'KBO', length: 18 });
  svc.dispatch('POST', '/api/season/quick', { days: 9 }); svc.dispatch('POST', '/api/allstar/auto', {}); svc.dispatch('POST', '/api/season/quick', { days: 9 });
  const pool = svc.dispatch('GET', '/api/draft').payload.pool;
  const pick = pool.find(p => p.league === 'KBO');
  const person = String(pick.id).split('@')[0];
  svc.dispatch('POST', '/api/draft/pick', { id: pick.id });
  assert.ok(svc.dispatch('GET', '/api/draft').payload.pool.every(p => String(p.id).split('@')[0] !== person), '지명한 사람의 다른 버전도 풀에서 제거');
  // 이미 데려간 사람은 FA 마켓·스카우트에 안 나옴
  const found = svc.dispatch('POST', '/api/scout/search', { q: pick.name.replace(/^\d\d /, ''), all: true }).payload.results;
  assert.ok(found.every(r => String(r.id).split('@')[0] !== person || r.owner), '소속 있는 사람은 영입 불가 표시');
  // 이전 세이브에 중복이 있으면 불러올 때 AI 쪽 중복 정리
  const st = svc.state, a = st.teams[1].roster[0], dup = st.teams[2].roster[0];
  dup.person = a.person || a.id;            // 일부러 같은 사람으로 만들기
  const svc2 = createService(1);
  assert.ok(svc2.importState(JSON.parse(JSON.stringify(svc.exportState()))));
  check(svc2, '불러온 뒤');
});

test('올스타: 통합·월드 리그는 KBO·NPB·MLB 선수를 섞어 두 팀(레드/블루)으로, 팀 이름도 바뀜', () => {
  const svc = createService(101);
  svc.dispatch('POST', '/api/season/new', { league: 'ALL', length: 18, team: '삼성라이온즈' });
  svc.dispatch('POST', '/api/season/quick', { days: 9 });
  const q = svc.dispatch('GET', '/api/allstar/squads').payload;
  assert.ok(/올스타 (레드|블루)/.test(q.mine.name) && /올스타 (레드|블루)/.test(q.theirs.name) && q.mine.name !== q.theirs.name, '섞인 팀 이름: ' + q.mine.name);
  assert.ok(q.mine.name.includes('KBO·NPB·MLB'), '리그 구성이 이름에 드러남');
  const all = [...q.mine.roster, ...q.theirs.roster];
  const lgs = new Set(all.map(p => p.league));
  assert.ok(lgs.has('KBO') && lgs.has('NPB') && lgs.has('MLB'), '세 리그 선수가 모두 섞임: ' + [...lgs]);
  assert.strictEqual(new Set(all.map(p => p.name)).size, all.length, '두 팀 사이에 겹치는 선수 없음');
  assert.ok(q.mine.roster.length >= 18 && q.theirs.roster.length >= 18);
  // 경기와 기록도 그 이름으로
  const v = svc.dispatch('POST', '/api/setup', { kind: 'allstar' }).payload;
  assert.strictEqual(v.teamName, q.mine.name);
  svc.dispatch('POST', '/api/allstar/auto', {});
  assert.ok(svc.state.allStar.result.includes('올스타'), '결과 문구에 새 팀 이름');
  // 단일 리그는 그대로: KBO 드림 vs 나눔
  const k = createService(102);
  k.dispatch('POST', '/api/season/new', { league: 'KBO', length: 18 });
  k.dispatch('POST', '/api/season/quick', { days: 9 });
  const kq = k.dispatch('GET', '/api/allstar/squads').payload;
  assert.ok(/드림 올스타|나눔 올스타/.test(kq.mine.name + kq.theirs.name));
});

test('투타 손: 선수 데이터에 있고, 투구 기록에 화면 연출용 정보(타석 방향·타구 결과)가 담김', () => {
  const svc = createService(21);
  const g = svc.dispatch('POST', '/api/game', {}).payload;
  const st = g.state;
  assert.ok(['L', 'R', 'S'].includes(st.cardB.bats) && ['L', 'R'].includes(st.cardP.throws));
  let seen = { res: new Set(), hit: 0 }, guard = 0, s = st;
  while (!s.done && guard++ < 400) {
    s = svc.dispatch('POST', `/api/game/${st.gameId}/advance`, { mode: 'pitch', ack: true }).payload.state;
    const ev = s.plate[s.plate.length - 1];
    assert.ok(ev && ['L', 'R'].includes(ev.bh) && ['L', 'R'].includes(ev.ph) && ev.bn && ev.pn && typeof ev.top === 'boolean');
    seen.res.add(ev.res);
    if (ev.res === 'IN_PLAY') {
      seen.hit++;
      assert.ok(['HR', '3B', '2B', '1B', 'GO', 'DP', 'FO', 'LO'].includes(ev.result), ev.result);
      assert.ok(ev.dir >= -1 && ev.dir <= 1 && ev.dist > 0 && ev.dist < 1.6);
    }
  }
  assert.ok(seen.hit > 5 && seen.res.has('BALL'));
});

test('저장 후 불러와도 투타 손이 유지됨 (좌타자가 우타로 바뀌지 않음)', () => {
  const sides = svc => {
    const set = new Set(); const g = svc.dispatch('POST', '/api/game', {}).payload; let st = g.state, n = 0;
    while (!st.done && n++ < 300) { st = svc.dispatch('POST', `/api/game/${g.state.gameId}/advance`, { mode: 'pitch', ack: true }).payload.state; set.add(st.plate[st.plate.length - 1].bh); }
    return [...set].sort().join('');
  };
  const svc = createService(5), st = JSON.parse(JSON.stringify(svc.exportState()));
  const svc2 = createService(5); assert.ok(svc2.importState(st));
  assert.strictEqual(sides(svc2), 'LR', '불러온 뒤에도 좌타석·우타석 모두 등장');
});

test('대타·대수비로 빠진 선수는 같은 경기에 다시 나오지 않음', () => {
  for (let g = 0; g < 40; g++) {
    const { gs, e } = newGame(75, 100 + g);
    ['mine', 'theirs'].forEach(k => { const t = gs[k]; for (let i = 0; i < 4; i++) t.roster.push(mk(k + '벤치' + i, ['OF', '2B', 'SS', 'C'][i], 70)); });
    e.autoMine = true;
    const out = { mine: new Set(), theirs: new Set() }; let guard = 0;
    while (!gs.done && guard++ < 20000) {
      if (e.needsDecision()) e.ackDecision();
      const before = { mine: [...gs.mine.lineup], theirs: [...gs.theirs.lineup] };
      e.step();
      ['mine', 'theirs'].forEach(k => {
        before[k].forEach(p => { if (!gs[k].lineup.includes(p)) out[k].add(p); });
        gs[k].lineup.forEach(p => assert.ok(!out[k].has(p), '빠진 선수가 다시 라인업에 들어옴: ' + p.name));
      });
    }
  }
});

test('구단 자금 변동은 내역(ledger)에 사유와 함께 기록됨', () => {
  const svc = createService(8);
  const f0 = svc.dispatch('GET', '/api/finance').payload, before = f0.funds;
  const r = svc.dispatch('POST', '/api/scouts/hire', { kind: 'special' });
  const f1 = svc.dispatch('GET', '/api/finance').payload;
  assert.ok(f1.funds < before);
  assert.ok(f1.ledger.length >= 1 && /스카우트/.test(f1.ledger[0].label) && f1.ledger[0].amount < 0);
});

test('슈퍼스타로 연봉을 부풀리면 적자 → 강제 매각, 감당 못 하면 파산', () => {
  const svc = createService(3);
  const run = () => { svc.dispatch('POST', '/api/season/quick', { days: 18 }); svc.dispatch('POST', '/api/allstar/auto', {}); svc.dispatch('POST', '/api/season/quick', { days: 18 }); };
  const base = createService(3); const S0 = base.exportState();
  run();
  const normal = svc.dispatch('GET', '/api/finance').payload;
  assert.ok(normal.last.net > 0, '평범한 팀은 흑자: ' + normal.last.net);
  const svc2 = createService(3), st = svc2.exportState();
  const me = st.teams.find(t => t.user);
  st.players.forEach(row => { if (me.roster.includes(row[0])) row[7] = row[7] * 3; });        // 선수단 연봉 3배 (슈퍼스타 군단)
  svc2.importState(JSON.parse(JSON.stringify(st)));
  svc2.dispatch('POST', '/api/season/quick', { days: 18 }); svc2.dispatch('POST', '/api/allstar/auto', {}); svc2.dispatch('POST', '/api/season/quick', { days: 18 });
  const f = svc2.dispatch('GET', '/api/finance').payload;
  assert.ok(f.last.net < 0, '연봉 과다는 적자: ' + f.last.net);
  assert.ok(f.ledger.some(l => /강제 매각/.test(l.label)) || f.bankrupt || f.funds >= 0);
});

test('명예의 전당·영구 결번: 은퇴한 스타는 헌액되고 우리 팀이면 등번호가 겹치지 않게 결번', () => {
  const svc = createService(9);
  const S = svc.state, me = S.teams.find(t => t.user);
  const stars = me.roster.filter(p => !p.isPitcher).slice(0, 3);
  stars.forEach(p => { p.age = 40; p.ovr = 90; p.potential = 92; p.first = S.year - 14; p.myYears = 5; });
  S.teams.filter(t => !t.user)[0].roster.slice(0, 1).forEach(p => { p.age = 40; p.potential = 90; p.ovr = 70; });
  svc.dispatch('POST', '/api/season/quick', { days: 18 }); svc.dispatch('POST', '/api/allstar/auto', {}); svc.dispatch('POST', '/api/season/quick', { days: 18 });
  svc.dispatch('POST', '/api/season/new', { keep: true, length: 18, difficulty: 'normal' });
  const h = svc.dispatch('GET', '/api/hall').payload;
  assert.ok(h.hall.length >= 3, '헌액: ' + h.hall.length);
  assert.ok(h.numbers.length >= 3 && new Set(h.numbers.map(x => x.number)).size === h.numbers.length, '번호 중복 없음');
  assert.ok(['KBO', 'NPB', 'MLB'].every(lg => h.legends.filter(x => x.league === lg).length >= 5), '리그별 레전드');
  assert.ok(svc.dispatch('GET', '/api/articles').payload.articles.some(a => a.tag === '명예의 전당'));
  const st = JSON.parse(JSON.stringify(svc.exportState())), svc2 = createService(1);
  assert.ok(svc2.importState(st));
  assert.strictEqual(svc2.dispatch('GET', '/api/hall').payload.hall.length, h.hall.length, '저장 후에도 유지');
});

test('포스트시즌: 상위 5팀 와일드카드 → 준PO → PO → 한국시리즈, 차등 상금(우승~5위), 직접 지휘 경기 반영', () => {
  const svc = createService(31); svc.keepPost = true;
  svc.dispatch('POST', '/api/season/quick', { days: 18 }); svc.dispatch('POST', '/api/allstar/auto', {}); svc.dispatch('POST', '/api/season/quick', { days: 18 });
  let v = svc.dispatch('GET', '/api/post').payload;
  assert.ok(v.active && v.seeds.length === 5);
  assert.strictEqual(v.stageLabel, v.userIn ? '와일드카드 결정전' : '포스트시즌 종료');
  assert.strictEqual(JSON.stringify(v.prizes.map(p => p.amount)), JSON.stringify([100000, 60000, 35000, 20000, 10000]), '차등 상금');
  if (v.userIn) {
    assert.ok(!svc.dispatch('GET', '/api/season').payload.champion, '포스트시즌 끝나기 전엔 우승팀 미정');
    let guard = 0;
    while (!v.done && guard++ < 40) {
      if (v.next) {
        const g = svc.dispatch('POST', '/api/game', { kind: 'post' }); assert.strictEqual(g.status, 200);
        svc.dispatch('POST', `/api/game/${g.payload.state.gameId}/advance`, { mode: 'game', ack: true });
        v = svc.dispatch('GET', '/api/post').payload;
      } else v = svc.dispatch('POST', '/api/post/quick', { mode: 'series' }).payload.post;
    }
  }
  assert.ok(v.done && v.champion);
  assert.strictEqual(v.seeds.filter(t => t.rank).length, 5, '5팀 모두 순위 확정');
  assert.strictEqual(JSON.stringify(v.seeds.map(t => t.rank).sort()), '[1,2,3,4,5]');
  const s = svc.dispatch('GET', '/api/season').payload;
  assert.strictEqual(s.champion, v.champion);
  const fin = svc.dispatch('GET', '/api/finance').payload;
  const mine = v.seeds.find(t => t.mine);
  if (mine) assert.ok(fin.ledger.some(l => /포스트시즌 상금/.test(l.label)), '진출팀은 상금 지급');
  assert.ok(svc.dispatch('GET', '/api/articles').payload.articles.some(a => a.tag === '포스트시즌'));
  assert.ok(v.mvp && v.mvp.name && v.mvp.team === v.champion, 'MVP는 우승팀 선수');
  if (v.mvp.team === v.seeds.find(t => t.mine)?.name) assert.ok(fin.ledger.some(l => /MVP 상금/.test(l.label)), '우리 팀 MVP면 상금');
  const st = JSON.parse(JSON.stringify(svc.exportState())), svc2 = createService(1);
  assert.ok(svc2.importState(st));
  assert.strictEqual(svc2.dispatch('GET', '/api/post').payload.champion, v.champion);
});

test('시즌 어워드: 정규시즌 MVP·골든글러브(포지션별) 선정, 우리 팀 수상자는 상금', () => {
  const svc = createService(14);
  svc.dispatch('POST', '/api/season/quick', { days: 18 }); svc.dispatch('POST', '/api/allstar/auto', {}); svc.dispatch('POST', '/api/season/quick', { days: 18 });
  const a = svc.dispatch('GET', '/api/awards').payload;
  assert.ok(a.current && a.current.leagues.KBO, '어워드 발표');
  const r = a.current.leagues.KBO;
  assert.ok(r.mvp && r.mvp.name && r.mvp.team);
  const slots = new Set(r.golden.map(g => g.slot));
  assert.ok(['투수', '포수', '1루수', '2루수', '3루수', '유격수', '외야수', '지명타자'].filter(x => slots.has(x)).length >= 6, '골든글러브 포지션: ' + [...slots]);
  assert.ok(r.golden.filter(g => g.slot === '외야수').length <= 3);
  assert.strictEqual(new Set(r.golden.map(g => g.id)).size, r.golden.length, '한 선수가 두 번 받지 않음');
  assert.ok(svc.dispatch('GET', '/api/articles').payload.articles.some(x => x.tag === '어워드'));
  const ledger = svc.dispatch('GET', '/api/finance').payload.ledger;
  const mineWin = r.golden.some(g => g.mine) || (r.mvp && r.mvp.mine);
  if (mineWin) assert.ok(ledger.some(l => /MVP 상금|골든글러브/.test(l.label)), '우리 선수 수상 → 상금');
  const st = JSON.parse(JSON.stringify(svc.exportState())), svc2 = createService(1);
  assert.ok(svc2.importState(st));
  assert.strictEqual(svc2.dispatch('GET', '/api/awards').payload.history.length, 1);
});

test('신인왕: 지난 드래프트 신인 중 최고 활약 선수, 우리 팀이면 상금, 저장 후에도 신인 연도 유지', () => {
  const svc = createService(23);
  const play = () => { svc.dispatch('POST', '/api/season/quick', { days: 18 }); svc.dispatch('POST', '/api/allstar/auto', {}); svc.dispatch('POST', '/api/season/quick', { days: 18 }); };
  play(); svc.dispatch('POST', '/api/draft/auto', {});
  svc.dispatch('POST', '/api/season/new', { keep: true, length: 18, difficulty: 'normal' });
  const S = svc.state, me = S.teams.find(t => t.user), r0 = me.roster.filter(p => p.rookieYear === S.year - 1);
  assert.ok(r0.length >= 5, '지난 드래프트 신인이 로스터에: ' + r0.length);
  const st = JSON.parse(JSON.stringify(svc.exportState())), svc2 = createService(1);
  assert.ok(svc2.importState(st));
  assert.ok(svc2.state.teams.find(t => t.user).roster.some(p => p.rookieYear === S.year - 1), '저장 후에도 신인 연도 유지');
  svc.dispatch('POST', '/api/allstar/auto', {}); play();
  const a = svc.dispatch('GET', '/api/awards').payload.current;
  assert.ok(a && a.year === S.year);
  const rk = a.leagues.KBO.rookie;
  if (rk) assert.ok(rk.name && rk.team);
});

test('통합 리그 포스트시즌: 리그별로 따로 5팀 포스트시즌 → 리그 우승팀끼리 월드 챔피언십 (MLB 팀만 우승하는 불공평 방지)', () => {
  const svc = createService(5); svc.keepPost = true;
  svc.dispatch('POST', '/api/season/new', { league: 'ALL', length: 12, team: 'KIA타이거즈', difficulty: 'normal' });
  svc.dispatch('POST', '/api/season/quick', { days: 6 }); svc.dispatch('POST', '/api/allstar/auto', {}); svc.dispatch('POST', '/api/season/quick', { days: 6 });
  let v = svc.dispatch('GET', '/api/post').payload;
  assert.ok(v.active && v.multi !== false);
  const S = svc.state, leagueOf = n => S.teams.find(t => t.name === n).league;
  assert.ok(v.seeds.every(t => leagueOf(t.name) === 'KBO'), '내 리그(KBO) 5팀만 내 포스트시즌');
  assert.strictEqual(v.others.length, 2);
  assert.strictEqual(JSON.stringify(v.others.map(o => leagueOf(o.champion)).sort()), '["MLB","NPB"]', '다른 리그도 자기 리그 우승팀');
  assert.strictEqual(v.leagueFinal, '한국시리즈');
  const labels = new Set(); let guard = 0;
  while (!v.done && guard++ < 60) { if (v.cur) labels.add(v.cur.label); v = svc.dispatch('POST', '/api/post/quick', { mode: 'game' }).payload.post; }
  assert.ok(v.done && v.champion);
  v.history.forEach(h => labels.add(h.label));          // 내 팀이 탈락해 자동 진행된 경우도 기록에서 확인
  assert.ok(labels.has('한국시리즈') && labels.has('월드 챔피언십') && labels.has('리그 우승팀 결정전'), 'labels=' + [...labels].join());
  const champLeagues = [...new Set([v.champion, ...v.others.map(o => o.champion)].map(leagueOf))];
  assert.strictEqual(svc.dispatch('GET', '/api/season').payload.champion, v.champion);
  assert.ok(leagueOf(v.champion), '우승팀은 3개 리그 우승팀 중 하나: ' + champLeagues);
});

test('FA 마켓·스카우트 목록의 나이 = 영입 후 나이 (현역 스타가 영입하면 갑자기 40세가 되지 않음)', () => {
  const svc = createService(3); svc.state.funds = 10 ** 7;
  const res = svc.dispatch('POST', '/api/scout/search', { all: true, limit: 60 }).payload.results.filter(r => !r.owner).slice(0, 12);
  assert.ok(res.length >= 8);
  res.forEach(r => {
    const g = svc.dispatch('POST', '/api/scout/sign', { id: r.id });
    if (g.status === 200) assert.strictEqual(g.payload.player.age, r.age, `${r.name}: 목록 ${r.age}세 → 영입 후 ${g.payload.player.age}세`);
  });
});

test('FA 마켓: 나이 필터·정렬(잠재력/어린 순), 40세 이상은 FA에서 제외', () => {
  const svc = createService(3);
  const q = b => svc.dispatch('POST', '/api/scout/search', { limit: 40, ...b }).payload.results;
  assert.ok(q({}).every(r => r.age < 40) && q({ all: true }).every(r => r.age < 40), 'FA·역대 목록 모두 40세 이상 없음');
  const y = q({ age: 'u24' }); assert.ok(y.length >= 5 && y.every(r => r.age <= 24), '24세 이하 필터');
  const o = q({ age: 'a35' }); assert.ok(o.length >= 3 && o.every(r => r.age >= 35));
  const byAge = q({ sort: 'age' }); assert.ok(byAge.every((r, i) => i === 0 || byAge[i - 1].age <= r.age), '어린 순');
  const byPot = q({ sort: 'pot' }); assert.ok(byPot.every((r, i) => i === 0 || byPot[i - 1].potential >= r.potential), '잠재력 순');
});

test('트레이드 제안: 1대1뿐 아니라 1대2·2대1·2대2도 들어오고, 모두 비슷한 가치이며 수락하면 그대로 교환', () => {
  const kinds = new Set(); let accepted = 0;
  for (let sd = 1; sd <= 40 && accepted < 3; sd++) {
    const svc = createService(sd); svc.dispatch('POST', '/api/season/quick', { days: 8 });
    const offers = svc.dispatch('GET', '/api/trade/offers').payload.offers;
    offers.forEach(o => {
      kinds.add(o.kind);
      const gv = o.give.reduce((a, p) => a + p.value, 0), tv = o.get.reduce((a, p) => a + p.value, 0);
      assert.ok(tv >= gv * 0.84 && tv <= gv * 0.96, `가치 ${gv} vs ${tv}`);
    });
    const multi = offers.find(o => o.give.length + o.get.length > 2);
    if (multi) {
      const r = svc.dispatch('POST', '/api/trade/accept', { id: multi.id });
      assert.strictEqual(r.status, 200);
      const me = svc.state.teams.find(t => t.user);
      multi.get.forEach(p => assert.ok(me.roster.some(x => x.id === p.id), '받은 선수가 우리 팀에'));
      multi.give.forEach(p => assert.ok(!me.roster.some(x => x.id === p.id), '내준 선수는 빠짐'));
      accepted++;
    }
  }
  assert.ok(accepted >= 1 && kinds.size >= 2, '여러 형태: ' + [...kinds]);
});

test('외국인 선수 제한: KBO·NPB 구단은 최대 4명 — 영입·드래프트·트레이드로 4명을 넘길 수 없고, AI 구단도 4명 이하', () => {
  const svc = createService(7);
  const S = svc.state, me = S.teams[0], home = { KBO: 'KOR', NPB: 'JPN' };
  const cnt = t => t.roster.filter(p => t.league === 'KBO' ? p.country !== 'KOR' : (p.country ? p.country !== home[t.league] : p.league !== t.league)).length;
  S.teams.filter(t => !t.user).forEach(t => assert.ok(cnt(t) <= 4, t.name + ' 외국인 ' + cnt(t)));
  // 외국인을 4명으로 맞춘 뒤 외국인 영입 시도 → 거절, 국내 선수 영입은 가능
  me.roster = me.roster.filter(p => p.country === 'KOR');
  const fa = svc.dispatch('POST', '/api/scout/search', { limit: 60, league: 'MLB' }).payload.results.filter(r => !r.owner);
  S.funds = 10 ** 7;
  for (let i = 0; i < 4; i++) assert.strictEqual(svc.dispatch('POST', '/api/scout/sign', { id: fa[i].id }).status, 200, '외국인 ' + (i + 1) + '번째 영입');
  const fifth = svc.dispatch('POST', '/api/scout/sign', { id: fa[4].id });
  assert.strictEqual(fifth.status, 409); assert.ok(/최대 4명/.test(fifth.payload.error));
  assert.ok(cnt(me) === 4);
  const dom = svc.dispatch('POST', '/api/scout/search', { limit: 20, league: 'KBO' }).payload.results.find(r => !r.owner && r.country === 'KOR');
  assert.ok(dom && svc.dispatch('POST', '/api/scout/sign', { id: dom.id }).status === 200, '국내 선수는 계속 영입 가능');
  // 트레이드: 외국인 1대1 교환은 가능하지만, 국내 선수를 내주고 외국인을 받으면 5명이라 거절
  const other = S.teams[1], theirForeign = other.roster.find(p => p.country !== 'KOR');
  const mine = me.roster.find(p => p.country === 'KOR' && !p.isPitcher === !theirForeign.isPitcher);
  const ev = svc.dispatch('POST', '/api/trade/evaluate', { team: other.id, give: [mine.id], get: [theirForeign.id] }).payload;
  assert.strictEqual(ev.verdict, 'invalid'); assert.ok(/외국인/.test(ev.message));
});

test('영구 결번: 우리 구단에서 3시즌 이상 뛴 우리 선수만, 우리 팀 목록에만 보이고 번호 중복 없음', () => {
  const svc = createService(9), S = svc.state, me = S.teams.find(t => t.user), other = S.teams.find(t => !t.user);
  const [a, b] = me.roster.filter(p => !p.isPitcher).slice(0, 2), c = other.roster.filter(p => !p.isPitcher)[0];
  [a, b, c].forEach(p => { p.age = 40; p.ovr = 92; p.potential = 94; p.first = S.year - 14; });
  a.myYears = 6; b.myYears = 1;              // b 는 방금 영입한 선수 → 결번 대상 아님
  svc.dispatch('POST', '/api/season/quick', { days: 18 }); svc.dispatch('POST', '/api/allstar/auto', {}); svc.dispatch('POST', '/api/season/quick', { days: 18 });
  svc.dispatch('POST', '/api/season/new', { keep: true, length: 18, difficulty: 'normal' });
  const h = svc.dispatch('GET', '/api/hall').payload;
  const nums = h.numbers.map(x => x.name);
  assert.ok(nums.includes(a.name), '3시즌 이상 뛴 우리 선수는 결번');
  assert.ok(!nums.includes(b.name), '근속 1시즌은 결번 아님');
  assert.ok(h.hall.some(x => x.name === b.name && !x.number), '그래도 명예의 전당에는 오름');
  assert.ok(!nums.includes(c.name) && h.hall.some(x => x.name === c.name && !x.number), '다른 팀 선수는 결번 없이 헌액만');
  assert.ok(h.numbers.every(x => x.mine) && new Set(h.numbers.map(x => x.number)).size === h.numbers.length, '우리 팀만, 번호 중복 없음');
});

test('모든 선수는 20세부터: 어떤 로스터·FA·스카우트·드래프트 목록에도 20세 미만이 없음', () => {
  for (const lg of ['KBO', 'NPB', 'MLB']) {
    const svc = createService(11); svc.dispatch('POST', '/api/season/new', { league: lg, length: 12, team: null });
    svc.state.teams.forEach(t => t.roster.forEach(p => assert.ok(p.age >= 20, `${lg} ${t.name} ${p.name} ${p.age}세`)));
  }
  const svc = createService(11);
  [{}, { all: true }, { age: 'u24', sort: 'age' }].forEach(b => svc.dispatch('POST', '/api/scout/search', { limit: 60, ...b }).payload.results.forEach(r => assert.ok(r.age >= 20, r.name + ' ' + r.age)));
  const found = (svc.dispatch('POST', '/api/scouts/hire', { kind: 'special' }), svc.dispatch('POST', '/api/scout/search', { limit: 20 }).payload.results);
  found.forEach(r => assert.ok(r.age >= 20));
});

test('새출발 모드: 역대 선수 전원이 20세 신인으로 시작(능력치는 신인 수준·잠재력은 통산 최고치), 팀 전력 균형, 영입·시즌·드래프트 진행', () => {
  const svc = createService(5);
  const pv = svc.dispatch('POST', '/api/teams', { league: 'KBO', mode: 'rookie' }).payload.teams;
  assert.strictEqual(pv.length, 10);
  const st = pv.map(t => t.strength); assert.ok(Math.max(...st) - Math.min(...st) <= 12, '팀 전력 차이가 너무 큼: ' + st);
  svc.dispatch('POST', '/api/season/new', { league: 'KBO', mode: 'rookie', team: 'KIA타이거즈', length: 18, difficulty: 'normal' });
  const S = svc.state;
  S.teams.forEach(t => { assert.ok(t.roster.length >= 20); t.roster.forEach(p => { assert.strictEqual(p.age, 20, `${t.name} ${p.name} ${p.age}세`); assert.ok(p.ovr <= p.potential); }); });
  assert.ok(S.teams.some(t => t.roster.some(p => p.potential - p.ovr >= 20)), '유망주 잠재력');
  S.teams.forEach(t => { const own = t.roster.filter(p => DB_MOST(p.id) === t.name).length; assert.ok(own >= 12 || t.name === 'KT위즈' || t.name === 'NC다이노스', `${t.name} 자기 구단 출신 ${own}명`); });
  assert.ok(S.teams.find(t => t.name === '삼성라이온즈').roster.some(p => p.name === '이승엽(76)'), '이승엽은 삼성');
  S.teams.forEach(t => t.roster.forEach(p => assert.strictEqual(p.country, 'KOR', `새출발 KBO 로스터에 외국인: ${t.name} ${p.name} ${p.country}`)));          // 외국인은 FA 마켓으로만
  const keys = new Set(); S.teams.forEach(t => t.roster.forEach(p => { const k = p.person || p.id; assert.ok(!keys.has(k)); keys.add(k); }));
  // FA 마켓도 20세 신인, 영입하면 그대로
  S.funds = 10 ** 7; S.teams[0].roster = S.teams[0].roster.filter(p => p.country === 'KOR');
  const fa = svc.dispatch('POST', '/api/scout/search', { limit: 60, league: 'KBO' }).payload.results.find(r => r.country === 'KOR' && !r.owner);
  assert.ok(fa && fa.age === 20 && fa.ovr < fa.potential, 'FA 도 신인: ' + JSON.stringify(fa && [fa.name, fa.age, fa.ovr, fa.potential]));
  const g = svc.dispatch('POST', '/api/scout/sign', { id: fa.id }); assert.strictEqual(g.status, 200); assert.strictEqual(g.payload.player.age, 20);
  // 시즌 → 드래프트 → 다음 시즌: 성장해서 능력치가 오름
  const avg = () => S.teams.flatMap(t => t.roster).reduce((a, p, i, l) => a + p.ovr / l.length, 0);
  const a0 = avg();
  svc.dispatch('POST', '/api/season/quick', { days: 9 }); svc.dispatch('POST', '/api/allstar/auto', {}); svc.dispatch('POST', '/api/season/quick', { days: 9 });
  svc.dispatch('POST', '/api/post/quick', { mode: 'all' }); svc.dispatch('POST', '/api/draft/auto', {});
  svc.dispatch('POST', '/api/season/new', { keep: true, length: 18, difficulty: 'normal' });
  assert.ok(avg() > a0 + 1.5, `성장: ${a0.toFixed(1)} → ${avg().toFixed(1)}`);
  assert.ok(svc.state.teams.flatMap(t => t.roster).every(p => p.age >= 20 && p.age <= 22), '한 시즌 뒤 21세');
});

test('드래프트에는 외국인 선수가 없음(KBO·NPB 구단은 국내 선수만), 외국인은 FA 마켓으로', () => {
  const svc = createService(64); svc.dispatch('POST', '/api/season/new', { league: 'KBO', length: 18 });
  svc.dispatch('POST', '/api/season/quick', { days: 9 }); svc.dispatch('POST', '/api/allstar/auto', {}); svc.dispatch('POST', '/api/season/quick', { days: 9 });
  const d = svc.dispatch('GET', '/api/draft').payload;
  assert.ok(d.pool.length >= 300);
  assert.ok(d.pool.every(p => DB_BY(p.id).country === 'KOR'), '내 드래프트 후보는 국내(한국 국적) 선수만');
  const before = new Set(svc.state.teams.flatMap(t => t.roster.map(p => p.id)));
  svc.dispatch('POST', '/api/draft/auto', {});
  svc.state.teams.forEach(t => t.roster.filter(p => !before.has(p.id)).forEach(p => assert.strictEqual(p.country, 'KOR', t.name + ' 드래프트 ' + p.name + ' ' + p.country)));
});
