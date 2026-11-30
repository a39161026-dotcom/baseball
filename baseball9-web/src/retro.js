// ── 레트로 도트 중계 화면 + 효과음 ──
// 160px 높이의 작은 캔버스에 도트로 그린 뒤 확대(픽셀 유지)합니다. 글자(배너·HUD)만 원래 해상도로 덧그립니다.
// 투구 결과(볼/스트라이크/헛스윙/파울/타구)는 엔진이 이미 정한 값(ev)을 꾸며서 보여 주기만 하므로 경기 결과에는 영향이 없습니다.
// 효과음은 WebAudio 로 즉석 합성합니다(파일 없음). 브라우저 정책상 첫 클릭 이후부터 소리가 납니다.
const rtEl = id => document.getElementById(id);
const RT = { view: () => 'retro', state: () => null, teamColor: () => '#456', rr: () => {}, H: 160, W: 0, off: null, og: null, anim: null, lastPT: null, gid: null, raf: 0, cheer: 0, lastFrame: 0, wallW: 0, wallY: null, stars: [] };

// ── 투영: 필드 좌표(홈 (0,0), 1루 (1,1), 2루 (0,2), 중견수 벽 ≈ 4.2) → 화면 도트 좌표 ──
const RT_Q = 2, RT_HOME_Y = 138, SM = 1.0, bxw = 14, bxo = 7 * SM;
function rtP(x, y, cx) { const sc = 1 / (1 + 0.18 * y); return { X: cx + x * 52 * sc, Y: RT_HOME_Y - 36 * y * sc, sc }; }
const rtWallDepth = x => { const a = Math.abs(x); return a < 3.18 ? 4.2 - 0.1 * x * x : Math.max(0.2, 3.18 - (a - 3.18) * 1.1); };
const RT_SPOTS = { P: [0, 0.95], C: [0, -0.55], '1B': [1.25, 1.05], '2B': [0.72, 1.75], SS: [-0.72, 1.75], '3B': [-1.25, 1.05], LF: [-2.2, 3.0], CF: [0, 3.3], RF: [2.2, 3.0] };
const RT_BASES = [[0, 0], [1, 1], [0, 2], [-1, 1]];     // 홈, 1루, 2루, 3루
const rtClamp = (v, a, b) => Math.max(a, Math.min(b, v));
const rtHash = (a, b = 0) => { let h = (a * 374761393 + b * 668265263) >>> 0; h = ((h ^ (h >>> 13)) * 1274126177) >>> 0; return (h ^ (h >>> 16)) >>> 0; };
const rtEase = t => t * t * (3 - 2 * t);

function rtPx(g, x, y, w, h, c) {
  g.fillStyle = c;
  g.fillRect(Math.round(x * 2) / 2, Math.round(y * 2) / 2, Math.max(0.5, Math.round(w * 2) / 2), Math.max(0.5, Math.round(h * 2) / 2));      // 반 칸 단위로 맞춤(고해상도)
}
function rtLine(g, x0, y0, x1, y1, th, c) {
  const n = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) * 2));
  for (let i = 0; i <= n; i++) rtPx(g, x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n, th, th, c);
}
const SKINS = ['#e8b98f', '#d9a37a', '#b9805a', '#f0c8a0'];
const rtSkin = name => SKINS[rtHash(String(name || '').length * 7 + (String(name || '').charCodeAt(0) || 1)) % SKINS.length];

// ── 사람(도트) ──
// x,y = 발 위치, k = 크기 배율. o: shirt, pants, skin, cap, helmet, crouch(0~1), run(위상 또는 undefined), lean, legLift(-1/1),
// arms: [{s:[sx,sy], h:[hx,hy]}] (도트 단위, y는 위가 음수), bat:{from:[x,y], to:[x,y]}, glove:[x,y], mask
function rtPerson(g, x, y, k, o) {
  const X = dx => x + dx * k, Y = dy => y + dy * k, ci = (cx0, cy0, r, c) => { g.fillStyle = c; g.beginPath(); g.arc(X(cx0), Y(cy0), r * k, 0, 7); g.fill(); };
  const rect = (dx, dy, w, h, c, r = 0.6) => { g.fillStyle = c; RT.rr(g, X(dx), Y(dy), w * k, h * k, r * k); g.fill(); };
  const cr = (o.crouch || 0) * 3, lean = o.lean || 0, sk = o.skin || SKINS[1], shirt = o.shirt || '#e8ecf5', pants = o.pants || '#e8ecf5';
  const sh = g.createRadialGradient(x, y, 0.5, x, y, 5.5 * k); sh.addColorStop(0, 'rgba(0,0,0,.38)'); sh.addColorStop(1, 'rgba(0,0,0,0)');
  g.save(); g.translate(0, y * 0.0); g.fillStyle = sh; g.beginPath(); g.ellipse(x, y + 0.3, 5.5 * k, 1.8 * k, 0, 0, 7); g.fill(); g.restore();   // 부드러운 그림자
  const legH = 6.5 - cr, sock = o.cap || '#c33';
  const leg = (dx, off, lift) => {
    const top = -legH + (lift || 0);
    rect(dx + off, top, 2.2, legH - (lift || 0) - 0.5, pants, 0.8);
    rect(dx + off, -2.4 - (lift || 0), 2.2, 1.6, sock, 0.3);                           // 스타킹(팀 색)
    rect(dx + off - 0.5, -0.9 - (lift || 0), 3.2, 1.2, '#1c1f2b', 0.6);                  // 신발
  };
  if (o.run !== undefined) {
    const sn = Math.sin(o.run), s2 = Math.sin(o.run + Math.PI);
    leg(-3, sn * 2.6, Math.max(0, -sn) * 2.2); leg(0.8, s2 * 2.6, Math.max(0, -s2) * 2.2);
  } else {
    const ll = o.legLift ? (o.legLift < 0 ? 2.5 : 0) : 0, rl = o.legLift ? (o.legLift > 0 ? 2.5 : 0) : 0;
    leg(-3, 0, ll); leg(0.8, 0, rl);
  }
  const ty = -legH - 7.2, tx = lean;
  rect(tx - 3.2, ty, 6.4, 7.6, shirt, 1.6);                                            // 몸통
  g.fillStyle = 'rgba(0,0,0,.16)'; RT.rr(g, X(tx + 1.2), Y(ty + 0.4), 2 * k, 6.8 * k, 0.8 * k); g.fill();     // 음영
  rect(tx - 0.5, ty + 0.4, 1, 5.4, 'rgba(255,255,255,.22)', 0.3);                      // 단추선
  rect(tx - 3.2, ty + 6, 6.4, 1.3, '#262a38', 0.4);                                    // 벨트
  const hy = ty - 2.5;
  rect(tx - 1, hy + 1.5, 2, 2.2, sk, 0.6);                                             // 목
  ci(tx, hy, 2.5, sk);                                                                  // 얼굴
  g.fillStyle = 'rgba(0,0,0,.1)'; g.beginPath(); g.arc(X(tx), Y(hy), 2.5 * k, -0.4, 1.6); g.lineTo(X(tx), Y(hy)); g.fill();
  ci(tx - 2.4, hy + 0.2, 0.7, sk); ci(tx + 2.4, hy + 0.2, 0.7, sk);                      // 귀
  if (o.mask) { rect(tx - 2.9, hy - 1.5, 5.8, 4.4, '#cfd5e2', 1.4); rect(tx - 2, hy, 4, 0.7, '#2b2f3d', 0.2); rect(tx - 2, hy + 1.3, 4, 0.7, '#2b2f3d', 0.2); }
  else { ci(tx - 1, hy + 0.2, 0.38, '#14161e'); ci(tx + 1, hy + 0.2, 0.38, '#14161e'); rect(tx - 0.8, hy + 1.3, 1.6, 0.4, 'rgba(120,50,40,.7)', 0.2); }   // 눈·입
  if (o.helmet) {
    g.fillStyle = o.cap; g.beginPath(); g.arc(X(tx), Y(hy - 0.4), 2.9 * k, Math.PI, 0); g.lineTo(X(tx + 2.9), Y(hy + 0.6)); g.lineTo(X(tx - 2.9), Y(hy + 0.6)); g.fill();
    rect(tx - 3.1, hy, 1.6, 2.4, o.cap, 0.7);                                          // 귀덮개
    g.fillStyle = 'rgba(255,255,255,.45)'; g.beginPath(); g.ellipse(X(tx - 0.9), Y(hy - 1.9), 1.1 * k, 0.5 * k, -0.4, 0, 7); g.fill();     // 헬멧 광택
  } else if (o.cap) {
    g.fillStyle = o.cap; g.beginPath(); g.arc(X(tx), Y(hy - 0.4), 2.8 * k, Math.PI, 0); g.fill();
    rect(tx - 3.4 + (o.face || 0), hy - 0.6, 6.8, 1, o.cap, 0.5);                       // 챙
    g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(X(tx - 3.4), Y(hy + 0.2), 6.8 * k, 0.4 * k);
  }
  g.lineCap = 'round';
  (o.arms || []).forEach(a => {
    const sx = X(a.s[0] + tx), sy = Y(a.s[1] + cr), hx = X(a.h[0]), hy2 = Y(a.h[1] + cr), mx = sx + (hx - sx) * 0.55, my = sy + (hy2 - sy) * 0.55;
    g.lineWidth = 2.1 * k; g.strokeStyle = a.c || shirt; g.beginPath(); g.moveTo(sx, sy); g.lineTo(mx, my); g.stroke();          // 소매
    g.lineWidth = 1.6 * k; g.strokeStyle = sk; g.beginPath(); g.moveTo(mx, my); g.lineTo(hx, hy2); g.stroke();                       // 팔뚝
    g.fillStyle = sk; g.beginPath(); g.arc(hx, hy2, 1 * k, 0, 7); g.fill();
  });
  if (o.glove) { rect(o.glove[0] - 2.4, o.glove[1] + cr - 2.4, 4.8, 4.6, '#6b3f1d', 1.6); rect(o.glove[0] - 1.6, o.glove[1] + cr - 1.6, 3.2, 3, '#8a5a2b', 1.2); }
  if (o.bat) {
    const fx = X(o.bat.from[0]), fy = Y(o.bat.from[1] + cr), tx2 = X(o.bat.to[0]), ty2 = Y(o.bat.to[1] + cr);
    g.strokeStyle = '#8f6a3a'; g.lineWidth = 1.2 * k; g.beginPath(); g.moveTo(fx, fy); g.lineTo(fx + (tx2 - fx) * 0.45, fy + (ty2 - fy) * 0.45); g.stroke();
    g.strokeStyle = '#e0bd86'; g.lineWidth = 2 * k; g.beginPath(); g.moveTo(fx + (tx2 - fx) * 0.4, fy + (ty2 - fy) * 0.4); g.lineTo(tx2, ty2); g.stroke();
  }
  g.lineCap = 'butt';
}

