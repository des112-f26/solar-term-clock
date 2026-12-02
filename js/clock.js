/* 二十四节气钟 Solar Term Clock — clock component (renderVals + behaviour) */
class Component extends DCLogic {
  state = { now: Date.now(), screen: null, plans: {}, lang: null, tz: 'local', manual: null, playing: false, chatWith: null, chats: {}, draft: '', typing: null, seen: {} };

  componentDidMount() {
    this.timer = setInterval(() => { if (!this.state.trans) this.setState({ now: Date.now() }); }, 1000);
    try {
      const raw = window.localStorage.getItem('solar-term-clock.plans');
      if (raw) this.setState({ plans: JSON.parse(raw) || {} });
      const l = window.localStorage.getItem('solar-term-clock.lang');
      if (l === 'zh' || l === 'en') this.setState({ lang: l });
      const ch = window.localStorage.getItem('solar-term-clock.chats');
      if (ch) this.setState({ chats: JSON.parse(ch) || {} });
      const z = window.localStorage.getItem('solar-term-clock.tz');
      if (z) this.setState({ tz: z });
    } catch (e) {}
  }

  componentWillUnmount() {
    clearInterval(this.timer); clearInterval(this.playTimer); clearTimeout(this.replyTimer); clearInterval(this.musicTimer); clearTimeout(this.transT1); clearTimeout(this.transT2); if (this.transRaf) cancelAnimationFrame(this.transRaf);
    try { if (this.ac) this.ac.close(); } catch (e) {}
  }

