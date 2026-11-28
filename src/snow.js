'use strict';
// Flake — движок снега. Один canvas, своя физика: ветер с порывами, трение по «полкам»,
// накопление сугробов на кромках окон, раздувание курсором, снежки и снеговики.
(function () {
  window.__flakeErrors = [];
  window.addEventListener('error', (e) => window.__flakeErrors.push(String(e.message)));
  const canvas = document.getElementById('snow');
  const ctx = canvas.getContext('2d', { alpha: true });
  const infoEl = document.getElementById('hud');

  let W = 0, H = 0, DPR = 1;

  const DEFAULT_STATE = {
    enabled: true, density: 150, snowfall: 2, wind: 0, windAuto: true, size: 1, glow: 0.55,
    floorAccum: 0.65, edgeAccum: 0.55, melt: false, stick: true, frost: 0.25, blur: 0.35,
    timeScale: 1, gravity: 1, wobble: 1, cursorBlow: true, lanterns: false, lanternColor: '#FFD166',
    plow: true, plowStyle: 'tractor', snowman: true, cursor: 'MITTEN', toolScale: 1, theme: 'classic',
  };
  let S = Object.assign({}, DEFAULT_STATE);
  let paused = false;
  let lowPower = false;
  let raf = 0, last = 0, simTime = 0;

  // ---------------------------------------------------------------- состояние мира
  const flakes = [];        // падающие снежинки
  const balls = [];         // снежки (снеговики)
  const ledges = [];        // «полки» — кромки окон, на них копится снег
  const windowRects = [];   // границы окон для липкого снега
  let plowX = -300, plowActive = false;
  let lanternPhase = 0;
  const mouse = { x: -999, y: -999, px: -999, py: -999, vx: 0, vy: 0, active: false, down: false };
  let tool = 'MITTEN';
  let dragging = null;
  let gustPhase = Math.random() * 100;

  const rnd = (a, b) => a + Math.random() * (b - a);
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  // ---------------------------------------------------------------- масштаб
  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth; H = window.innerHeight;
    canvas.width = Math.floor(W * DPR); canvas.height = Math.floor(H * DPR);
    canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    buildLedges();
  }

  // экранные «полки»: низ экрана и скруглённые кромки по периметру + границы окон
  function buildLedges() {
    ledges.length = 0;
    // нижняя кромка экрана — главный сугроб
    ledges.push({ x: 0, y: H - 1, w: W, cap: 46 * S.edgeAccum + 10, level: 0, vx: 0 });
    // верхняя кромка (снег свисает с менюбара/панели задач)
    ledges.push({ x: 0, y: 0, w: W, cap: 26 * S.edgeAccum + 6, level: 0, vx: 0, top: true });
    // кромки окон, если система их отдала
    for (const r of windowRects) {
      ledges.push({ x: r.x, y: r.y, w: r.w, cap: 20 * S.edgeAccum + 4, level: 0, vx: 0 });
      ledges.push({ x: r.x, y: r.y + r.h, w: r.w, cap: 14 * S.edgeAccum + 3, level: 0, vx: 0 });
    }
  }

  window.addEventListener('flake:windows', (e) => {
    windowRects.length = 0;
    for (const r of (e.detail || [])) windowRects.push({ x: r.x, y: r.y, w: r.w, h: r.h });
    buildLedges();
  });

  // ---------------------------------------------------------------- снежинки
  function flakeCount() {
    const area = (W * H) / (1920 * 1080);
    const base = S.density * (lowPower ? 0.45 : 1);
    return Math.round(base * clamp(area, 0.35, 2.2));
  }

  function spawnFlake(f, top) {
    f.x = rnd(-40, W + 40);
    f.y = top ? rnd(-H * 0.5, -10) : rnd(-60, -5);
    f.r = rnd(0.7, 2.6) * S.size * (0.7 + Math.random() * 0.7);
    f.vy = rnd(18, 46) * (0.6 + S.snowfall * 0.35);
    f.vx = rnd(-6, 6);
    f.sway = rnd(0.4, 1.9);
    f.swayPhase = Math.random() * Math.PI * 2;
    f.spin = rnd(-1, 1);
    f.rot = Math.random() * Math.PI;
    f.a = rnd(0.55, 1);
    f.depth = rnd(0.45, 1);       // «слой»: ближние крупнее и быстрее
    f.stuck = null;
    f.shape = Math.random() < 0.22 ? 'spark' : 'round';
    return f;
  }

  function syncFlakes() {
    const want = flakeCount();
    while (flakes.length < want) flakes.push(spawnFlake({}, false));
    if (flakes.length > want) flakes.length = want;
  }

  // ---------------------------------------------------------------- снег на полках
  function accumulate() {
    if (!S.stick || S.melt) {
      for (const l of ledges) if (S.melt) l.level = Math.max(0, l.level - 0.35);
      return;
    }
    const cap = (l) => l.cap / Math.max(1, l.w / 900); // длинные полки капятся меньше по высоте
    for (const l of ledges) {
      l.level = clamp(l.level, 0, l.cap);
      l.level += S.floorAccum * 0.035 * S.snowfall * 0.5;
      // ветер «сдувает» с наветренной стороны — плавно покачиваем профиль
      l.vx = clamp(l.vx + (S.wind - l.vx) * 0.02, -1, 1);
      l.level = clamp(l.level, 0, cap(l) * 1.6);
    }
  }

  function drawLedgeSolid(l, alpha) {
    if (l.level <= 0.4) return;
    const step = 14;
    ctx.beginPath();
    ctx.moveTo(l.x, l.y);
    const n = Math.max(2, Math.ceil(l.w / step));
    for (let i = 0; i <= n; i++) {
      const x = l.x + (l.w * i) / n;
      const k = i / n;
      // профиль: пухлый в середине, сдут с наветренной стороны
      const windShift = l.vx * 0.5;
      const bulge = Math.sin(Math.PI * clamp(k * 1.02 + windShift * 0.12, 0, 1));
      const jitter = 0.72 + 0.28 * Math.sin(k * 23.7 + l.w * 0.01) + 0.12 * Math.sin(k * 61.3);
      const hgt = l.level * (0.35 + 0.9 * bulge) * jitter;
      const y = l.top ? l.y + hgt : l.y - hgt;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    const endY = l.top ? l.y : l.y;
    ctx.lineTo(l.x + l.w, endY);
    ctx.lineTo(l.x, endY);
    ctx.closePath();
    const g = ctx.createLinearGradient(0, l.top ? l.y : l.y - l.level, 0, l.top ? l.y + l.level : l.y);
    g.addColorStop(0, 'rgba(255,255,255,' + (0.96 * alpha) + ')');
    g.addColorStop(0.65, 'rgba(236,246,255,' + (0.9 * alpha) + ')');
    g.addColorStop(1, 'rgba(200,222,246,' + (0.82 * alpha) + ')');
    ctx.fillStyle = g;
    ctx.shadowColor = 'rgba(180,215,255,.55)';
    ctx.shadowBlur = 16 * S.glow;
    ctx.fill();
    ctx.shadowBlur = 0;
  }

  // ---------------------------------------------------------------- иней по краям
  function drawFrost(dt) {
    if (S.frost <= 0.01) return;
    const a = S.frost;
    const g1 = ctx.createRadialGradient(W * 0.5, -H * 0.25, 0, W * 0.5, -H * 0.25, Math.max(W, H) * 0.9);
    g1.addColorStop(0, 'rgba(220,240,255,' + (0.30 * a) + ')');
    g1.addColorStop(1, 'rgba(220,240,255,0)');
    ctx.fillStyle = g1; ctx.fillRect(0, 0, W, H);
    const g2 = ctx.createRadialGradient(W * 0.5, H * 1.15, 0, W * 0.5, H * 1.15, Math.max(W, H) * 0.8);
    g2.addColorStop(0, 'rgba(200,230,255,' + (0.26 * a) + ')');
    g2.addColorStop(1, 'rgba(200,230,255,0)');
    ctx.fillStyle = g2; ctx.fillRect(0, 0, W, H);
  }

  // ---------------------------------------------------------------- гирлянда
  function drawLanterns(t) {
    if (!S.lanterns) return;
    const n = Math.max(8, Math.round(W / 64));
    const sag = 26;
    ctx.save();
    ctx.lineWidth = 1.4; ctx.strokeStyle = 'rgba(255,255,255,.16)';
    ctx.beginPath();
    for (let i = 0; i <= n; i++) {
      const x = (W * i) / n, y = 6 + Math.sin((Math.PI * i) / n) * sag;
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    ctx.stroke();
    for (let i = 0; i <= n; i++) {
      const x = (W * i) / n, y = 8 + Math.sin((Math.PI * i) / n) * sag;
      const pulse = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(t * 2.2 - i * 0.55));
      const col = S.lanternColor || '#FFD166';
      ctx.beginPath();
      ctx.arc(x, y, 3.6, 0, Math.PI * 2);
      ctx.fillStyle = col;
      ctx.globalAlpha = 0.35 + 0.6 * pulse;
      ctx.shadowColor = col; ctx.shadowBlur = 18 * pulse;
      ctx.fill();
      ctx.globalAlpha = 1; ctx.shadowBlur = 0;
    }
    ctx.restore();
  }

  // ---------------------------------------------------------------- снежки и снеговик
  function spawnBall(x, y, r) {
    balls.push({ x, y, r: r || rnd(9, 16), vy: 0, vx: 0, rest: false, base: 0 });
  }

  function stepBalls(dt) {
    for (let i = balls.length - 1; i >= 0; i--) {
      const b = balls[i];
      if (b === dragging) continue;
      if (!b.rest) {
        b.vy += 900 * S.gravity * dt;
        b.x += b.vx * dt; b.y += b.vy * dt;
        const floor = H - 2 - b.r - groundLevelAt(b.x);
        if (b.y >= floor) { b.y = floor; b.vy *= -0.28; b.vx *= 0.72; if (Math.abs(b.vy) < 30) { b.vy = 0; b.rest = true; } }
        if (b.x < b.r) { b.x = b.r; b.vx = Math.abs(b.vx) * 0.5; }
        if (b.x > W - b.r) { b.x = W - b.r; b.vx = -Math.abs(b.vx) * 0.5; }
      } else {
        // лежащий шар слегка подтаивает/оседает в сугроб
        b.y = H - 2 - b.r - groundLevelAt(b.x);
      }
      // столкновение с другими шарами — складываемся в снеговика
      for (const o of balls) {
        if (o === b) continue;
        const dx = o.x - b.x, dy = o.y - b.y, d = Math.hypot(dx, dy);
        if (d > 0.001 && d < o.r + b.r - 1) {
          const push = (o.r + b.r - d) / 2;
          b.x -= (dx / d) * push; b.y -= (dy / d) * push;
          o.x += (dx / d) * push; o.y += (dy / d) * push;
          b.vx *= 0.6; o.vx *= 0.6;
        }
      }
      if (S.melt) b.r = Math.max(0, b.r - 1.6 * dt);
      if (b.r < 1 || b.y > H + 200) balls.splice(i, 1);
    }
  }

  function drawBall(b) {
    const g = ctx.createRadialGradient(b.x - b.r * 0.35, b.y - b.r * 0.4, b.r * 0.15, b.x, b.y, b.r);
    g.addColorStop(0, '#FFFFFF');
    g.addColorStop(0.6, '#EFF6FF');
    g.addColorStop(1, '#C7D8EE');
    ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
    ctx.fillStyle = g; ctx.shadowColor = 'rgba(160,200,255,.6)'; ctx.shadowBlur = 18 * S.glow; ctx.fill(); ctx.shadowBlur = 0;
    ctx.beginPath(); ctx.arc(b.x - b.r * 0.3, b.y - b.r * 0.35, b.r * 0.22, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.fill();
  }

  function groundLevelAt(x) {
    const l = ledges[0];
    if (!l) return 0;
    const k = clamp(x / Math.max(1, l.w), 0, 1);
    const bulge = Math.sin(Math.PI * k);
    return l.level * (0.35 + 0.9 * bulge);
  }

  // ---------------------------------------------------------------- снегоуборщик
  function stepPlow(dt) {
    if (!S.plow) { plowActive = false; return; }
    const l = ledges[0];
    const maxLevel = 34 * S.edgeAccum + 8;
    if (!plowActive && l && l.level > maxLevel) { plowActive = true; plowX = -220; }
    if (!plowActive) return;
    plowX += 420 * dt;
    if (l) {
      // сгребаем полосу вокруг машины
      const w = 190;
      const rel = clamp((plowX - l.x) / l.w, 0, 1);
      l.level *= 0.94;
      for (const b of balls) if (Math.abs(b.x - plowX) < w) { b.x += 260 * dt; b.y -= 40 * dt; }
    }
    if (plowX > W + 260) { plowActive = false; if (l) l.level *= 0.35; }
  }

  function drawPlow() {
    if (!plowActive) return;
    const y = H - 6;
    ctx.save();
    ctx.translate(plowX, y);
    // тень
    ctx.fillStyle = 'rgba(10,20,40,.28)';
    ctx.beginPath(); ctx.ellipse(0, 2, 90, 10, 0, 0, Math.PI * 2); ctx.fill();
    const style = S.plowStyle;
    if (style === 'penguin') {
      ctx.fillStyle = '#1c2430'; ctx.beginPath(); ctx.ellipse(0, -34, 26, 34, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#f5f9ff'; ctx.beginPath(); ctx.ellipse(0, -30, 17, 26, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#FFB703'; ctx.beginPath(); ctx.moveTo(20, -46); ctx.lineTo(36, -40); ctx.lineTo(20, -34); ctx.fill();
      ctx.fillStyle = '#111';
      ctx.beginPath(); ctx.arc(8, -52, 3.2, 0, 7); ctx.fill();
      // лопата
      ctx.strokeStyle = '#8a5a2b'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(-6, -30); ctx.lineTo(-40, -8); ctx.stroke();
      ctx.fillStyle = '#cfd8e3'; ctx.beginPath(); ctx.moveTo(-40, -8); ctx.lineTo(-58, -2); ctx.lineTo(-48, -22); ctx.closePath(); ctx.fill();
    } else {
      const diesel = style === 'retro';
      const body = diesel ? '#7a4a2b' : (style === 'snowmobile' ? '#2b6fb5' : '#d94f2b');
      // корпус
      ctx.fillStyle = body;
      ctx.beginPath(); ctx.roundRect(-70, -56, 120, 42, 8); ctx.fill();
      // кабина
      ctx.fillStyle = diesel ? '#5a3520' : '#243040';
      ctx.beginPath(); ctx.roundRect(-40, -92, 62, 40, 8); ctx.fill();
      ctx.fillStyle = 'rgba(190,225,255,.85)';
      ctx.beginPath(); ctx.roundRect(-32, -86, 46, 24, 5); ctx.fill();
      // труба с дымом
      ctx.fillStyle = '#3a4552'; ctx.fillRect(-64, -78, 9, 26);
      ctx.fillStyle = 'rgba(255,255,255,.35)';
      for (let i = 0; i < 4; i++) { ctx.beginPath(); ctx.arc(-60 + i * 2, -90 - i * 18, 7 + i * 3.4, 0, 7); ctx.fill(); }
      // отвал
      ctx.fillStyle = '#e9eef5';
      ctx.beginPath(); ctx.moveTo(48, -14); ctx.lineTo(96, 4); ctx.lineTo(52, 22); ctx.closePath(); ctx.fill();
      // колёса
      ctx.fillStyle = '#15181d';
      for (const wx of [-46, 26]) { ctx.beginPath(); ctx.arc(wx, -12, 17, 0, 7); ctx.fill(); }
      ctx.fillStyle = '#3a4149';
      for (const wx of [-46, 26]) { ctx.beginPath(); ctx.arc(wx, -12, 7, 0, 7); ctx.fill(); }
    }
    ctx.restore();
  }

  // ---------------------------------------------------------------- снежинки: шаг и рисование
  function stepFlakes(dt) {
    const windBase = S.windAuto
      ? (Math.sin(gustPhase * 0.7) * 0.55 + Math.sin(gustPhase * 0.23 + 1.7) * 0.45)
      : S.wind;
    gustPhase += dt * 0.25 * S.snowfall;
    for (const f of flakes) {
      const depth = f.depth;
      const wind = windBase * 130 * depth + Math.sin(f.swayPhase + simTime * f.sway) * 22 * S.wobble;
      // курсор раздувает снег
      if (S.cursorBlow && mouse.active) {
        const dx = f.x - mouse.x, dy = f.y - mouse.y;
        const d2 = dx * dx + dy * dy;
        const R = 120 * S.toolScale;
        if (d2 < R * R) {
          const d = Math.sqrt(d2) || 1;
          const k = (1 - d / R) * 900;
          f.vx += (dx / d) * k * dt * 1.6;
          f.vy += (dy / d) * k * dt * 0.7 - 30 * dt;
        }
      } else {
        f.vy += (rnd(0.2, 1) * 0) ;
      }
      f.vx += (wind - f.vx) * 0.9 * dt * 4;
      f.vy += (rnd(20, 50) * (0.5 + S.snowfall * 0.4) * depth * S.timeScale - f.vy) * dt * 1.2;
      f.vy += 24 * S.gravity * dt * depth;
      f.x += f.vx * dt; f.y += f.vy * dt;
      f.rot += f.spin * dt * 0.9;
      f.swayPhase += dt * (0.7 + f.sway);

      // столкновение с сугробом на полу
      const floorY = H - 1 - groundLevelAt(f.x) - f.r;
      if (f.y > floorY) {
        if (S.stick) {
          const l = ledges[0];
          if (l) l.level = clamp(l.level + 0.012 * S.floorAccum, 0, l.cap * 1.6);
        }
        spawnFlake(f, true);
        continue;
      }
      // липнет к кромкам окон
      if (S.stick && windowRects.length) {
        for (const r of windowRects) {
          if (f.x > r.x && f.x < r.x + r.w && Math.abs(f.y - r.y) < 3 && Math.random() < 0.35) {
            f.y = r.y - f.r; f.vy = 0; f.vx *= 0.2;
          }
        }
      }
      if (f.y < -140 || f.x < -160 || f.x > W + 160) spawnFlake(f, true);
    }
  }

  function drawFlakes() {
    for (const f of flakes) {
      const a = f.a * (0.55 + 0.45 * f.depth);
      if (f.shape === 'spark') {
        ctx.save();
        ctx.translate(f.x, f.y); ctx.rotate(f.rot);
        ctx.globalAlpha = a;
        ctx.strokeStyle = '#ffffff'; ctx.lineWidth = Math.max(0.6, f.r * 0.5);
        ctx.shadowColor = 'rgba(200,230,255,.9)'; ctx.shadowBlur = 10 * S.glow;
        const r = f.r * 1.7;
        for (let i = 0; i < 3; i++) {
          const ang = (Math.PI / 3) * i;
          ctx.beginPath();
          ctx.moveTo(-Math.cos(ang) * r, -Math.sin(ang) * r);
          ctx.lineTo(Math.cos(ang) * r, Math.sin(ang) * r);
          ctx.stroke();
        }
        ctx.restore();
        ctx.globalAlpha = 1; ctx.shadowBlur = 0;
      } else {
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255,255,255,' + a + ')';
        ctx.shadowColor = 'rgba(190,225,255,' + (0.8 * S.glow) + ')';
        ctx.shadowBlur = 8 * S.glow;
        ctx.fill();
        ctx.shadowBlur = 0;
        if (f.r > 2.2) {
          ctx.beginPath();
          ctx.arc(f.x - f.r * 0.3, f.y - f.r * 0.3, f.r * 0.32, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(255,255,255,.9)'; ctx.fill();
        }
      }
    }
    ctx.globalAlpha = 1;
  }

  // ---------------------------------------------------------------- инструменты курсора
  function doMittenSweep(dt) {
    if (!mouse.active || !mouse.down) return;
    if (!S.snowman) return;
    // снегоуборка: варежка уменьшает сугроб там, где провели
    if (tool === 'SHOVEL') {
      for (const l of ledges) if (l.level > 0) l.level *= 0.9;
      balls.length = 0;
      return;
    }
    for (const l of ledges) {
      if (Math.abs(mouse.y - l.y) < 70) {
        const rel = clamp((mouse.x - l.x) / Math.max(1, l.w), 0, 1);
        const bulge = Math.sin(Math.PI * rel);
        const local = l.level * (0.35 + 0.9 * bulge);
        if (local > 6) l.level = Math.max(0, l.level - 90 * dt);
      }
    }
  }

  // ---------------------------------------------------------------- главный цикл
  function frame(ts) {
    raf = requestAnimationFrame(frame);
    if (!last) last = ts;
    let dt = (ts - last) / 1000;
    last = ts;
    dt = Math.min(dt, 0.05);
    if (paused) { ctx.clearRect(0, 0, W, H); return; }
    const sdt = dt * S.timeScale;

    ctx.clearRect(0, 0, W, H);
    drawFrost(dt);
    if (S.blur > 0.02) { /* мягкая дымка под снегом */ }

    simTime += sdt;
    syncFlakes();
    stepFlakes(sdt);
    accumulate();
    stepBalls(sdt);
    stepPlow(sdt);
    doMittenSweep(sdt);
    tool = S.cursor;

    // сугробы
    for (const l of ledges) drawLedgeSolid(l, 1);
    // снежки
    for (const b of balls) drawBall(b);
    drawPlow();
    drawFlakes();
    drawLanterns(simTime);

    // варежка / лопата рядом с курсором
    if (mouse.active && (tool === 'MITTEN' || tool === 'SHOVEL' || tool === 'SNOWBALL')) {
      ctx.save();
      ctx.globalAlpha = 0.85;
      ctx.translate(mouse.x, mouse.y);
      if (tool === 'MITTEN') { ctx.font = '22px system-ui'; ctx.fillText('🧤', -10, 8); }
      else if (tool === 'SHOVEL') { ctx.font = '22px system-ui'; ctx.fillText('🧹', -10, 8); }
      else { ctx.beginPath(); ctx.arc(0, 0, 7, 0, 7); ctx.fillStyle = '#fff'; ctx.fill(); }
      ctx.restore();
      ctx.globalAlpha = 1;
    }
  }

  // ---------------------------------------------------------------- ввод
  window.addEventListener('mousemove', (e) => {
    mouse.px = mouse.x; mouse.py = mouse.y;
    mouse.x = e.clientX; mouse.y = e.clientY;
    mouse.vx = mouse.x - mouse.px; mouse.vy = mouse.y - mouse.py;
    mouse.active = true;
    if (dragging) {
      dragging.x = e.clientX; dragging.y = e.clientY;
      window.flake && window.flake.setDragging(true, { x: e.clientX, y: e.clientY });
    }
  });
  window.addEventListener('mouseleave', () => { mouse.active = false; mouse.down = false; });
  window.addEventListener('mousedown', (e) => {
    if (!interactiveMode) return;
    mouse.down = true;
    if (tool === 'SNOWBALL') { spawnBall(e.clientX, e.clientY, rnd(9, 15)); }
    else if (tool === 'MITTEN') {
      // схватить снежок рядом
      for (const b of balls) {
        if (Math.hypot(b.x - e.clientX, b.y - e.clientY) < b.r + 10) { dragging = b; b.rest = false; break; }
      }
    }
  });
  window.addEventListener('mouseup', () => {
    mouse.down = false;
    if (dragging) { dragging.rest = false; dragging.vy = 40; dragging = null; window.flake && window.flake.setDragging(false); }
  });
  window.addEventListener('dblclick', () => { balls.length = 0; });

  window.addEventListener('resize', resize);

  window.addEventListener('flake:settings', (e) => {
    const patch = e.detail || {};
    Object.assign(S, patch);
    if (patch.timeScale !== undefined) { /* скорость применяется в шаге */ }
    syncFlakes();
    buildLedges();
  });
  window.addEventListener('flake:clear', () => { balls.length = 0; for (const l of ledges) l.level = 0; });
  document.addEventListener('flake:paused', (e) => { paused = !!e.detail; });
  let interactiveMode = false;
  document.addEventListener('flake:interactive', (e) => { interactiveMode = !!e.detail; });
  document.addEventListener('flake:lowpower', (e) => { lowPower = !!e.detail; syncFlakes(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && interactiveMode && window.flake) window.flake.setInteractive(false); });

  // Применяем настройки, присланные главным процессом
  window.addEventListener('DOMContentLoaded', () => {
    if (window.flake) {
      window.flake.onSettings((s) => { Object.assign(S, s); syncFlakes(); buildLedges(); });
      window.flake.onPaused((p) => { paused = p; });
      window.flake.onClear(() => { balls.length = 0; for (const l of ledges) l.level = 0; });
      window.flake.getSettings().then((s) => { Object.assign(S, s); resize(); syncFlakes(); });
    }
  });

  // IPC-сообщения из main приходят через preload; дублируем на window-события
  ['flake:settings', 'flake:clear', 'flake:paused'].forEach(() => {});

  resize();
  requestAnimationFrame(frame);

  // мостик: preload присылает CustomEvent-ы
  window.__flakeDebug = () => ({ W, H, flakes: flakes.length, balls: balls.length, ledges: ledges.map((l) => Math.round(l.level)), paused, S: JSON.parse(JSON.stringify(S)) });
  window.__flakeBurst = (n) => { for (let i = 0; i < (n || 40); i++) spawnBall(rnd(60, W - 60), rnd(80, H * 0.5), rnd(10, 22)); };
  window.__flakeBridgeReady = true;
})();