// ── 효과음 (WebAudio 합성) ──
const SFX = {
  ac: null, master: null, crowdGain: null, noise: null, on: true, started: false,
  load() { try { const v = localStorage.getItem('b9sound'); if (v === '0') this.on = false; } catch (e) { /* 저장소 차단 */ } },
  save() { try { localStorage.setItem('b9sound', this.on ? '1' : '0'); } catch (e) { /* 저장소 차단 */ } },
  unlock() {
    if (SFX.ac || !SFX.on) { if (SFX.ac && SFX.ac.state === 'suspended') SFX.ac.resume().catch(() => {}); return; }
    try {
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      const ac = SFX.ac = new AC();
      SFX.master = ac.createGain(); SFX.master.gain.value = 0.9; SFX.master.connect(ac.destination);
      const len = ac.sampleRate * 2, buf = ac.createBuffer(1, len, ac.sampleRate), d = buf.getChannelData(0);
      let b = 0; for (let i = 0; i < len; i++) { b = b * 0.96 + (Math.random() * 2 - 1) * 0.3; d[i] = b; }   // 거친 분홍 잡음
      SFX.noise = buf;
      const src = ac.createBufferSource(); src.buffer = buf; src.loop = true;
      const bp = ac.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 650; bp.Q.value = 0.35;
      const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2400;
      SFX.crowdGain = ac.createGain(); SFX.crowdGain.gain.value = 0;
      src.connect(bp); bp.connect(lp); lp.connect(SFX.crowdGain); SFX.crowdGain.connect(SFX.master); src.start();
      if (ac.state === 'suspended') ac.resume().catch(() => {});
    } catch (e) { SFX.ac = null; }
  },
  ok() { return this.on && this.ac && this.ac.state === 'running'; },
  burst(delay, dur, o = {}) {                                   // 잡음 한 번 (필터 + 음량 곡선)
    if (!this.ok()) return;
    const ac = this.ac, t = ac.currentTime + Math.max(0, delay) / 1000;
    const s = ac.createBufferSource(); s.buffer = this.noise; s.playbackRate.value = o.rate || 1;
    const f = ac.createBiquadFilter(); f.type = o.type || 'lowpass'; f.frequency.setValueAtTime(o.f0 || 1500, t);
    if (o.f1) f.frequency.exponentialRampToValueAtTime(o.f1, t + dur); f.Q.value = o.q || 0.7;
    const g = ac.createGain(); g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(o.vol || 0.3, t + (o.atk || 0.005));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(this.master); s.start(t, Math.random() * 1.5, dur + 0.05);
  },
  tone(delay, dur, f0, f1, o = {}) {                            // 톤 한 번 (레트로 사각파 등)
    if (!this.ok()) return;
    const ac = this.ac, t = ac.currentTime + Math.max(0, delay) / 1000;
    const os = ac.createOscillator(); os.type = o.type || 'square'; os.frequency.setValueAtTime(f0, t);
    if (f1) os.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = ac.createGain(); g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(o.vol || 0.08, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    let out = g;
    if (o.lp) { const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = o.lp; g.connect(lp); out = lp; }
    os.connect(g); out.connect(this.master); os.start(t); os.stop(t + dur + 0.05);
  },
  whoosh(d, big) { this.burst(d, big ? 0.22 : 0.3, { type: 'bandpass', f0: 500, f1: big ? 3200 : 1800, q: 1.1, vol: big ? 0.28 : 0.16, atk: 0.09 }); },
  pop(d) { this.burst(d, 0.09, { f0: 2200, vol: 0.55 }); this.tone(d, 0.1, 190, 70, { type: 'sine', vol: 0.5 }); },
  crack(d, soft) {
    if (soft) { this.burst(d, 0.08, { f0: 1200, vol: 0.4 }); this.tone(d, 0.08, 300, 120, { type: 'sine', vol: 0.3 }); return; }
    this.burst(d, 0.05, { type: 'highpass', f0: 1800, vol: 0.65 }); this.tone(d, 0.09, 1300, 380, { type: 'triangle', vol: 0.3 }); this.tone(d, 0.12, 200, 90, { type: 'sine', vol: 0.4 });
  },
  clap(d, n) { for (let i = 0; i < n; i++) this.burst(d + i * 135, 0.05, { type: 'highpass', f0: 2500, vol: 0.12 + Math.random() * 0.06 }); },
  roar(d, lvl) { this.burst(d, 0.5 + 1.4 * lvl, { type: 'bandpass', f0: 600, f1: 1500, q: 0.4, vol: 0.14 + 0.32 * lvl, atk: 0.35, rate: 0.9 }); },
  groan(d) { this.tone(d, 0.7, 250, 140, { type: 'sawtooth', vol: 0.05, lp: 700 }); this.burst(d, 0.9, { type: 'bandpass', f0: 500, f1: 280, q: 0.5, vol: 0.12, atk: 0.2 }); },
  fanfare(d) { [523, 659, 784, 1047, 784, 1047, 1319].forEach((f, i) => this.tone(d + i * 120, i === 6 ? 0.5 : 0.13, f, 0, { vol: 0.09 })); },
  tick(d) { this.burst(d, 0.03, { f0: 3000, vol: 0.12 }); },
  setCrowd(level) {
    if (!this.ac || !this.crowdGain) return;
    const vis = !document.hidden && rtEl('field') && rtEl('field').offsetParent !== null && this.on;
    const v = vis ? 0.07 + 0.05 * Math.sin(performance.now() / 1700) + 0.3 * level : 0;
    this.crowdGain.gain.setTargetAtTime(Math.max(0, v), this.ac.currentTime, 0.12);
  },
};
SFX.load();
['pointerdown', 'keydown', 'touchstart'].forEach(ev => document.addEventListener(ev, () => SFX.unlock(), { passive: true }));
setInterval(() => { RT.cheer = Math.max(0, RT.cheer - 0.035); SFX.setCrowd(RT.cheer); }, 100);

// ── 연출 시작 ──
function rtTs() {                                  // 자동 중계 속도에 맞춘 연출 배속(작을수록 빠름)
  const iv = Number((rtEl('speedSel') || {}).value) || 900;
  return iv >= 1600 ? 1 : iv >= 900 ? 0.8 + (iv - 900) / 700 * 0.2 : 0.45 + (iv - 400) / 500 * 0.35;
}
const RT_FLIGHT = { HR: 1700, FO: 1500, LO: 850, '1B': 950, '2B': 1150, '3B': 1250, GO: 850, DP: 850 };
const RT_HEIGHT = { HR: 74, FO: 66, LO: 14, '1B': 24, '2B': 40, '3B': 48, GO: 0, DP: 0 };
const RT_BANNER = { HR: ['HOME RUN!!', '#ffd23f'], '3B': ['3루타!', '#ffb02e'], '2B': ['2루타!', '#ffb02e'], '1B': ['안타!', '#7ae582'], GO: ['땅볼 아웃', '#9db4d8'], FO: ['뜬공 아웃', '#9db4d8'], LO: ['라인드라이브 아웃', '#9db4d8'], DP: ['병살타!', '#ff8a8a'] };
function rtStart(ev, s) {
  const ts = rtTs(), ac = SFX;
  const A = { ev, t0: performance.now(), ts, top: ev.top };
  A.wind = 480 * ts; A.F = (520 - (rtClamp(ev.speed, 112, 160) - 120) * 5) * ts; A.tc = A.wind + A.F;
  A.swing = ev.res === 'WHIFF' || ev.res === 'FOUL' || ev.res === 'IN_PLAY';
  A.swingDur = 340 * ts; A.swingStart = A.tc - A.swingDur * 0.5;
  A.sd = ev.ph === 'L' ? 1 : -1;
  let cheer = 0, banner = null, snd = () => {};
  ac.whoosh(A.wind - 40 * ts, false);
  if (ev.res === 'BALL' || ev.res === 'CALLED' || ev.res === 'WHIFF') {
    A.dur = A.tc + 700 * ts;
    if (ev.res === 'WHIFF') ac.whoosh(A.tc - 120 * ts, true);
    ac.pop(A.tc);
    banner = ev.end === 'K' ? ['삼진!!', '#ff6b6b'] : ev.end === 'BB' ? ['볼넷', '#7ae582'] : ev.res === 'BALL' ? ['BALL', '#7ab8ff'] : ev.res === 'CALLED' ? ['STRIKE', '#ffd23f'] : ['헛스윙 STRIKE', '#ffd23f'];
    if (ev.end === 'K') { cheer = 0.45; ac.clap(A.tc + 150, 4); }
    if (ev.end === 'BB') { ac.clap(A.tc + 200, 3); A.dur = A.tc + 1400 * ts; }
  } else if (ev.res === 'FOUL') {
    A.dur = A.tc + 1000 * ts; ac.crack(A.tc, false); ac.whoosh(A.tc - 120 * ts, true);
    banner = ['파울', '#c9d3e8']; A.foulDir = (rtHash(ev.n, ev.speed) % 2 ? 1 : -1) * (ev.bh === 'R' ? -1 : 1) * -1;
  } else {                                                           // 타구
    const r = ev.result || 'GO', fl = (RT_FLIGHT[r] || 900) * ts;
    A.res = r; A.fl = fl; A.tl = A.tc + fl;
    const ang = (ev.dir || 0) * 0.8, rad = (ev.dist || 0.5) * 3.9;
    A.land = [rad * Math.sin(ang), rad * Math.cos(ang)]; A.H = RT_HEIGHT[r] || 0;
    A.nb = { '1B': 1, '2B': 2, '3B': 3, HR: 4 }[r] || 1;
    A.runStart = A.tc + 60 * ts; A.perBase = (r === 'HR' ? 440 : 520) * ts;
    A.runFrac = { GO: 0.86, DP: 0.86, FO: 0.3, LO: 0.3 }[r] || 1;
    A.dur = Math.max(A.tl + (r === 'HR' ? 1900 : 750) * ts, A.runStart + A.perBase * A.nb * A.runFrac + 500 * ts);
    ac.whoosh(A.tc - 120 * ts, true);
    const soft = r === 'GO' || r === 'DP';
    ac.crack(A.tc, soft);
    banner = RT_BANNER[r];
    if (r === 'HR') { cheer = 1; ac.roar(A.tc + 120 * ts, 1); ac.fanfare(A.tc + 500 * ts); ac.clap(A.tl + 200 * ts, 10); ac.tick(A.tl); }
    else if (r === '3B' || r === '2B') { cheer = 0.8; ac.roar(A.tc + 250 * ts, 0.7); ac.clap(A.tl, 6); }
    else if (r === '1B') { cheer = 0.55; ac.roar(A.tc + 250 * ts, 0.45); ac.clap(A.tl, 4); }
    else {
      cheer = 0.1; ac.groan(A.tl);
      if (soft) { ac.tick(A.tc + fl * 0.35); ac.tick(A.tc + fl * 0.7); }
      ac.pop(A.tl + 20 * ts);
    }
  }
  A.banner = banner; A.bannerAt = A.tc + (A.res ? 90 * ts : 40 * ts);
  RT.cheer = Math.max(RT.cheer, 0); A.cheerAt = A.tc + 100 * ts; A.cheer = cheer; A.cheered = false;
  RT.anim = A;
}
// 타격 이후 일정 시간 뒤 환호 수준 반영 (프레임에서 호출)
function rtApplyCheer(A, t) { if (!A.cheered && t >= A.cheerAt) { A.cheered = true; RT.cheer = Math.max(RT.cheer, A.cheer); } }

function retroSync(s) {
  if (RT.gid !== s.gameId || RT.lastPT === null || s.pitchTotal < RT.lastPT) { RT.gid = s.gameId; RT.lastPT = s.pitchTotal; RT.anim = null; RT.cheer = 0; return; }
  if (s.pitchTotal > RT.lastPT && s.plate && s.plate.length) {
    const ev = s.plate[s.plate.length - 1];
    if (ev && ev.top !== undefined) rtStart(ev, s);
  }
  RT.lastPT = s.pitchTotal;
}
// 자동 중계: 연출이 끝날 때까지 다음 투구를 기다리는 추가 시간(ms)
function retroExtraMs(interval) {
  const A = RT.anim; if (!A) return 0;
  const left = A.dur - (performance.now() - A.t0);
  return rtClamp(left - interval, 0, 3600);
}

// ── 장면 ──
function rtEnsure(w, h) {
  RT.W = Math.max(200, Math.round(RT.H * w / h));
  if (!RT.off) { RT.off = document.createElement('canvas'); RT.og = RT.off.getContext('2d'); }
  if (RT.off.width !== RT.W * RT_Q || RT.off.height !== RT.H * RT_Q) {
    RT.off.width = RT.W * RT_Q; RT.off.height = RT.H * RT_Q;
    RT.wallY = null;
  }
  if (!RT.wallY) {
    const cx = RT.W / 2, wy = new Array(RT.W).fill(RT.H);
    for (let x = -14; x <= 14; x += 0.02) { const p = rtP(x, rtWallDepth(x), cx), X = Math.round(p.X); if (X >= 0 && X < RT.W) wy[X] = Math.min(wy[X], Math.round(p.Y)); }
    for (let i = 1; i < RT.W; i++) if (wy[i] === RT.H) wy[i] = wy[i - 1];
    for (let i = RT.W - 2; i >= 0; i--) if (wy[i] === RT.H) wy[i] = wy[i + 1];
    RT.wallY = wy;
  }
}
function rtTeams(s, top) {            // 공격팀 / 수비팀 이름
  return top ? [s.myName, s.opponent] : [s.opponent, s.myName];
}
function rtField(g, cx, now) {
  const W = RT.W, H = RT.H, wy = RT.wallY;
  // 잔디 (파울 구역은 어둡게, 페어 구역은 줄무늬)
  g.fillStyle = '#2a5f2e'; g.fillRect(0, 0, W, H);
  for (let Y = 40; Y < H; Y += 0.5) {
    const y = (RT_HOME_Y - Y) / (36 - 0.18 * (RT_HOME_Y - Y)); if (y < 0) { continue; }
    const hw = y * 52 / (1 + 0.18 * y);
    g.fillStyle = Math.floor(y * 2.2) % 2 ? '#3f9443' : '#388a3c';
    g.fillRect(cx - hw, Y, hw * 2, 0.6);
  }
  const sheen = g.createRadialGradient(cx, RT_HOME_Y - 70, 10, cx, RT_HOME_Y - 70, 120);      // 잔디 햇무리(조명)
  sheen.addColorStop(0, 'rgba(255,255,200,.16)'); sheen.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = sheen; g.fillRect(0, 40, W, H);
  // 흙 (내야)
  const poly = (pts, c) => { g.fillStyle = c; g.beginPath(); pts.forEach(([x, y], i) => { const p = rtP(x, y, cx); i ? g.lineTo(p.X, p.Y) : g.moveTo(p.X, p.Y); }); g.closePath(); g.fill(); };
  poly([[0, -0.55], [1.55, 1.0], [0, 2.55], [-1.55, 1.0]], '#b88a56');
  poly([[0, 0.42], [0.62, 1.0], [0, 1.58], [-0.62, 1.0]], '#3a8a3d');
  const pm = rtP(0, 0.95, cx); g.fillStyle = '#b88a56'; g.beginPath(); g.ellipse(pm.X, pm.Y, 9, 4, 0, 0, 7); g.fill();
  const ph = rtP(0, 0, cx); g.fillStyle = '#b88a56'; g.beginPath(); g.ellipse(ph.X, ph.Y, 24, 8, 0, 0, 7); g.fill();
  // 파울 라인
  const o = rtP(0, 0, cx), l = rtP(-4, 4, cx), r = rtP(4, 4, cx);
  rtLine(g, o.X, o.Y, l.X, l.Y, 1, '#f1f1e6'); rtLine(g, o.X, o.Y, r.X, r.Y, 1, '#f1f1e6');
  // 배터 박스 + 홈플레이트 + 베이스
  const bxh = 10;
  [-1, 1].forEach(sd => { const x0 = sd < 0 ? ph.X - bxo - bxw : ph.X + bxo; rtPx(g, x0, ph.Y - bxh, bxw, 1, '#f1f1e6'); rtPx(g, x0, ph.Y + 6, bxw, 1, '#f1f1e6'); rtPx(g, x0, ph.Y - bxh, 1, bxh + 7, '#f1f1e6'); rtPx(g, x0 + bxw - 1, ph.Y - bxh, 1, bxh + 7, '#f1f1e6'); });
  g.fillStyle = '#fff'; g.beginPath(); g.moveTo(ph.X - 5, ph.Y - 2); g.lineTo(ph.X + 5, ph.Y - 2); g.lineTo(ph.X + 5, ph.Y + 1); g.lineTo(ph.X, ph.Y + 4); g.lineTo(ph.X - 5, ph.Y + 1); g.closePath(); g.fill();
  RT_BASES.slice(1).forEach(([bx, by]) => { const p = rtP(bx, by, cx), z = 4 * p.sc + 1; g.save(); g.translate(p.X, p.Y); g.fillStyle = '#fff'; g.fillRect(-z, -z * 0.55, z * 2, z * 1.1); g.restore(); });
  rtPx(g, pm.X - 2, pm.Y - 0.5, 4, 1, '#fff');
  // 관중석 + 외야 펜스
  for (let X = 0; X < W; X++) {
    const wall = wy[X], top = wall - 7;
    g.fillStyle = '#161d33'; g.fillRect(X, 0, 1, top);
  }
  const cheer = RT.cheer, tick = Math.floor(now / 150);
  for (let X = 0; X < W; X += 2) {
    const top = wy[Math.min(W - 1, Math.floor(X))] - 7;
    for (let Y = 3; Y < top - 2; Y += 2.2) {
      const hv = rtHash(X, Y), pal = ['#e5484d', '#2f7de1', '#f2b134', '#e8ecf5', '#7ae582', '#b07ae5', '#ff8a5c', '#4ab3a8'];
      const bob = cheer > 0.12 && (hv % 3 !== 0) && ((X / 2 + tick) % 2 === 0) ? -0.8 : 0;
      const dim = 1 - (top - Y) / Math.max(40, top) * 0.35;
      g.globalAlpha = 0.5 + 0.35 * dim; g.fillStyle = pal[hv % pal.length]; g.fillRect(X, Y + bob + 0.6, 1.6, 1.4);
      g.globalAlpha = 1; g.fillStyle = SKINS[hv % 4]; g.fillRect(X + 0.3, Y + bob - 0.4, 1, 1);
      if (cheer > 0.5 && hv % 41 === 0 && (tick + hv) % 4 === 0) { g.fillStyle = '#fff'; g.fillRect(X - 1, Y - 1, 3, 3); }   // 카메라 플래시
    }
  }
  for (let X = 0; X < W; X++) {
    const wall = wy[X];
    g.fillStyle = '#1e5a32'; g.fillRect(X, wall - 7, 1, 7);
    const blk = Math.floor(X / 15) % 6;
    g.fillStyle = ['#e5484d', '#2f7de1', '#f2b134', '#e8ecf5', '#4ab3a8', '#b07ae5'][blk]; g.fillRect(X, wall - 5, 1, 3);
    g.fillStyle = '#f2d03f'; g.fillRect(X, wall - 7, 1, 1);
  }
  // 조명탑
  [0.1, 0.9].forEach(f => { const lx = Math.round(W * f); g.fillStyle = 'rgba(255,255,230,.16)'; g.beginPath(); g.arc(lx, 8, 14, 0, 7); g.fill(); for (let i = 0; i < 6; i++) rtPx(g, lx - 4 + (i % 3) * 3, 4 + Math.floor(i / 3) * 3, 2, 2, '#fffbe0'); });
}

function rtBallSprite(g, X, Y, sz) {
  const r = Math.max(1, sz / 2);
  g.fillStyle = 'rgba(20,24,40,.8)'; g.beginPath(); g.arc(X, Y, r + 0.8, 0, 7); g.fill();     // 어두운 테두리(관중석 위에서도 보이게)
  g.fillStyle = '#fff'; g.beginPath(); g.arc(X, Y, r, 0, 7); g.fill();
  if (r >= 1.6) { g.strokeStyle = '#d33'; g.lineWidth = 0.4; g.beginPath(); g.arc(X - r * 0.9, Y, r * 0.8, -0.8, 0.8); g.stroke(); g.beginPath(); g.arc(X + r * 0.9, Y, r * 0.8, Math.PI - 0.8, Math.PI + 0.8); g.stroke(); }
}
const rtPathPt = (cx, i, f) => {                      // 베이스 경로 위의 점: i = 0(홈)→1→2→3→4(홈)
  const a = RT_BASES[i % 4], b = RT_BASES[(i + 1) % 4];
  return rtP(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, cx);
};

function rtFrame(cv, s, now) {
  const og = RT.og, W = RT.W, H = RT.H, cx = W / 2;
  og.setTransform(RT_Q, 0, 0, RT_Q, 0, 0); og.imageSmoothingEnabled = true;
  const A = RT.anim, t = A ? now - A.t0 : 0;
  if (A && t > A.dur) RT.anim = null;
  const An = RT.anim;
  rtField(og, cx, now);
  const offTop = An ? An.top : s.top, [offName, defName] = rtTeams(s, offTop);
  const offCol = RT.teamColor(offName), defCol = RT.teamColor(defName);
  const ev = An ? An.ev : null;
  const bh = ev ? ev.bh : ((s.cardB && s.cardB.bats === 'S') ? ((s.cardP && s.cardP.throws === 'L') ? 'R' : 'L') : ((s.cardB && s.cardB.bats) || 'R'));
  const ph = ev ? ev.ph : ((s.cardP && s.cardP.throws) || 'R');
  const batterName = ev ? ev.bn : (s.batter ? s.batter.name : '');
  const draw = [], tags = [];                         // [깊이, 함수] / 이름표
  const add = (yy, fn) => draw.push([yy, fn]);
  const fielders = {};
  Object.keys(RT_SPOTS).forEach(k => { fielders[k] = { x: RT_SPOTS[k][0], y: RT_SPOTS[k][1], run: undefined, glove: true }; });
  const t01 = (a, b) => rtClamp((t - a) / Math.max(1, b - a), 0, 1);

  // 투구 동작
  let pitchBall = null, catcherBall = null, hitBall = null, ballTrail = [];
  const zone = e => ({ X: cx + e.x * 9 * SM, Y: RT_HOME_Y - 12 * SM - e.y * 9 * SM });
  if (An) {
    const e = An.ev, sd = An.sd;
    const rel = An.wind, u = t01(0, rel);
    const phiDeg = t < rel ? (u < 0.45 ? 20 + u / 0.45 * 100 : u < 0.8 ? 120 + (u - 0.45) / 0.35 * 80 : 200 - (u - 0.8) / 0.2 * 140) : 60 - t01(rel, rel + 250 * An.ts) * 40;
    const phi = phiDeg * Math.PI / 180, armLen = 9;
    const sh = [sd * 3, -10];
    fielders.P.pitch = { sd, phi, armLen, lift: t < rel ? (u > 0.1 && u < 0.6 ? -sd : 0) : 0, post: t >= rel, u };
    // 공: 릴리스 → 포수
    if (t >= rel && t < An.tc + 1) {
      const f = (t - rel) / (An.tc - rel);
      const p0 = rtP(0, 0.95, cx), zt = zone(e);
      let X0 = p0.X + sd * 4 * SM, Y0 = p0.Y - 14 * SM, brkX = 0, brkY = 0;
      const ty = e.type;
      if (ty === '슬라이더') brkX = -sd * 7; else if (ty === '커브') brkY = 12; else if (ty === '체인지업' || ty === '포크볼') brkY = 6; else if (ty === '싱커' || ty === '투심') { brkX = sd * 3; brkY = 3; } else if (ty === '커터') brkX = -sd * 3;
      const X = X0 + (zt.X - X0) * f + brkX * f * f * (1 - 0.3 * f), Y = Y0 + (zt.Y - Y0) * f + brkY * f * f - brkY * 0.0;
      pitchBall = { X, Y, sz: 2 + 2 * f };
      for (let i = 1; i <= 3; i++) { const g2 = Math.max(0, f - i * 0.07); ballTrail.push({ X: X0 + (zt.X - X0) * g2 + brkX * g2 * g2, Y: Y0 + (zt.Y - Y0) * g2 + brkY * g2 * g2, a: 0.5 - i * 0.14 }); }
    } else if (t >= An.tc && !An.res && e.res !== 'FOUL') {
      catcherBall = zone(e);
    }
    // 포수 미트
    fielders.C.mitt = t >= An.tc - 60 ? zone(e) : null;
    // 타구
    if (An.res && t >= An.tc) {
      const f = rtClamp((t - An.tc) / An.fl, 0, 1), r = An.res, isGround = r === 'GO' || r === 'DP';
      const rho = isGround ? 1 - Math.pow(1 - f, 1.7) : f;
      const gx = An.land[0] * rho, gy = An.land[1] * rho;
      const hgt = isGround ? Math.abs(Math.sin(f * Math.PI * 3)) * 5 * (1 - f) : An.H * 4 * f * (1 - f) * (r === 'LO' ? 1 : 1);
      const pp = rtP(gx, gy, cx);
      hitBall = { X: pp.X, Y: pp.Y - hgt * Math.max(0.5, pp.sc), sz: 3 + (hgt > 30 ? 0 : 1), sh: { X: pp.X, Y: pp.Y }, f };
      for (let i = 1; i <= 4; i++) { const f2 = Math.max(0, f - i * 0.04), r2 = isGround ? 1 - Math.pow(1 - f2, 1.7) : f2; const q = rtP(An.land[0] * r2, An.land[1] * r2, cx); ballTrail.push({ X: q.X, Y: q.Y - (isGround ? 0 : An.H * 4 * f2 * (1 - f2) * Math.max(0.5, q.sc)), a: 0.5 - i * 0.1 }); }
      if (r === 'HR') {
        // 담장 위로 넘어가 관중석에 떨어짐: 그림자 없음
        hitBall.sh = null;
      }
      // 수비수 반응: 낙구 지점에 가장 가까운 외야/내야수
      let best = null, bd = 1e9;
      ['1B', '2B', 'SS', '3B', 'LF', 'CF', 'RF'].forEach(k => { const dx = RT_SPOTS[k][0] - An.land[0], dy = RT_SPOTS[k][1] - An.land[1], d = dx * dx + dy * dy; if (d < bd) { bd = d; best = k; } });
      An.fielder = best;
      const fd = fielders[best];
      const ly = r === 'HR' ? Math.min(An.land[1], rtWallDepth(An.land[0]) - 0.15) : An.land[1], lx = An.land[0];
      const arrive = r === 'HR' ? 0.85 : 0.97;
      const m = rtEase(rtClamp(f / arrive, 0, 1));
      fd.x = RT_SPOTS[best][0] + (lx - RT_SPOTS[best][0]) * m; fd.y = RT_SPOTS[best][1] + (ly - RT_SPOTS[best][1]) * m;
      fd.run = f < arrive ? t / 70 : undefined;
      fd.up = r === 'HR' || r === 'FO';
      // 땅볼·안타: 줍고 1루/내야로 송구
      const after = t - An.tl;
      if (after > 0 && r !== 'HR') {
        const out = r === 'GO' || r === 'DP';
        const tgt = out ? rtP(1, 1, cx) : rtP(0, 0.95, cx), from = rtP(fd.x, fd.y, cx);
        const th = rtClamp(after / (out ? 320 * An.ts : 480 * An.ts), 0, 1);
        if (r === 'GO' || r === 'DP' || r === '1B' || r === '2B' || r === '3B') {
          if (th < 1) { hitBall = { X: from.X + (tgt.X - from.X) * th, Y: from.Y + (tgt.Y - from.Y) * th - 10 * Math.sin(th * Math.PI) - 3, sz: 3, sh: null }; }
          else hitBall = null;
        } else hitBall = null;                 // 뜬공/라인드라이브: 글러브에 들어감
      }
    }
    // 파울
    if (e.res === 'FOUL' && t >= An.tc) {
      const f = rtClamp((t - An.tc) / (700 * An.ts), 0, 1), zt = zone(e);
      hitBall = { X: zt.X + An.foulDir * 70 * f, Y: zt.Y - 82 * Math.sin(f * Math.PI * 0.55) + 20 * f, sz: 3 - f, sh: null, f };
    }
  }

  // 수비수 / 투수 / 포수 그리기
  const defShirt = '#e9edf5', defCap = defCol;
  Object.keys(fielders).forEach(k => {
    const f = fielders[k], p = rtP(f.x, f.y, cx), kk = p.sc * 1.2 * SM;
    add(p.Y, () => {
      const nmTag = (s.defense || {})[k]; if (nmTag) tags.push({ x: p.X, y: p.Y - (k === 'C' ? 14 : 21) * kk, t: nmTag, c: defCol });
      const base = { shirt: defShirt, pants: '#cfd5e2', cap: defCap, skin: SKINS[(k.charCodeAt(0) + k.length) % 4], glove: [-5, -7] };
      if (k === 'C') {
        const mm = f.mitt || { X: cx, Y: RT_HOME_Y - 12 * SM };
        const m = { X: rtClamp(mm.X, p.X - 16, p.X + 16), Y: Math.max(mm.Y, p.Y - 17 * kk) };
        rtPerson(og, p.X, p.Y, kk, { ...base, shirt: '#454c63', pants: '#454c63', mask: true, crouch: 0.9, glove: null, arms: [{ s: [3, -7], h: [(m.X - p.X) / kk, (m.Y - p.Y) / kk] }] });
        rtPx(og, m.X - 2, m.Y - 2, 5, 5, '#7a4a22');
      } else if (k === 'P') {
        const pc = f.pitch;
        if (pc) {
          const hx = pc.sd * 3 + pc.sd * Math.sin(pc.phi) * pc.armLen, hy = -10 + Math.cos(pc.phi) * pc.armLen;
          rtPerson(og, p.X, p.Y, kk, { ...base, crouch: pc.post ? 0.3 : 0, lean: pc.post ? -pc.sd * 0 : 0, legLift: pc.lift, glove: [-pc.sd * 4, -10],
            arms: [{ s: [pc.sd * 3, -9], h: [hx, hy] }, { s: [-pc.sd * 3, -9], h: [-pc.sd * (pc.post ? 6 : 3), pc.post ? -10 : -9] }] });
        } else {
          rtPerson(og, p.X, p.Y, kk, { ...base, glove: [-5, -9], arms: [{ s: [3, -9], h: [1, -9] }, { s: [-3, -9], h: [-1, -9] }] });
        }
      } else {
        const up = f.up;
        rtPerson(og, p.X, p.Y, kk, { ...base, run: f.run, crouch: (k === 'LF' || k === 'CF' || k === 'RF') ? 0 : 0.35,
          arms: up ? [{ s: [-3, -9], h: [-5, -17] }, { s: [3, -9], h: [4, -16] }] : [{ s: [-3, -9], h: [-5, -6] }, { s: [3, -9], h: [4, -5] }] });
      }
    });
  });

  // 타자 (우타자는 포수 시점에서 홈플레이트 왼쪽, 좌타자는 오른쪽)
  const bs = bh === 'R' ? -1 : 1;
  const bp = rtP(0, 0, cx);
  const sched = (() => {                           // 타자주자의 달리기 일정
    if (!An) return null;
    if (An.res) return { start: An.runStart, per: An.perBase, nb: An.nb, frac: An.runFrac };
    if (An.ev.end === 'BB') return { start: An.tc + 450 * An.ts, per: 520 * An.ts, nb: 1, frac: 1 };
    return null;
  })();
  add(bp.Y + 1, () => {
    const kk = 1.25 * SM;
    if (batterName) tags.push({ x: bp.X + bs * (bxo + bxw / 2 + 1), y: bp.Y - 25 * kk, t: batterName, c: offCol, hi: true });
    let th = -25 * Math.PI / 180, prog = 0, lean = 0;
    if (An) {
      if (An.swing) { const tau = rtClamp((t - An.swingStart) / An.swingDur, 0, 1); th = (-25 + 225 * tau) * Math.PI / 180; prog = rtClamp(tau * 1.7, 0, 1); lean = -bs * prog * 2.2; }
      else if (t > An.tc - 90) lean = bs;
      if (sched && t >= sched.start) {
        const dist = (t - sched.start) / sched.per, lim = sched.nb * sched.frac;
        if (dist < lim) rtRunnerDraw(og, cx, dist, offCol, batterName, t);
        return;
      }
    }
    const L = 16, hx = bs * 4 - bs * 9 * prog, hy = -12 - (1 - prog);
    const tip = [hx - bs * Math.sin(th) * L, hy - Math.cos(th) * L];
    rtPerson(og, bp.X + bs * (bxo + bxw / 2 + 1), bp.Y + 2, kk, { shirt: offCol, pants: '#e8ecf5', cap: offCol, helmet: true, skin: rtSkin(batterName), lean, crouch: 0.2,
      arms: [{ s: [bs * 2, -9], h: [hx, hy] }, { s: [-bs * 2, -9], h: [hx, hy] }], bat: { from: [hx, hy], to: tip } });
  });

  // 주루 중인 주자 (현재 상태 기준 정지 모습)
  const hiding = sched && !(An.res === 'HR') && sched.frac === 1 ? sched.nb - 1 : -1;
  (s.runners || []).forEach((nm, i) => {
    if (!nm) return;
    if (i === hiding) {
      if (t < sched.start + sched.per * sched.nb) return;     // 아직 달리는 중: 이동 스프라이트가 대신 보임
    }
    const p = rtP(RT_BASES[i + 1][0], RT_BASES[i + 1][1], cx), lead = Math.sin(now / 420 + i) * 0.5 + 0.6;
    add(p.Y + 1, () => { tags.push({ x: p.X, y: p.Y - 21 * p.sc * SM * 1.2, t: nm, c: offCol, run: true }); rtPerson(og, p.X + (i === 0 ? -3 : i === 2 ? 3 : 0) - lead, p.Y + 1, p.sc * 1.2 * SM,
      { shirt: offCol, pants: '#e8ecf5', cap: offCol, helmet: true, skin: rtSkin(nm), crouch: 0.3, arms: [{ s: [-3, -9], h: [-4, -6] }, { s: [3, -9], h: [4, -6] }] }); });
  });

  draw.sort((a, b) => a[0] - b[0]).forEach(d => d[1]());

  // 공
  if (hitBall && hitBall.sh) { rtPx(og, hitBall.sh.X - 1, hitBall.sh.Y, 3, 1, 'rgba(0,0,0,.35)'); }
  ballTrail.forEach(b => { og.globalAlpha = Math.max(0, b.a); rtPx(og, b.X, b.Y, 2, 2, '#fff'); });
  og.globalAlpha = 1;
  if (pitchBall) rtBallSprite(og, pitchBall.X, pitchBall.Y, Math.round(pitchBall.sz));
  if (catcherBall) { /* 미트 안 */ }
  if (hitBall) rtBallSprite(og, hitBall.X, hitBall.Y, Math.round(hitBall.sz));
  if (!An && s && !s.done) {   // 대기 중: 투수가 공을 쥐고 있음
    /* 공은 글러브 안 */
  }
  // 홈런: 종이꽃가루 + 불꽃
  if (An && An.res === 'HR' && t > An.tl - 300 * An.ts) {
    const a = (t - (An.tl - 300 * An.ts)) / 1000;
    for (let i = 0; i < 70; i++) {
      const hx = rtHash(i, 7), x = (hx % 1000) / 1000 * W, spd = 18 + (hx >>> 10) % 24, y = ((a * spd * 1.6 + (hx >>> 4) % 40) % (H * 0.9)) - 10;
      rtPx(og, x + Math.sin(a * 3 + i) * 4, y, 2, 2, `hsl(${(hx >>> 8) % 360} 90% 60%)`);
    }
    for (let b = 0; b < 3; b++) {
      const age = a - b * 0.35; if (age < 0 || age > 1.2) continue;
      const bx = W * (0.25 + 0.25 * b), by = 24 + b * 6;
      for (let i = 0; i < 14; i++) { const ang = i / 14 * Math.PI * 2, rr = age * 26; og.globalAlpha = Math.max(0, 1 - age / 1.2); rtPx(og, bx + Math.cos(ang) * rr, by + Math.sin(ang) * rr, 2, 2, `hsl(${(b * 110 + i * 9) % 360} 100% 65%)`); }
      og.globalAlpha = 1;
    }
  }
  const vg = og.createRadialGradient(cx, H * 0.62, H * 0.35, cx, H * 0.62, W * 0.62); vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,10,.42)');
  og.fillStyle = vg; og.fillRect(0, 0, W, H);                                          // 가장자리 어둡게(렌즈 비네팅)
  return { bh, ph, batterName, ev, An, tags, bs, offCol, t };
}

