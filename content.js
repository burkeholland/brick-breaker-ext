(function () {
  'use strict';

  // ── Guard against double-injection ──────────────────────────
  if (window.__brickBreakerActive) return;
  window.__brickBreakerActive = true;

  // =============================================================
  //  CONSTANTS
  // =============================================================
  const BALL_RADIUS       = 8;
  const INITIAL_SPEED     = 5.5;
  const SPEED_INCREMENT   = 0.00012;
  const PADDLE_WIDTH      = 130;
  const PADDLE_HEIGHT     = 14;
  const PADDLE_MARGIN     = 50;   // distance from bottom of viewport
  const PARTICLE_MIN      = 8;
  const PARTICLE_MAX      = 15;
  const MAX_LIVES         = 3;
  const TRAIL_LENGTH      = 10;
  const COMBO_WINDOW      = 600;  // ms between hits to keep combo alive
  const SHAKE_DURATION    = 120;  // ms

  // =============================================================
  //  AUDIO  –  Web Audio API, fully synthesised
  // =============================================================
  let audioCtx = null;

  function ac() {
    if (!audioCtx) {
      try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); }
      catch (_) { /* audio unavailable */ }
    }
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
    return audioCtx;
  }

  function tone(freq, dur, type, vol, freqEnd) {
    const c = ac(); if (!c) return;
    const o = c.createOscillator();
    const g = c.createGain();
    o.connect(g); g.connect(c.destination);
    o.type = type || 'square';
    o.frequency.setValueAtTime(freq, c.currentTime);
    if (freqEnd) o.frequency.exponentialRampToValueAtTime(freqEnd, c.currentTime + dur);
    g.gain.setValueAtTime(vol || 0.1, c.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + dur);
    o.start(c.currentTime);
    o.stop(c.currentTime + dur);
  }

  function noise(dur, vol) {
    const c = ac(); if (!c) return;
    const n = c.sampleRate * dur;
    const buf = c.createBuffer(1, n, c.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
    const s = c.createBufferSource(); s.buffer = buf;
    const g = c.createGain(); s.connect(g); g.connect(c.destination);
    g.gain.setValueAtTime(vol || 0.1, c.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + dur);
    s.start();
  }

  const sndWall    = () => tone(440, 0.05, 'square', 0.06);
  const sndPaddle  = () => { tone(587, 0.1, 'triangle', 0.09); tone(880, 0.06, 'sine', 0.04); };
  const sndDestroy = () => { noise(0.14, 0.18); tone(200, 0.14, 'sawtooth', 0.07, 80); };
  const sndLaunch  = () => tone(330, 0.12, 'sine', 0.08, 660);
  const sndLife    = () => tone(330, 0.2, 'square', 0.09, 110);
  const sndOver    = () => {
    tone(440, 0.2, 'square', 0.1, 220);
    setTimeout(() => tone(330, 0.2, 'square', 0.08, 165), 200);
    setTimeout(() => tone(220, 0.5, 'square', 0.07, 55), 400);
  };
  const sndWin = () => {
    tone(523, 0.12, 'square', 0.1);
    setTimeout(() => tone(659, 0.12, 'square', 0.1), 120);
    setTimeout(() => tone(784, 0.12, 'square', 0.1), 240);
    setTimeout(() => tone(1047, 0.3, 'sine', 0.12), 360);
  };
  const sndCombo = (n) => tone(440 + n * 80, 0.08, 'sine', 0.06);

  // =============================================================
  //  GAME STATE
  // =============================================================
  let canvas, ctx, W, H;
  let state    = 'start'; // start | playing | gameover | win
  let score    = 0;
  let lives    = MAX_LIVES;
  let ball     = null;
  let paddle   = null;
  let bricks   = [];
  let particles = [];
  let mouseX   = 0;
  let rafId    = null;
  let tick     = 0;
  let combo    = 0;
  let lastHitTime = 0;
  let shakeEnd = 0;
  let shakeX   = 0;
  let shakeY   = 0;

  // =============================================================
  //  ELEMENT SCANNING – turn the page into bricks
  // =============================================================
  function scanElements() {
    const SKIP = new Set([
      'HTML','BODY','HEAD','SCRIPT','STYLE','META','LINK','TITLE',
      'NOSCRIPT','BR','HR','IFRAME','OBJECT','EMBED','SVG','PATH',
      'CANVAS','TEMPLATE','SLOT','SOURCE','TRACK','WBR','COL',
      'COLGROUP','DIALOG','DATALIST','OPTION','OPTGROUP'
    ]);
    const LEAF_TAGS = new Set([
      'P','H1','H2','H3','H4','H5','H6','IMG','BUTTON','A','SPAN',
      'LI','TD','TH','LABEL','INPUT','TEXTAREA','SELECT','BLOCKQUOTE',
      'PRE','CODE','FIGCAPTION','STRONG','EM','B','I','U','SMALL',
      'VIDEO','AUDIO','PICTURE','FIGURE','SUMMARY','DETAILS','MARK',
      'TIME','ABBR','CITE','DFN','KBD','SAMP','SUB','SUP','DD','DT'
    ]);

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const seen = new Set();
    const out = [];

    for (const el of document.querySelectorAll('*')) {
      // skip our own UI
      if (el.id === '__bb-overlay' || el.closest('#__bb-overlay')) continue;
      if (SKIP.has(el.tagName)) continue;

      const cs = window.getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity === 0) continue;

      const r = el.getBoundingClientRect();
      if (r.width < 12 || r.height < 6) continue;
      if (r.bottom < -300 || r.top > vh + 300 || r.right < 0 || r.left > vw) continue;

      // Prefer leaf-ish nodes
      const kids = el.children.length;
      const isLeaf = LEAF_TAGS.has(el.tagName);
      const hasText = Array.from(el.childNodes).some(
        n => n.nodeType === 3 && n.textContent.trim().length > 0
      );
      if (kids > 6 && !hasText && !isLeaf) continue;

      // dedupe overlapping rects (round to nearest 4px)
      const key = `${r.left>>2},${r.top>>2},${r.width>>2},${r.height>>2}`;
      if (seen.has(key)) continue;
      seen.add(key);

      // approximate element colour
      let col = cs.backgroundColor;
      if (!col || col === 'rgba(0, 0, 0, 0)' || col === 'transparent') col = cs.color;
      if (!col || col === 'rgba(0, 0, 0, 0)' || col === 'transparent') col = '#6cf';

      out.push({
        el,
        rect: { x: r.left, y: r.top, w: r.width, h: r.height },
        color: col,
        alive: true
      });
    }

    out.sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);
    return out;
  }

  // =============================================================
  //  COLOUR HELPERS
  // =============================================================
  function parseRGB(s) {
    if (!s) return [100, 200, 255];
    const m = s.match(/rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)/);
    if (m) return [+m[1], +m[2], +m[3]];
    if (s[0] === '#') {
      const h = s.slice(1);
      if (h.length === 3) return [parseInt(h[0]+h[0],16), parseInt(h[1]+h[1],16), parseInt(h[2]+h[2],16)];
      if (h.length >= 6) return [parseInt(h.slice(0,2),16), parseInt(h.slice(2,4),16), parseInt(h.slice(4,6),16)];
    }
    return [100, 200, 255];
  }
  function rgba(r,g,b,a) { return `rgba(${r|0},${g|0},${b|0},${a})`; }

  // =============================================================
  //  PARTICLES
  // =============================================================
  function spawnParticles(x, y, w, h, color) {
    const [cr, cg, cb] = parseRGB(color);
    const n = PARTICLE_MIN + Math.random() * (PARTICLE_MAX - PARTICLE_MIN) | 0;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 2 + Math.random() * 6;
      const sz = 3 + Math.random() * 9;
      particles.push({
        x: x + Math.random() * w,
        y: y + Math.random() * h,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 3,
        size: sz,
        life: 1,
        decay: 0.014 + Math.random() * 0.028,
        r: Math.max(0, Math.min(255, cr + (Math.random() - 0.5) * 80)),
        g: Math.max(0, Math.min(255, cg + (Math.random() - 0.5) * 80)),
        b: Math.max(0, Math.min(255, cb + (Math.random() - 0.5) * 80)),
        rot: Math.random() * 6.28,
        rv: (Math.random() - 0.5) * 0.35
      });
    }
  }

  function tickParticles() {
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.x += p.vx; p.y += p.vy;
      p.vy += 0.16;  // gravity
      p.vx *= 0.985;
      p.life -= p.decay;
      p.rot += p.rv;
      p.size *= 0.98;
      if (p.life <= 0 || p.size < 0.4) particles.splice(i, 1);
    }
  }

  function drawParticles() {
    for (const p of particles) {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = rgba(p.r, p.g, p.b, p.life * 0.9);
      ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size);
      ctx.restore();
    }
  }

  // =============================================================
  //  SCREEN-SHAKE
  // =============================================================
  function triggerShake() {
    shakeEnd = performance.now() + SHAKE_DURATION;
  }

  function applyShake() {
    if (performance.now() < shakeEnd) {
      const i = 4;
      shakeX = (Math.random() - 0.5) * i;
      shakeY = (Math.random() - 0.5) * i;
    } else {
      shakeX = shakeY = 0;
    }
  }

  // =============================================================
  //  CANVAS SETUP
  // =============================================================
  function createCanvas() {
    const overlay = document.createElement('div');
    overlay.id = '__bb-overlay';
    overlay.style.cssText =
      'position:fixed;top:0;left:0;width:100vw;height:100vh;' +
      'z-index:2147483647;margin:0;padding:0;border:0;' +
      'background:transparent;cursor:none;';

    canvas = document.createElement('canvas');
    canvas.style.cssText =
      'position:absolute;top:0;left:0;width:100%;height:100%;display:block;';

    overlay.appendChild(canvas);
    document.documentElement.appendChild(overlay);
    ctx = canvas.getContext('2d');
    resize();
    window.addEventListener('resize', resize);
  }

  function resize() {
    W = window.innerWidth;
    H = window.innerHeight;
    const dpr = window.devicePixelRatio || 1;
    canvas.width  = W * dpr;
    canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (paddle) paddle.y = H - PADDLE_MARGIN;
  }

  // =============================================================
  //  GAME INIT / RESET
  // =============================================================
  function resetBall() {
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * 1.0;
    ball = {
      x: W / 2,
      y: H - PADDLE_MARGIN - PADDLE_HEIGHT - BALL_RADIUS - 4,
      vx: Math.cos(angle) * INITIAL_SPEED,
      vy: Math.sin(angle) * INITIAL_SPEED,
      trail: []
    };
  }

  function initGame() {
    score = 0; lives = MAX_LIVES; tick = 0;
    combo = 0; lastHitTime = 0;
    particles = [];
    bricks = scanElements();
    paddle = {
      x: W / 2 - PADDLE_WIDTH / 2,
      y: H - PADDLE_MARGIN,
      w: PADDLE_WIDTH,
      h: PADDLE_HEIGHT
    };
    mouseX = W / 2;
    resetBall();
  }

  // =============================================================
  //  PHYSICS
  // =============================================================
  function updateBall() {
    const sm = 1 + tick * SPEED_INCREMENT;

    // trail
    ball.trail.unshift({ x: ball.x, y: ball.y });
    if (ball.trail.length > TRAIL_LENGTH) ball.trail.pop();

    ball.x += ball.vx * sm;
    ball.y += ball.vy * sm;

    // wall bounces
    if (ball.x - BALL_RADIUS < 0)  { ball.x = BALL_RADIUS;     ball.vx = Math.abs(ball.vx);  sndWall(); }
    if (ball.x + BALL_RADIUS > W)  { ball.x = W - BALL_RADIUS;  ball.vx = -Math.abs(ball.vx); sndWall(); }
    if (ball.y - BALL_RADIUS < 0)  { ball.y = BALL_RADIUS;      ball.vy = Math.abs(ball.vy);  sndWall(); }

    // fell below
    if (ball.y - BALL_RADIUS > H + 20) {
      lives--;
      combo = 0;
      if (lives <= 0) { state = 'gameover'; sndOver(); return; }
      sndLife(); resetBall();
      return;
    }

    // paddle collision
    collidePaddle();
    // brick collision
    collideBricks();
  }

  function collidePaddle() {
    if (ball.vy <= 0) return;
    const px = paddle.x, py = paddle.y, pw = paddle.w, ph = paddle.h;
    if (
      ball.x + BALL_RADIUS > px && ball.x - BALL_RADIUS < px + pw &&
      ball.y + BALL_RADIUS > py && ball.y - BALL_RADIUS < py + ph
    ) {
      ball.y = py - BALL_RADIUS;
      const hit = (ball.x - px) / pw;           // 0..1
      const angle = (hit - 0.5) * Math.PI * 0.7; // ≈ ±63°
      const spd = Math.sqrt(ball.vx * ball.vx + ball.vy * ball.vy);
      ball.vx =  Math.sin(angle) * spd;
      ball.vy = -Math.cos(angle) * spd;
      if (ball.vy > -2) ball.vy = -2;
      sndPaddle();
    }
  }

  function collideBricks() {
    for (const b of bricks) {
      if (!b.alive) continue;
      const r = b.rect;

      // broad phase
      if (ball.x + BALL_RADIUS < r.x || ball.x - BALL_RADIUS > r.x + r.w) continue;
      if (ball.y + BALL_RADIUS < r.y || ball.y - BALL_RADIUS > r.y + r.h) continue;

      // narrow: circle vs AABB
      const cx = Math.max(r.x, Math.min(ball.x, r.x + r.w));
      const cy = Math.max(r.y, Math.min(ball.y, r.y + r.h));
      const dx = ball.x - cx, dy = ball.y - cy;
      const d2 = dx * dx + dy * dy;
      if (d2 > BALL_RADIUS * BALL_RADIUS) continue;

      // ── hit! ──
      destroyBrick(b);

      // reflection
      const oL = ball.x + BALL_RADIUS - r.x;
      const oR = r.x + r.w - (ball.x - BALL_RADIUS);
      const oT = ball.y + BALL_RADIUS - r.y;
      const oB = r.y + r.h - (ball.y - BALL_RADIUS);
      if (Math.min(oL, oR) < Math.min(oT, oB)) {
        ball.vx = -ball.vx;
        ball.x += (oL < oR ? -1 : 1) * 2;
      } else {
        ball.vy = -ball.vy;
        ball.y += (oT < oB ? -1 : 1) * 2;
      }
      break; // one brick per frame keeps physics stable
    }
  }

  // =============================================================
  //  BRICK DESTRUCTION
  // =============================================================
  function destroyBrick(b) {
    b.alive = false;

    // combo tracking
    const now = performance.now();
    if (now - lastHitTime < COMBO_WINDOW) { combo++; sndCombo(combo); }
    else combo = 1;
    lastHitTime = now;

    const pts = 10 * combo;
    score += pts;

    // particles & shake
    spawnParticles(b.rect.x, b.rect.y, b.rect.w, b.rect.h, b.color);
    triggerShake();

    // spawn floating score text
    spawnScoreText(b.rect.x + b.rect.w / 2, b.rect.y + b.rect.h / 2, pts, combo);

    // animate the DOM element away
    try {
      const el = b.el;
      el.style.transition = 'transform 0.35s cubic-bezier(.4,0,.2,1), opacity 0.35s ease-out';
      el.style.transformOrigin = 'center center';
      const dir = Math.random() > 0.5 ? 1 : -1;
      el.style.transform = `scale(0.05) rotate(${dir * 20}deg)`;
      el.style.opacity = '0';
      el.style.pointerEvents = 'none';
      setTimeout(() => { try { el.style.display = 'none'; } catch(_){} }, 380);
    } catch (_) {}

    sndDestroy();

    // win check
    if (!bricks.some(x => x.alive)) { state = 'win'; sndWin(); }
  }

  // ── floating score numbers ──
  let floatingTexts = [];

  function spawnScoreText(x, y, pts, c) {
    floatingTexts.push({
      x, y, text: `+${pts}${c > 1 ? ' x' + c : ''}`,
      life: 1, vy: -1.5,
      color: c > 3 ? '#ff0' : c > 1 ? '#0ff' : '#fff'
    });
  }

  function tickFloating() {
    for (let i = floatingTexts.length - 1; i >= 0; i--) {
      const f = floatingTexts[i];
      f.y += f.vy;
      f.life -= 0.018;
      if (f.life <= 0) floatingTexts.splice(i, 1);
    }
  }

  function drawFloating() {
    ctx.save();
    ctx.font = 'bold 16px "SF Mono","Fira Code",Consolas,monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const f of floatingTexts) {
      ctx.globalAlpha = f.life;
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, f.x, f.y);
    }
    ctx.restore();
  }

  // =============================================================
  //  DRAWING
  // =============================================================
  function drawBall() {
    // trail
    for (let i = 0; i < ball.trail.length; i++) {
      const t = ball.trail[i];
      const a = (1 - i / ball.trail.length) * 0.25;
      const s = BALL_RADIUS * (1 - i / ball.trail.length * 0.6);
      ctx.beginPath();
      ctx.arc(t.x, t.y, s, 0, Math.PI * 2);
      ctx.fillStyle = rgba(255, 255, 255, a);
      ctx.fill();
    }
    // ball
    ctx.save();
    ctx.shadowColor = 'rgba(255,255,255,0.8)';
    ctx.shadowBlur = 18;
    ctx.beginPath();
    ctx.arc(ball.x, ball.y, BALL_RADIUS, 0, Math.PI * 2);
    ctx.fillStyle = '#fff';
    ctx.fill();
    ctx.restore();
  }

  function drawPaddle() {
    const x = paddle.x, y = paddle.y, w = paddle.w, h = paddle.h, r = h / 2;
    ctx.save();
    ctx.shadowColor = 'rgba(255,255,255,0.55)';
    ctx.shadowBlur = 22;

    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.arcTo(x + w, y, x + w, y + r, r);
    ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
    ctx.lineTo(x + r, y + h);
    ctx.arcTo(x, y + h, x, y + r, r);
    ctx.arcTo(x, y, x + r, y, r);
    ctx.closePath();

    const g = ctx.createLinearGradient(x, y, x, y + h);
    g.addColorStop(0, 'rgba(255,255,255,0.95)');
    g.addColorStop(1, 'rgba(190,195,220,0.80)');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.restore();
  }

  function drawHUD() {
    ctx.save();
    const bh = 34;
    ctx.fillStyle = 'rgba(0,0,0,0.50)';
    ctx.fillRect(0, 0, W, bh);
    ctx.fillStyle = 'rgba(255,255,255,0.07)';
    ctx.fillRect(0, bh - 1, W, 1);

    ctx.font = '13px "SF Mono","Fira Code","Cascadia Code",Consolas,monospace';
    ctx.textBaseline = 'middle';
    const cy = bh / 2;

    // score
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'left';
    ctx.fillText('SCORE  ' + score, 14, cy);

    // combo
    if (combo > 1 && performance.now() - lastHitTime < COMBO_WINDOW + 300) {
      ctx.fillStyle = combo > 5 ? '#ff0' : '#0ff';
      ctx.fillText('  x' + combo + ' COMBO', 130, cy);
    }

    // lives
    ctx.textAlign = 'right';
    let ls = '';
    for (let i = 0; i < MAX_LIVES; i++) ls += i < lives ? '●  ' : '○  ';
    ctx.fillStyle = '#fff';
    ctx.fillText(ls.trim(), W - 14, cy);

    // remaining
    const rem = bricks.filter(b => b.alive).length;
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.fillText(rem + ' elements left', W / 2, cy);

    ctx.restore();
  }

  // ── screens ──
  function drawStart() {
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillRect(0, 0, W, H);

    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';

    // title
    ctx.shadowColor = 'rgba(255,255,255,0.45)'; ctx.shadowBlur = 35;
    ctx.font = 'bold 52px "SF Mono",Consolas,monospace';
    ctx.fillStyle = '#fff';
    ctx.fillText('BRICK BREAKER', W/2, H/2 - 70);
    ctx.shadowBlur = 0;

    // subtitle
    ctx.font = '17px "SF Mono",Consolas,monospace';
    ctx.fillStyle = 'rgba(255,255,255,0.65)';
    ctx.fillText('Destroy this website, one element at a time.', W/2, H/2 - 10);

    // CTA
    const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 400);
    ctx.globalAlpha = 0.45 + 0.55 * pulse;
    ctx.font = '15px "SF Mono",Consolas,monospace';
    ctx.fillStyle = '#fff';
    ctx.fillText('▶  CLICK ANYWHERE TO LAUNCH  ▶', W/2, H/2 + 50);
    ctx.globalAlpha = 1;

    ctx.font = '12px "SF Mono",Consolas,monospace';
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.fillText('Move mouse to control paddle  ·  ESC to quit', W/2, H/2 + 100);

    ctx.restore();
  }

  function drawEnd() {
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.65)';
    ctx.fillRect(0, 0, W, H);

    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const win = state === 'win';

    ctx.shadowColor = win ? 'rgba(68,255,68,0.5)' : 'rgba(255,68,68,0.5)';
    ctx.shadowBlur = 35;
    ctx.font = 'bold 50px "SF Mono",Consolas,monospace';
    ctx.fillStyle = win ? '#4f4' : '#f55';
    ctx.fillText(win ? 'YOU WIN!' : 'GAME OVER', W/2, H/2 - 65);
    ctx.shadowBlur = 0;

    ctx.font = '26px "SF Mono",Consolas,monospace';
    ctx.fillStyle = '#fff';
    ctx.fillText('Score: ' + score, W/2, H/2);

    const dest = bricks.filter(b => !b.alive).length;
    ctx.font = '15px "SF Mono",Consolas,monospace';
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.fillText(dest + ' element' + (dest !== 1 ? 's' : '') + ' destroyed', W/2, H/2 + 40);

    const p = 0.5 + 0.5 * Math.sin(performance.now() / 400);
    ctx.globalAlpha = 0.4 + 0.6 * p;
    ctx.fillStyle = '#fff';
    ctx.fillText('CLICK TO PLAY AGAIN', W/2, H/2 + 100);
    ctx.globalAlpha = 1;

    ctx.restore();
  }

  // =============================================================
  //  MAIN LOOP
  // =============================================================
  function loop() {
    ctx.clearRect(0, 0, W, H);

    applyShake();
    ctx.save();
    ctx.translate(shakeX, shakeY);

    if (state === 'start') {
      drawStart();
    } else if (state === 'playing') {
      tick++;
      // paddle
      const tx = mouseX - paddle.w / 2;
      paddle.x += (tx - paddle.x) * 0.25;
      paddle.x = Math.max(0, Math.min(W - paddle.w, paddle.x));

      updateBall();
      tickParticles();
      tickFloating();

      drawParticles();
      drawFloating();
      drawBall();
      drawPaddle();
      drawHUD();
    } else {
      tickParticles();
      drawParticles();
      drawEnd();
    }

    ctx.restore();
    rafId = requestAnimationFrame(loop);
  }

  // =============================================================
  //  INPUT
  // =============================================================
  function bindInput() {
    const overlay = document.getElementById('__bb-overlay');

    overlay.addEventListener('mousemove', e => { mouseX = e.clientX; });

    overlay.addEventListener('click', e => {
      e.preventDefault(); e.stopPropagation();
      if (state === 'start') {
        ac(); // ensure audio is unlocked
        state = 'playing';
        sndLaunch();
      } else if (state === 'gameover' || state === 'win') {
        initGame();
        state = 'playing';
        sndLaunch();
      }
    });

    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') teardown();
    }, true);
  }

  // =============================================================
  //  CLEANUP
  // =============================================================
  function teardown() {
    window.__brickBreakerActive = false;
    if (rafId) cancelAnimationFrame(rafId);
    const o = document.getElementById('__bb-overlay');
    if (o) o.remove();
    // restore hidden elements
    for (const b of bricks) {
      if (!b.alive) {
        try {
          const el = b.el;
          el.style.transition = '';
          el.style.transform = '';
          el.style.opacity = '';
          el.style.display = '';
          el.style.pointerEvents = '';
        } catch (_) {}
      }
    }
    window.removeEventListener('resize', resize);
  }

  // =============================================================
  //  BOOT
  // =============================================================
  function boot() {
    createCanvas();
    initGame();
    bindInput();
    loop();
  }

  if (document.readyState === 'complete' || document.readyState === 'interactive') {
    boot();
  } else {
    window.addEventListener('DOMContentLoaded', boot);
  }
})();