  // ---- Solar-term music: generated live with Web Audio ----
  // Each season uses a traditional pentatonic mode (冬 羽, 春 宫, 夏 徵, 秋 商) played on a plucked,
  // zither-like voice over a soft drone; each of the 24 terms gets its own melody, key and pace.
  // iPhones mute Web Audio when the ring/silent switch is on. Asking for "playback" audio (iOS 17+), and
  // on older iPhones playing a silent looping <audio> on the same tap, makes the music play like media.
  musicUnlock() {
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) { /* not supported */ }
    if (!this.silentEl) {
      const rate = 8000, n = rate / 2, bytes = new Uint8Array(44 + n), dv = new DataView(bytes.buffer);
      const str = (o, s) => { for (let i = 0; i < s.length; i++) bytes[o + i] = s.charCodeAt(i); };
      str(0, 'RIFF'); dv.setUint32(4, 36 + n, true); str(8, 'WAVE'); str(12, 'fmt ');
      dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
      dv.setUint32(24, rate, true); dv.setUint32(28, rate, true); dv.setUint16(32, 1, true); dv.setUint16(34, 8, true);
      str(36, 'data'); dv.setUint32(40, n, true); bytes.fill(128, 44);
      const el = document.createElement('audio');
      el.src = URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }));
      el.loop = true; el.setAttribute('playsinline', ''); el.setAttribute('x-webkit-airplay', 'deny');
      this.silentEl = el;
    }
    const p = this.silentEl.play(); if (p && p.catch) p.catch(() => {});
  }

  musicResume() {
    if (!this.state.music || !this.ac) return;
    if (this.ac.state !== 'running') { const p = this.ac.resume(); if (p && p.catch) p.catch(() => {}); }
    if (this.silentEl && this.silentEl.paused) { const q = this.silentEl.play(); if (q && q.catch) q.catch(() => {}); }
  }

  musicSetup() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    if (this.ac) return true;
    const ac = new AC();
    // iOS can pause the sound when the app goes to the background or a call comes in; pick it back up
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.musicResume(); });
    ['touchend', 'click'].forEach((ev) => document.addEventListener(ev, () => this.musicResume(), true));
    const master = ac.createGain(); master.gain.value = 0; master.connect(ac.destination);
    const conv = ac.createConvolver();
    const len = Math.floor(ac.sampleRate * 3);
    const buf = ac.createBuffer(2, len, ac.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const d = buf.getChannelData(ch); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6); }
    conv.buffer = buf;
    const wet = ac.createGain(); wet.gain.value = 0.5; wet.connect(conv); conv.connect(master);
    const dry = ac.createGain(); dry.gain.value = 0.75; dry.connect(master);
    const tone = ac.createBiquadFilter(); tone.type = 'lowpass'; tone.frequency.value = 2600; tone.connect(dry); tone.connect(wet);
    this.ac = ac; this.master = master; this.bus = tone;
    return true;
  }

  musicPlan(i) {
    const season = Math.floor(i / 6), k = i % 6;
    const MODES = [[0, 3, 5, 7, 10], [0, 2, 4, 7, 9], [0, 2, 5, 7, 9], [0, 2, 5, 7, 10]];
    const ROOT = [57, 60, 62, 62];
    const BEAT = [0.78, 0.46, 0.4, 0.6];
    const DENS = [0.45, 0.72, 0.78, 0.55];
    const shift = [0, 2, -2, 3, -3, 5][k];
    let seed = (i + 1) * 9301 + 49297;
    const rand = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
    const phrase = []; let deg = 4 + Math.floor(rand() * 3);
    for (let n = 0; n < 16; n++) {
      if (rand() > DENS[season] && n % 4 !== 0) { phrase.push(null); continue; }
      deg = Math.max(0, Math.min(10, deg + [-2, -1, -1, 0, 1, 1, 2][Math.floor(rand() * 7)]));
      phrase.push({ deg: deg, slide: rand() < 0.22, long: n % 8 === 7 || rand() < 0.15 });
    }
    return { mode: MODES[season], root: ROOT[season] + shift, beat: BEAT[season], phrase: phrase, season: season };
  }

  pluck(freq, t, dur, vol, slide) {
    const ac = this.ac;
    const g = ac.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    g.connect(this.bus);
    [[1, 'triangle', 1], [2, 'sine', 0.28], [3, 'sine', 0.1]].forEach((h) => {
      const o = ac.createOscillator(); o.type = h[1];
      const og = ac.createGain(); og.gain.value = h[2];
      if (slide) { o.frequency.setValueAtTime(freq * h[0] * 0.89, t); o.frequency.exponentialRampToValueAtTime(freq * h[0], t + 0.12); }
      else o.frequency.setValueAtTime(freq * h[0], t);
      o.connect(og); og.connect(g); o.start(t); o.stop(t + dur + 0.05);
    });
  }

  musicTick() {
    const ac = this.ac; if (!ac) return;
    const i = this._termIdx || 0;
    if (!this.plan || this.planFor !== i) { this.plan = this.musicPlan(i); this.planFor = i; }
    const pl = this.plan;
    const night = this._hf >= 19 || this._hf < 5;
    const beat = pl.beat * (night ? 1.25 : 1);
    const midi = (d) => { const o = Math.floor(d / 5); return pl.root + 12 * o + pl.mode[d % 5] - 12; };
    const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
    while (this.nextT < ac.currentTime + 0.5) {
      const st = this.step % 16; const n = pl.phrase[st];
      if (n) this.pluck(hz(midi(n.deg) + 12), this.nextT, n.long ? 3.2 : 1.8, night ? 0.16 : 0.22, n.slide);
      if (st % 8 === 0) this.pluck(hz(pl.root - 12), this.nextT, 5, 0.12, false);
      if (st % 8 === 4) this.pluck(hz(pl.root - 12 + pl.mode[3]), this.nextT, 4, 0.08, false);
      if (this.step % 32 === 30 && Math.random() < 0.6) { const d0 = 5 + Math.floor(Math.random() * 5); this.pluck(hz(midi(d0) + 12), this.nextT, 1.2, 0.1, false); this.pluck(hz(midi(d0 + 1) + 12), this.nextT + beat / 3, 1.2, 0.1, false); }
      this.nextT += beat; this.step++;
    }
  }

  toggleMusic() {
    if (this.state.music) {
      clearInterval(this.musicTimer);
      if (this.ac) { this.master.gain.setTargetAtTime(0, this.ac.currentTime, 0.4); }
      if (this.silentEl) this.silentEl.pause();
      this.setState({ music: false });
      return;
    }
    this.musicUnlock();
    if (!this.musicSetup()) return;
    { const p = this.ac.resume(); if (p && p.catch) p.catch(() => {}); }
    this.master.gain.cancelScheduledValues(this.ac.currentTime);
    this.master.gain.setTargetAtTime(0.35, this.ac.currentTime, 0.8);
    this.nextT = this.ac.currentTime + 0.15; this.step = 0;
    clearInterval(this.musicTimer);
    this.musicTimer = setInterval(() => this.musicTick(), 120);
    this.setState({ music: true });
  }

  // Wall-clock time in a chosen time zone, as a plain Date whose getHours()/getDate() read that zone
  wall(ts, tz) {
    if (!tz || tz === 'local') return new Date(ts);
    try {
      const parts = {};
      new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })
        .formatToParts(new Date(ts)).forEach((p) => { parts[p.type] = Number(p.value); });
      return new Date(parts.year, parts.month - 1, parts.day, parts.hour % 24, parts.minute, parts.second);
    } catch (e) { return new Date(ts); }
  }

  setTz(z) {
    this.setState({ tz: z });
    try { window.localStorage.setItem('solar-term-clock.tz', z); } catch (e) {}
  }

  currentMinutes() {
    if (this.state.manual != null) return this.state.manual;
    const ph = Number(this.props.previewHour ?? -1);
    if (ph >= 0 && ph <= 23) return ph * 60;
    const d = this.wall(Date.now(), this.state.tz);
    return d.getHours() * 60 + d.getMinutes();
  }

  togglePlay() {
    if (this.state.playing) { clearInterval(this.playTimer); this.setState({ playing: false }); return; }
    this.setState({ playing: true, manual: this.currentMinutes() });
    this.playTimer = setInterval(() => this.setState((st) => ({ manual: ((st.manual || 0) + 6) % 1440 })), 60);
  }

  dragAt(e) {
    const r = e.currentTarget.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
    let a = Math.atan2(dx, -dy) * 180 / Math.PI; if (a < 0) a += 360;
    clearInterval(this.playTimer);
    this.setState({ manual: (Math.round((a / 360) * 1440 / 5) * 5) % 1440, playing: false });
  }

  saveChats(chats) { try { window.localStorage.setItem('solar-term-clock.chats', JSON.stringify(chats)); } catch (e) {} }

  sendMsg(idx, zh, replyFn) {
    const text = (this.state.draft || '').trim();
    if (!text || idx == null) return;
    const list = (this.state.chats[idx] || []).concat([{ from: 'me', text: text, at: Date.now() }]);
    const chats = Object.assign({}, this.state.chats, { [idx]: list });
    this.setState({ chats: chats, draft: '', typing: idx });
    this.saveChats(chats);
    clearTimeout(this.replyTimer);
    this.replyTimer = setTimeout(() => {
      const l2 = (this.state.chats[idx] || []).concat([{ from: 'them', text: replyFn(), at: Date.now() }]);
      const c2 = Object.assign({}, this.state.chats, { [idx]: l2 });
      this.setState({ chats: c2, typing: null });
      this.saveChats(c2);
    }, 1400 + Math.random() * 900);
  }

  // Seasonal page transition: swallows (spring), dragonflies and lotus petals (summer),
  // falling leaves (autumn) or snow (winter) cross the screen when you switch pages
  navigate(scr) {
    const W = this._W || 820, H = this._H || 1180, season = this._season || 0, R = Math.random;
    // gradient ids must be unique across every clock on the page and every transition, or url(#id) can point at the wrong (or a removed) gradient
    if (!this._uid) this._uid = Math.random().toString(36).slice(2, 8);
    const id = (this.transId || 0) + 1; const gp = 'stcTr' + this._uid + '_' + id + '_';
    const SW = 'M2 11c4-.5 7 .5 9.5 3 1.5-4 5-6.5 10.5-7.5-3.6 2-6 4.6-7.2 8.2l3.4 4.6-5.2-2.6c-2.4 1.2-5 1.2-7.4.2L3 18.6l2-3.8C3.8 13.8 2.6 12.6 2 11z';
    const DF = 'M11.2 5h1.6v16h-1.6zM12 9C8 6 3 6 2.5 7.5S7 10.5 12 10zM12 9c4-3 9-3 9.5-1.5S17 10.5 12 10zM12 11.5C8.5 10 4 11 4 12.4s4.5 1.6 8 .3zM12 11.5c3.5-1.5 8-.5 8 .9s-4.5 1.6-8 .3z';
    const PETAL = 'M12 3C8 8 8 16 12 21c4-5 4-13 0-18z';
    const MAPLE = 'M12 2l1.8 4.6 3.8-1.6-.9 4.4 4.7.7-3.1 3.3 2.5 3.6-4.5-.7.1 4.7-4.4-3-4.4 3 .1-4.7-4.5.7 2.5-3.6-3.1-3.3 4.7-.7-.9-4.4 3.8 1.6z';
    const GINKGO = 'M12 21v-6M12 15C7 15 3 11 3 5.6c3 2 6 2 9 0 3 2 6 2 9 0C21 11 17 15 12 15z';
    const FLAKE = 'M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9M12 6.5l-2-2M12 6.5l2-2M12 17.5l-2 2M12 17.5l2 2';
    const PEACH = 'M12 4c3 1.6 4.8 5 4.2 8.6-.6 3.6-2.6 6.4-4.2 7.4-1.6-1-3.6-3.8-4.2-7.4C7.2 9 9 5.6 12 4z';
    const PLUM = 'M12 3a3 3 0 0 1 2.6 4.5 3 3 0 0 1 4.4 2.4 3 3 0 0 1-1.8 4.9 3 3 0 0 1-2.5 4.4A3 3 0 0 1 12 18a3 3 0 0 1-2.7 1.2 3 3 0 0 1-2.5-4.4A3 3 0 0 1 5 9.9a3 3 0 0 1 4.4-2.4A3 3 0 0 1 12 3z';
    const sprites = [];
    const add = (o) => { const n = sprites.length; sprites.push(Object.assign({ gid: gp + n, c1: '#000', c2: '#000', fill: 'url(#' + gp + n + ')', d2: '', fill2: 'none', d3: '', stroke3: 'none', sw3: 0, d4: '', fill4: 'none', d5: '', fill5: 'none',
      stroke: 'none', sw: 0, flip: 1, op: 1, shadow: 'drop-shadow(0 3px 3px rgba(40,30,20,0.22))' }, o)); };
    if (season === 1) {
      // 春: peach blossoms opening on a branch and drifting down, with swallows of many sizes (near and far)
      const pet = (x, y, len, wid, ang) => { const a = ang * Math.PI / 180, ux = Math.sin(a), uy = -Math.cos(a), vx = Math.cos(a), vy = Math.sin(a);
        const P = (u, v) => (x + u * ux + v * vx).toFixed(2) + ' ' + (y + u * uy + v * vy).toFixed(2);
        return 'M' + P(0, 0) + 'C' + P(len * 0.35, wid) + ' ' + P(len * 0.95, wid * 0.9) + ' ' + P(len, wid * 0.25) + 'L' + P(len * 0.9, 0) + 'L' + P(len, -wid * 0.25) + 'C' + P(len * 0.95, -wid * 0.9) + ' ' + P(len * 0.35, -wid) + ' ' + P(0, 0) + 'Z'; };
      let PF = ''; for (let q = 0; q < 5; q++) PF += pet(12, 12, 9.5, 4.6, q * 72);
      const PFV = (() => { let d = ''; for (let q = 0; q < 5; q++) { const a = q * 72 * Math.PI / 180; d += 'M12 12L' + (12 + 6.5 * Math.sin(a)).toFixed(2) + ' ' + (12 - 6.5 * Math.cos(a)).toFixed(2); } return d; })();
      const STAM = (() => { let d = ''; for (let q = 0; q < 10; q++) { const a = (q * 36 + 18) * Math.PI / 180; d += 'M12 12L' + (12 + 3.4 * Math.sin(a)).toFixed(2) + ' ' + (12 - 3.4 * Math.cos(a)).toFixed(2); } return d; })();
      const blossom = (o) => add(Object.assign({ d: PF, c1: '#FFF4F7', cm: '#F9C2D0', mo: 0.55, c2: '#EC7E9C', d3: PFV + STAM, stroke3: 'rgba(214,80,110,0.55)', sw3: 0.45,
        d4: 'M10.6 12a1.4 1.4 0 1 0 2.8 0 1.4 1.4 0 0 0-2.8 0z', fill4: '#D9476E', shadow: 'drop-shadow(0 2px 2px rgba(170,60,90,0.22))' }, o));
      // branches growing in from the corners, blossoms popping open along them.
      // The branch is an angular, knotty ink-painting line that tapers to sharp points, with pointed spur twigs.
      const taper = (pts, w0, w1) => { const L = [], Rr = [];
        pts.forEach((q, n) => { const t = n / (pts.length - 1), w = (w0 + (w1 - w0) * t) / 2;
          const a = pts[Math.max(0, n - 1)], b = pts[Math.min(pts.length - 1, n + 1)], dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1;
          L.push([q[0] - dy / len * w, q[1] + dx / len * w]); Rr.push([q[0] + dy / len * w, q[1] - dx / len * w]); });
        return 'M' + L.concat(Rr.reverse()).map((q) => q[0].toFixed(2) + ' ' + q[1].toFixed(2)).join('L') + 'Z'; };
      // softer ends: each line tapers only partway and finishes in a small rounded tip
      const tip = (x, y, r) => 'M' + (x - r).toFixed(2) + ' ' + y.toFixed(2) + 'a' + r + ' ' + r + ' 0 1 0 ' + (2 * r) + ' 0a' + r + ' ' + r + ' 0 1 0 ' + (-2 * r) + ' 0Z';
      const BR = taper([[-0.6, 2.4], [5, 5.2], [8.4, 9.6], [13, 11.4], [16.4, 15.8], [21, 17.6], [24.6, 21.6]], 2.1, 0.55) + tip(24.6, 21.6, 0.28)
        + taper([[5, 5.2], [5.8, 3.4], [6.3, 1.6]], 0.9, 0.4) + tip(6.3, 1.6, 0.2)
        + taper([[8.4, 9.6], [6.8, 10.9], [5, 12.3]], 0.85, 0.38) + tip(5, 12.3, 0.19)
        + taper([[13, 11.4], [14.3, 9.7], [15.8, 7.8]], 0.85, 0.38) + tip(15.8, 7.8, 0.19)
        + taper([[16.4, 15.8], [15.7, 17.8], [14.6, 19.8]], 0.75, 0.34) + tip(14.6, 19.8, 0.17)
        + taper([[21, 17.6], [22.1, 16], [23.2, 14.2]], 0.65, 0.3) + tip(23.2, 14.2, 0.15);
      const branches = W < 500 ? [[1, 0]] : [[1, 0], [1, 1]];
      branches.forEach((bd, bi) => {
        const BS = Math.min(W, H) * (W < 500 ? 0.85 : 0.66), bx = bi === 0 ? -BS * 0.08 : W - BS * 0.92, by = bi === 0 ? -BS * 0.1 : H - BS * 0.85;
        add({ d: BR, c1: '#7A4A36', c2: '#3A2016', gx1: 0, gx2: 1, d3: 'M5 5.2l.4-.6M8.4 9.6l.5-.3M13 11.4l.4-.5M16.4 15.8l.5-.2', stroke3: 'rgba(30,15,10,0.6)', sw3: 0.5,
          fixed: true, size: BS, flip: 1, x0: bx + (bi === 0 ? -60 : 60), y0: by + (bi === 0 ? -30 : 30), x1: bx, y1: by, r0: bi === 0 ? -6 : 186, r1: bi === 0 ? 0 : 180, s0: 0.9, s1: 1, dur: 1.2, delay: 0, hold: 1.6, shadow: 'drop-shadow(0 2px 3px rgba(60,30,20,0.25))' });
        const spots = [[5.9, 3.1, 0.95], [8.6, 9.4, 1.1], [5.6, 11.8, 0.85], [14.6, 9.2, 1.05], [16.4, 15.6, 1.15], [15.2, 18.8, 0.85], [22.4, 15.4, 0.9], [11.4, 9, 0.7], [20.8, 17.6, 1]];
        spots.forEach((sp, q) => {
          let ux = sp[0] / 24, uy = sp[1] / 24;
          if (bi === 1) { ux = 1 - ux; uy = 1 - uy; }
          const fs = BS * 0.16 * sp[2], cx = bx + ux * BS, cy = by + uy * BS;
          // one or two slender peach leaves tucked behind each blossom
          [0, 1].slice(0, q % 3 === 0 ? 1 : 2).forEach((lk) => {
            const ls = fs * (1.05 + R() * 0.25), ang = (bi === 1 ? 180 : 0) + (lk ? 125 : -35) + (R() - 0.5) * 40;
            add({ d: 'M12 21C8.6 16.4 8.4 8.6 12 2.6c3.6 6 3.4 13.8 0 18.4z', c1: '#B9E08A', cm: '#7DBA5A', mo: 0.5, c2: '#3F8A44', gx1: 0, gx2: 1,
              d3: 'M12 20.4V4.4M12 9l-1.6-1.4M12 12.6l1.6-1.4M12 16l-1.6-1.2', stroke3: 'rgba(40,90,40,0.5)', sw3: 0.45, shadow: 'drop-shadow(0 1.5px 1.5px rgba(30,70,30,0.2))',
              fixed: true, size: ls, origin: '50% 87%', x0: cx - ls / 2, y0: cy - ls * 0.87, x1: cx - ls / 2, y1: cy - ls * 0.87, r0: ang - 30, r1: ang, s0: 0, s1: 1,
              dur: 1, delay: 0.35 + q * 0.14, hold: 1.5 - q * 0.1 });
          });
          blossom({ fixed: true, size: fs, x0: cx - fs / 2, y0: cy - fs / 2, x1: cx - fs / 2, y1: cy - fs / 2, r0: -40, r1: R() * 60, s0: 0, s1: 1, dur: 1.1, delay: 0.5 + q * 0.14, hold: 1.4 - q * 0.1 });
        });
      });
      // swallows: tiny distant ones high and slow, big near ones low and fast
      const SIZES = [0.6, 0.75, 0.9, 1.05, 1.25, 1.5, 1.9, 2.4];
      SIZES.forEach((m, k) => { const sz = 56 * m * (W < 500 ? 0.7 : 1), near = m >= 1, y0 = H * (near ? 0.55 + R() * 0.35 : 0.3 + R() * 0.3);
        add({ d: SW, c1: '#2F5596', c2: '#0E1830', d2: 'M7 14.6c1.6.8 3.4.8 5 0l-.6 1.8c-1.4.4-2.8.2-3.8-.4z', fill2: '#F6EFE2',
          d3: 'M5 12.6c2.2-.4 4.2.2 5.8 1.6M14.6 9.6c1.4-1.6 3.4-2.6 5.6-3.2', stroke3: 'rgba(160,200,255,0.55)', sw3: 0.6, d4: 'M10.6 13.2a1 1 0 1 0 1.6 1.1 1 1 0 0 0-1.6-1.1z', fill4: '#C8402F', size: sz,
          shadow: near ? 'drop-shadow(0 4px 4px rgba(20,30,60,0.25))' : 'none',
          x0: -100 - sz - R() * 120, y0: y0, x1: W + 80, y1: y0 - H * (0.25 + R() * 0.3), r0: -8, r1: -16, dur: near ? 1.3 + R() * 0.3 : 2 + R() * 0.4, delay: 0.15 + k * 0.11 + R() * 0.1 }); });
      // loose blossoms drifting down
      for (let k = 0; k < 9; k++) { const x = R() * W;
        blossom({ size: 20 + R() * 16, x0: x - 60, y0: -60 - R() * 220, x1: x + 120 + R() * 180, y1: H + 40, r0: R() * 90, r1: 260 + R() * 260, dur: 2 + R() * 0.6, delay: 0.3 + R() * 0.6, shadow: 'none' }); }
    } else if (season === 2) {
      // 夏: iridescent dragonflies and pink-to-rose lotus petals
      const DSZ = [0.8, 1, 1.25, 1.55, 1.9];
      for (let k = 0; k < 5; k++) { const sz = 70 * DSZ[k] * (W < 500 ? 0.75 : 1), y0 = H * (0.12 + R() * 0.5);
        add({ d: 'M12 9C8 6 3 6 2.5 7.5S7 10.5 12 10zM12 9c4-3 9-3 9.5-1.5S17 10.5 12 10zM12 11.5C8.5 10 4 11 4 12.4s4.5 1.6 8 .3zM12 11.5c3.5-1.5 8-.5 8 .9s-4.5 1.6-8 .3z', c1: 'rgba(170,235,230,0.85)', c2: 'rgba(190,170,240,0.75)',
          d2: 'M11.3 6.2h1.4V21h-1.4z', fill2: '#2E7A86', d3: 'M11.3 13h1.4M11.3 15.4h1.4M11.3 17.8h1.4', stroke3: '#C9F0EA', sw3: 0.5, d4: 'M10.4 5.6a1.6 1.6 0 1 0 3.2 0 1.6 1.6 0 0 0-3.2 0z', fill4: '#1F5C66', size: sz, flip: -1,
          x0: W + 80 + k * 60, y0: y0, x1: -120, y1: y0 + (R() - 0.5) * H * 0.3, r0: -80, r1: -100, dur: 1.7 + R() * 0.4, delay: k * 0.1 }); }
      // 荷花绽放: a lotus leaf unfolds on the water, a stem rises, and the bud opens layer by layer
      // into a cupped pink flower (deep-pink tips fading to a pale cream base), finally showing a golden seed pod
      const LP = 'M12 2.6C9.2 4.8 7 9.2 7.3 13.8c.3 3.7 2.2 6.2 4.7 7.2 2.5-1 4.4-3.5 4.7-7.2C17 9.2 14.8 4.8 12 2.6z';
      const LPV = 'M12 20.4V5.6M12 20C10.6 15 10 10 10.6 6M12 20c1.4-5 2-10 1.4-14M12 20.2c-2-3.6-3-7.4-2.8-11M12 20.2c2-3.6 3-7.4 2.8-11';
      const LPH = 'M9 12.6c.2-3.4 1.4-6.4 3-8.4-.8 2.6-1.4 5.6-1.2 8.8.1 2.4.7 4.6 1.6 6.4-2-1-3.5-3.6-3.4-6.8z';
      const nL = W < 500 ? 2 : 3;
      for (let L2 = 0; L2 < nL; L2++) {
        const bx = W * (nL === 2 ? [0.3, 0.72][L2] : [0.2, 0.52, 0.82][L2]) + (R() - 0.5) * 30, wy = H * (0.86 + R() * 0.05);
        const S = Math.min(W, H) * (W < 500 ? 0.17 : 0.12) * (nL === 2 ? [1.15, 0.7][L2] : [0.75, 1.2, 0.55][L2]) * (0.9 + R() * 0.2), d0 = L2 * 0.3;
        const fy = wy - S * 0.42;
        // ripples on the water
        add({ d: 'M2 12a10 3 0 1 0 20 0a10 3 0 1 0-20 0', fill: 'none', stroke: 'rgba(255,255,255,0.75)', sw: 0.5, fixed: true, size: S * 2.6, x0: bx - S * 1.3, y0: wy - S * 1.3 + S * 0.1, x1: bx - S * 1.3, y1: wy - S * 1.3 + S * 0.1,
          r0: 0, r1: 0, s0: 0.3, s1: 1, dur: 2.2, delay: d0, hold: 0.6, shadow: 'none' });
        // lotus leaf: a wide cupped disc seen at an angle, with radiating veins and a notch
        add({ d: 'M12 12m-11 0a11 5 0 1 0 22 0a11 5 0 1 0-22 0zM12 12l10.8 1.4.2-2.2z', c1: '#A9D88A', cm: '#5FA36A', mo: 0.55, c2: '#2F7550', gx1: 0, gx2: 0,
          d2: 'M12 12m-8.4 0a8.4 3.4 0 1 0 16.8 0a8.4 3.4 0 1 0-16.8 0z', fill2: 'rgba(255,255,255,0.12)',
          d3: 'M12 12L1.6 11.4M12 12l3.4-4.6M12 12l-3.6-4.6M12 12l9.4 2.8M12 12l-6.4 4.4M12 12l5.8 4.6M12 12l-9.6 2.6M12 12l8-4', stroke3: 'rgba(30,80,45,0.4)', sw3: 0.35,
          fixed: true, size: S * 2.1, x0: bx - S * 1.05, y0: wy - S * 1.05 - S * 0.05, x1: bx - S * 1.05, y1: wy - S * 1.05 - S * 0.05, r0: -4, r1: 0, s0: 0.15, s1: 1, dur: 1.4, delay: d0 + 0.1, hold: 1.3,
          shadow: 'drop-shadow(0 4px 5px rgba(20,60,30,0.28))' });
        // stem
        add({ d: 'M11.2 0h1.6v24h-1.6z', c1: '#7DB563', c2: '#3E7F4E', gx1: 0, gx2: 1, fixed: true, size: S * 0.5, x0: bx - S * 0.25, y0: wy - S * 0.5, x1: bx - S * 0.25, y1: fy - S * 0.02,
          r0: 0, r1: 0, s0: 0.4, s1: 1, origin: '50% 100%', dur: 1.2, delay: d0 + 0.35, hold: 1.1, shadow: 'none' });
        // petals, back layers first: [angle, size, delay, tip colour]
        const PET = [[-96, 0.62, 0, '#D84A74'], [96, 0.62, 0, '#D84A74'], [-70, 0.86, 0.08, '#D94C76'], [70, 0.86, 0.08, '#D94C76'],
          [-46, 0.98, 0.18, '#DE5580'], [46, 0.98, 0.18, '#DE5580'], [-24, 1.04, 0.3, '#E2608A'], [24, 1.04, 0.3, '#E2608A'],
          [-9, 0.92, 0.44, '#E66C93'], [9, 0.92, 0.44, '#E66C93'], [0, 0.86, 0.56, '#EA769A']];
        PET.forEach((pp) => {
          const ps = S * pp[1];
          add({ d: LP, c1: pp[3], cm: '#F6AFC3', mo: 0.5, c2: '#FFF8F2', gx1: 0, gx2: 0, d3: LPV, stroke3: 'rgba(205,70,110,0.32)', sw3: 0.35, d4: LPH, fill4: 'rgba(255,255,255,0.38)',
            fixed: true, size: ps, origin: '50% 87%', x0: bx - ps / 2, y0: fy - ps * 0.87, x1: bx - ps / 2, y1: fy - ps * 0.87,
            r0: pp[0] * 0.06, r1: pp[0], s0: 0.42, s1: 1, dur: 1.7, delay: d0 + 0.75 + pp[2], hold: 1 - pp[2],
            shadow: 'drop-shadow(0 1.5px 2px rgba(150,40,70,0.22))' });
        });
        // seed pod with a ring of golden stamens
        add({ d: 'M12 12m-4.6 0a4.6 2.6 0 1 0 9.2 0a4.6 2.6 0 1 0-9.2 0z', c1: '#EEF0A0', c2: '#A8BE4A', gx1: 0, gx2: 0,
          d3: 'M7 12.6l-1.6 1M8 13.8l-1 1.4M10 14.4l-.4 1.6M12 14.6v1.6M14 14.4l.4 1.6M16 13.8l1 1.4M17 12.6l1.6 1', stroke3: '#F2C43A', sw3: 0.7,
          d4: 'M9.6 11.6a.6.5 0 1 0 1.2 0 .6.5 0 0 0-1.2 0zM11.4 11a.6.5 0 1 0 1.2 0 .6.5 0 0 0-1.2 0zM13.2 11.6a.6.5 0 1 0 1.2 0 .6.5 0 0 0-1.2 0zM11.4 12.6a.6.5 0 1 0 1.2 0 .6.5 0 0 0-1.2 0z', fill4: '#7E8C2E',
          fixed: true, size: S * 0.5, x0: bx - S * 0.25, y0: fy - S * 0.42, x1: bx - S * 0.25, y1: fy - S * 0.42, r0: 0, r1: 0, s0: 0, s1: 1, dur: 0.9, delay: d0 + 1.55, hold: 0.7, shadow: 'none' });
      }
      // 睡莲 water lilies: flat star-petalled flowers floating on round notched pads between the lotuses
      const pts2 = (n, r, ry, rot) => { let d = ''; for (let q = 0; q < n; q++) { const a = (q / n) * Math.PI * 2 + rot, ca = Math.cos(a), sa = Math.sin(a);
        const tipX = 12 + ca * r, tipY = 12 + sa * r * ry, wx = -sa * r * 0.22, wy = ca * r * 0.22 * ry;
        d += 'M12 12Q' + (12 + ca * r * 0.55 + wx).toFixed(2) + ' ' + (12 + sa * r * 0.55 * ry + wy).toFixed(2) + ' ' + tipX.toFixed(2) + ' ' + tipY.toFixed(2)
          + 'Q' + (12 + ca * r * 0.55 - wx).toFixed(2) + ' ' + (12 + sa * r * 0.55 * ry - wy).toFixed(2) + ' 12 12Z'; } return d; };
      const LILY_OUT = pts2(12, 10, 0.5, 0), LILY_IN = pts2(9, 7, 0.62, 0.3) + pts2(7, 4.6, 0.8, 0.6);
      const nW = W < 500 ? 3 : 6;
      const WCOL = [['#FFFFFF', '#F4A9C2'], ['#FFF6FA', '#E58AB4'], ['#FFFFFF', '#C8B4EC'], ['#FFFDF6', '#F7D5A8']];
      for (let k = 0; k < nW; k++) {
        const ws = Math.min(W, H) * (W < 500 ? 0.12 : 0.085) * [0.7, 1, 0.55, 0.85, 0.65, 1.1][k] , wx0 = W * ((k + 0.5) / nW) + (R() - 0.5) * W / nW * 0.6, wy0 = H * (0.88 + R() * 0.08);
        const col = WCOL[k % 4], d0 = 0.4 + k * 0.18;
        add({ fixed: true, d: 'M12 12m-11 0a11 4.6 0 1 0 22 0a11 4.6 0 1 0-22 0zM12 12L23 11.2 23 12.8z', c1: '#9ED07E', cm: '#5FA36A', mo: 0.6, c2: '#2F7550', gx1: 0, gx2: 0,
          d3: 'M12 12L2 11.4M12 12l3-3.6M12 12l-3.2-3.4M12 12l8 2.6M12 12l-6 3.4M12 12l5 3.6', stroke3: 'rgba(30,80,45,0.35)', sw3: 0.35,
          size: ws * 1.9, x0: wx0 - ws * 0.95, y0: wy0 - ws * 0.95, x1: wx0 - ws * 0.95, y1: wy0 - ws * 0.95, r0: (R() - 0.5) * 30, r1: (R() - 0.5) * 20, s0: 0.1, s1: 1, dur: 1, delay: d0, hold: 1.4,
          shadow: 'drop-shadow(0 2px 3px rgba(20,60,30,0.25))' });
        add({ fixed: true, d: LILY_OUT, c1: col[0], c2: col[1], gx1: 0.5, gx2: 0.5, d2: LILY_IN, fill2: 'rgba(255,255,255,0.75)', d4: 'M12 12m-1.8 0a1.8 1 0 1 0 3.6 0a1.8 1 0 1 0-3.6 0z', fill4: '#F6C93C',
          d3: 'M10.6 11.4l-.4-1M12 11.2v-1.1M13.4 11.4l.4-1', stroke3: '#E9A92A', sw3: 0.4,
          size: ws * 1.2, x0: wx0 - ws * 0.6, y0: wy0 - ws * 0.75, x1: wx0 - ws * 0.6, y1: wy0 - ws * 0.75, r0: 0, r1: 0, s0: 0, s1: 1, dur: 1.1, delay: d0 + 0.5, hold: 1.1,
          shadow: 'drop-shadow(0 2px 2px rgba(150,80,120,0.25))' });
      }
    } else if (season === 3) {
      // 秋: painted butterflies fluttering across, with gold-to-crimson maple leaves falling
      // side-view butterfly facing right: forewing and hindwing raised above the body, antennae forward
      const BF = 'M11 13C9.6 8 10.6 3.6 14.4 2c2.4 1.6 3.6 4.4 3 7.6-.8 2.4-3 3.6-6.4 3.4zM10.6 13.4C8 12.4 5.6 13.4 5 16c-.4 2.4 1.4 3.8 3.6 3.2 1.8-.6 2.8-3 2-5.8z';
      const BPAL = [['#FFD27A', '#D9622B'], ['#FFB36B', '#B8412A'], ['#FBE09A', '#C98A2E'], ['#F7C1A0', '#B24A3A']];
      const BSZ = [0.7, 0.9, 1.1, 1.35, 1.7, 2.1];
      for (let k = 0; k < 6; k++) { const sz = 60 * BSZ[k] * (W < 500 ? 0.75 : 1), y0 = H * (0.35 + R() * 0.5), pal = BPAL[k % 4];
        add({ d: BF, c1: pal[0], c2: pal[1], d2: 'M8 13.6c0-.8 2.6-1.4 5.4-1.2 2.4.2 4 .7 4 1.3s-1.6 1-4 1.1c-2.8.2-5.4-.4-5.4-1.2zM16.9 13.2a.9.9 0 1 0 1.8 0 .9.9 0 0 0-1.8 0z', fill2: '#3A2418',
          d3: 'M17.8 12.6c.8-1.4 1.8-2.6 3.2-3.2M17.6 12.4c.4-1.6 1.2-3 2.4-4M12 14.4l-.6 2M14 14.4l.2 2M15.6 14.2l.8 1.8M13 12.6C13.4 9 14 5.6 14.4 2.4M12.4 12.8c-.4-3 .2-6 1.4-8.6M11.6 12.9c.8-2.4 2.6-4.6 5.2-6M10.4 13.6c-1.6.4-3 1.4-3.8 2.8M10.6 14c-1 1.2-1.6 2.6-1.6 4', stroke3: 'rgba(60,30,15,0.6)', sw3: 0.45,
          d4: 'M15.2 3.8a.6.6 0 1 0 1.2 0 .6.6 0 0 0-1.2 0zM16.6 6.6a.55.55 0 1 0 1.1 0 .55.55 0 0 0-1.1 0zM5.8 16.6a.55.55 0 1 0 1.1 0 .55.55 0 0 0-1.1 0zM7.4 18.4a.45.45 0 1 0 .9 0 .45.45 0 0 0-.9 0z', fill4: '#FFF7EA', size: sz,
          x0: -110 - k * 80 - R() * 60, y0: y0, x1: W + 110, y1: y0 - H * (0.25 + R() * 0.35), r0: 20 + R() * 20, r1: -10 + R() * 30, dur: 2 + R() * 0.5, delay: k * 0.12 }); }
      // maple branches 枫枝 reach in from the corners, the same way as the peach (spring) and plum (winter) branches,
      // and red-gold maple leaves unfurl along them before some of them fall
      const taperA = (pts, w0, w1) => { const Lf = [], Rt = [];
        pts.forEach((q, n) => { const t = n / (pts.length - 1), w = (w0 + (w1 - w0) * t) / 2;
          const a = pts[Math.max(0, n - 1)], b = pts[Math.min(pts.length - 1, n + 1)], dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1;
          Lf.push([q[0] - dy / len * w, q[1] + dx / len * w]); Rt.push([q[0] + dy / len * w, q[1] - dx / len * w]); });
        return 'M' + Lf.concat(Rt.reverse()).map((q) => q[0].toFixed(2) + ' ' + q[1].toFixed(2)).join('L') + 'Z'; };
      const ca = (x, y, r) => 'M' + (x - r).toFixed(2) + ' ' + y.toFixed(2) + 'a' + r + ' ' + r + ' 0 1 0 ' + (2 * r) + ' 0a' + r + ' ' + r + ' 0 1 0 ' + (-2 * r) + ' 0Z';
      const MB = taperA([[-0.6, 2.6], [4.8, 5], [8.2, 9.4], [13.2, 11], [16.2, 15.6], [21.2, 17.2], [24.6, 21.4]], 2.1, 0.55) + ca(24.6, 21.4, 0.28)
        + taperA([[4.8, 5], [5.8, 3.2], [6.4, 1.4]], 0.9, 0.4) + taperA([[8.2, 9.4], [6.6, 10.8], [4.8, 12.2]], 0.85, 0.38)
        + taperA([[13.2, 11], [14.6, 9.2], [16, 7.2]], 0.85, 0.38) + taperA([[16.2, 15.6], [15.4, 17.6], [14.4, 19.6]], 0.75, 0.34) + taperA([[21.2, 17.2], [22.2, 15.6], [23.2, 13.8]], 0.65, 0.3);
      const crowns = [];
      const mbranches = W < 500 ? [0] : [0, 1];
      mbranches.forEach((bi) => {
        const BS = Math.min(W, H) * (W < 500 ? 0.85 : 0.68), bx = bi === 0 ? -BS * 0.08 : W - BS * 0.92, by = bi === 0 ? -BS * 0.1 : H - BS * 0.85;
        add({ d: MB, c1: '#7A4A34', c2: '#3A2016', gx1: 0, gx2: 1, fixed: true, size: BS, x0: bx + (bi === 0 ? -60 : 60), y0: by + (bi === 0 ? -30 : 30), x1: bx, y1: by,
          r0: bi === 0 ? -6 : 186, r1: bi === 0 ? 0 : 180, s0: 0.9, s1: 1, dur: 1.2, delay: 0, hold: 1.8, shadow: 'drop-shadow(0 2px 3px rgba(60,30,20,0.25))' });
        const spots = [[6.4, 1.4, 1], [8.4, 9.2, 1.2], [4.8, 12.2, 0.9], [16, 7.2, 1.1], [16.2, 15.4, 1.25], [14.4, 19.6, 0.95], [23.2, 13.8, 0.9], [11, 10.4, 0.8], [21.2, 17.2, 1.05]];
        spots.forEach((sp, q) => {
          let ux = sp[0] / 24, uy = sp[1] / 24;
          if (bi === 1) { ux = 1 - ux; uy = 1 - uy; }
          const fs = BS * 0.2 * sp[2], cx = bx + ux * BS, cy = by + uy * BS, pal = [['#F7C65A', '#C9372A'], ['#F4A23C', '#B5302A'], ['#F9D46B', '#D8572B'], ['#E8582E', '#8E2418']][q % 4];
          crowns.push([cx, cy, BS * 0.4]);
          add({ d: MAPLE, c1: pal[0], c2: pal[1], d3: 'M12 20V6M12 13L7 8M12 13l5-5M12 15.6L6.6 13.6M12 15.6l5.4-2', stroke3: 'rgba(110,30,15,0.5)', sw3: 0.55,
            fixed: true, size: fs, origin: '50% 85%', x0: cx - fs / 2, y0: cy - fs * 0.85, x1: cx - fs / 2, y1: cy - fs * 0.85, r0: (bi === 1 ? 180 : 0) - 40, r1: (bi === 1 ? 180 : 0) + (R() - 0.5) * 70,
            s0: 0, s1: 1, dur: 1.1, delay: 0.45 + q * 0.13, hold: 1.5 - q * 0.1, shadow: 'drop-shadow(0 2px 2px rgba(110,30,15,0.25))' });
        });
      });
      for (let k = 0; k < 12; k++) { const pal = [['#F7C65A', '#C9372A'], ['#F4A23C', '#B5302A'], ['#F9D46B', '#D8572B']][k % 3];
        const cr = crowns[k % crowns.length]; const fromTree = k < 8; const x = fromTree ? cr[0] + (R() - 0.5) * cr[2] * 0.7 : R() * W;
        add({ d: MAPLE, c1: pal[0], c2: pal[1], d3: 'M12 20V6M12 13L7 8M12 13l5-5M12 15.6L6.6 13.6M12 15.6l5.4-2', stroke3: 'rgba(110,30,15,0.5)', sw3: 0.55,
          size: 30 + R() * 24, x0: x, y0: fromTree ? cr[1] + (R() - 0.5) * cr[2] * 0.3 : -80 - R() * 120, x1: x + (R() - 0.3) * 260, y1: H + 60, r0: R() * 180, r1: 360 + R() * 360, dur: 1.9 + R() * 0.6, delay: fromTree ? 1.1 + R() * 0.5 : R() * 0.45 }); }
    } else {
      // 冬: a dark plum branch with red plum blossoms and a little snow on it, red-crowned cranes gliding across, snow falling
      const taperW = (pts, w0, w1) => { const Lf = [], Rt = [];
        pts.forEach((q, n) => { const t = n / (pts.length - 1), w = (w0 + (w1 - w0) * t) / 2;
          const a = pts[Math.max(0, n - 1)], b = pts[Math.min(pts.length - 1, n + 1)], dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1;
          Lf.push([q[0] - dy / len * w, q[1] + dx / len * w]); Rt.push([q[0] + dy / len * w, q[1] - dx / len * w]); });
        return 'M' + Lf.concat(Rt.reverse()).map((q) => q[0].toFixed(2) + ' ' + q[1].toFixed(2)).join('L') + 'Z'; };
      const cc = (x, y, r) => 'M' + (x - r).toFixed(2) + ' ' + y.toFixed(2) + 'a' + r + ' ' + r + ' 0 1 0 ' + (2 * r) + ' 0a' + r + ' ' + r + ' 0 1 0 ' + (-2 * r) + ' 0Z';
      const ell = (x, y, rx, ry) => 'M' + (x - rx).toFixed(2) + ' ' + y.toFixed(2) + 'a' + rx + ' ' + ry + ' 0 1 0 ' + (2 * rx) + ' 0a' + rx + ' ' + ry + ' 0 1 0 ' + (-2 * rx) + ' 0Z';
      const PB = taperW([[-0.6, 3], [4.6, 4.4], [7.4, 8.6], [12.4, 9.8], [15, 14.6], [20.4, 15.8], [24.6, 20.6]], 2.3, 0.6) + cc(24.6, 20.6, 0.3)
        + taperW([[4.6, 4.4], [6.4, 2.6], [7.4, 0.8]], 0.9, 0.4) + taperW([[7.4, 8.6], [5.4, 10.6], [4.2, 12.6]], 0.85, 0.38)
        + taperW([[12.4, 9.8], [14.6, 8.4], [16.2, 6]], 0.85, 0.38) + taperW([[15, 14.6], [13.4, 16.8], [12.8, 19.2]], 0.75, 0.34) + taperW([[20.4, 15.8], [22.2, 14.6], [23.4, 12.4]], 0.6, 0.3);
      const SNOWCAP = ell(2.6, 2.7, 1.6, 0.45) + ell(9.8, 8.7, 1.8, 0.45) + ell(13.6, 11.4, 1.1, 0.4) + ell(18, 14.6, 1.6, 0.4) + ell(5.6, 3.1, 0.7, 0.3);
      const PL = (() => { let d = ''; for (let q = 0; q < 5; q++) { const a = q * 72 * Math.PI / 180; d += cc(12 + 4.6 * Math.sin(a), 12 - 4.6 * Math.cos(a), 4); } return d; })();
      const PLS = (() => { let d = ''; for (let q = 0; q < 12; q++) { const a = q * 30 * Math.PI / 180; d += 'M12 12L' + (12 + 3.8 * Math.sin(a)).toFixed(2) + ' ' + (12 - 3.8 * Math.cos(a)).toFixed(2); } return d; })();
      const PLD = (() => { let d = ''; for (let q = 0; q < 12; q++) { const a = q * 30 * Math.PI / 180; d += cc(12 + 3.9 * Math.sin(a), 12 - 3.9 * Math.cos(a), 0.45); } return d; })();
      const plumFlower = (o) => add(Object.assign({ d: PL, c1: '#FF8C9C', cm: '#E5455F', mo: 0.55, c2: '#A91E36', d3: PLS, stroke3: 'rgba(255,230,160,0.9)', sw3: 0.4,
        d4: cc(12, 12, 1.5) + PLD, fill4: '#F6D35C', shadow: 'drop-shadow(0 2px 2px rgba(120,20,40,0.28))' }, o));
      const pbranches = W < 500 ? [0] : [0, 1];
      pbranches.forEach((bi) => {
        const BS = Math.min(W, H) * (W < 500 ? 0.86 : 0.68), bx = bi === 0 ? W - BS * 0.92 : -BS * 0.08, by = bi === 0 ? -BS * 0.1 : H - BS * 0.9;
        add({ d: PB, c1: '#4A342A', c2: '#140D0A', gx1: 0, gx2: 1, d2: SNOWCAP, fill2: '#FFFFFF', fixed: true, size: BS, flip: -1, x0: bx + (bi === 0 ? 60 : -60), y0: by + (bi === 0 ? -30 : 30), x1: bx, y1: by,
          r0: bi === 0 ? 6 : 186, r1: bi === 0 ? 0 : 180, s0: 0.9, s1: 1, dur: 1.2, delay: 0, hold: 1.8, shadow: 'drop-shadow(0 2px 3px rgba(20,10,5,0.3))' });
        const spots = [[6.6, 2.4, 1], [7.4, 8.6, 1.15], [4.8, 11.4, 0.85], [14.8, 7.8, 1.05], [15, 14.6, 1.2], [13.2, 18, 0.9], [22.4, 14, 0.95], [20.4, 15.8, 1.05], [10.4, 9.4, 0.7]];
        spots.forEach((sp, q) => {
          let ux = 1 - sp[0] / 24, uy = sp[1] / 24;
          if (bi === 1) { ux = sp[0] / 24; uy = 1 - sp[1] / 24; }
          const fs = BS * 0.15 * sp[2], cx = bx + ux * BS, cy = by + uy * BS;
          if (q % 4 === 3) { add({ d: cc(12, 12, 6), c1: '#F0697E', c2: '#9E1A30', fixed: true, size: fs * 0.55, x0: cx - fs * 0.275, y0: cy - fs * 0.275, x1: cx - fs * 0.275, y1: cy - fs * 0.275, r0: 0, r1: 0, s0: 0, s1: 1, dur: 0.8, delay: 0.5 + q * 0.13, hold: 1.5 - q * 0.1, shadow: 'none' }); return; }
          plumFlower({ fixed: true, size: fs, x0: cx - fs / 2, y0: cy - fs / 2, x1: cx - fs / 2, y1: cy - fs / 2, r0: -50, r1: R() * 72, s0: 0, s1: 1, dur: 1.1, delay: 0.5 + q * 0.13, hold: 1.5 - q * 0.1 });
        });
      });
      // red-crowned cranes 仙鹤 gliding across with slow wingbeats implied by alternating poses
      // 丹顶鹤 in flight, side view facing right: long black neck stretched forward, small head with a red crown and pale beak,
      // a slim white body, legs trailing straight behind, and broad white wings (one raised, one lowered) edged with black flight feathers
      const CR_WING = 'M14.2 11.1C13.6 7.4 11.8 4.1 8.8 1.5 8 .9 6.9 1.3 7.1 2.3c.8 3.2 1.9 6.3 3.7 8.9z'
        + 'M13.8 12.5c-.6 3.4-2.4 6.7-5.5 9.1-.7.5-1.7.2-1.5-.8.8-3 2.3-5.9 4.3-8.3z';
      const CR_BODY = 'M6.4 12.7C7 11.3 9.6 10.5 12.6 10.6c2.2.1 3.7.6 4.2 1.4.3.6-.2 1.3-1.4 1.8-1.9.7-4.8 1-7 .8-1.5-.2-2.2-.9-2-1.9z';
      const CR_BLACK = 'M16.4 11.3c1.4-.5 2.6-1.1 3.6-1.7l.5.8c-1 .7-2.3 1.3-3.8 1.8z'
        + 'M20.1 9.4c.3-.6 1-.9 1.6-.8.6.1.9.6.8 1.1-.1.5-.6.8-1.2.8-.7 0-1.3-.4-1.2-1.1z'
        + 'M6.6 12.4C5.6 12 4.6 11.4 3.8 10.6c.4 1 1 1.8 1.8 2.4-.8 0-1.6-.2-2.3-.5.7.8 1.6 1.3 2.6 1.4z'
        + 'M7.1 2.3c.8 3.2 1.9 6.3 3.7 8.9l-1.3.3C8.2 9.4 7.1 7 6.4 4.4l.5-.1-.7-.6.6-.3-.4-.7.6-.2z'
        + 'M6.8 20.8c.8-3 2.3-5.9 4.3-8.3l1.1.2c-1.9 2.4-3.3 5.2-4.1 8.2l-.5-.4-.4.6-.5-.5z';
      const CR_LINES = 'M13.2 10.6C12.2 7.6 10.7 5 8.8 3M12.3 10.9C11.3 8.6 10 6.6 8.4 4.8M13 13.1c-.8 2.6-2.2 5-4.3 7M12.1 13.1c-.8 2-1.9 3.8-3.3 5.4'
        + 'M7.6 13.6L1.2 14.4M7.8 13.9L1.4 15M1.2 14.4l-.6-.5M1.2 14.4l-.7.3M1.4 15l-.6-.4M1.4 15l-.6.4M22.4 9.6l1.9.5';
      const nC = W < 500 ? 2 : 3;
      for (let k = 0; k < nC; k++) { const sz = Math.min(W, H) * (0.28 + k * 0.08) * (W < 500 ? 1.3 : 1), y0 = H * (0.5 + R() * 0.3);
        add({ d: CR_WING, c1: '#FFFFFF', cm: '#F6F8FA', mo: 0.55, c2: '#D3DCE6', gx1: 0, gx2: 0, d2: CR_BODY, fill2: '#FDFDFE', d5: CR_BLACK, fill5: '#16151A',
          d3: CR_LINES, stroke3: 'rgba(70,75,85,0.75)', sw3: 0.3, d4: 'M20.9 8.7c.2-.4.6-.6 1-.5.3.1.4.4.3.6-.3.2-.8.2-1.3-.1z', fill4: '#D7263D',
          size: sz, shadow: 'drop-shadow(0 6px 6px rgba(40,50,70,0.22))', x0: -sz - 80 - k * 160, y0: y0, x1: W + 60, y1: y0 - H * (0.25 + R() * 0.2), r0: -6, r1: -12, dur: 2.4 + R() * 0.4, delay: 0.3 + k * 0.35 }); }
      for (let k = 0; k < 14; k++) { const x = R() * W;
        add({ d: FLAKE, fill: 'none', stroke: '#FFFFFF', sw: 1.8, shadow: 'drop-shadow(0 0 3px rgba(200,225,255,0.95))', size: 14 + R() * 20, x0: x, y0: -50 - R() * 140, x1: x + (R() - 0.5) * 160, y1: H + 40, r0: 0, r1: 180 + R() * 180, dur: 1.8 + R() * 0.7, delay: R() * 0.5 }); }
      for (let k = 0; k < 6; k++) { const x = R() * W;
        add({ d: PLUM, c1: '#FBC3CC', c2: '#C8364F', d4: 'M10.6 11a1.4 1.4 0 1 0 2.8 0 1.4 1.4 0 0 0-2.8 0z', fill4: '#F6D35C', size: 18 + R() * 12,
          x0: x, y0: -60 - R() * 160, x1: x + (R() - 0.5) * 200, y1: H + 40, r0: R() * 90, r1: 270 + R() * 200, dur: 2 + R() * 0.6, delay: R() * 0.5 }); }
    }
    const veil = ['radial-gradient(ellipse at 40% 40%, #F4F8FC 0%, #D6E3F1 75%)', 'radial-gradient(ellipse at 40% 40%, #FBFDF5 0%, #DDECD2 75%)', 'radial-gradient(ellipse at 40% 40%, #FFF9EC 0%, #FBE2BE 75%)', 'radial-gradient(ellipse at 40% 40%, #FFF6EA 0%, #F2D3AE 75%)'][season];
    // slower and larger: everything drifts across in about 3–4 seconds
    sprites.forEach((p) => { if (!p.fixed) p.size *= 1.6; p.dur *= 1.8; p.delay *= 1.5; });
    clearTimeout(this.transT1); clearTimeout(this.transT2);
    if (this.transRaf) cancelAnimationFrame(this.transRaf);
    this.transId = id;
    let total = 0;
    sprites.forEach((p) => { total = Math.max(total, p.delay + p.dur + (p.hold || 0) + 0.8); });
    this.setState({ screen: scr, trans: { id: id, sprites: sprites, veil: veil } }, () => this.playTrans(id, sprites, 0));
    this.transT2 = setTimeout(() => { if (this.transId === id) this.setState({ trans: null }); }, Math.ceil(total * 1000) + 300);
  }

  // Runs the motion with the Web Animations API: it keeps playing smoothly even when the clock re-renders every second,
  // and never depends on the browser catching a CSS transition between two renders.
  playTrans(id, sprites, tries) {
    if (this.transId !== id) return;
    let doc; try { doc = document; } catch (e) { return; }
    const els = sprites.map((p) => doc.querySelector('[data-trs="' + p.gid + '"]'));
    const veilEl = doc.querySelector('[data-trveil="' + id + '"]');
    if ((els.some((e) => !e) || !veilEl) && tries < 30) {
      const again = () => this.playTrans(id, sprites, tries + 1);
      if (typeof requestAnimationFrame === 'function') this.transRaf = requestAnimationFrame(again); else this.transT1 = setTimeout(again, 30);
      return;
    }
    const tf = (x, y, r, s, f) => 'translate(' + x.toFixed(1) + 'px, ' + y.toFixed(1) + 'px) rotate(' + r.toFixed(1) + 'deg) scale(' + s.toFixed(3) + ') scaleX(' + f + ')';
    const W = this._W || 820, H = this._H || 1180;
    // additive transforms let wings beat on top of the flight path; only used where the browser supports them
    const canAdd = (() => { try { return typeof KeyframeEffect !== 'undefined' && 'composite' in KeyframeEffect.prototype; } catch (e) { return false; } })();
    const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
    if (veilEl && veilEl.animate) veilEl.animate([{ opacity: 0.45 }, { opacity: 0.18, offset: 0.35 }, { opacity: 0 }], { duration: 2400, easing: 'ease-out', fill: 'forwards' });
    els.forEach((el, k) => {
      if (!el || !el.animate) return;
      const p = sprites[k], hold = p.hold || 0, tot = p.dur + hold + 0.8;
      const s0 = p.s0 == null ? 1 : p.s0, s1 = p.s1 == null ? 1 : p.s1, f = p.flip || 1;
      const kind = p.d.indexOf('M2 11c4-.5') === 0 ? 'swallow' : p.d.indexOf('M11 13C9.6') === 0 ? 'butterfly' : p.d.indexOf('M12 9C8 6') === 0 ? 'dragonfly'
        : p.d.indexOf('M14.2 11.1C13.6') === 0 ? 'crane' : p.fixed ? 'grow' : (p.y1 > p.y0 ? 'fall' : 'fly');
      const seed = (k * 7.13) % 6.283;
      const frames = [];
      const motionEnd = p.dur / tot;
      if (kind === 'grow') {
        // grow with a soft overshoot, then settle with a slight sway
        frames.push({ offset: 0, transform: tf(p.x0, p.y0, p.r0, s0, f), opacity: s0 === 0 ? 0 : 1, easing: 'cubic-bezier(0.34, 1.4, 0.64, 1)' });
        frames.push({ offset: motionEnd * 0.7, transform: tf(p.x1, p.y1, p.r1 + 2, s1 * 1.06, f), opacity: 1, easing: 'ease-in-out' });
        frames.push({ offset: motionEnd, transform: tf(p.x1, p.y1, p.r1, s1, f), opacity: 1, easing: 'ease-in-out' });
        if (hold > 0.4) frames.push({ offset: (p.dur + hold * 0.5) / tot, transform: tf(p.x1, p.y1, p.r1 - 1.2, s1, f), opacity: 1, easing: 'ease-in-out' });
        frames.push({ offset: (p.dur + hold) / tot, transform: tf(p.x1, p.y1, p.r1, s1, f), opacity: 1 });
        frames.push({ offset: 1, transform: tf(p.x1, p.y1 + (p.fixed && hold > 0.4 ? 4 : 0), p.r1, s1, f), opacity: 0 });
      } else {
        // travel along a curved path: flyers bob and swoop, fallers sway like a pendulum as they drop
        const N = 14;
        const amp = kind === 'butterfly' ? H * 0.05 : kind === 'swallow' ? H * 0.035 : kind === 'crane' ? H * 0.02 : kind === 'dragonfly' ? H * 0.025 : 0;
        const waves = kind === 'butterfly' ? 3.2 : kind === 'swallow' ? 1.4 : kind === 'crane' ? 1 : kind === 'dragonfly' ? 2.4 : 2;
        const sway = kind === 'fall' ? Math.min(W, 600) * 0.06 : 0;
        for (let n = 0; n <= N; n++) {
          const t = n / N, e = ease(t);
          let x = p.x0 + (p.x1 - p.x0) * e, y = p.y0 + (p.y1 - p.y0) * e, r = p.r0 + (p.r1 - p.r0) * e;
          if (kind === 'fall') { const sw = Math.sin(t * Math.PI * 2 * waves + seed); x += sw * sway; r += sw * 22; }
          else { const b = Math.sin(t * Math.PI * 2 * waves + seed); y += b * amp; r += Math.cos(t * Math.PI * 2 * waves + seed) * (kind === 'butterfly' ? 10 : 5); }
          const fr = { offset: motionEnd * t, transform: tf(x, y, r, s0 + (s1 - s0) * e, f), opacity: 1 };
          if (n < N) fr.easing = 'linear';
          frames.push(fr);
        }
        frames.push({ offset: (p.dur + hold) / tot, transform: frames[frames.length - 1].transform, opacity: 1 });
        frames[frames.length - 1].opacity = 1;
        frames.push({ offset: 1, transform: frames[frames.length - 1].transform, opacity: 0 });
        // fade out a little before leaving the screen so nothing pops off at the edge
        const fadeStart = Math.max(0.6, motionEnd - 0.12);
        frames.forEach((fr) => { if (fr.offset > fadeStart && fr.offset <= motionEnd) fr.opacity = Math.max(0, 1 - (fr.offset - fadeStart) / (motionEnd - fadeStart + 0.0001) * 0.9); });
      }
      el.animate(frames, { duration: tot * 1000, delay: p.delay * 1000, fill: 'both' });
      // wing beats and leaf flutter, layered on top of the path
      if (canAdd) {
        const flap = kind === 'swallow' ? [{ transform: 'scaleY(1)' }, { transform: 'scaleY(0.5)' }] : kind === 'butterfly' ? [{ transform: 'scaleY(1)' }, { transform: 'scaleY(0.28)' }]
          : kind === 'dragonfly' ? [{ transform: 'scaleY(1)' }, { transform: 'scaleY(0.82)' }] : kind === 'crane' ? [{ transform: 'scaleY(1)' }, { transform: 'scaleY(0.62)' }]
          : kind === 'fall' && !/^M12 3v18/.test(p.d) ? [{ transform: 'scaleX(1)' }, { transform: 'scaleX(0.35)' }] : null;
        const period = kind === 'swallow' ? 240 : kind === 'butterfly' ? 190 : kind === 'dragonfly' ? 60 : kind === 'crane' ? 760 : 520 + (k % 5) * 90;
        if (flap) { try { el.animate(flap, { duration: period, delay: p.delay * 1000, iterations: Math.ceil((tot * 1000) / period) + 1, direction: 'alternate', easing: 'ease-in-out', composite: 'add' }); } catch (e) {} }
      }
    });
  }

  goLive() { clearInterval(this.playTimer); this.setState({ playing: false, manual: null }); }

  setLang(l) {
    this.setState({ lang: l });
    try { window.localStorage.setItem('solar-term-clock.lang', l); } catch (e) {}
  }

  terms() {
    if (!this._terms) {
      // Base list in calendar order from 冬至; rotated below so the hour mapping puts 立春 at 06:00
      this._terms = [
        { icon: 'M3.5 12.5h17c0 4.4-3.8 7.5-8.5 7.5s-8.5-3.1-8.5-7.5zM9 20l-.8 1.5h7.6L15 20M8.8 10.3a1.8 1.8 0 1 0 .01 0M12.4 9.2a1.8 1.8 0 1 0 .01 0M16 10.3a1.8 1.8 0 1 0 .01 0M6 15.5c2 1 4 1 6 0s4-1 6 0', cn: '冬至', en: 'Winter Solstice', light: '#B9C1E6', c: '#5A66A6' },
        { icon: 'M8.7 6.6a3.3 3.3 0 1 0 6.6 0a3.3 3.3 0 1 0 -6.6 0M13.8 10.3a3.3 3.3 0 1 0 6.6 0a3.3 3.3 0 1 0 -6.6 0M11.9 16.4a3.3 3.3 0 1 0 6.6 0a3.3 3.3 0 1 0 -6.6 0M5.5 16.4a3.3 3.3 0 1 0 6.6 0a3.3 3.3 0 1 0 -6.6 0M3.6 10.3a3.3 3.3 0 1 0 6.6 0a3.3 3.3 0 1 0 -6.6 0M10.4 12.0a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0 -3.2 0M12 12l0-3M12 12l2.8-.9M12 12l1.8 2.4M12 12l-1.8 2.4M12 12l-2.8-.9', cn: '小寒', en: 'Minor Cold', light: '#B5D0DF', c: '#3F6F8F' },
        { icon: 'M4 4h16v16H4zM4 10.5l6-2.5 4 5 6-3M10 8l-1.5 12M14 13l2.5 7M10 8l2-4M14 13l-6.5 2', cn: '大寒', en: 'Major Cold', light: '#CCD8EA', c: '#566996' },
        { icon: 'M3 8.5c4 .2 6.6 2.2 9 5.5 2.2-3.6 5.4-5.6 9-5.8-3.2 1.4-5.2 3.6-6.2 6.6l2.6 4.7-4.6-2.8c-1.8 1-3.8 1-5.6.2l-3.4 2 1.6-3.6C4.8 13.6 3.6 11.4 3 8.5zM14.6 11.2a.6.6 0 1 0 .01 0', cn: '立春', en: 'Start of Spring', light: '#DDEDB8', c: '#5E9A4C' },
        { icon: 'M5 13.5c-2.2 0-2.4-3.4 0-3.4.2-3.4 4.4-4.2 5.6-1.2 1.2-2.6 5.6-2.4 5.8 1 2.2-.6 3.8 1.6 2.8 3.6M8.5 11c0-1.3 1.8-1.4 1.8-.1M13.5 10.6c0-1.3 1.8-1.4 1.8-.1M8 16.5l-1 3.5M12 16.5l-1 3.5M16 16.5l-1 3.5', cn: '雨水', en: 'Rain Water', light: '#C6E6DE', c: '#367F7A' },
        { icon: 'M4 20V4h16v16H7V7h10v10H10v-7h4v4', cn: '惊蛰', en: 'Awakening of Insects', light: '#F5E6AA', c: '#C0922A' },
        { icon: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M12 3a4.5 4.5 0 0 0 0 9a4.5 4.5 0 0 1 0 9M12 6.8a.9.9 0 1 0 .01 0M12 16.4a.9.9 0 1 0 .01 0', cn: '春分', en: 'Spring Equinox', light: '#FAD9E0', c: '#CF6F86' },
        { icon: 'M3 3.5c6 .5 10 4 11.5 10M6.5 4.4c-.4 4 .4 8-.6 12M9.8 6c-.2 4 .6 7.4-.4 11.4M12.8 8.6c0 3.4.8 6.4 0 9.6M6 10l-1.6 1.4M6.4 14l1.6 1.2M9.6 11.6l-1.6 1.2M10 15.4l1.6 1M12.8 13l1.6 1', cn: '清明', en: 'Pure Brightness', light: '#D3EBC6', c: '#4F8F57' },
        { icon: 'M12 7.6c-2-3-6.4-2-6.4 1.6 0 4 3 6.4 6.4 6.4s6.4-2.4 6.4-6.4c0-3.6-4.4-4.6-6.4-1.6zM12 7.6c-1.2 2.4-1.2 4.8 0 8 1.2-3.2 1.2-5.6 0-8M7.8 10.6c1 2 2.4 3.4 4.2 5M16.2 10.6c-1 2-2.4 3.4-4.2 5M12 15.6v5.4M12 18.4c-2 0-3.6-1-4.4-2.6M12 18.4c2 0 3.6-1 4.4-2.6', cn: '谷雨', en: 'Grain Rain', light: '#E5F0CC', c: '#6E9C45' },
        { icon: 'M12 3.5a4 4 0 1 0 0 8a4 4 0 1 0 0-8M3 15.5c1.5-1.6 3-1.6 4.5 0s3 1.6 4.5 0 3-1.6 4.5 0 3 1.6 4.5 0M3 19.5c1.5-1.6 3-1.6 4.5 0s3 1.6 4.5 0 3-1.6 4.5 0 3 1.6 4.5 0M7.5 15.5c0-1 .8-1.6 1.6-1.2M16.5 15.5c0-1 .8-1.6 1.6-1.2', cn: '立夏', en: 'Start of Summer', light: '#FFDCBC', c: '#DD7743' },
        { icon: 'M12 22V7M12 7c-1.6-1-1.6-3.4 0-5 1.6 1.6 1.6 4 0 5M12 11c-2.6 0-3.8-1.6-3.8-3.4 2.6 0 3.8 1.6 3.8 3.4M12 11c2.6 0 3.8-1.6 3.8-3.4-2.6 0-3.8 1.6-3.8 3.4M12 15c-2.6 0-3.8-1.6-3.8-3.4 2.6 0 3.8 1.6 3.8 3.4M12 15c2.6 0 3.8-1.6 3.8-3.4-2.6 0-3.8 1.6-3.8 3.4M12 19c-2.6 0-3.8-1.6-3.8-3.4 2.6 0 3.8 1.6 3.8 3.4M12 19c2.6 0 3.8-1.6 3.8-3.4-2.6 0-3.8 1.6-3.8 3.4', cn: '小满', en: 'Grain Buds', light: '#F8EAB0', c: '#C29C33' },
        { icon: 'M2.5 10.5L12 4l9.5 6.5zM12 4V2.8M6 10.5c1.6 1 4 1.6 6 1.6s4.4-.6 6-1.6M6 21v-5M6 16c-1.2-.4-1.8-1.4-1.8-2.4M10 21v-6M10 15c1.2-.6 1.8-1.4 1.8-2.4M14 21v-6M18 21v-5M18 16c1.2-.4 1.8-1.4 1.8-2.4M3 21h18', cn: '芒种', en: 'Grain in Ear', light: '#EDDFA8', c: '#9E8233' },
        { icon: 'M12 7.5a4.5 4.5 0 1 0 0 9a4.5 4.5 0 1 0 0-9M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8M12 10c-1.2 0-1.2 2 0 2s1.2 2 0 2', cn: '夏至', en: 'Summer Solstice', light: '#FFC7A8', c: '#D9472E' },
        { icon: 'M12 18.5c-1.6-3-1.6-7.6 0-11.5 1.6 3.9 1.6 8.5 0 11.5zM12 18.5c-3-.4-5.6-3-6-7.4 3 .6 5 3.4 6 7.4zM12 18.5c3-.4 5.6-3 6-7.4-3 .6-5 3.4-6 7.4zM12 18.5c-4 1-7 0-9-2.4M12 18.5c4 1 7 0 9-2.4M12 18.5V22', cn: '小暑', en: 'Minor Heat', light: '#FAD6C6', c: '#CC5D48' },
        { icon: 'M12 21L3.2 9.2a12 12 0 0 1 17.6 0zM12 21L6.6 6.4M12 21l-1.8-15.6M12 21V5.2M12 21l1.8-15.6M12 21l5.4-14.6M5.4 12.2a8.6 8.6 0 0 1 13.2 0', cn: '大暑', en: 'Major Heat', light: '#FAC6B0', c: '#D0553F' },
        { icon: 'M12 21.5v-7.5M12 14C7 14 3 10 3 4.6c3 2 6 2 9 0 3 2 6 2 9 0C21 10 17 14 12 14zM12 4.6V14M8 7.4l2 4.6M16 7.4l-2 4.6', cn: '立秋', en: 'Start of Autumn', light: '#F6E0A8', c: '#C98F33' },
        { icon: 'M8 12h8l-1.4 4.4H9.4zM9 12c0-2.4 1.4-4.6 3-6 1.6 1.4 3 3.6 3 6M12 6V4.4M3 19c1.5-1.4 3-1.4 4.5 0s3 1.4 4.5 0 3-1.4 4.5 0 3 1.4 4.5 0M12 8.6c-.6.8-.6 1.8 0 2.4', cn: '处暑', en: 'End of Heat', light: '#EECFAB', c: '#A86A39' },
        { icon: 'M5 21C7 14 11 8 19 3c-5 5-8 10-9.6 18M15 10.4s-2 2.4-2 3.8a2 2 0 0 0 4 0c0-1.4-2-3.8-2-3.8zM8.6 6s-1.6 2-1.6 3.2a1.6 1.6 0 0 0 3.2 0C10.2 8 8.6 6 8.6 6z', cn: '白露', en: 'White Dew', light: '#E5F0EE', c: '#7FA8A3' },
        { icon: 'M12 2.8c1 0 1.4 1 2.2 1.2s1.8-.4 2.6.2.4 1.6 1 2.4 1.8.8 2 1.8-.8 1.6-.8 2.6.8 1.8.4 2.6-1.4.6-2 1.4-.2 1.8-1 2.4-1.8-.4-2.6 0-1.2 1.4-2.2 1.4-1.4-1-2.2-1.4-1.8.4-2.6 0-.2-1.6-1-2.4-1.8-.8-2-1.8.8-1.8.8-2.6-.8-1.8-.4-2.6 1.4-.6 2-1.4.2-1.8 1-2.4 1.8.4 2.6 0S11 2.8 12 2.8zM12 7a5 5 0 1 0 0 10a5 5 0 1 0 0-10M12 9.5v5M9.5 12h5', cn: '秋分', en: 'Autumn Equinox', light: '#F4CDA4', c: '#B4592B' },
        { icon: 'M12 9.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5M12 9.5V3M12 14.5V21M9.5 12H3M14.5 12H21M10.2 10.2L5.6 5.6M13.8 13.8l4.6 4.6M10.2 13.8l-4.6 4.6M13.8 10.2l4.6-4.6M11 9.7L9.4 3.6M13 14.3l1.6 6.1M9.7 13L3.6 14.6M14.3 11l6.1-1.6', cn: '寒露', en: 'Cold Dew', light: '#DED3EE', c: '#7462A3' },
        { icon: 'M4.5 14a7.5 6.5 0 1 0 15 0a7.5 6.5 0 1 0-15 0M7.6 8.6c1.4.4 3-.2 4.4-1.6 1.4 1.4 3 2 4.4 1.6M12 7V3.5M12 3.5c1.2-.8 2.6-.6 3.4.4M8.6 13.6c.6-1.6 1.8-2.4 3-2.6', cn: '霜降', en: 'Frost Descent', light: '#EAE4DA', c: '#8E806C' },
        { icon: 'M8 3.5h8M9 3.5v2.2C6.5 7 5 9 5 12v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6c0-3-1.5-5-4-6.3V3.5M5 11.5h14M5 15h14M8 11.5v3.5h2.5v-2h2v2H16v-3.5', cn: '立冬', en: 'Start of Winter', light: '#C7DCE3', c: '#4F7A8A' },
        { icon: 'M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9M12 3c-1.8 0-1.8 2.4 0 2.4M12 21c1.8 0 1.8-2.4 0-2.4M4.2 7.5c-.9 1.6 1.2 2.8 2.1 1.2M19.8 16.5c.9-1.6-1.2-2.8-2.1-1.2M4.2 16.5c.9 1.6 3 .4 2.1-1.2M19.8 7.5c-.9-1.6-3-.4-2.1 1.2', cn: '小雪', en: 'Minor Snow', light: '#E6EFF4', c: '#7FA2BA' },
        { icon: 'M3 21L20 4M7 17l-2.5-4.5M10 14l-1.5-5M13 11l-.5-5M9 18.5l4.5 1M12 15.5l5 .5M15 12.5l4.5-.5M4 12a1.6 1.6 0 1 0 2.8-1.4M8 8.2a1.6 1.6 0 1 0 2.6-1.6M17 15a1.6 1.6 0 1 0 2.8 1', cn: '大雪', en: 'Major Snow', light: '#F1F4F7', c: '#94A9BC' }
      ];
      this._terms = this._terms.slice(21).concat(this._terms.slice(0, 21));
    }
    return this._terms;
  }

  strings(zh) {
    return zh ? {
      hexLabel: '二十四节气', title: '二十四节气钟', tagline: '一日如一年，一时一节气', langLabel: '切换语言',
      schedule: '每日节令', friends: '好友', back: '返回时钟',
      dragHint: '拖动指针，调到任意时刻', dragLabel: '拖动时钟指针设置时间', musicOff: '节气音乐', musicPlaying: '正在播放', tipTitle: '时令建议', useTips: '填入建议', now: '此刻', tzLabel: '时区', live: '回到现在', scrub: '调时', play: '播放', pause: '暂停',
      scheduleSub: '一时一节气，写下你想做的事。', placeholder: '写点什么…',
      friendsSub: '看看朋友们正处在哪个节气时辰，和他们聊聊。', you: '你的此刻', nowPlan: '此刻计划：',
      chat: '聊天', backToFriends: '返回好友列表', typing: '对方正在输入…', msgLabel: '输入消息', msgPlaceholder: '写点什么…', send: '发送'
    } : {
      hexLabel: '24 Solar Terms', title: 'Solar Term Clock', tagline: 'A day like a year, one term each hour', langLabel: 'Switch language',
      schedule: 'Daily Schedule', friends: 'Friends', back: 'Back to clock',
      dragHint: 'Drag the hands to set any time', dragLabel: 'Drag the clock hand to set the time', musicOff: 'Term music', musicPlaying: 'Playing', tipTitle: 'Suggestion for this period', useTips: 'Use suggestions', now: 'Now', tzLabel: 'Time zone', live: 'Back to now', scrub: 'Set time', play: 'Play', pause: 'Pause',
      scheduleSub: 'Each hour is one solar term — write what you want to do.', placeholder: 'Add a plan…',
      friendsSub: 'See which solar-term hour your friends are in, and chat.', you: 'You right now', nowPlan: 'Now: ',
      chat: 'Chat', backToFriends: 'Back to friends', typing: 'typing…', msgLabel: 'Message', msgPlaceholder: 'Write a message…', send: 'Send'
    };
  }

  // Flat illustrated badges, one small round picture per solar term
  badgeFor(cn) {
    if (!this._badges) {
      const f = (n) => (Math.round(n * 100) / 100).toString();
      const c = (x, y, r) => 'M' + f(x - r) + ' ' + f(y) + 'a' + f(r) + ' ' + f(r) + ' 0 1 0 ' + f(2 * r) + ' 0a' + f(r) + ' ' + f(r) + ' 0 1 0 ' + f(-2 * r) + ' 0Z';
      const rect = (x, y, w, h) => 'M' + f(x) + ' ' + f(y) + 'h' + f(w) + 'v' + f(h) + 'h' + f(-w) + 'Z';
      const poly = (pts) => 'M' + pts.map((q) => f(q[0]) + ' ' + f(q[1])).join('L') + 'Z';
      const line = (x1, y1, x2, y2, w) => { const dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy) || 1, nx = -dy / L * w / 2, ny = dx / L * w / 2;
        return poly([[x1 + nx, y1 + ny], [x2 + nx, y2 + ny], [x2 - nx, y2 - ny], [x1 - nx, y1 - ny]]); };
      const leaf = (x, y, len, wid, ang) => { const a = ang * Math.PI / 180, ux = Math.sin(a), uy = -Math.cos(a), vx = Math.cos(a), vy = Math.sin(a), h = len / 2;
        const P = (u, v) => f(x + u * ux + v * vx) + ' ' + f(y + u * uy + v * vy);
        return 'M' + P(-h, 0) + 'C' + P(-h / 3, wid) + ' ' + P(h / 3, wid) + ' ' + P(h, 0) + 'C' + P(h / 3, -wid) + ' ' + P(-h / 3, -wid) + ' ' + P(-h, 0) + 'Z'; };
      const flower = (x, y, pr) => { let d = ''; for (let k = 0; k < 5; k++) { const a = k * 72 * Math.PI / 180; d += c(x + pr * Math.sin(a), y - pr * Math.cos(a), pr * 0.85); } return d; };
      const drop = (x, y, s) => 'M' + f(x) + ' ' + f(y - s * 1.7) + 'C' + f(x + s) + ' ' + f(y - s * 0.4) + ' ' + f(x + s) + ' ' + f(y + s * 0.9) + ' ' + f(x) + ' ' + f(y + s * 0.9) + 'C' + f(x - s) + ' ' + f(y + s * 0.9) + ' ' + f(x - s) + ' ' + f(y - s * 0.4) + ' ' + f(x) + ' ' + f(y - s * 1.7) + 'Z';
      const flake = (x, y, r, w) => { let d = ''; for (let k = 0; k < 3; k++) { const a = k * 60 * Math.PI / 180, dx = Math.cos(a) * r, dy = Math.sin(a) * r; d += line(x - dx, y - dy, x + dx, y + dy, w); }
        for (let k = 0; k < 6; k++) { const a = k * 60 * Math.PI / 180, bx = x + Math.cos(a) * r * 0.6, by = y + Math.sin(a) * r * 0.6;
          [-40, 40].forEach((o) => { const b = a + o * Math.PI / 180; d += line(bx, by, bx + Math.cos(b) * r * 0.35, by + Math.sin(b) * r * 0.35, w * 0.8); }); } return d; };
      const rays = (x, y, r1, r2, n, w) => { let d = ''; for (let k = 0; k < n; k++) { const a = k * 2 * Math.PI / n, ca = Math.cos(a), sa = Math.sin(a);
        d += poly([[x + r1 * ca - w * sa, y + r1 * sa + w * ca], [x + r2 * ca, y + r2 * sa], [x + r1 * ca + w * sa, y + r1 * sa - w * ca]]); } return d; };
      const cloud = (x, y, s) => c(x - 3 * s, y, 2.6 * s) + c(x, y - 1.4 * s, 3.4 * s) + c(x + 3.2 * s, y + 0.2 * s, 2.4 * s) + rect(x - 3 * s, y, 6.2 * s, 2.6 * s);
      let willow = '', willowL = '';
      [[6.5, 17], [10.5, 20], [14.5, 18], [18.5, 14]].forEach((q) => { willow += line(q[0], -1, q[0] + 0.6, q[1], 0.5); for (let y = 3; y < q[1]; y += 3.2) willowL += leaf(q[0] + 0.3 + (y % 2 ? 1.2 : -1.2), y + 1, 3, 0.9, y % 2 ? 40 : -40); });
      let ears = '', ears2 = '';
      [[9, 6], [15, 7.5]].forEach((q) => { for (let k = 0; k < 4; k++) { ears += leaf(q[0] - 1.1, q[1] + k * 2.3, 2.8, 1, -30); ears2 += leaf(q[0] + 1.1, q[1] + k * 2.3, 2.8, 1, 30); } ears += line(q[0], q[1] + 7, q[0] + (q[0] < 12 ? -1 : 1), 22, 0.7); });
      let stalks = '', grains = '';
      [[7, 7], [12, 4.5], [17, 6.5]].forEach((q) => { stalks += line(q[0], q[1] + 4, q[0], 19, 0.7); for (let k = 0; k < 4; k++) { grains += leaf(q[0] - 1, q[1] + k * 1.8, 2.4, 0.9, -25) + leaf(q[0] + 1, q[1] + k * 1.8, 2.4, 0.9, 25); } grains += line(q[0], q[1], q[0], q[1] - 3, 0.4); });
      let mum = ''; for (let k = 0; k < 14; k++) { const a = k * 360 / 14, r = a * Math.PI / 180; mum += leaf(12 + 4.2 * Math.sin(r), 11 - 4.2 * Math.cos(r), 5, 1.2, a); }
      const swallow = (x, y, s) => leaf(x - 1.6 * s, y, 4.2 * s, 1.1 * s, -62) + leaf(x + 1.6 * s, y, 4.2 * s, 1.1 * s, 62) + c(x, y + 0.4 * s, 0.9 * s) + poly([[x - 0.5 * s, y + 1 * s], [x, y + 3 * s], [x + 0.5 * s, y + 1 * s]]);
      const B = {
        '立冬': ['#B9C4D0', [[rect(0, 18, 24, 7), '#E6EBEF'], [line(12, 19, 12, 7, 1.3) + line(12, 14.5, 8.2, 10.6, 0.9) + line(12, 12.2, 15.8, 8.6, 0.9) + line(12, 10, 9.4, 6.8, 0.8) + line(12, 16, 15.4, 13, 0.8) + line(9, 11.4, 7.2, 10.8, 0.6) + line(15, 9.4, 16.8, 9.8, 0.6), '#3E4752'], [c(7.6, 10.6, 0.9) + c(16, 8.4, 0.8) + c(9.4, 6.6, 0.7) + c(15.4, 12.9, 0.7), '#F2F4F6'], [c(5, 5, 0.5) + c(18.5, 4.5, 0.5) + c(20, 12, 0.4), '#FFFFFF']]],
        '小雪': ['#BCCBE0', [[rect(0, 19.5, 24, 5), '#DCE6F0'], [flake(12, 11, 5.6, 1), '#FFFFFF'], [c(5, 6.5, 0.8) + c(18.5, 5.5, 0.7) + c(6, 15.5, 0.6) + c(18.2, 15.6, 0.8) + c(3.6, 11, 0.5) + c(20.6, 10.6, 0.5), '#CFE0F2']]],
        '大雪': ['#BCCDDD', [[poly([[1, 21], [9.6, 7.6], [13.6, 13.2], [16.4, 9.8], [23, 21]]), '#FFFFFF'], [poly([[9.6, 7.6], [7.4, 21], [12.4, 21]]) + poly([[16.4, 9.8], [15.4, 21], [18.8, 21]]), '#A4BAD1'], [rect(0, 19, 24, 6), '#F4F7FA'], [c(5, 5.6, 0.9) + c(9, 3.6, 0.7) + c(17.2, 4.4, 0.8) + c(20.6, 7.6, 0.6) + c(13.4, 5.6, 0.6) + c(3, 10, 0.5), '#FFFFFF']]],
        '冬至': ['#C9CBE2', [[c(13.6, 8.4, 4.4), '#F3D98B'], [c(15.6, 7.3, 3.9), '#2E3559'], ['M4.4 15.4h15.2c0 3.3-3.3 5.8-7.6 5.8s-7.6-2.5-7.6-5.8z', '#E9E2D2'], [c(9.3, 15, 1.7) + c(12.4, 14.4, 1.8) + c(15.4, 15.1, 1.6), '#FFFFFF'], [c(5.4, 6, 0.5) + c(8.4, 3.6, 0.4) + c(19.6, 12.6, 0.4) + c(4, 11, 0.35), '#F3D98B'], [rect(4, 15.4, 16, 0.8), '#C9BFA8']]],
        '小寒': ['#E8E4DC', [[line(1.5, 20.5, 12, 11.4, 1.3) + line(12, 11.4, 21.5, 6.6, 1) + line(8.8, 14.2, 10.4, 6.6, 0.8) + line(15.5, 9.6, 17.6, 13.4, 0.7), '#5E4134'], [flower(12.6, 10.6, 1.7) + flower(18.4, 7.4, 1.4) + flower(10.4, 6.6, 1.3) + flower(6.2, 16.4, 1.5) + flower(17.8, 13.8, 1.1), '#D24A5C'], [c(12.6, 10.6, 0.6) + c(18.4, 7.4, 0.5) + c(10.4, 6.6, 0.5) + c(6.2, 16.4, 0.55) + c(17.8, 13.8, 0.4), '#F6D35C'], [c(4, 6, 0.6) + c(20, 18, 0.5) + c(14, 19.5, 0.5), '#FFFFFF']]],
        '大寒': ['#C8CACA', [[rect(0, 18.5, 24, 6), '#E4E4E2'], [line(1, 16.8, 23, 13.6, 1.1), '#3A332E'], [rect(4, 14.8, 6, 1) + rect(15, 12.9, 5, 0.9), '#FFFFFF'], ['M8.6 14.4c-.4-3.2 2.4-5.8 5.6-5.4l2.6-1.8-.5 2.4c.9 1.4.6 3.4-.8 4.6-1.8 1.6-4.8 1.4-6.6.4l-2.4 1.6z', '#1E1E1E'], [c(15.4, 9.5, 0.45), '#F5F5F5'], [c(5, 5, 0.6) + c(9, 3.4, 0.5) + c(19, 6, 0.6) + c(21, 10, 0.4) + c(3, 10, 0.4), '#FFFFFF']]],
        '立春': ['#DDE8C6', [[rect(0, 16.5, 24, 8), '#E2BE4C'], [line(12, 17, 12, 10.4, 1), '#5E9E40'], [leaf(9.2, 10.2, 6.4, 2.4, -58) + leaf(14.9, 9.6, 7, 2.5, 58), '#7DBB55'], [line(9.2, 10.2, 7, 11.6, 0.3) + line(14.9, 9.6, 17.4, 8.4, 0.3), '#5E9E40'], [c(5.6, 19.4, 0.7) + c(16.5, 20.6, 0.6) + c(19.6, 18.4, 0.45) + c(9.6, 21.4, 0.5), '#C49A32']]],
        '雨水': ['#AFC0CC', [[rect(0, 19.5, 24, 5), '#8FA6B6'], [cloud(12, 8.2, 1.05), '#FFFFFF'], [drop(7.6, 16, 1.1) + drop(11.8, 18.4, 1.2) + drop(16.2, 15.6, 1.1), '#4E79A8'], [c(6, 21, 1.2) + c(14, 21.6, 1.5), '#B7C9D6']]],
        '惊蛰': ['#BDB9D6', [[rect(0, 18, 24, 7), '#6E8E5A'], [cloud(11.5, 7.2, 1), '#615E8C'], [poly([[13.4, 8.8], [9, 15], [12, 15], [10.2, 20.6], [16.4, 12.6], [13.2, 12.6], [15, 8.8]]), '#F7D55E'], [c(6.4, 18.4, 1.3) + c(18, 19, 1.1), '#C9433B'], [c(6.1, 18, 0.35) + c(6.8, 18.8, 0.3) + c(17.7, 18.7, 0.3) + c(18.3, 19.3, 0.3) + line(6.4, 17.1, 6.4, 19.7, 0.25) + line(18, 17.9, 18, 20.1, 0.25), '#1E1E1E']]],
        '春分': ['#EED3D6', [[line(2, 19, 13, 12, 1) + line(13, 12, 22, 9.5, 0.8) + line(8, 15.4, 9.6, 9.6, 0.6), '#7A5345'], [flower(9.6, 9.4, 1.9) + flower(15.6, 11, 1.7) + flower(20.4, 9.2, 1.4) + flower(5.6, 16.6, 1.5), '#FFFFFF'], [c(9.6, 9.4, 0.7) + c(15.6, 11, 0.6) + c(20.4, 9.2, 0.5) + c(5.6, 16.6, 0.55), '#E26D86'], [swallow(13.5, 5, 0.9), '#2B2F3A'], [c(4, 8, 0.6) + c(19, 17, 0.7) + c(12, 19.5, 0.5), '#E99AAA']]],
        '清明': ['#BFD9CB', [[rect(0, 19.5, 24, 5), '#8DBA8E'], [willow, '#5E8F5A'], [willowL, '#7DB872'], [swallow(15.6, 8.6, 0.85), '#2B2F3A']]],
        '谷雨': ['#E8C3C8', [[leaf(6.6, 17.6, 6.6, 2.2, -45) + leaf(17.4, 17.6, 6.6, 2.2, 45) + leaf(12, 20, 5, 1.6, 0), '#6E9C55'], [c(12, 11, 6), '#E0708D'], [c(12, 11, 4.1) + c(8.6, 9, 2) + c(15.4, 9, 2), '#C9476A'], [c(12, 11, 1.5), '#F6D35C'], [drop(5, 6, 0.6) + drop(19, 5, 0.6) + drop(20, 13, 0.5), '#FFFFFF']]],
        '立夏': ['#A9D3D3', [[rect(0, 18.5, 24, 6), '#78B865'], [c(15.6, 7.4, 3.8), '#F7C948'], [cloud(9.2, 12.4, 0.85), '#FFFFFF'], [c(5, 19.8, 1.2) + c(19, 20.4, 1.4), '#5E9E4C']]],
        '小满': ['#E5E1A6', [[rect(0, 20, 24, 5), '#B5B85A'], [ears, '#9BB045'], [ears2, '#BCC95A'], [c(19.5, 5, 1.6), '#F6D35C']]],
        '芒种': ['#E3D29C', [[rect(0, 19, 24, 6), '#8F7034'], [stalks, '#A9822B'], [grains, '#D4AA40'], [c(4, 21, 0.6) + c(10, 22, 0.5) + c(18, 21.4, 0.6), '#5E9E40']]],
        '夏至': ['#EFB09C', [[rays(12, 12, 6.2, 10, 12, 1.2), '#F7A35C'], [c(12, 12, 5.2), '#EE5F38'], [c(10.4, 10.4, 1.6), '#F7A35C']]],
        '小暑': ['#9CCDBA', [[c(12, 21.5, 9.5), '#4F9A6E'], [line(12, 21.5, 12, 13, 0.4) + line(12, 21.5, 6, 15.4, 0.4) + line(12, 21.5, 18, 15.4, 0.4), '#3E7F58'], [c(12, 13.6, 3.8) + c(10, 10.2, 1.7) + c(14, 10.2, 1.7), '#8CC05C'], [c(10, 10, 0.9) + c(14, 10, 0.9), '#FFFFFF'], [c(10, 10, 0.45) + c(14, 10, 0.45) + line(10.6, 14.6, 13.4, 14.6, 0.35), '#1E1E1E'], [leaf(19, 6.4, 4.8, 1.6, 20) + leaf(17.4, 7, 4.2, 1.4, -25), '#F39AAE']]],
        '大暑': ['#F1DCA8', [['M3.4 12h17.2a8.6 8.6 0 0 1-17.2 0z', '#4E9A4A'], ['M4.8 12h14.4a7.2 7.2 0 0 1-14.4 0z', '#EF5050'], [leaf(9, 14.4, 1.6, 0.6, 20) + leaf(12, 16, 1.6, 0.6, 0) + leaf(15, 14.4, 1.6, 0.6, -20) + leaf(10.6, 17.4, 1.4, 0.5, 10) + leaf(13.6, 17.4, 1.4, 0.5, -10), '#2B2B2B'], [c(18.6, 5.4, 2.4), '#F49A32'], [rays(18.6, 5.4, 3, 4.4, 8, 0.5), '#F49A32']]],
        '立秋': ['#E9A955', [['M12 3.4l1.6 4.2 3.4-1.4-.8 4 4.2.6-2.8 3 2.2 3.2-4-.6.1 4.2-3.9-2.6-3.9 2.6.1-4.2-4 .6 2.2-3.2-2.8-3 4.2-.6-.8-4 3.4 1.4z', '#CF5128'], [line(12, 12, 12, 21.4, 0.8) + line(12, 11, 8, 7.6, 0.35) + line(12, 11, 16, 7.6, 0.35) + line(12, 11, 12, 5, 0.35), '#8C3A1C'], [leaf(5, 18, 3.4, 1.2, 40) + leaf(19.5, 17, 3, 1.1, -30), '#F3D27A']]],
        '处暑': ['#C2BBA0', [[rect(0, 19, 24, 6), '#9EA77A'], [leaf(9, 9.4, 7.4, 1.7, -70) + leaf(15, 9.4, 7.4, 1.7, 70) + leaf(9.4, 12.2, 6, 1.4, -110) + leaf(14.6, 12.2, 6, 1.4, 110), '#F4F1E6'], [line(12, 7.2, 12, 19, 1.2), '#3F5E73'], [c(12, 6.8, 1.2), '#3F5E73'], [line(4, 19, 4.6, 14, 0.5) + line(6.4, 19, 7.4, 15, 0.5) + line(19, 19, 18.4, 14.6, 0.5), '#6F7E4A']]],
        '白露': ['#B5D0CB', [[leaf(9, 15, 15, 2.2, 10) + leaf(15.6, 16, 12, 2, -15) + leaf(5, 18, 8, 1.4, -25), '#4E7F5F'], [c(10.4, 9.4, 1.4) + c(14.4, 13.6, 1.2) + c(8.4, 15.6, 1) + c(17, 18.4, 0.9) + c(4.6, 16, 0.7), '#FFFFFF'], [c(9.9, 8.9, 0.4) + c(14, 13.2, 0.35), '#DDEEEA'], [swallow(18, 6, 0.75), '#2B2F3A']]],
        '秋分': ['#E3D7B0', [[c(12, 10.6, 6), '#FBEFC8'], [c(10.2, 9.2, 1.2) + c(14, 12.4, 0.9) + c(13.2, 8, 0.6), '#EAD9AE'], [line(2, 21, 9, 17, 0.7) + line(9, 17, 13, 18.6, 0.6), '#2E3550'], [c(4.6, 19.6, 0.9) + c(6.6, 18.4, 0.7) + c(9.4, 17.4, 0.8) + c(11.6, 18.4, 0.7), '#F2C14E'], [c(5.2, 5.6, 0.5) + c(19, 4.8, 0.4) + c(20, 15, 0.4), '#FBEFC8']]],
        '寒露': ['#D4B266', [[leaf(6.5, 19, 6, 1.8, -50) + leaf(17.5, 19, 6, 1.8, 50) + line(12, 15, 12, 23, 0.7), '#5E7F3A'], [mum, '#F7DA7A'], [c(12, 11, 2.2), '#B9772E'], [drop(4.4, 6.4, 0.6) + drop(19.6, 5, 0.6), '#FFFFFF']]],
        '霜降': ['#C27750', [[c(9.4, 14, 4.4) + c(15.8, 12.6, 3.8), '#F49A42'], [leaf(9.4, 9.8, 3, 1, -60) + leaf(9.4, 9.8, 3, 1, 60) + leaf(15.8, 8.9, 2.6, 0.9, -60) + leaf(15.8, 8.9, 2.6, 0.9, 60), '#4E6B32'], [c(5, 5, 0.6) + c(8.5, 3.6, 0.5) + c(19.5, 5.4, 0.6) + c(20.5, 18.5, 0.5) + c(4, 20, 0.5), '#FFFFFF'], [c(8, 12.6, 1) + c(14.8, 11.4, 0.8), '#F8C27C'], [line(2, 21.4, 22, 20.4, 0.9), '#F2EEE6']]]
      };
      this._badges = {};
      let si = 0;
      Object.keys(B).forEach((k) => {
        const o = { bg: B[k][0] };
        for (let n = 0; n < 6; n++) { const pt = B[k][1][n]; o['p' + n] = pt ? pt[0] : ''; o['f' + n] = pt ? pt[1] : 'none'; }
        let sp = ''; si++;
        for (let n = 0; n < 16; n++) { const a = Math.sin(si * 31.7 + n * 12.9898) * 43758.5453, b = Math.sin(si * 17.3 + n * 78.233) * 12543.123;
          const x = 2 + (a - Math.floor(a)) * 20, y = 2 + (b - Math.floor(b)) * 20; sp += c(x, y, 0.18 + ((a * 7) % 1 + 1) % 1 * 0.25); }
        o.p6 = sp; o.f6 = 'rgba(255,255,255,0.4)';
        const rgbv = [1, 3, 5].map((q) => parseInt(o.bg.slice(q, q + 2), 16));
        o.ring = 'rgb(' + rgbv.map((v) => Math.round(v * 0.72)).join(',') + ')';
        this._badges[k] = o;
      });
    }
    return this._badges[cn];
  }

  hourTips(zh) {
    return zh ? [
      '安睡，养藏精气', '熟睡', '熟睡', '熟睡', '熟睡', '早起者可静坐冥想',
      '起床，喝一杯温水', '晨练或散步', '吃早餐', '专注做最重要的事', '工作 / 学习', '整理邮件与待办',
      '午饭，七分饱', '午休二十分钟', '学习或开会', '起身走动，晒晒太阳', '喝茶歇息', '收尾，整理今天',
      '晚饭', '饭后散步', '陪伴家人或朋友', '读书放松', '泡脚，准备睡觉', '入睡'
    ] : [
      'Sleep deeply', 'Asleep', 'Asleep', 'Asleep', 'Asleep', 'Early risers: quiet meditation',
      'Wake up, drink warm water', 'Morning walk or exercise', 'Breakfast', 'Do the most important thing', 'Work / study', 'Clear emails and to-dos',
      'Lunch, not too full', '20-minute nap', 'Study or meetings', 'Get up, move, get some sun', 'Tea break', 'Wrap up the day',
      'Dinner', 'Walk after dinner', 'Time with family or friends', 'Read and unwind', 'Soak your feet, get ready for bed', 'Fall asleep'
    ];
  }

  longitude(cn) {
    return { '春分': 0, '清明': 15, '谷雨': 30, '立夏': 45, '小满': 60, '芒种': 75, '夏至': 90, '小暑': 105, '大暑': 120, '立秋': 135, '处暑': 150, '白露': 165,
      '秋分': 180, '寒露': 195, '霜降': 210, '立冬': 225, '小雪': 240, '大雪': 255, '冬至': 270, '小寒': 285, '大寒': 300, '立春': 315, '雨水': 330, '惊蛰': 345 }[cn];
  }

  rgb(hex) { return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)); }
  hex(rgb) { return '#' + rgb.map((v) => v.toString(16).padStart(2, '0')).join(''); }
  lum(rgb) {
    const l = rgb.map((v) => { v = v / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2];
  }
  onColor(hex) { return this.lum(this.rgb(hex)) < 0.18 ? '#FFFFFF' : '#1D1A16'; }

  // [hour, top colour, bottom colour]: the page is a vertical gradient that follows the time of day
  bgAt(hf) {
    const K = [
      [0, '#071233', '#1E4FA8'], [4, '#0A1640', '#2A4E96'], [5.5, '#2B2A5E', '#6D5A8E'],
      [6.5, '#F4DCD2', '#E6DAE6'], [8, '#D9EAE4', '#F3EFE3'], [10, '#E4EFE6', '#F7F2E5'], [12, '#FAF3E2', '#F1E6CF'],
      [15, '#F5E1B8', '#EACB98'], [17, '#F1CBA0', '#E0AE80'], [18, '#D9785B', '#F0A97F'],
      [19, '#2A2357', '#5A4A8E'], [21, '#0A1640', '#22489C'], [24, '#071233', '#1E4FA8']
    ];
    const mix = (x, y, t) => { const a = this.rgb(x); const b = this.rgb(y); return a.map((v, j) => Math.round(v + (b[j] - v) * t)); };
    for (let i = 0; i < K.length - 1; i++) {
      if (hf >= K[i][0] && hf <= K[i + 1][0]) {
        const t = (hf - K[i][0]) / (K[i + 1][0] - K[i][0]);
        return [mix(K[i][1], K[i + 1][1], t), mix(K[i][2], K[i + 1][2], t)];
      }
    }
    return [this.rgb(K[0][1]), this.rgb(K[0][2])];
  }

  season(d) {
    const T = this.terms();
    const S = [[1,5,1],[1,20,2],[2,4,3],[2,19,4],[3,5,5],[3,20,6],[4,4,7],[4,20,8],[5,5,9],[5,21,10],[6,5,11],[6,21,12],[7,7,13],[7,22,14],[8,7,15],[8,23,16],[9,7,17],[9,23,18],[10,8,19],[10,23,20],[11,7,21],[11,22,22],[12,7,23],[12,21,0]];
    const y = d.getFullYear();
    const today = new Date(y, d.getMonth(), d.getDate());
    let start = new Date(y - 1, 11, 21); let idx = 0;
    for (const s of S) { const sd = new Date(y, s[0] - 1, s[1]); if (sd <= today) { start = sd; idx = s[2]; } }
    const day = Math.round((today - start) / 86400000) + 1;
    const k = (idx + 3) % 24;
    return { cn: T[k].cn, en: T[k].en, day: day };
  }

  msgFor(h, zh) {
    const M = [
      [0, 3, '夜深人静，万物安眠。', 'Deep in the night, all things rest in quiet.'],
      [3, 5, '鸡鸣将晓，星光未散。', 'The rooster will soon call; the stars still linger.'],
      [5, 7, '日出而作，晨光正好。', 'The sun rises and we begin; the morning light is kind.'],
      [7, 11, '一日之计在于晨。', 'The plan of the whole day lies in the morning.'],
      [11, 13, '日正当中，稍作休憩。', 'The sun stands high; pause and rest a while.'],
      [13, 17, '午后悠长，徐徐而行。', 'The afternoon is long; keep going, step by step.'],
      [17, 19, '日落而息，今日已有收获。', 'The sun sets and we rest, today we have gained something.'],
      [19, 21, '华灯初上，与亲友相聚。', 'The lamps are lit; gather with family and friends.'],
      [21, 24, '月上中天，宜静心安寝。', 'The moon is high; quiet the mind and get ready for sleep.']
    ];
    const m = M.find((r) => h >= r[0] && h < r[1]) || M[0];
    // Two rows: break after the first comma (Chinese) or first ; or , (English)
    if (zh) return m[2].replace('，', '，\n');
    return m[3].replace(/([;,]) /, '$1\n');
  }

  twoLines(str) {
    const w = str.split(' ');
    if (w.length < 2) return str;
    let best = 1, bestLen = 1e9;
    for (let k = 1; k < w.length; k++) { const a = w.slice(0, k).join(' ').length, b = w.slice(k).join(' ').length; if (Math.max(a, b) < bestLen) { bestLen = Math.max(a, b); best = k; } }
    return w.slice(0, best).join(' ') + '\n' + w.slice(best).join(' ');
  }

  setPlan(i, v) {
    const plans = Object.assign({}, this.state.plans, { [i]: v });
    this.setState({ plans: plans });
    try { window.localStorage.setItem('solar-term-clock.plans', JSON.stringify(plans)); } catch (e) {}
  }

  renderVals() {
    const T = this.terms();
    const pad = (n) => String(n).padStart(2, '0');
    const device = this.props.device || 'tablet';
    const mobile = device === 'mobile';
    const LAY = {
      tablet: { W: 820, H: 1180, pad: '32px 30px 36px', gCols: 'minmax(0, 1fr)', gRows: 'auto auto 1fr auto', areas: "'head' 'wheel' 'msg' 'nav'", colGap: 0, rowGap: 16, wheelBox: 760,
        titleSize: 34, small: 13, dateSize: 15, msgAlign: 'center', msgText: 'center', msgPad: 24, navH: 64, navFont: 16, navGap: 16,
        subPad: '32px 30px', subGap: 24, subTitle: 26, sCols: 'repeat(2, minmax(0, 1fr))', sRows: 'repeat(12, minmax(0, 1fr))', sFlow: 'column', sOverflow: 'visible', nameW: 112, cardPad: '18px 20px' },
      desktop: { W: 1440, H: 900, pad: '40px 64px', gCols: '800px minmax(0, 1fr)', gRows: 'auto 1fr auto', areas: "'wheel head' 'wheel msg' 'wheel nav'", colGap: 72, rowGap: 24, wheelBox: 800,
        titleSize: 40, small: 14, dateSize: 16, msgAlign: 'flex-start', msgText: 'left', msgPad: 10, navH: 64, navFont: 16, navGap: 16,
        subPad: '40px 64px', subGap: 24, subTitle: 30, sCols: 'repeat(3, minmax(0, 1fr))', sRows: 'repeat(8, minmax(0, 1fr))', sFlow: 'column', sOverflow: 'visible', nameW: 120, cardPad: '18px 24px' },
      mobile: { W: 390, H: 844, pad: '28px 20px 30px', gCols: 'minmax(0, 1fr)', gRows: 'auto auto 1fr auto', areas: "'head' 'wheel' 'msg' 'nav'", colGap: 0, rowGap: 24, wheelBox: 336,
        titleSize: 22, small: 11, dateSize: 12, msgAlign: 'center', msgText: 'center', msgPad: 8, navH: 52, navFont: 14, navGap: 12,
        subPad: '20px 16px', subGap: 16, subTitle: 22, sCols: 'minmax(0, 1fr)', sRows: 'none', sFlow: 'row', sOverflow: 'auto', nameW: 96, cardPad: '14px 16px' }
    };
    const L = Object.assign({}, LAY[device] || LAY.tablet);
    if (this.props.fitW) L.W = this.props.fitW;
    if (this.props.fitH) L.H = this.props.fitH;
    L.wheelScale = (L.wheelBox / 760).toFixed(4);
    const lang = this.state.lang || this.props.language || 'zh';
    if (lang === 'en') {
      // Cormorant and small Inter text read smaller than Chinese at the same size
      const up = (v, f) => Math.round(v * f);
      L.titleSize = up(L.titleSize, 1.15); L.small = up(L.small, 1.25); L.dateSize = up(L.dateSize, 1.2);
      L.navFont = up(L.navFont, device === 'mobile' ? 1 : 1.2); L.subTitle = up(L.subTitle, 1.2);
    }
    const zh = lang === 'zh';
    const tx = this.strings(zh);
    const nm = (t) => (zh ? t.cn : t.en);
    const brush = "'Ma Shan Zheng', 'Noto Serif SC', serif";
    const serif = zh ? brush : "'Cormorant Garamond', 'Noto Serif SC', serif";
    const sans = "'Inter', sans-serif";

    let now = this.wall(this.state.now, this.state.tz);
    if (this.state.manual != null) { const mm = Math.round(this.state.manual) % 1440; now = new Date(now.getFullYear(), now.getMonth(), now.getDate(), Math.floor(mm / 60), mm % 60, 0); }
    const ph = Number(this.props.previewHour ?? -1);
    let h = now.getHours();
    if (ph >= 0 && ph <= 23 && this.state.manual == null) h = ph;
    const m = now.getMinutes(); const s = now.getSeconds();
    const hf = h + m / 60 + s / 3600;

    const grad = this.bgAt(hf);
    const bgRgb = grad[0].map((v, j) => Math.round((v + grad[1][j]) / 2));
    const evDeepen = (hf >= 17.5 || hf < 5) && this.lum(bgRgb) >= 0.12 ? 0.5 : 0;
    const bg = this.hex(bgRgb.map((v) => Math.round(v * (1 - evDeepen))));
    const bgGrad = 'linear-gradient(180deg, ' + this.hex(grad[0]) + ' 0%, ' + this.hex(grad[1]) + ' 100%)';
    // Evening (from 17:30) and before dawn always use light text on a darkened background
    const eveningForce = hf >= 17.5 || hf < 5;
    const dark = this.lum(bgRgb) < 0.18 || eveningForce;
    const fg = dark ? '#F5EFE4' : '#1D1A16';
    const fgRgb = dark ? '245,239,228' : '29,26,22';
    const face = 'rgba(' + fgRgb + ',0.06)';
    const line = 'rgba(' + fgRgb + ',0.2)';

    // Night sky: stars fade in as the background darkens, and twinkle with the seconds
    const bgL = this.lum(bgRgb);
    const starAlpha = Math.max(0, Math.min(1, (0.16 - bgL) / 0.1));
    const rnd = (n) => { const x = Math.sin(n * 91.345 + 7.13) * 47453.5453; return x - Math.floor(x); };
    const nStars = device === 'desktop' ? 90 : device === 'mobile' ? 45 : 70;
    const stars = [];
    for (let k = 0; k < nStars; k++) {
      const sz = 1 + Math.round(rnd(k * 3 + 2) * 20) / 10;
      const tw = (k + now.getSeconds()) % 5;
      stars.push({ x: (rnd(k * 3) * L.W).toFixed(0), y: (rnd(k * 3 + 1) * L.H).toFixed(0), s: sz, g: (sz * 2).toFixed(1), o: (tw === 0 ? 0.35 : 0.6 + rnd(k * 7) * 0.4).toFixed(2) });
    }
    // Night dial: gold constellations
    const c2 = (x, y, r) => 'M' + (x - r).toFixed(1) + ' ' + y.toFixed(1) + 'a' + r + ' ' + r + ' 0 1 0 ' + (2 * r) + ' 0a' + r + ' ' + r + ' 0 1 0 ' + (-2 * r) + ' 0';
    let skyLines = '', skyDots = '';
    const cols = device === 'desktop' ? 8 : device === 'mobile' ? 3 : 5;
    const rows = device === 'desktop' ? 5 : device === 'mobile' ? 6 : 7;
    const cw = L.W / cols, chh = L.H / rows;
    for (let cx = 0; cx < cols; cx++) for (let cy = 0; cy < rows; cy++) {
      const id = cx * 17 + cy * 31 + 500;
      if (rnd(id) < 0.3) continue;
      const n = 4 + Math.floor(rnd(id + 1) * 4);
      let px = (cx + 0.2 + rnd(id + 2) * 0.3) * cw, py = (cy + 0.2 + rnd(id + 3) * 0.3) * chh;
      const pts = [[px, py]];
      for (let k = 1; k < n; k++) {
        const a = rnd(id + 10 + k) * Math.PI * 2; const d = 16 + rnd(id + 20 + k) * 28;
        px = Math.max(cx * cw + 6, Math.min((cx + 1) * cw - 6, px + Math.cos(a) * d));
        py = Math.max(cy * chh + 6, Math.min((cy + 1) * chh - 6, py + Math.sin(a) * d));
        pts.push([px, py]);
      }
      skyLines += 'M' + pts.map((q) => q[0].toFixed(1) + ' ' + q[1].toFixed(1)).join('L');
      if (n > 6) skyLines += 'M' + pts[2][0].toFixed(1) + ' ' + pts[2][1].toFixed(1) + 'L' + pts[n - 2][0].toFixed(1) + ' ' + pts[n - 2][1].toFixed(1);
      if (n > 4) skyLines += 'M' + pts[1][0].toFixed(1) + ' ' + pts[1][1].toFixed(1) + 'L' + pts[n - 1][0].toFixed(1) + ' ' + pts[n - 1][1].toFixed(1);
      pts.forEach((q, k) => { skyDots += c2(q[0], q[1], 1.6 + rnd(id + 40 + k) * 1.4); });
    }
    const sky = { lines: skyLines, dots: skyDots };

    // Enamel dial background in the colours of the current time: glowing centre, darker rim, a soft diagonal sheen
    const hx = (a) => this.hex(a);
    const mixA = (a, b, t) => a.map((v, j) => Math.round(v + (b[j] - v) * t));
    const isDark = dark;
    const deepen = eveningForce && this.lum(bgRgb) >= 0.12 ? 0.5 : 0;
    const dc0 = hx(mixA(mixA(grad[1], [255, 255, 255], isDark ? 0.08 : 0.35), [0, 0, 0], deepen));
    const dc1 = hx(mixA(isDark ? mixA(grad[1], [0, 0, 0], 0.12) : grad[1], [0, 0, 0], deepen));
    const dc2 = hx(mixA(mixA(grad[0], grad[1], 0.25), [0, 0, 0], deepen));
    const dc3 = hx(mixA(grad[0], [0, 0, 0], isDark ? 0.45 : 0.18));
    const dialBg = isDark
      ? 'linear-gradient(118deg, rgba(255,255,255,0) 38%, rgba(255,255,255,0.14) 50%, rgba(255,255,255,0) 62%), '
        + 'radial-gradient(ellipse 75% 60% at 56% 46%, ' + dc0 + ' 0%, ' + dc1 + ' 26%, ' + dc2 + ' 58%, ' + dc3 + ' 100%)'
      : 'radial-gradient(ellipse 90% 80% at 50% 42%, rgba(255,253,246,0.55) 0%, rgba(255,253,246,0) 65%), linear-gradient(180deg, ' + hx(grad[0]) + ' 0%, ' + hx(grad[1]) + ' 100%)';
    sky.lineColor = '#D9B66A'; sky.lineOp = (0.75 * starAlpha).toFixed(2);
    sky.dotColor = '#E8C877'; sky.dotOp = starAlpha.toFixed(2);
    // Daytime rice paper: distant ink-wash mountains along the bottom
    const ridge = (base, amp, seedOff) => { let d = 'M0 ' + L.H + 'L0 ' + base.toFixed(1); for (let k = 0; k <= 60; k++) { const x = L.W * k / 60; const y = base - amp * (0.55 * Math.sin(k / 6 + seedOff) + 0.3 * Math.sin(k / 2.3 + seedOff * 2) + 0.15 * Math.sin(k * 1.1 + seedOff)); d += 'L' + x.toFixed(1) + ' ' + y.toFixed(1); } return d + 'L' + L.W + ' ' + L.H + 'Z'; };
    // Morning: misty celadon paper, blue-grey mountains and a red rising sun. Afternoon: golden parchment, warm brown ink.
    const morning = hf >= 7 && hf < 11.5;
    const dawn = hf < 7;
    const sunT = Math.max(0, Math.min(1, (hf - 5.5) / 5));
    const f1 = (n) => n.toFixed(1);
    const paper = { far: ridge(L.H * 0.8, L.H * 0.07, 1.3), near: ridge(L.H * 0.9, L.H * 0.05, 4.1), alpha: (1 - starAlpha).toFixed(2), show: starAlpha < 1,
      mtn: dawn ? '#5C4A5A' : morning ? '#46585A' : hf < 13.5 ? '#4A4640' : '#5C4130',
      sun: false, sunShow: morning, ridges: true, sunX: (L.W * (0.84 + 0.06 * sunT)).toFixed(0), sunY: (L.H * (0.8 - 0.22 * sunT)).toFixed(0), sunR: Math.round(Math.min(L.W, L.H) * 0.06) };

    const sparkles = [];
    for (let k = 0; k < (device === 'mobile' ? 4 : 7); k++) {
      const sz = 12 + Math.round(rnd(k * 5 + 300) * 10);
      sparkles.push({ x: (rnd(k * 5 + 301) * (L.W - sz)).toFixed(0), y: (rnd(k * 5 + 302) * (L.H - sz)).toFixed(0), s: sz, o: (0.55 + 0.4 * Math.abs(Math.sin((now.getSeconds() + k * 3) / 3))).toFixed(2) });
    }

    const cur = Object.assign({}, T[h], { badge: this.badgeFor(T[h].cn) });
    this._termIdx = h; this._hf = hf; this._season = Math.floor(h / 6); this._W = L.W; this._H = L.H;
    const curText = this.onColor(cur.c);
    const timeStr = pad(h) + ':' + pad(m) + ':' + pad(s);

    // Painted wheel: each wedge is a watercolour-like wash (light centre, deep rim),
    // a soft highlight bloom and a season texture (winter ice lines, spring blossom dots,
    // summer heat ripples, autumn leaf hatching).
    const mixHex = (x, y, t) => { const A = this.rgb(x); const B = this.rgb(y); return this.hex(A.map((v, j) => Math.round(v + (B[j] - v) * t))); };
    const P = (r, deg) => { const a = deg * Math.PI / 180; return [(50 + r * Math.sin(a)).toFixed(2) + '%', (50 - r * Math.cos(a)).toFixed(2) + '%']; };
    const wedges = T.map((t, i) => {
      const a0 = i * 15 - 0.2; const a1 = (i + 1) * 15 + 0.2; const mid = i * 15 + 7.5;
      const p0 = P(75, a0); const p1 = P(75, a1); const b1 = P(33, mid - 3); const b2 = P(20, mid + 3);
      const mid1 = mixHex(t.light, t.c, 0.55);
      const bloom = 'radial-gradient(circle 110px at ' + b1[0] + ' ' + b1[1] + ', ' + t.light + 'CC 0%, ' + t.light + '00 70%), '
        + 'radial-gradient(circle 70px at ' + b2[0] + ' ' + b2[1] + ', rgba(255,255,255,0.35) 0%, rgba(255,255,255,0) 70%)';
      const base = 'radial-gradient(circle 340px at 50% 50%, ' + t.light + ' 30%, ' + mid1 + ' 62%, ' + t.c + ' 92%, ' + mixHex(t.c, '#1D1A16', 0.18) + ' 100%)';
      return {
        clip: 'polygon(50% 50%, ' + p0[0] + ' ' + p0[1] + ', ' + p1[0] + ' ' + p1[1] + ')',
        bg: bloom + ', ' + base
      };
    });
    // Painted art for each solar term, drawn inside its own slice
    const RAD = Math.PI / 180;
    const fx = (n) => n.toFixed(1);
    const pt = (r, deg) => [340 + r * Math.sin(deg * RAD), 340 - r * Math.cos(deg * RAD)];
    const P2 = (q) => fx(q[0]) + ' ' + fx(q[1]);
    const cXY = (x, y, rad) => 'M' + fx(x - rad) + ' ' + fx(y) + 'a' + rad + ' ' + rad + ' 0 1 0 ' + (2 * rad) + ' 0a' + rad + ' ' + rad + ' 0 1 0 ' + (-2 * rad) + ' 0';
    const circ = (r, deg, rad) => { const q = pt(r, deg); return cXY(q[0], q[1], rad); };
    const leafXY = (x, y, len, wid, ang) => {
      const a = ang * RAD; const ux = Math.sin(a), uy = -Math.cos(a), vx = Math.cos(a), vy = Math.sin(a); const h = len / 2;
      const L = (u, v) => fx(x + u * ux + v * vx) + ' ' + fx(y + u * uy + v * vy);
      return 'M' + L(-h, 0) + 'C' + L(-h / 3, wid) + ' ' + L(h / 3, wid) + ' ' + L(h, 0) + 'C' + L(h / 3, -wid) + ' ' + L(-h / 3, -wid) + ' ' + L(-h, 0) + 'Z';
    };
    const leaf = (r, deg, len, wid, rot) => { const q = pt(r, deg); return leafXY(q[0], q[1], len, wid, deg + (rot || 0)); };
    const vein = (r, deg, len, rot) => { const q = pt(r, deg); const a = (deg + (rot || 0)) * RAD; const h = len / 2 - 2;
      return 'M' + fx(q[0] - h * Math.sin(a)) + ' ' + fx(q[1] + h * Math.cos(a)) + 'L' + fx(q[0] + h * Math.sin(a)) + ' ' + fx(q[1] - h * Math.cos(a)); };
    const drop = (r, deg, sz) => { const q = pt(r, deg); const a = deg * RAD; const ux = Math.sin(a), uy = -Math.cos(a), vx = Math.cos(a), vy = Math.sin(a);
      const L = (u, v) => fx(q[0] + u * ux + v * vx) + ' ' + fx(q[1] + u * uy + v * vy);
      return 'M' + L(sz * 1.5, 0) + 'C' + L(sz * 0.4, sz * 0.9) + ' ' + L(-sz, sz) + ' ' + L(-sz, 0) + 'C' + L(-sz, -sz) + ' ' + L(sz * 0.4, -sz * 0.9) + ' ' + L(sz * 1.5, 0) + 'Z'; };
    const band = (r1, r2, a0, a1) => 'M' + P2(pt(r1, a0)) + 'A' + r1 + ' ' + r1 + ' 0 0 1 ' + P2(pt(r1, a1)) + 'L' + P2(pt(r2, a1)) + 'A' + r2 + ' ' + r2 + ' 0 0 0 ' + P2(pt(r2, a0)) + 'Z';
    const poly = (pts) => 'M' + pts.map(P2).join('L') + 'Z';
    const ln = (pts) => 'M' + pts.map(P2).join('L');
    const arc = (r, a0, a1) => 'M' + P2(pt(r, a0)) + 'A' + r + ' ' + r + ' 0 0 1 ' + P2(pt(r, a1));
    const wave = (r1, r2, deg, amp, per) => { const ps = []; for (let r = r1; r <= r2; r += 3) ps.push(pt(r, deg + amp * Math.sin(r / per))); return ln(ps); };
    const zig = (r1, r2, deg, amp, step) => { const ps = []; let k = 0; for (let r = r1; r <= r2; r += step, k++) ps.push(pt(r, deg + (k % 2 ? amp : -amp))); return ln(ps); };
    const rays = (r, deg, r1, r2, n) => { const q = pt(r, deg); let d = ''; for (let k = 0; k < n; k++) { const a = (k * 360 / n) * RAD; d += 'M' + fx(q[0] + r1 * Math.sin(a)) + ' ' + fx(q[1] - r1 * Math.cos(a)) + 'L' + fx(q[0] + r2 * Math.sin(a)) + ' ' + fx(q[1] - r2 * Math.cos(a)); } return d; };
    const star = (r, deg, sz) => rays(r, deg, 0, sz, 6);
    const blossom = (r, deg, pr) => { const q = pt(r, deg); let d = ''; for (let k = 0; k < 5; k++) { const a = (k * 72 + deg) * RAD; d += cXY(q[0] + pr * 1.1 * Math.sin(a), q[1] - pr * 1.1 * Math.cos(a), pr); } return d; };
    const petals = (r, deg, n, len, wid) => { const q = pt(r, deg); let d = ''; for (let k = 0; k < n; k++) { const ang = k * 360 / n; const a = ang * RAD; d += leafXY(q[0] + len * 0.55 * Math.sin(a), q[1] - len * 0.55 * Math.cos(a), len, wid, ang); } return d; };
    const spiral = (r, deg, turns, rmax) => { const q = pt(r, deg); const ps = []; for (let k = 0; k <= 40; k++) { const tt = k / 40; const a = tt * turns * 2 * Math.PI; const rr = 1 + tt * rmax; ps.push([q[0] + rr * Math.cos(a), q[1] + rr * Math.sin(a)]); } return ln(ps); };
    const CR = '#FFF8EC';

    const ART = {
      '立冬': (m, a0, a1, t, K) => ({ s: [[band(306, 345, a0, a1), K, 0.85], [leaf(318, m - 3, 16, 6, 80) + leaf(326, m + 3.5, 13, 5, 100), '#D9B27A', 1], [cXY(...pt(222, m - 2.5), 17), t.light, 0.95], [circ(222, m - 2.5, 8), t.c, 0.7]],
        d: arc(298, a0, a1) + circ(222, m - 2.5, 22) + ln([pt(160, m + 3), pt(200, m + 3)]) }),
      '小雪': (m, a0, a1, t, K) => ({ s: [[band(322, 345, a0, a1), CR, 0.95], [circ(160, m + 3, 4) + circ(205, m - 3.5, 5) + circ(250, m + 4, 4) + circ(300, m - 2.5, 6), CR, 0.95]],
        d: star(182, m - 3, 6) + star(232, m + 3.5, 5) + star(282, m + 3, 6) + arc(318, a0, a1) }),
      '大雪': (m, a0, a1, t, K) => ({ s: [[band(298, 345, a0, a1), CR, 0.95], [circ(298, m - 3, 14) + circ(302, m + 3.5, 12), CR, 0.95], [circ(212, m + 3.5, 7) + circ(168, m - 3, 5), CR, 0.9]],
        d: rays(240, m - 3, 2, 13, 6) + star(190, m + 3, 5) + arc(292, m - 6, m + 6) }),
      '冬至': (m, a0, a1, t, K) => ({ s: [[band(130, 172, a0, a1), K, 0.55], [circ(232, m + 1, 19), '#F3E6BE', 1], [circ(226, m + 5.2, 17), t.c, 1], [circ(308, m - 3, 9) + circ(300, m + 3.2, 8), CR, 1], [circ(320, m + 0.5, 9), '#F7CBD3', 1]],
        d: star(178, m - 3, 4) + star(272, m + 3.5, 4) + arc(334, m - 6, m + 6) }),
      '小寒': (m, a0, a1, t, K) => ({ s: [[poly([pt(198, m - 5), pt(242, m - 1), pt(214, m + 4)]), t.light, 0.95], [poly([pt(268, m + 5), pt(322, m + 1), pt(298, m - 5)]), CR, 0.85], [poly([pt(160, m), pt(186, m + 4), pt(192, m - 3)]), K, 0.6]],
        d: zig(150, 336, m + 1, 3, 14) + zig(238, 300, m - 3.5, 2, 10) }),
      '大寒': (m, a0, a1, t, K) => ({ s: [[band(318, 345, a0, a1), CR, 0.95], [poly([pt(318, m - 5.5), pt(318, m - 2.5), pt(268, m - 4)]) + poly([pt(318, m - 1.5), pt(318, m + 1.5), pt(246, m)]) + poly([pt(318, m + 2.5), pt(318, m + 5.5), pt(280, m + 4)]), CR, 0.95], [circ(190, m + 3, 10), K, 0.5]],
        d: arc(312, a0, a1) + wave(150, 228, m - 3, 1.5, 8) + ln([pt(232, m + 0.3), pt(222, m + 0.3)]) }),
      '立春': (m, a0, a1, t, K) => ({ s: [[leaf(300, m - 1.5, 46, 9, -22), '#9ACD7A', 1], [leaf(250, m + 2.5, 38, 8, 26), '#5E9E4C', 1], [leaf(205, m - 2.2, 30, 7, -32), '#C3E3A2', 1], [leaf(322, m + 4, 24, 6, 40), '#3F7F3A', 1]],
        d: wave(150, 336, m + 0.3, 1.1, 30) + vein(300, m - 1.5, 46, -22) + vein(250, m + 2.5, 38, 26) + vein(205, m - 2.2, 30, -32) }),
      '雨水': (m, a0, a1, t, K) => ({ s: [[circ(322, m - 1, 14) + circ(318, m + 3.5, 12), '#EEF7F5', 0.85], [drop(282, m - 3, 8) + drop(228, m + 3, 7), '#E6F5F2', 0.95], [drop(182, m - 2, 6), CR, 0.95]],
        d: [160, 196, 238, 262, 300].map((r, k) => ln([pt(r, m + (k % 2 ? 4 : 1)), pt(r + 12, m + (k % 2 ? 2.6 : -0.4))])).join('') }),
      '惊蛰': (m, a0, a1, t, K) => ({ s: [[poly([pt(338, m + 1.5), pt(274, m - 4.5), pt(271, m - 0.2), pt(212, m - 4.5), pt(262, m + 4.8), pt(266, m + 0.6)]), '#F7D35C', 1], [leaf(186, m + 3.2, 11, 4, 90) + leaf(302, m - 4.6, 10, 3.6, 40), K, 0.9], [circ(168, m - 3, 3) + circ(232, m + 4.8, 2.5), '#F7D35C', 1]],
        d: zig(150, 236, m + 4.6, 1.4, 12) + ln([pt(190, m + 4.2), pt(199, m + 5.6)]) + ln([pt(305, m - 4.4), pt(314, m - 5.8)]) }),
      '春分': (m, a0, a1, t, K) => ({ s: [[blossom(286, m - 2, 7.5), '#F8C6D2', 1], [blossom(210, m + 3, 6), '#FBDDE5', 1], [circ(286, m - 2, 3.6) + circ(210, m + 3, 3), '#D9587A', 1], [leaf(322, m + 3.5, 24, 5, 30) + leaf(244, m - 3.5, 18, 4, -30), '#7DB46A', 1], [circ(160, m - 3, 3.5), CR, 0.95]],
        d: wave(150, 336, m + 0.5, 2.6, 24) + spiral(326, m - 4, 1.4, 6) }),
      '清明': (m, a0, a1, t, K) => ({ s: [[leaf(300, m - 3, 28, 3.8, 0) + leaf(226, m - 2.6, 24, 3.4, 0), '#8CC77E', 1], [leaf(262, m + 2, 30, 4, 0) + leaf(190, m + 1.6, 22, 3.2, 0), '#4F8F57', 1], [leaf(322, m + 3.6, 22, 3.4, 0), '#B7DFA6', 1]],
        d: wave(150, 336, m - 0.6, 1.4, 40) + wave(160, 330, m + 2.6, 1.2, 34) + wave(170, 320, m + 5, 1, 30) }),
      '谷雨': (m, a0, a1, t, K) => ({ s: [[circ(286, m, 26), '#F4A3B5', 1], [circ(286, m, 16), '#E5738F', 1], [circ(286, m, 7), '#FBD5DE', 1], [leaf(206, m - 2, 30, 8, -25) + leaf(228, m + 3.6, 22, 6, 30), '#6E9C45', 1]],
        d: circ(286, m, 21) + circ(286, m, 11.5) + vein(206, m - 2, 30, -25) + vein(228, m + 3.6, 22, 30) }),
      '立夏': (m, a0, a1, t, K) => ({ s: [[band(318, 345, a0, a1), '#E07A4F', 0.9], [circ(278, m, 22), '#FFB46B', 1], [circ(278, m, 12), '#FFDCA0', 1], [leaf(196, m, 44, 10, 90), '#F6C79E', 0.9]],
        d: rays(278, m, 26, 36, 12) + arc(318, a0, a1) }),
      '小满': (m, a0, a1, t, K) => { let lg = '', rg = ''; for (let k = 0; k < 5; k++) { lg += leaf(184 + k * 28, m - 2.2, 15, 5, -28); rg += leaf(196 + k * 28, m + 2.2, 15, 5, 28); }
        return { s: [[band(326, 345, a0, a1), '#A88A3A', 0.8], [lg, '#E3B94A', 1], [rg, '#F5DA8E', 1]],
          d: ln([pt(156, m), pt(334, m)]) + ln([pt(170, m), pt(156, m - 2.5)]) + ln([pt(170, m), pt(156, m + 2.5)]) }; },
      '芒种': (m, a0, a1, t, K) => ({ s: [[band(312, 345, a0, a1), '#8B6A3A', 0.95], [leaf(282, m - 4, 60, 3.6, 0) + leaf(274, m + 1.6, 76, 4, 0), '#6FA94F', 1], [leaf(288, m - 1, 48, 3.4, 0) + leaf(284, m + 4.2, 56, 3.4, 0), '#B5D98A', 1], [circ(326, m - 3, 2.6) + circ(330, m + 0.5, 2.4) + circ(324, m + 4, 2.6), '#E6C27A', 1]],
        d: arc(312, a0, a1) + ln([pt(190, m - 5), pt(176, m - 6)]) + ln([pt(210, m + 5.4), pt(196, m + 6.4)]) }),
      '夏至': (m, a0, a1, t, K) => ({ s: [[circ(256, m, 30), '#F26A3D', 1], [circ(256, m, 19), '#FFC857', 1], [circ(256, m, 8), '#FFF1C4', 1]],
        d: rays(256, m, 34, 64, 16) + wave(316, 340, m - 5, 1, 4) }),
      '小暑': (m, a0, a1, t, K) => ({ s: [[circ(200, m + 1, 20), '#6FA35B', 1], [leaf(282, m - 3.4, 34, 9, -28) + leaf(282, m + 3.4, 34, 9, 28), '#F9C7D1', 1], [leaf(286, m, 40, 11, 0), '#F6A0B2', 1]],
        d: arc(322, a0, a1) + arc(332, a0, a1) + vein(286, m, 40, 0) + ln([pt(200, m + 1), pt(184, m + 5)]) }),
      '大暑': (m, a0, a1, t, K) => ({ s: [[leaf(290, m - 2, 52, 10, -8), '#E8452F', 1], [leaf(302, m + 3.2, 42, 8, 10), '#F58A3C', 1], [leaf(238, m, 30, 7, 0), '#FFC15A', 1]],
        d: wave(150, 336, m - 4.8, 1.1, 6) + wave(150, 336, m + 5.2, 1.1, 6) + wave(150, 210, m + 0.2, 1, 8) }),
      '立秋': (m, a0, a1, t, K) => ({ s: [[leaf(295, m - 2, 34, 11, 40), '#E8B64A', 1], [leaf(226, m + 3, 28, 9, -35), '#D9822F', 1], [leaf(170, m - 2, 20, 7, 70), '#F2D27A', 1]],
        d: vein(295, m - 2, 34, 40) + vein(226, m + 3, 28, -35) + vein(170, m - 2, 20, 70) + arc(330, m - 4, m + 3) }),
      '处暑': (m, a0, a1, t, K) => ({ s: [[circ(300, m - 2, 12) + circ(306, m + 2, 14) + circ(292, m + 4.4, 10), '#FFF4E6', 0.95], [circ(208, m - 2, 9) + circ(214, m + 1.6, 11), '#F6E1C6', 0.95]],
        d: spiral(252, m + 2.4, 1.6, 10) + spiral(170, m - 2.6, 1.3, 7) + wave(230, 336, m - 4.6, 1, 10) }),
      '白露': (m, a0, a1, t, K) => ({ s: [[leaf(270, m, 74, 16, 0), mixHex(t.c, '#2A1E14', 0.1), 1], [circ(300, m - 1.6, 5) + circ(262, m + 2, 4) + circ(232, m - 1.2, 3.6), '#FFFFFF', 0.95], [circ(176, m + 3, 5), CR, 0.9]],
        d: vein(270, m, 74, 0) + circ(300, m - 1.6, 7.5) + circ(262, m + 2, 6.2) }),
      '秋分': (m, a0, a1, t, K) => ({ s: [[circ(262, m, 30), '#FBEFD0', 1], [circ(255, m - 1.2, 6) + circ(270, m + 2.2, 4), '#EAD9AE', 1], [circ(322, m - 3, 3) + circ(328, m + 1, 2.6) + circ(318, m + 4, 3) + circ(190, m - 3, 2.6) + circ(198, m + 3, 3), '#F2C14E', 1]],
        d: circ(262, m, 36) + arc(338, a0, a1) }),
      '寒露': (m, a0, a1, t, K) => ({ s: [[petals(276, m, 12, 16, 3.6), '#F2C14E', 1], [circ(276, m, 6), '#B9772E', 1], [petals(196, m + 2, 10, 11, 2.6), '#F7DA8A', 1], [circ(196, m + 2, 4), '#B9772E', 1]],
        d: ln([pt(214, m + 2), pt(260, m - 0.4)]) + ln([pt(150, m + 3), pt(184, m + 2.3)]) + arc(330, a0, a1) }),
      '霜降': (m, a0, a1, t, K) => ({ s: [[band(328, 345, a0, a1), CR, 0.9], [circ(282, m - 1.6, 17), '#EE7F33', 1], [circ(222, m + 3, 12), '#F29A4A', 1], [leaf(264, m - 1.6, 14, 4, 90) + leaf(209, m + 3, 10, 3, 90), '#5B7B39', 1]],
        d: star(176, m - 3, 5) + star(318, m + 4, 4) + arc(282, m - 4.6, m - 1.6) + ln([pt(262, m - 1.6), pt(256, m - 1.6)]) })
    };
    const art = T.map((t, i) => {
      const a0 = i * 15; const a1 = a0 + 15; const m = a0 + 7.5;
      const K = mixHex(t.c, '#2A1E14', 0.35);
      const spec = (ART[t.cn] || (() => ({ s: [], d: '' })))(m, a0 - 0.5, a1 + 0.5, t, K);
      const mid1 = mixHex(t.light, t.c, 0.55);
      const o = { clip: wedges[i].clip, line: spec.d, stroke: this.lum(this.rgb(mid1)) > 0.5 ? mixHex(t.c, '#2A1E14', 0.25) : 'rgba(255,250,238,0.85)' };
      for (let k = 0; k < 6; k++) { const sh = spec.s[k]; o['d' + k] = sh ? sh[0] : ''; o['f' + k] = sh ? sh[1] : 'none'; o['o' + k] = sh ? sh[2] : 0; }
      return o;
    });

    const C = 380;
    const at = (r, deg) => { const a = deg * Math.PI / 180; return [C + r * Math.sin(a), C - r * Math.cos(a)]; };
    const slots = T.map((t, i) => {
      const deg = i * 15 + 7.5;
      const isCur = i === h;
      const labelBg = mixHex(mixHex(t.light, t.c, 0.55), t.c, 0.5);
      const tc = this.onColor(labelBg);
      const ic = at(190, deg); const lb = at(zh ? 278 : 268, deg); const dg = at(146, deg);
      const top = deg < 90 || deg > 270;
      const isz = Math.round((isCur ? 48 : 42) * (mobile ? 1.12 : 1));
      return {
        name: zh ? t.cn : this.twoLines(t.en), icon: t.icon, isz: isz, b: this.badgeFor(t.cn),
        deg: this.longitude(t.cn) + '°', dx: dg[0].toFixed(1), dy: dg[1].toFixed(1), dsize: mobile ? 16 : 12,
        iconColor: this.onColor(mixHex(t.light, t.c, 0.35)),
        textColor: tc,
        shadow: tc === '#FFFFFF' ? '0 1px 3px rgba(0,0,0,0.35)' : '0 1px 2px rgba(255,255,255,0.4)',
        ix: (ic[0] - isz / 2).toFixed(1), iy: (ic[1] - isz / 2).toFixed(1),
        lx: lb[0].toFixed(1), ly: lb[1].toFixed(1),
        rot: zh ? (top ? deg : deg - 180) : (deg < 180 ? deg - 90 : deg + 90),
        wm: zh ? 'vertical-rl' : 'horizontal-tb',
        font: zh ? serif : "'Cormorant Garamond', serif",
        size: zh ? Math.round((isCur ? 28 : 23) * (mobile ? 1.35 : 1)) : Math.round((isCur ? 25 : 22) * (mobile ? 1.15 : 1)),
        lh: zh ? 1 : 0.95,
        weight: zh ? (isCur ? 700 : 600) : 700,
        fstyle: zh ? 'normal' : 'italic',
        ls: zh ? '0.12em' : '0'
      };
    });
    const bezelNums = T.map((t, i) => {
      const p = at(360, i * 15 + 7.5);
      const isCur = i === h;
      const sz = mobile ? 44 : 34;
      return { num: pad(i), x: p[0].toFixed(1), y: p[1].toFixed(1), sz: sz, half: sz / 2, font: mobile ? 25 : 16, bg: isCur ? t.c : 'transparent', fg: isCur ? this.onColor(t.c) : fg, weight: isCur ? 800 : 600 };
    });
    const needleDeg = ((hf / 24) * 360).toFixed(2);
    const bezel = dark ? 'rgba(245,239,228,0.07)' : 'rgba(251,247,239,0.7)';

    const plans = this.state.plans || {};
    const items = T.map((t, i) => ({
      c: t.c, name: nm(t), icon: t.icon, b: this.badgeFor(t.cn), deg: this.longitude(t.cn) + '°',
      num: pad(i),
      numColor: this.onColor(t.c),
      font: zh ? serif : sans,
      size: zh ? 20 : 20,
      text: plans[i] || '',
      hint: (zh ? '建议：' : 'Try: ') + this.hourTips(zh)[i],
      label: zh ? (pad(i) + ':00 ' + t.cn + ' 的计划') : ('Plan for ' + pad(i) + ':00, ' + t.en),
      border: i === h ? '2px solid ' + t.c : '2px solid transparent',
      onEdit: (e) => this.setPlan(i, e.target.value)
    }));

    const people = [
      { zh: ['林小满', '林', '上海', '读书中'], en: ['Lin Xiaoman', 'L', 'Shanghai', 'Reading by the window'], off: 8 },
      { zh: ['田中爱子', '爱', '东京', '练琴'], en: ['Aiko Tanaka', 'A', 'Tokyo', 'Practicing piano'], off: 9 },
      { zh: ['陈雨', '陈', '成都', '准备考试'], en: ['Chen Yu', 'C', 'Chengdu', 'Exam prep week'], off: 8 },
      { zh: ['马特奥', '马', '马德里', '旅行中'], en: ['Mateo Ruiz', 'M', 'Madrid', 'Traveling'], off: 1 },
      { zh: ['萨姆', '萨', '纽约', '想念家乡的面'], en: ['Sam Okafor', 'S', 'New York', 'Missing hometown noodles'], off: -5 }
    ];
    const friends = people.map((p) => {
      const d = new Date(this.state.now + p.off * 3600000);
      const fh = d.getUTCHours();
      const t = T[fh];
      const L = zh ? p.zh : p.en;
      return {
        name: L[0], initial: L[1], city: L[2], status: L[3],
        time: pad(fh) + ':' + pad(d.getUTCMinutes()),
        term: zh ? (pad(fh) + ' 时 · ' + t.cn) : t.en,
        c: t.c, icon: t.icon, b: this.badgeFor(t.cn), numColor: this.onColor(t.c), fh: fh, cn: t.cn, en: t.en
      };
    });
    const SEED = [
      ['今天读完了一本书，晚点推荐给你！', 'Just finished a great book, I\'ll recommend it to you later!'],
      ['早安～今天在练一首新曲子。', 'Morning! Practicing a new piece today.'],
      ['考试周好累，给我加加油吧！', 'Exam week is exhausting, cheer me on!'],
      ['我在旅行，这里的风景太美了。', 'I\'m traveling, the views here are amazing.'],
      ['好想念家乡的面啊。', 'I really miss the noodles back home.']
    ];
    const fmt = (ts) => { const d = this.wall(ts, this.state.tz); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
    friends.forEach((f, idx) => {
      const hist = this.state.chats[idx] || [];
      f.openChat = () => this.setState({ chatWith: idx, draft: '', seen: Object.assign({}, this.state.seen, { [idx]: hist.length }) });
      f.chatLabel = (zh ? '和' + f.name + '聊天' : 'Chat with ' + f.name);
      f.hasUnread = hist.length > (this.state.seen[idx] || 0) && hist[hist.length - 1].from === 'them';
    });
    const ci = this.state.chatWith;
    let chat = { msgs: [], typing: false };
    if (ci != null && friends[ci]) {
      const f = friends[ci];
      const hist = [{ from: 'them', text: SEED[ci][zh ? 0 : 1], at: null }].concat(this.state.chats[ci] || []);
      chat = Object.assign({}, f, {
        typing: this.state.typing === ci,
        msgs: hist.map((mg) => {
          const me = mg.from === 'me';
          return { text: mg.text, time: mg.at ? fmt(mg.at) : '', align: me ? 'flex-end' : 'flex-start',
            radius: me ? '18px 18px 4px 18px' : '18px 18px 18px 4px', bg: me ? '#B8322A' : bg, fg: me ? '#FBF3E4' : fg, border: me ? 'none' : '1px solid ' + line };
        }).reverse()
      });
    }
    const replyFor = (idx) => () => {
      const f = friends[idx];
      const R = zh
        ? ['收到！', '哈哈，好呀～', '我这边现在是' + pad(f.fh) + '时 · ' + f.cn + '，正好有空聊聊。', '你那边几点啦？', '好的，回头细说！']
        : ['Got it!', 'Haha, sounds good!', 'It\'s ' + f.en + ' hour here (' + f.time + '), perfect time to chat.', 'What time is it for you?', 'Sounds great, talk soon!'];
      return R[Math.floor(Math.random() * R.length)];
    };

    const screen = this.state.screen || this.props.startScreen || 'clock';
    const nowPlan = plans[h] || '';
    const sz = this.season(now);

    return {
      lang: zh ? 'zh-Hans' : 'en',
      t: tx,
      isZh: zh, isEn: !zh,
      zhBg: zh ? fg : 'transparent', zhFg: zh ? bg : fg,
      enBg: zh ? 'transparent' : fg, enFg: zh ? fg : bg,
      setZh: () => this.setLang('zh'),
      setEn: () => this.setLang('en'),
      titleSpacing: zh ? (mobile ? '0.02em' : '0.08em') : '0.01em',
      cnFont: serif,
      baseFont: zh ? ("'Inter', " + brush) : "'Inter', 'Noto Serif SC', system-ui, sans-serif",
      isMobile: device !== 'tablet', notMobile: device === 'tablet',
      tz: this.state.tz,
      tzOptions: [['local', '本地时间', 'Local time'], ['Asia/Shanghai', '北京', 'Beijing'], ['Asia/Hong_Kong', '香港', 'Hong Kong'], ['Asia/Taipei', '台北', 'Taipei'], ['Asia/Tokyo', '东京', 'Tokyo'],
        ['Asia/Singapore', '新加坡', 'Singapore'], ['Asia/Dubai', '迪拜', 'Dubai'], ['Europe/London', '伦敦', 'London'], ['Europe/Paris', '巴黎', 'Paris'],
        ['America/New_York', '纽约', 'New York'], ['America/Chicago', '芝加哥', 'Chicago'], ['America/Los_Angeles', '洛杉矶', 'Los Angeles'], ['Australia/Sydney', '悉尼', 'Sydney']]
        .map((o) => ({ value: o[0], label: zh ? o[1] : o[2] })),
      setTz: (e) => this.setTz(e.target.value),
      togglePlay: () => this.togglePlay(),
      goLive: () => this.goLive(),
      notLive: this.state.manual != null,
      playLabel: this.state.playing ? tx.pause : tx.play,
      playIcon: this.state.playing ? 'M6 4h4v16H6zM14 4h4v16h-4z' : 'M7 4l13 8-13 8z',
      scrubVal: h * 60 + m,
      userSelect: this.state.dragging ? 'none' : 'auto',
      toggleMusic: () => this.toggleMusic(), musicOn: !!this.state.music,
      musicBg: this.state.music ? fg : 'transparent', musicFg: this.state.music ? bg : fg,
      musicIcon: this.state.music ? 'M9 18V5l10-2v13M9 18a3 3 0 1 1-6 0a3 3 0 1 1 6 0M19 16a3 3 0 1 1-6 0a3 3 0 1 1 6 0' : 'M9 18V5l10-2v13M9 18a3 3 0 1 1-6 0a3 3 0 1 1 6 0M19 16a3 3 0 1 1-6 0a3 3 0 1 1 6 0M3 3l18 18',
      musicLabel: this.state.music ? (tx.musicPlaying + ' · ' + (zh ? cur.cn + '之曲' : cur.en)) : tx.musicOff,
      dragHint: tx.dragHint, dragCursor: this.state.dragging ? 'grabbing' : 'grab',
      dragStart: (e) => { if (e.preventDefault) e.preventDefault(); try { if (window.getSelection) window.getSelection().removeAllRanges(); } catch (x) {} try { e.currentTarget.setPointerCapture(e.pointerId); } catch (x) {} this.setState({ dragging: true }); this.dragAt(e); },
      dragMove: (e) => { if (this.state.dragging) this.dragAt(e); },
      dragEnd: () => { if (this.state.dragging) this.setState({ dragging: false }); },
      dragKey: (e) => { const step = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 15 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -15 : 0; if (!step) return; e.preventDefault(); this.setState({ manual: (this.currentMinutes() + step + 1440) % 1440, playing: false }); },
      onScrub: (e) => { clearInterval(this.playTimer); this.setState({ playing: false, manual: Number(e.target.value) }); },
      baseWeight: zh ? 400 : 600, msgWeight: zh ? 600 : 700,
      fs: zh ? { sub: 14, term: 20, name: 18, meta: 13, status: 15 } : { sub: mobile ? 15 : 17, term: 24, name: 21, meta: 16, status: 18 },
      // friend rows: one compact horizontal line each
      fr: mobile
        ? { pad: '10px 12px', gap: 10, av: 40, avFont: 17, name: 16, meta: 13, icon: 20, term: zh ? 15 : 14, btn: 40, btnPad: 0, chatText: false }
        : { pad: '12px 18px', gap: 14, av: 48, avFont: 20, name: zh ? 17 : 19, meta: zh ? 13 : 14, icon: 26, term: zh ? 18 : 19, btn: 42, btnPad: 14, chatText: true },
      wm: (() => {
        // A faint ink painting of the current solar term in the background, with its name in large calligraphy and a seal
        const P = { desktop: { x: L.W - 470, y: L.H - 500, size: 440, cx: 8, cy: L.H / 2 - 80, csize: 52 },
                    tablet: { x: L.W - 330, y: L.H - 470, size: 300, cx: 14, cy: 150, csize: 54 },
                    mobile: { x: L.W - 230, y: L.H - 330, size: 210, cx: 6, cy: 160, csize: 36 } }[device] || {};
        const nightInk = dark;
        return Object.assign(P, {
          color: nightInk ? '#E8C877' : '#3A322A',
          lineOp: nightInk ? 0.2 : 0.16, washOp: nightInk ? 0.1 : 0.08, blur: Math.round(P.size / 60), charOp: nightInk ? 0.2 : 0.14,
          sx: P.cx + Math.round(P.csize * 0.1), sy: P.cy + Math.round(P.csize * 2.35), ss: Math.round(P.csize * 0.8), sf: Math.round(P.csize * 0.6), sealOp: 0.55,
          season: ['冬', '春', '夏', '秋'][Math.floor(h / 6)]
        });
      })(),
      tr: (() => {
        const tt = this.state.trans;
        if (!tt) return { show: false, sprites: [] };
        return { show: true, key: String(tt.id), veil: tt.veil,
          sprites: tt.sprites.map((p) => ({ d: p.d, d2: p.d2, d3: p.d3, d4: p.d4, d5: p.d5, fill5: p.fill5, fill: p.fill, fill2: p.fill2, fill4: p.fill4, stroke: p.stroke, sw: p.sw, stroke3: p.stroke3, sw3: p.sw3,
            gid: p.gid, c1: p.c1, c2: p.c2, cm: p.cm || p.c2, mo: p.mo == null ? 1 : p.mo, gx1: p.gx1 == null ? 0 : p.gx1, gx2: p.gx2 == null ? 1 : p.gx2, shadow: p.shadow, size: Math.round(p.size), flip: p.flip,
            x: Math.round(p.x0), y: Math.round(p.y0), r: Math.round(p.r0), origin: p.origin || '50% 50%', sc: p.s0 == null ? 1 : p.s0 })) };
      })(),
      W: L.W, H: L.H, sky: sky, dialBg: dialBg, paper: paper, showStars: starAlpha > 0, starAlpha: starAlpha.toFixed(2), stars: stars, sparkles: sparkles,
      L: Object.assign(L, { navPad: mobile ? 10 : 16, navIcon: mobile ? 18 : 22, navIconGap: mobile ? 6 : 10, pCols: mobile ? 'minmax(0, 1fr)' : 'repeat(2, minmax(0, 1fr))', ctrlFont: mobile ? (zh ? 13 : 15) : (zh ? 15 : 19), cIcon: mobile ? 30 : 24, cSeal: zh ? (mobile ? 42 : 46) : 38, cTime: mobile ? 17 : (zh ? 15 : 17), cNameW: mobile ? 180 : 160 }),
      bg: bg, bgGrad: bgGrad, fg: fg, face: face, line: line,
      cur: cur, curText: curText, curName: nm(cur),
      medSize: zh ? (mobile ? 54 : 58) : (mobile ? 28 : 29),
      hourTag: zh ? (pad(h) + ' 时') : ('HOUR ' + pad(h)),
      youTerm: zh ? (pad(h) + ' 时 · ' + cur.cn) : cur.en,
      hhmm: pad(h) + ':' + pad(m), timeStr: timeStr,
      dateStr: zh
        ? now.toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' })
        : now.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }),
      seasonStr: zh ? ('时令 ' + sz.cn + ' · 第' + sz.day + '天') : ('Day ' + sz.day + ' of ' + sz.en),
      clockLabel: zh ? ('时钟 ' + timeStr + '，' + cur.cn + '时') : ('Clock at ' + timeStr + ', hour of ' + cur.en),
      slots: slots, wedges: wedges, art: art, bezelNums: bezelNums, needleDeg: needleDeg, bezel: bezel,
      hexLabelFont: zh ? brush : "'Cormorant Garamond', serif", hexLabelSize: Math.round((zh ? 20 : 23) * (mobile && zh ? 1.1 : 1)), hexLabelStyle: zh ? 'normal' : 'italic',
      medWeight: zh ? 400 : 700,
      hourDeg: ((hf / 24) * 360).toFixed(2),
      minDeg: ((m + s / 60) * 6).toFixed(2),
      secDeg: s * 6,
      showSeconds: this.props.showSeconds ?? true,
      msg: this.msgFor(h, zh),
      msgSize: mobile ? (zh ? 26 : 25) : device === 'desktop' ? (zh ? 50 : 46) : (zh ? 44 : 40),
      hasPlan: nowPlan.trim().length > 0,
      nowPlan: nowPlan,
      inChat: this.state.chatWith != null, notInChat: this.state.chatWith == null, chat: chat, draft: this.state.draft,
      onDraft: (e) => this.setState({ draft: e.target.value }),
      onDraftKey: (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); this.sendMsg(ci, zh, replyFor(ci)); } },
      sendMsg: () => this.sendMsg(ci, zh, replyFor(ci)),
      closeChat: () => this.setState({ chatWith: null, seen: Object.assign({}, this.state.seen, { [ci]: (this.state.chats[ci] || []).length }) }),
      items: items,
      periods: [['冬', '夜 · 冬藏', 'Night · Winter terms'], ['春', '晨 · 春生', 'Morning · Spring terms'], ['夏', '午 · 夏长', 'Afternoon · Summer terms'], ['秋', '暮 · 秋收', 'Evening · Autumn terms']].map((p, k) => {
        const isNow = Math.floor(h / 6) === k;
        const opened = this.state.openPeriods ? !!this.state.openPeriods[k] : isNow;
        const TIPS = [
          ['子时之前入睡，养藏精气；睡前泡脚，放下手机。', 'Be asleep before 11pm to rest and restore; soak your feet and put the phone away.'],
          ['早起舒展，喝一杯温水；上午头脑最清醒，先做最重要的事。', 'Rise and stretch with a glass of warm water; your mind is clearest now, so do the most important thing first.'],
          ['午时小憩二十分钟；午后多喝水、起身走动、晒晒太阳。', 'Take a 20-minute nap around noon; in the afternoon drink water, move around and get some sun.'],
          ['晚饭七分饱，饭后散步；回顾今天的收获，早些放松。', 'Eat dinner until 70% full and take a walk; look back on what you gained today and wind down early.']
        ];
        const tipsZh = this.hourTips(zh);
        const fill = () => { const plans = Object.assign({}, this.state.plans); for (let q = k * 6; q < k * 6 + 6; q++) { if (!plans[q] || !String(plans[q]).trim()) plans[q] = tipsZh[q]; }
          this.setState({ plans: plans }); try { window.localStorage.setItem('solar-term-clock.plans', JSON.stringify(plans)); } catch (e) {} };
        return { tip: TIPS[k][zh ? 0 : 1], fill: fill, tipBg: dark ? 'rgba(255,255,255,0.08)' : 'rgba(255,255,255,0.55)',
          glyph: p[0], name: zh ? p[1] : p[2], range: pad(k * 6) + ':00 – ' + pad(k * 6 + 5) + ':59', isNow: isNow, open: opened,
          chevron: opened ? 180 : 0, border: isNow ? '2px solid ' + T[k * 6 + 2].c : '1px solid ' + line, rows: items.slice(k * 6, k * 6 + 6),
          toggle: () => { const cur0 = this.state.openPeriods || { [Math.floor(h / 6)]: true }; this.setState({ openPeriods: Object.assign({}, cur0, { [k]: !opened }) }); } };
      }),
      friends: friends,
      isClock: screen === 'clock',
      isSchedule: screen === 'schedule',
      isFriends: screen === 'friends',
      goSchedule: () => this.navigate('schedule'),
      goFriends: () => this.navigate('friends'),
      goHome: () => this.navigate('clock')
    };
  }
}