function rtRunnerDraw(g, cx, dist, col, name, t) {
  const i = Math.min(3, Math.floor(dist)), f = dist >= 4 ? 1 : dist - Math.floor(dist);
  const p = rtPathPt(cx, dist >= 4 ? 3 : i, dist >= 4 ? 1 : f);
  rtPerson(g, p.X, p.Y + 1, p.sc * 1.2 * SM, { shirt: col, pants: '#e8ecf5', cap: col, helmet: true, skin: rtSkin(name), run: t / 60, arms: [{ s: [-3, -9], h: [-5 + Math.sin(t / 60) * 3, -5] }, { s: [3, -9], h: [5 - Math.sin(t / 60) * 3, -5] }] });
}

// 캔버스에 그리기: 도트 장면 확대 + 글자 덧그림
// 좌하단 타자 클로즈업 창 (원작의 작은 화면)
function rtInset(g, info, s, now, w, h, dpr) {
  if (!RT.in) { RT.in = document.createElement('canvas'); RT.in.width = 192; RT.in.height = 144; RT.ig = RT.in.getContext('2d'); }
  const ig = RT.ig, An = info.An, t = info.t, bs = info.bs;
  ig.setTransform(2, 0, 0, 2, 0, 0); ig.imageSmoothingEnabled = true;
  ig.fillStyle = '#1b2742'; ig.fillRect(0, 0, 96, 40);
  for (let X = 0; X < 96; X += 3) for (let Y = 2; Y < 28; Y += 3) { const hv = rtHash(X, Y), pal = ['#e5484d', '#2f7de1', '#f2b134', '#e8ecf5', '#7ae582', '#b07ae5']; ig.globalAlpha = 0.45; ig.fillStyle = pal[hv % 6]; ig.fillRect(X, Y, 2, 2); }
  ig.globalAlpha = 1; ig.fillStyle = '#1e5a32'; ig.fillRect(0, 28, 96, 6);
  ig.fillStyle = '#3a8a3d'; ig.fillRect(0, 34, 96, 38);
  ig.fillStyle = '#b88a56'; ig.beginPath(); ig.ellipse(48, 64, 46, 10, 0, 0, 7); ig.fill();
  ig.fillStyle = '#fff'; ig.beginPath(); ig.moveTo(43, 60); ig.lineTo(53, 60); ig.lineTo(53, 63); ig.lineTo(48, 66); ig.lineTo(43, 63); ig.closePath(); ig.fill();
  let th = -25 * Math.PI / 180, prog = 0, lean = 0;
  if (An && An.swing) { const tau = rtClamp((t - An.swingStart) / An.swingDur, 0, 1); th = (-25 + 225 * tau) * Math.PI / 180; prog = rtClamp(tau * 1.7, 0, 1); lean = -bs * prog * 2.2; }
  else if (!An) th = (-25 + Math.sin(now / 500) * 4) * Math.PI / 180;
  const L = 16, hx = bs * 4 - bs * 9 * prog, hy = -12 - (1 - prog), k = 2.5;
  const tip = [hx - bs * Math.sin(th) * L, hy - Math.cos(th) * L], name = info.batterName;
  rtPerson(ig, 48 + bs * 16, 68, k, { shirt: info.offCol, pants: '#e8ecf5', cap: info.offCol, helmet: true, skin: rtSkin(name), lean, crouch: 0.2,
    arms: [{ s: [bs * 2, -9], h: [hx, hy] }, { s: [-bs * 2, -9], h: [hx, hy] }], bat: { from: [hx, hy], to: tip } });
  if (An) {                                           // 공: 투수 쪽(위)에서 날아와 맞거나 포수 미트로
    const e = An.ev, f = rtClamp((t - An.wind) / (An.tc - An.wind), 0, 1);
    if (t >= An.wind && t < An.tc + 1) { const zx = 48 + e.x * 6, zy = 46 - e.y * 6; rtBallSprite(ig, 48 + (zx - 48) * f, 6 + (zy - 6) * f, Math.round(2 + 3 * f)); }
    else if (t >= An.tc && An.res) { const q = rtClamp((t - An.tc) / (500 * An.ts), 0, 1); rtBallSprite(ig, 48 + (-bs) * 8 + (-bs) * 60 * q * -1 * -1, 46 - 40 * q * (An.res === 'GO' || An.res === 'DP' ? 0.1 : 1), 4); }
  }
  const iw = Math.round(Math.min(w * 0.23, 190)), ih = Math.round(iw * 0.75), x0 = 10, y0 = h - ih - 10;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.imageSmoothingEnabled = true; g.drawImage(RT.in, 0, 0, 192, 144, Math.round(x0 * dpr), Math.round(y0 * dpr), Math.round(iw * dpr), Math.round(ih * dpr));
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.strokeStyle = '#fff'; g.lineWidth = 2; g.strokeRect(x0, y0, iw, ih);
  g.fillStyle = 'rgba(10,18,36,.8)'; g.fillRect(x0, y0, iw, 16); g.fillStyle = '#fff'; g.font = 'bold 11px sans-serif'; g.textAlign = 'left'; g.textBaseline = 'middle';
  g.fillText(`🏏 ${name || '-'} (${info.bs < 0 ? '우타석' : '좌타석'})`, x0 + 6, y0 + 8.5);
}
function retroPaint(cv, s, now) {
  const w = cv.clientWidth, h = cv.clientHeight; if (!w || !h) return;
  const dpr = window.devicePixelRatio || 1;
  rtEnsure(w, h);
  const info = rtFrame(cv, s, now);
  const g = cv.getContext('2d');
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
  g.drawImage(RT.off, 0, 0, RT.W * RT_Q, RT.H * RT_Q, 0, 0, cv.width, cv.height);
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const A = RT.anim;
  if (A) rtApplyCheer(A, now - A.t0);
  // 이름표 (원작 야구9단처럼 선수 위치마다)
  const sx = w / RT.W, sy = h / RT.H, small = w < 520;
  g.font = `bold ${small ? 10 : 11}px "Malgun Gothic", sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
  info.tags.forEach(tg => {
    const tw = g.measureText(tg.t).width + 8, x = tg.x * sx, y = tg.y * sy;
    g.fillStyle = tg.hi ? '#fff' : tg.run ? 'rgba(242,177,52,.95)' : 'rgba(10,18,36,.72)';
    RT.rr(g, x - tw / 2, y - 8, tw, 16, 8); g.fill();
    g.strokeStyle = tg.c; g.lineWidth = 1.5; g.stroke();
    g.fillStyle = tg.hi || tg.run ? '#111' : '#fff'; g.fillText(tg.t, x, y + 0.5);
  });
  rtInset(g, info, s, now, w, h, dpr);
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  // HUD
  const handKo = (b, t) => `${t === 'L' ? '좌투' : '우투'}${b === 'L' ? '좌타' : b === 'S' ? '양타' : '우타'}`;
  const batHand = s.cardB ? s.cardB.bats : 'R', pitHand = s.cardP ? s.cardP.throws : 'R';
  g.textBaseline = 'middle'; g.textAlign = 'left';
  const hud = (txt, y, col) => { g.font = 'bold 12px sans-serif'; const tw = g.measureText(txt).width + 12; g.fillStyle = 'rgba(8,14,30,.72)'; RT.rr(g, 8, y - 10, tw, 20, 6); g.fill(); g.fillStyle = col; g.fillText(txt, 14, y + 0.5); };
  if (A) {
    hud(`투수 ${A.ev.pn} · ${A.ev.ph === 'L' ? '좌투' : '우투'}  ${A.ev.type} ${A.ev.speed}km/h`, 16, '#ffd9a8');
  } else {
    const pit = s.top ? s.oppPitcher : s.myPitcher;
    hud(`투수 ${pit ? pit.name : '-'} · ${pitHand === 'L' ? '좌투' : '우투'}`, 16, '#ffd9a8');
  }
  // 배너
  if (A && A.banner) {
    const t = now - A.t0 - A.bannerAt;
    if (t >= 0 && t < (A.res === 'HR' ? 1800 : 1000) * A.ts + 400) {
      const hr = A.res === 'HR', pulse = hr ? 1 + 0.08 * Math.sin(t / 70) : 1;
      const size = Math.round(Math.min(w * (hr ? 0.1 : 0.075), hr ? 52 : 34) * pulse * Math.min(1, 0.6 + t / 160));
      g.font = `900 ${size}px "Malgun Gothic", "Apple SD Gothic Neo", sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
      const x = w / 2, y = h * (hr ? 0.3 : 0.42);
      g.lineJoin = 'round'; g.lineWidth = Math.max(4, size / 6); g.strokeStyle = '#10152b'; g.strokeText(A.banner[0], x, y + 2);
      g.fillStyle = hr ? `hsl(${(t / 4) % 360} 100% 62%)` : A.banner[1]; g.fillText(A.banner[0], x, y);
    }
  }
}
const retroNeedsLoop = () => RT.view() === 'retro' && !document.hidden;
function retroLoop(now) {
  RT.raf = 0;
  if (!retroNeedsLoop() || !RT.state()) return;
  if (now - RT.lastFrame >= 30) { RT.lastFrame = now; retroPaint(rtEl('field'), RT.state(), performance.now()); }
  RT.raf = requestAnimationFrame(retroLoop);
}
function retroStart() { if (!RT.raf && retroNeedsLoop()) RT.raf = requestAnimationFrame(retroLoop); }
document.addEventListener('visibilitychange', () => { if (!document.hidden) retroStart(); });
