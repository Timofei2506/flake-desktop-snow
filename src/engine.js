'use strict';
// Flake engine — общий движок снега. Работает и в полноэкранном оверлее, и в живом
// предпросмотре внутри настроек. Всё рисуется предрендеренными спрайтами: быстро и мягко.
(function () {
  const DEFAULT_STATE = {
    enabled: true, density: 150, snowfall: 2, wind: 0, windAuto: true, size: 1, glow: 0.55,
    floorAccum: 0.65, edgeAccum: 0.55, melt: false, stick: true, frost: 0.25, blur: 0.35,
    timeScale: 1, gravity: 1, wobble: 1, cursorBlow: true, lanterns: false, lanternColor: '#FFD166',
    plow: true, plowStyle: 'tractor', snowman: true, cursor: 'MITTEN', toolScale: 1, theme: 'frost',
    sparkle: 0.6, crystals: 0.5, streaks: 0.5, depth: 1, sound: false,
    taskbar: 0, dock: 0, dockSide: 'bottom',
  };

  const rnd = (a, b) => a + Math.random() * (b - a);
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  // ---------------------------------------------------------------- спрайты
  const sprites = { round: [], star: [], blurred: [] };
  function makeSprites() {
    sprites.round.length = 0; sprites.star.length = 0; sprites.blurred.length = 0;
    const sizes = [1, 1.4, 1.9, 2.5, 3.2, 4.2, 5.4];
    for (const s of sizes) {
      // мягкий шар с ореолом
      const pad = Math.ceil(s * 3.1) + 3;
      const c = document.createElement('canvas');
      c.width = c.height = pad * 2;
      const g = c.getContext('2d');
      const grd = g.createRadialGradient(pad, pad, 0, pad, pad, pad);
      grd.addColorStop(0, 'rgba(255,255,255,1)');
      grd.addColorStop(0.42, 'rgba(255,255,255,0.98)');
      grd.addColorStop(0.62, 'rgba(240,249,255,0.55)');
      grd.addColorStop(0.82, 'rgba(225,240,255,0.16)');
      grd.addColorStop(1, 'rgba(220,238,255,0)');
      g.fillStyle = grd;
      g.beginPath(); g.arc(pad, pad, pad, 0, Math.PI * 2); g.fill();
      sprites.round.push({ c, s: pad });

      // «дальний» вариант: чуть шире и мягче, но не серый
      const b = document.createElement('canvas');
      b.width = b.height = pad * 2;
      const bg = b.getContext('2d');
      const bgrd = bg.createRadialGradient(pad, pad, 0, pad, pad, pad);
      bgrd.addColorStop(0, 'rgba(255,255,255,.72)');
      bgrd.addColorStop(0.3, 'rgba(248,253,255,.5)');
      bgrd.addColorStop(0.62, 'rgba(236,246,255,.16)');
      bgrd.addColorStop(1, 'rgba(230,242,255,0)');
      bg.fillStyle = bgrd;
      bg.beginPath(); bg.arc(pad, pad, pad, 0, Math.PI * 2); bg.fill();
      sprites.blurred.push({ c: b, s: pad });

      // снежинка-звёздочка
      const P = Math.ceil(s * 4) + 3;
      const st = document.createElement('canvas');
      st.width = st.height = P * 2;
      const sg = st.getContext('2d');
      sg.translate(P, P);
      sg.strokeStyle = 'rgba(255,255,255,.95)';
      sg.lineCap = 'round';
      sg.shadowColor = 'rgba(205,232,255,.95)';
      sg.shadowBlur = s * 2.4;
      sg.lineWidth = Math.max(0.7, s * 0.28);
      const R = Math.max(1.6, s * 1.55);
      for (let i = 0; i < 3; i++) {
        const a = (Math.PI / 3) * i;
        const dx = Math.cos(a) * R, dy = Math.sin(a) * R;
        sg.beginPath(); sg.moveTo(-dx, -dy); sg.lineTo(dx, dy); sg.stroke();
        // боковые веточки
        for (const t of [0.55, 0.8]) {
          for (const sgn of [-1, 1]) {
            const bx = dx * sgn * t, by = dy * sgn * t;
            const ba = a + Math.PI / 2.6 * sgn;
            sg.beginPath(); sg.moveTo(bx, by);
            sg.lineTo(bx + Math.cos(ba) * R * 0.32 * sgn, by + Math.sin(ba) * R * 0.32 * sgn);
            sg.stroke();
          }
        }
      }
      sprites.star.push({ c: st, s: P });
    }
  }

  function pickSprite(r) {
    const sizes = [1, 1.4, 1.9, 2.5, 3.2, 4.2, 5.4];
    let i = 0;
    while (i < sizes.length - 1 && r > sizes[i] * 1.1) i++;
    return i;
  }

  // ---------------------------------------------------------------- морозные узоры
  function buildCrystals(w, h) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.floor(w)); c.height = Math.max(1, Math.floor(h));
    const g = c.getContext('2d');
    g.strokeStyle = 'rgba(238,249,255,1)';
    g.lineCap = 'round';
    const branch = (x, y, ang, len, width, depth) => {
      if (depth <= 0 || len < 3) return;
      const nx = x + Math.cos(ang) * len, ny = y + Math.sin(ang) * len;
      g.lineWidth = width;
      g.globalAlpha = 0.10 + depth * 0.05;
      g.beginPath(); g.moveTo(x, y); g.lineTo(nx, ny); g.stroke();
      const n = 2 + Math.floor(Math.random() * 2);
      for (let i = 0; i < n; i++) {
        const p = 0.35 + Math.random() * 0.6;
        const bx = x + (nx - x) * p, by = y + (ny - y) * p;
        for (const sgn of [-1, 1]) {
          branch(bx, by, ang + sgn * (0.5 + Math.random() * 0.5), len * (0.32 + Math.random() * 0.2), width * 0.62, depth - 1);
        }
      }
      branch(nx, ny, ang + rnd(-0.18, 0.18), len * 0.7, width * 0.72, depth - 1);
    };
    const roots = [];
    const edge = Math.min(w, h);
    const nx = Math.max(5, Math.round(w / 210));
    const ny = Math.max(4, Math.round(h / 200));
    for (let i = 0; i < nx; i++) roots.push({ x: (w * (i + 0.5)) / nx + rnd(-40, 40), y: -4, a: Math.PI / 2 + rnd(-0.5, 0.5) });
    for (let i = 0; i < nx; i++) roots.push({ x: (w * (i + 0.5)) / nx + rnd(-40, 40), y: h + 4, a: -Math.PI / 2 + rnd(-0.5, 0.5) });
    for (let i = 0; i < ny; i++) roots.push({ x: -4, y: (h * (i + 0.5)) / ny + rnd(-40, 40), a: rnd(-0.45, 0.45) });
    for (let i = 0; i < ny; i++) roots.push({ x: w + 4, y: (h * (i + 0.5)) / ny + rnd(-40, 40), a: Math.PI + rnd(-0.45, 0.45) });
    for (const r of roots) branch(r.x, r.y, r.a, edge * 0.075, 1.5, 3);
    g.globalAlpha = 1;
    // маска: кристаллы живут только у краёв, к центру растворяются
    const mask = document.createElement('canvas');
    mask.width = c.width; mask.height = c.height;
    const mg = mask.getContext('2d');
    const mgr = mg.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.18, w / 2, h / 2, Math.max(w, h) * 0.72);
    mgr.addColorStop(0, 'rgba(0,0,0,0)');
    mgr.addColorStop(0.55, 'rgba(0,0,0,.55)');
    mgr.addColorStop(1, 'rgba(0,0,0,1)');
    mg.fillStyle = mgr; mg.fillRect(0, 0, w, h);
    g.globalCompositeOperation = 'destination-in';
    g.drawImage(mask, 0, 0);
    g.globalCompositeOperation = 'source-over';
    return c;
  }

  // ---------------------------------------------------------------- движок
  function create(canvas, options) {
    const opts = options || {};
    const preview = !!opts.preview;
    const ctx = canvas.getContext('2d', { alpha: true });
    let S = Object.assign({}, DEFAULT_STATE, opts.settings || {});
    let W = 0, H = 0, DPR = 1;
    let paused = false, lowPower = false, interactive = false;
    let simTime = 0, last = 0, raf = 0;
    let crystals = null, crystalsFor = '';
    let gustPhase = Math.random() * 100;
    let plowX = -400, plowActive = false, plowDir = 1;

    const flakes = [];
    const balls = [];
    const ledges = [];
    const sparkles = [];
    const rects = [];
    const mouse = { x: -999, y: -999, active: false, down: false, vx: 0, vy: 0 };

    function resize() {
      const rect = canvas.getBoundingClientRect();
      W = Math.max(1, Math.round(rect.width || canvas.clientWidth || window.innerWidth));
      H = Math.max(1, Math.round(rect.height || canvas.clientHeight || window.innerHeight));
      DPR = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(W * DPR); canvas.height = Math.floor(H * DPR);
      ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
      buildLedges();
      refreshCrystals();
      syncFlakes();
    }

    function refreshCrystals() {
      const key = W + 'x' + H;
      if (crystalsFor === key && crystals) return;
      crystalsFor = key;
      crystals = buildCrystals(W, H);
    }

    function buildLedges() {
      ledges.length = 0;
      const tb = preview ? 0 : Math.max(0, S.taskbar || 0);
      const dk = preview ? 0 : Math.max(0, S.dock || 0);
      const sideDock = !preview && S.dockSide && S.dockSide !== 'bottom';
      // нижняя кромка — над панелью задач / Dock
      if (!sideDock) ledges.push({ x: 0, y: H - 1 - Math.max(tb, dk), w: W, cap: 52 * S.edgeAccum + 8, level: 0, vx: 0, seed: rnd(0, 100) });
      else ledges.push({ x: 0, y: H - 1, w: S.dockSide === 'left' ? W - dk : W, cap: 52 * S.edgeAccum + 8, level: 0, vx: 0, seed: rnd(0, 100) });
      ledges.push({ x: 0, y: 1, w: W, cap: 30 * S.edgeAccum + 5, level: 0, vx: 0, top: true, seed: rnd(0, 100) });
      for (const r of rects) {
        ledges.push({ x: r.x, y: r.y, w: r.w, cap: 18 * S.edgeAccum + 4, level: 0, vx: 0, seed: rnd(0, 100) });
      }
      if (!preview) {
        // искры на сугробах
        sparkles.length = 0;
        for (let i = 0; i < 70; i++) sparkles.push({ x: rnd(0, W), y: rnd(H - 40, H), r: rnd(0.5, 1.8), ph: rnd(0, 6.28), sp: rnd(0.6, 2.2) });
      }
    }

    // ---------------------------------------------------------------- снежинки
    function targetCount() {
      const area = (W * H) / (1920 * 1080);
      const base = S.density * (lowPower ? 0.45 : 1) * 1.15;
      return Math.round(base * clamp(area, preview ? 0.12 : 0.35, 2.2));
    }

    function resetFlake(f, top) {
      const layer = Math.random() < 0.3 ? 0 : (Math.random() < 0.55 ? 1 : 2);
      f.layer = layer;
      f.x = rnd(-60, W + 60);
      f.y = top ? rnd(-H * 0.6, -8) : rnd(-70, -4);
      const depthK = [0.55, 0.85, 1.15][layer] * S.depth;
      f.r = rnd(0.7, 2.15) * S.size * (0.75 + Math.random() * 0.5) * (0.85 + 0.25 * layer);
      f.vy = rnd(16, 44) * (0.62 + S.snowfall * 0.34) * depthK;
      f.vx = rnd(-7, 7);
      f.sway = rnd(0.35, 1.7);
      f.ph = rnd(0, Math.PI * 2);
      f.spin = rnd(-1.1, 1.1);
      f.rot = rnd(0, Math.PI);
      f.a = rnd(0.55, 1) * [0.42, 0.72, 0.96][layer];
      f.star = Math.random() < (S.snowfall > 2 ? 0.12 : 0.22);
      f.idx = pickSprite(f.r);
      f.stuck = 0;
      return f;
    }

    function syncFlakes() {
      const want = targetCount();
      while (flakes.length < want) flakes.push(resetFlake({}, false));
      if (flakes.length > want) flakes.length = want;
    }

    // ---------------------------------------------------------------- сугробы
    function ledgeSurfaceAt(x) {
      const l = ledges[0];
      if (!l || l.level <= 0) return (H - 1) - (l ? l.y : H - 1);
      const k = clamp((x - l.x) / Math.max(1, l.w), 0, 1);
      const bulge = Math.sin(Math.PI * clamp(k * 1.02 + l.vx * 0.1, 0, 1));
      const jit = 0.7 + 0.3 * Math.sin(k * 27 + l.seed) + 0.1 * Math.sin(k * 71 + l.seed * 2);
      return l.level * (0.3 + 0.92 * bulge) * jit + (H - 1) - l.y;
    }

    function stepAccumulation() {
      if (S.melt) { for (const l of ledges) l.level = Math.max(0, l.level - 0.45); return; }
      if (!S.stick) return;
      for (const l of ledges) {
        l.level += S.floorAccum * 0.05 * (0.5 + S.snowfall * 0.35);
        l.vx = clamp(l.vx + (S.wind - l.vx) * 0.02, -1, 1);
        l.level = clamp(l.level, 0, l.cap * 1.7);
      }
    }

    function drawLedge(l) {
      if (l.level <= 0.5) return;
      const step = Math.max(8, Math.round(l.w / 90));
      const n = Math.max(3, Math.ceil(l.w / step));
      const pts = [];
      for (let i = 0; i <= n; i++) {
        const k = i / n;
        const x = l.x + l.w * k;
        const bulge = Math.sin(Math.PI * clamp(k * 1.02 + l.vx * 0.1, 0, 1));
        const jit = 0.72 + 0.28 * Math.sin(k * 29.7 + l.seed) + 0.11 * Math.sin(k * 83.1 + l.seed * 3);
        const hgt = l.level * (0.32 + 0.94 * bulge) * jit;
        pts.push([x, l.top ? l.y + hgt : l.y - hgt]);
      }
      // тело сугроба
      ctx.beginPath();
      ctx.moveTo(l.x, l.top ? l.y - 2 : l.y + 2);
      for (const [x, y] of pts) ctx.lineTo(x, y);
      ctx.lineTo(l.x + l.w, l.top ? l.y - 2 : l.y + 2);
      ctx.closePath();
      const y0 = l.top ? l.y : l.y - l.level;
      const y1 = l.top ? l.y + l.level : l.y + 2;
      const g = ctx.createLinearGradient(0, y0, 0, y1);
      if (l.top) {
        g.addColorStop(0, 'rgba(214,232,250,.95)');
        g.addColorStop(0.5, 'rgba(244,251,255,.97)');
        g.addColorStop(1, 'rgba(255,255,255,.98)');
      } else {
        g.addColorStop(0, 'rgba(255,255,255,.99)');
        g.addColorStop(0.55, 'rgba(238,247,255,.97)');
        g.addColorStop(1, 'rgba(196,219,244,.9)');
      }
      ctx.fillStyle = g;
      ctx.shadowColor = 'rgba(150,195,255,' + (0.5 * S.glow) + ')';
      ctx.shadowBlur = 22 * S.glow;
      ctx.fill();
      ctx.shadowBlur = 0;
      // блик по кромке
      ctx.beginPath();
      for (let i = 0; i < pts.length; i++) { const [x, y] = pts[i]; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
      ctx.strokeStyle = 'rgba(255,255,255,.95)';
      ctx.lineWidth = 1.6;
      ctx.stroke();
      // пушистая кайма
      ctx.save();
      for (let i = 0; i < pts.length; i += 2) {
        const [x, y] = pts[i];
        ctx.beginPath();
        ctx.arc(x + rnd(-2, 2), y + rnd(-1.5, 1.5), rnd(1.4, 3.4), 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255,255,255,.55)';
        ctx.fill();
      }
      ctx.restore();
    }

    function drawSparkles(dt) {
      if (S.sparkle <= 0.02) return;
      for (const s of sparkles) {
        const y = H - 1 - ledgeSurfaceAt(s.x);
        s.ph += dt * s.sp;
        const tw = 0.5 + 0.5 * Math.sin(s.ph);
        if (y > H - 60) {
          ctx.globalAlpha = Math.pow(tw, 3) * S.sparkle;
          ctx.fillStyle = '#ffffff';
          ctx.beginPath(); ctx.arc(s.x, y - rnd(0, 3), s.r * (0.6 + tw), 0, Math.PI * 2); ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
    }

    // ---------------------------------------------------------------- снежки
    function spawnBall(x, y, r) {
      if (!S.snowman) return;
      balls.push({ x, y, r: r || rnd(9, 15), vx: rnd(-20, 20), vy: 0, rest: false, rolled: 0 });
      if (S.sound && !preview) chrome?.runtime; // no-op
    }

    function stepBalls(dt) {
      for (let i = balls.length - 1; i >= 0; i--) {
        const b = balls[i];
        if (!b.rest) {
          b.vy += 1000 * S.gravity * dt;
          b.x += b.vx * dt; b.y += b.vy * dt;
          const floor = H - 1 - b.r - ledgeSurfaceAt(b.x);
          if (b.y >= floor) {
            b.y = floor;
            if (Math.abs(b.vy) > 90) { b.vy *= -0.26; b.vx *= 0.7; }
            else { b.vy = 0; b.vx *= 0.86; if (Math.abs(b.vx) < 6) { b.vx = 0; b.rest = true; } }
          }
          if (b.x < b.r) { b.x = b.r; b.vx = Math.abs(b.vx) * 0.5; }
          if (b.x > W - b.r) { b.x = W - b.r; b.vx = -Math.abs(b.vx) * 0.5; }
          // катание: шар набирает снег
          if (Math.abs(b.vx) > 25) {
            b.rolled += Math.abs(b.vx) * dt;
            if (b.rolled > 140) { b.rolled = 0; b.r = Math.min(b.r + 0.7, 42); }
          }
        } else {
          b.y = H - 1 - b.r - ledgeSurfaceAt(b.x);
        }
        for (const o of balls) {
          if (o === b) continue;
          const dx = o.x - b.x, dy = o.y - b.y, d = Math.hypot(dx, dy) || 0.01;
          const min = o.r + b.r - 1.5;
          if (d < min) {
            const push = (min - d) / 2;
            b.x -= (dx / d) * push; b.y -= (dy / d) * push;
            o.x += (dx / d) * push; o.y += (dy / d) * push;
            if (Math.abs(b.vy) < 40 && Math.abs(o.vy) < 40) { /* покой */ }
            b.vx *= 0.7; o.vx *= 0.7;
          }
        }
        if (S.melt) b.r = Math.max(0, b.r - 1.1 * dt);
        if (b.r < 1 || b.y > H + 260) balls.splice(i, 1);
      }
    }

    function drawBall(b) {
      // тень на снегу
      const floor = H - 1 - ledgeSurfaceAt(b.x);
      const dist = clamp((floor - b.y - b.r) / 60, 0, 1);
      ctx.beginPath();
      ctx.ellipse(b.x, floor + 1, b.r * (1 + dist * 0.3), b.r * 0.32, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(120,160,210,' + (0.3 * (1 - dist * 0.6)) + ')';
      ctx.fill();
      const g = ctx.createRadialGradient(b.x - b.r * 0.36, b.y - b.r * 0.42, b.r * 0.1, b.x, b.y, b.r * 1.05);
      g.addColorStop(0, '#ffffff');
      g.addColorStop(0.55, '#f1f8ff');
      g.addColorStop(0.85, '#d6e6f8');
      g.addColorStop(1, '#b9d1ea');
      ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
      ctx.fillStyle = g;
      ctx.shadowColor = 'rgba(160,200,255,' + (0.55 * S.glow) + ')';
      ctx.shadowBlur = 20 * S.glow;
      ctx.fill(); ctx.shadowBlur = 0;
      // зернистость
      ctx.save();
      ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2); ctx.clip();
      for (let i = 0; i < Math.min(14, b.r); i++) {
        const a = rnd(0, 6.28), rr = Math.sqrt(Math.random()) * b.r * 0.9;
        ctx.beginPath();
        ctx.arc(b.x + Math.cos(a) * rr, b.y + Math.sin(a) * rr, rnd(0.4, 1.2), 0, 6.28);
        ctx.fillStyle = 'rgba(255,255,255,.75)'; ctx.fill();
      }
      ctx.restore();
      // снеговик: если на шаре стоят ещё два — рисуем лицо верхнему
      const above = balls.filter((o) => o !== b && Math.abs(o.x - b.x) < b.r + o.r * 0.8 && o.y < b.y - b.r * 0.4);
      const below = balls.filter((o) => o !== b && Math.abs(o.x - b.x) < b.r + o.r * 0.8 && o.y > b.y + b.r * 0.4);
      if (above.length === 0 && below.length >= 1 && b.rest) {
        const ex = b.r * 0.3, ey = b.r * 0.18;
        ctx.fillStyle = '#2b3442';
        ctx.beginPath(); ctx.arc(b.x - ex, b.y - ey, Math.max(1.1, b.r * 0.09), 0, 6.28); ctx.fill();
        ctx.beginPath(); ctx.arc(b.x + ex, b.y - ey, Math.max(1.1, b.r * 0.09), 0, 6.28); ctx.fill();
        if (b.r > 9) {
          ctx.fillStyle = '#f08a24';
          ctx.beginPath();
          ctx.moveTo(b.x, b.y + b.r * 0.06);
          ctx.lineTo(b.x + b.r * 0.42, b.y + b.r * 0.16);
          ctx.lineTo(b.x, b.y + b.r * 0.26);
          ctx.closePath(); ctx.fill();
        }
      }
    }

    // ---------------------------------------------------------------- уборщик
    function stepPlow(dt) {
      if (!S.plow) { plowActive = false; return; }
      const l = ledges[0];
      if (!plowActive && l && l.level > 30 * S.edgeAccum + 12) { plowActive = true; plowX = -260; plowDir = Math.random() < 0.5 ? 1 : -1; if (plowDir < 0) plowX = W + 260; }
      if (!plowActive) return;
      plowX += 430 * dt * plowDir;
      if (l) {
        l.level *= 0.985;
        for (const b of balls) if (Math.abs(b.x - plowX) < 210) { b.x += 300 * dt * plowDir; b.y -= 50 * dt; b.rest = false; }
      }
      if ((plowDir > 0 && plowX > W + 300) || (plowDir < 0 && plowX < -300)) { plowActive = false; if (l) l.level *= 0.4; }
    }

    function drawPlow() {
      if (!plowActive) return;
      const y = (ledges[0] ? ledges[0].y : H - 1) + 3;
      ctx.save();
      ctx.translate(plowX, y);
      if (plowDir < 0) ctx.scale(-1, 1);
      // свет фар
      const lg = ctx.createRadialGradient(70, -30, 4, 70, -30, 210);
      lg.addColorStop(0, 'rgba(255,240,200,.35)');
      lg.addColorStop(1, 'rgba(255,240,200,0)');
      ctx.fillStyle = lg;
      ctx.beginPath(); ctx.moveTo(40, -40); ctx.lineTo(250, -110); ctx.lineTo(250, 40); ctx.closePath(); ctx.fill();
      // тень
      ctx.fillStyle = 'rgba(20,40,70,.28)';
      ctx.beginPath(); ctx.ellipse(0, 0, 100, 10, 0, 0, 6.28); ctx.fill();
      const style = S.plowStyle;
      if (style === 'penguin') {
        ctx.fillStyle = '#1b2431'; ctx.beginPath(); ctx.ellipse(0, -40, 27, 36, 0, 0, 6.28); ctx.fill();
        ctx.fillStyle = '#f7fbff'; ctx.beginPath(); ctx.ellipse(0, -34, 18, 27, 0, 0, 6.28); ctx.fill();
        ctx.fillStyle = '#FFB703'; ctx.beginPath(); ctx.moveTo(20, -54); ctx.lineTo(39, -47); ctx.lineTo(20, -40); ctx.fill();
        ctx.fillStyle = '#11151b'; ctx.beginPath(); ctx.arc(8, -60, 3.4, 0, 6.28); ctx.fill();
        ctx.fillStyle = '#f7a531'; ctx.beginPath(); ctx.ellipse(-12, -8, 9, 4.4, 0.2, 0, 6.28); ctx.fill();
        ctx.beginPath(); ctx.ellipse(12, -8, 9, 4.4, -0.2, 0, 6.28); ctx.fill();
        ctx.strokeStyle = '#8a5a2b'; ctx.lineWidth = 4.5; ctx.beginPath(); ctx.moveTo(-8, -34); ctx.lineTo(-46, -10); ctx.stroke();
        ctx.fillStyle = '#cfd8e3';
        ctx.beginPath(); ctx.moveTo(-46, -10); ctx.lineTo(-66, -2); ctx.lineTo(-52, -26); ctx.closePath(); ctx.fill();
      } else {
        const retro = style === 'retro';
        const body = style === 'snowmobile' ? '#2563a8' : retro ? '#8a4b28' : '#d64a28';
        const dark = style === 'snowmobile' ? '#1a3f68' : retro ? '#5f3117' : '#9e3016';
        // отвал
        ctx.fillStyle = '#eaf1f8';
        ctx.beginPath(); ctx.moveTo(52, -18); ctx.lineTo(104, 2); ctx.lineTo(56, 24); ctx.closePath(); ctx.fill();
        ctx.strokeStyle = 'rgba(150,180,210,.7)'; ctx.lineWidth = 1.4; ctx.stroke();
        // корпус
        const bg = ctx.createLinearGradient(0, -60, 0, -4);
        bg.addColorStop(0, body); bg.addColorStop(1, dark);
        ctx.fillStyle = bg;
        ctx.beginPath(); ctx.roundRect(-72, -58, 124, 44, 9); ctx.fill();
        // полоса
        ctx.fillStyle = 'rgba(255,255,255,.18)';
        ctx.beginPath(); ctx.roundRect(-66, -46, 112, 6, 3); ctx.fill();
        // кабина
        ctx.fillStyle = '#202b3a';
        ctx.beginPath(); ctx.roundRect(-42, -96, 66, 42, 9); ctx.fill();
        const glass = ctx.createLinearGradient(0, -90, 0, -60);
        glass.addColorStop(0, 'rgba(200,235,255,.95)'); glass.addColorStop(1, 'rgba(150,200,240,.8)');
        ctx.fillStyle = glass;
        ctx.beginPath(); ctx.roundRect(-34, -90, 50, 26, 6); ctx.fill();
        // фара
        ctx.fillStyle = '#ffe9b0';
        ctx.beginPath(); ctx.roundRect(34, -50, 12, 8, 3); ctx.fill();
        // труба и дым
        if (!style || style !== 'snowmobile') {
          ctx.fillStyle = '#3a4552'; ctx.fillRect(-66, -84, 10, 28);
          for (let i = 0; i < 5; i++) {
            ctx.beginPath();
            ctx.arc(-61 + Math.sin(simTime + i) * 6, -98 - i * 19, 7 + i * 3.6, 0, 6.28);
            ctx.fillStyle = 'rgba(255,255,255,' + (0.3 - i * 0.05) + ')';
            ctx.fill();
          }
        }
        // колёса / гусеница
        if (style === 'snowmobile') {
          ctx.fillStyle = '#14181f';
          ctx.beginPath(); ctx.roundRect(-62, -20, 130, 18, 8); ctx.fill();
          ctx.fillStyle = '#2b3441';
          for (let i = 0; i < 7; i++) { ctx.beginPath(); ctx.arc(-54 + i * 18, -11, 3.4, 0, 6.28); ctx.fill(); }
        } else {
          ctx.fillStyle = '#14181f';
          for (const wx of [-48, 30]) { ctx.beginPath(); ctx.arc(wx, -12, 18, 0, 6.28); ctx.fill(); }
          ctx.fillStyle = '#59636f';
          for (const wx of [-48, 30]) { ctx.beginPath(); ctx.arc(wx, -12, 7, 0, 6.28); ctx.fill(); }
        }
      }
      ctx.restore();
    }

    // ---------------------------------------------------------------- гирлянда
    function drawLanterns(t) {
      if (!S.lanterns) return;
      const n = Math.max(10, Math.round(W / 62));
      const sag = Math.min(34, H * 0.06);
      ctx.save();
      ctx.beginPath();
      for (let i = 0; i <= n; i++) {
        const x = (W * i) / n, y = 4 + Math.sin((Math.PI * i) / n) * sag;
        i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      ctx.strokeStyle = 'rgba(220,235,255,.22)'; ctx.lineWidth = 1.5; ctx.stroke();
      const col = S.lanternColor || '#FFD166';
      for (let i = 0; i <= n; i++) {
        const x = (W * i) / n, y = 6 + Math.sin((Math.PI * i) / n) * sag;
        const pulse = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(t * 2.1 - i * 0.6));
        // мягкое свечение — радиальный градиент, без «блина»
        const rad = 16 * (0.7 + 0.6 * pulse);
        const gg = ctx.createRadialGradient(x, y, 0, x, y, rad);
        gg.addColorStop(0, col);
        gg.addColorStop(0.28, col);
        gg.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.globalAlpha = 0.20 + 0.3 * pulse;
        ctx.fillStyle = gg;
        ctx.beginPath(); ctx.arc(x, y, rad, 0, 6.28); ctx.fill();
        // сама лампочка
        ctx.globalAlpha = 0.75 + 0.25 * pulse;
        ctx.fillStyle = '#fff6da';
        ctx.beginPath(); ctx.arc(x, y, 2.4, 0, 6.28); ctx.fill();
      }
      ctx.restore();
      ctx.globalAlpha = 1;
    }

    // ---------------------------------------------------------------- снежинки: шаг и рисование
    function stepFlakes(dt) {
      const windBase = S.windAuto
        ? (Math.sin(gustPhase * 0.62) * 0.55 + Math.sin(gustPhase * 0.21 + 1.9) * 0.42)
        : S.wind;
      gustPhase += dt * 0.22 * (0.6 + S.snowfall * 0.4);
      for (const f of flakes) {
        const depthK = [0.55, 0.85, 1.15][f.layer] * S.depth;
        const wind = windBase * 150 * depthK + Math.sin(f.ph + simTime * f.sway) * 26 * S.wobble;
        if (S.cursorBlow && mouse.active && !preview) {
          const dx = f.x - mouse.x, dy = f.y - mouse.y;
          const d2 = dx * dx + dy * dy, R = 130 * S.toolScale;
          if (d2 < R * R) {
            const d = Math.sqrt(d2) || 1, k = (1 - d / R) ** 2;
            f.vx += (dx / d) * k * 1500 * dt;
            f.vy += (dy / d) * k * 620 * dt - 40 * dt;
          }
        }
        f.vx += (wind - f.vx) * Math.min(1, dt * 3.4);
        f.vy += (rnd(20, 46) * (0.55 + S.snowfall * 0.36) * depthK * S.timeScale - f.vy) * Math.min(1, dt * 1.6);
        f.vy += 26 * S.gravity * dt * depthK;
        f.x += f.vx * dt; f.y += f.vy * dt;
        f.rot += f.spin * dt * 0.8;
        f.ph += dt * (0.6 + f.sway);

        const floorY = H - 1 - ledgeSurfaceAt(f.x) - f.r;
        if (f.y > floorY) {
          if (S.stick && !S.melt && ledges[0]) ledges[0].level = clamp(ledges[0].level + 0.014 * S.floorAccum, 0, ledges[0].cap * 1.7);
          resetFlake(f, true);
          continue;
        }
        if (f.y < -160 || f.x < -180 || f.x > W + 180) resetFlake(f, true);
      }
    }

    function drawFlakes() {
      for (const f of flakes) {
        const sp = f.star ? sprites.star[f.idx] : (f.layer === 0 ? sprites.blurred[f.idx] : sprites.round[f.idx]);
        const sz = sp.s * 2 * (f.r / Math.max(0.6, f.r)) ;
        // хвост при сильном ветре
        if (S.streaks > 0.05 && f.layer === 2 && Math.abs(f.vx) > 60) {
          const len = clamp(Math.abs(f.vx) * 0.05 * S.streaks, 2, 34);
          ctx.strokeStyle = 'rgba(255,255,255,' + (0.22 * f.a) + ')';
          ctx.lineWidth = Math.max(0.6, f.r * 0.7);
          ctx.beginPath(); ctx.moveTo(f.x, f.y); ctx.lineTo(f.x - Math.sign(f.vx) * len, f.y - 2); ctx.stroke();
        }
        ctx.globalAlpha = f.a;
        if (f.star) {
          ctx.save();
          ctx.translate(f.x, f.y); ctx.rotate(f.rot);
          ctx.drawImage(sp.c, -sp.s, -sp.s, sp.s * 2, sp.s * 2);
          ctx.restore();
        } else {
          const scale = clamp(f.r / 1.85, 0.5, 1.85);
          ctx.drawImage(sp.c, f.x - sp.s * scale, f.y - sp.s * scale, sp.s * 2 * scale, sp.s * 2 * scale);
        }
      }
      ctx.globalAlpha = 1;
    }

    // ---------------------------------------------------------------- инструменты
    function drawCursorTool() {
      if (!mouse.active || preview) return;
      const t = S.cursor;
      ctx.save();
      ctx.translate(mouse.x, mouse.y);
      if (t === 'MITTEN' || t === 'SHOVEL') {
        ctx.globalAlpha = 0.9;
        ctx.beginPath(); ctx.arc(0, 0, 16 * S.toolScale, 0, 6.28);
        ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 1.4; ctx.stroke();
        ctx.font = (22 * S.toolScale) + 'px system-ui';
        ctx.fillText(t === 'MITTEN' ? '🧤' : '🧹', -11 * S.toolScale, 8 * S.toolScale);
      } else if (t === 'SNOWBALL') {
        ctx.beginPath(); ctx.arc(0, 0, 7, 0, 6.28);
        ctx.fillStyle = '#fff'; ctx.shadowColor = 'rgba(180,215,255,.9)'; ctx.shadowBlur = 12; ctx.fill();
      }
      ctx.restore();
      ctx.globalAlpha = 1; ctx.shadowBlur = 0;
    }

    function sweep(dt) {
      if (!mouse.active || !mouse.down || preview) return;
      if (S.cursor === 'SHOVEL') { for (const l of ledges) l.level *= 0.9; if (Math.random() < 0.04) balls.length = 0; return; }
      if (S.cursor !== 'MITTEN') return;
      for (const l of ledges) {
        if (Math.abs(mouse.y - l.y) < 80) {
          const k = clamp((mouse.x - l.x) / Math.max(1, l.w), 0, 1);
          const local = l.level * (0.32 + 0.94 * Math.sin(Math.PI * k));
          if (local > 5) l.level = Math.max(0, l.level - 110 * dt);
        }
      }
    }

    // ---------------------------------------------------------------- кадр
    function frame(ts) {
      raf = requestAnimationFrame(frame);
      if (!last) last = ts;
      let dt = Math.min((ts - last) / 1000, 0.05);
      last = ts;
      if (paused) { last = ts; return; }
      const sdt = dt * S.timeScale;

      ctx.clearRect(0, 0, W, H);

      // иней и морозные узоры
      if (S.frost > 0.01 && crystals) {
        ctx.globalAlpha = clamp(S.frost * 0.85, 0, 1);
        ctx.drawImage(crystals, 0, 0, W, H);
        ctx.globalAlpha = 1;
      }
      if (S.crystals > 0.01) {
        const a = S.crystals * 0.5;
        const g1 = ctx.createRadialGradient(W * 0.5, -H * 0.2, 0, W * 0.5, -H * 0.2, Math.max(W, H) * 0.85);
        g1.addColorStop(0, 'rgba(210,235,255,' + (0.22 * a) + ')');
        g1.addColorStop(1, 'rgba(210,235,255,0)');
        ctx.fillStyle = g1; ctx.fillRect(0, 0, W, H);
        const g2 = ctx.createRadialGradient(W * 0.5, H * 1.12, 0, W * 0.5, H * 1.12, Math.max(W, H) * 0.8);
        g2.addColorStop(0, 'rgba(200,228,255,' + (0.2 * a) + ')');
        g2.addColorStop(1, 'rgba(200,228,255,0)');
        ctx.fillStyle = g2; ctx.fillRect(0, 0, W, H);
      }

      simTime += sdt;
      syncFlakes();
      stepFlakes(sdt);
      stepAccumulation();
      stepBalls(sdt);
      stepPlow(sdt);
      sweep(sdt);

      for (const l of ledges) drawLedge(l);
      drawSparkles(sdt);
      for (const b of balls) drawBall(b);
      drawPlow();
      drawLanterns(simTime);
      drawFlakes();
      drawCursorTool();
    }

    // ---------------------------------------------------------------- ввод
    function bindInput() {
      if (preview) {
        canvas.addEventListener('mousemove', (e) => {
          const r = canvas.getBoundingClientRect();
          mouse.x = e.clientX - r.left; mouse.y = e.clientY - r.top; mouse.active = true;
        });
        canvas.addEventListener('mouseleave', () => { mouse.active = false; });
        return;
      }
      window.addEventListener('mousemove', (e) => {
        mouse.vx = e.clientX - mouse.x; mouse.vy = e.clientY - mouse.y;
        mouse.x = e.clientX; mouse.y = e.clientY; mouse.active = true;
      });
      window.addEventListener('mouseleave', () => { mouse.active = false; mouse.down = false; });
      window.addEventListener('mousedown', (e) => {
        if (!interactive) return;
        mouse.down = true;
        if (S.cursor === 'SNOWBALL') spawnBall(e.clientX, e.clientY, rnd(9, 15));
      });
      window.addEventListener('mouseup', () => { mouse.down = false; });
      window.addEventListener('dblclick', () => {
        if (!interactive) return;
        balls.length = 0;
      });
      window.addEventListener('resize', resize);
    }

    // ---------------------------------------------------------------- публичный API
    function setSettings(patch) {
      S = Object.assign({}, S, patch || {});
      syncFlakes();
      if (patch && (patch.edgeAccum !== undefined || patch.monitorMode)) buildLedges();
    }

    function clear() { balls.length = 0; for (const l of ledges) l.level = 0; }
    function burst(n) { for (let i = 0; i < (n || 12); i++) spawnBall(rnd(40, W - 40), rnd(60, H * 0.5), rnd(10, 20)); }
    function debug() { return { W, H, flakes: flakes.length, balls: balls.length, ledges: ledges.map((l) => Math.round(l.level)), paused, interactive }; }

    makeSprites();
    bindInput();
    resize();
    raf = requestAnimationFrame(frame);

    return {
      setSettings, clear, burst, debug,
      setPaused: (p) => { paused = !!p; last = 0; },
      setLowPower: (v) => { lowPower = !!v; syncFlakes(); },
      setInteractive: (v) => { interactive = !!v; },
      setRects: (r) => { rects.length = 0; for (const x of r || []) rects.push(x); buildLedges(); },
      resize,
      destroy: () => cancelAnimationFrame(raf),
      get settings() { return S; },
    };
  }

  window.FlakeEngine = { create, DEFAULT_STATE };
})();
