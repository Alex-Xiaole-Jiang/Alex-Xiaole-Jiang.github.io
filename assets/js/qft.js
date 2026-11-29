// Page background: a free massless complex scalar field in 2+1 dimensions,
// drawn as its Brownian loop soup.
//
// The loops live in Euclidean spacetime (x, y, tau). A plane of constant tau
// rises slowly through them, and the last stretch of each loop below the plane
// is drawn as a thread that fades with age. A loop crossing the plane upward is
// a particle, downward an antiparticle, each with its own colour, so pairs are
// created where a loop has a minimum in tau and annihilate where it has a
// maximum, and both flash.
//
// The soup is a Poisson process: per unit volume, dt/t * (2 pi t)^(-3/2) loops
// of duration (proper time) in [t, t + dt]. It is generated in slabs of tau
// just ahead of the plane and dropped once the plane has left it behind, so
// the animation never repeats. Leaving out loops shorter than MIN_DURATION and
// walking the rest in steps of STEP is the same as looking at the field at a
// resolution of about sqrt(MIN_DURATION); leaving out those longer than
// MAX_DURATION is an infrared cutoff, like a small mass. Space is periodic:
// the screen is a torus. Lengths are in units of UNIT_PX CSS pixels.
// LOOP_DENSITY uniformly thins the background soup for visual clarity.
//
// A click on the bare background adds a loop of its own: a pair is created
// under the pointer and wanders off until it annihilates.
//
// The colours come from site.css (--field-plus and --field-minus), so they
// follow the light and dark themes. Threads use plain alpha blending, which at
// these opacities looks the same as additive light and is cheaper to paint.
(() => {
  const canvas = document.getElementById("qft");
  const ctx = canvas && canvas.getContext && canvas.getContext("2d");
  if (!ctx || !window.Path2D) return;

  // physics
  const UNIT_PX = 30;
  const MIN_DURATION = 12;     // shortest loop kept
  const MAX_DURATION = 600;    // longest
  const STEP = 0.3;            // proper time per walk step
  const MAX_STEPS = 1500;      // per loop; longer loops take coarser steps
  const SMOOTH_PASSES = 0;     // (1,2,1)/4 smoothing passes per loop; 0 keeps the walk raw

  // look
  const LOOP_DENSITY = 0.8;    // fraction of the background soup to generate
  const DEPTH = 14;            // how far back in tau threads reach
  const STILL_DEPTH = 45;      // the same, when held still (below)
  const SPEED = 0.35;          // tau per second
  const AGE_BANDS = 14;        // threads fade in this many steps
  const FADE = 1.6;            // opacity falls as (1 - age/depth)^FADE
  const ALPHA = 0.32;          // opacity of the newest thread
  const LINE = 2.8;            // width of the newest thread, CSS px
  // Threads narrow to one device pixel over this much of their fade and stay
  // so, darker to make up the width: browsers draw lines up to a pixel wide by
  // a fast path, wider ones at several times the cost, and most of the length
  // is in the faint old part.
  const THICK = 0.2;
  const MAX_DENSITY = 2;       // device pixels per CSS px drawn, at most
  const DOT_RADIUS = 2.1;      // CSS px
  const DOT_ALPHA = 0.72;
  const FLASH = 0.2;           // tau a creation or annihilation flashes for
  const FLASH_RADIUS = 9;      // CSS px, at the start; it shrinks as it fades
  const FLASH_ALPHA = 0.8;     // on the dark theme
  const INK_RADIUS = 7;        // the same on the light theme, where the spot is fuller
  const INK_ALPHA = 1;
  const FPS = 15;              // smooth enough at this speed

  // Each loop keeps the tau-range of every block of BLOCK steps, so drawing can
  // skip the parts that are nowhere near the plane.
  const BLOCK = 24;

  const root = document.documentElement;
  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  // With reduced motion the soup holds still, unless the [play] switch
  // (site.js) has set data-motion. Held still, it shows only the loops that
  // have closed below the plane, fading with age as usual but reaching
  // further back, and no particles, as nothing crosses the plane.
  const still = () => motion.matches && root.dataset.motion !== "on";
  // In the phone layout the text covers the whole screen, so the background
  // isn't drawn at all. Keep in sync with site.css.
  const roomy = window.matchMedia("(min-width: 36em)");
  const dark = window.matchMedia("(prefers-color-scheme: dark)");
  const isDark = () => (root.dataset.theme ? root.dataset.theme === "dark" : dark.matches);

  // particles and threads moving up in tau, antiparticles and threads moving
  // down; flashes are a soft spot in the text colour, as a pair is both
  let plus = "", minus = "";
  const spot = document.createElement("canvas");
  function readColors() {
    const style = getComputedStyle(root);
    plus = style.getPropertyValue("--field-plus").trim();
    minus = style.getPropertyValue("--field-minus").trim();

    const size = spot.width = spot.height = 64;
    const g = spot.getContext("2d");
    const glow = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    // Ink on paper reads fainter than the same spot of light on black, so on
    // the light theme the spot falls off more slowly.
    const stops = isDark() ? [1, 0.7, 0.15] : [1, 0.85, 0.35];
    glow.addColorStop(0, `rgba(0, 0, 0, ${stops[0]})`);
    glow.addColorStop(0.18, `rgba(0, 0, 0, ${stops[1]})`);
    glow.addColorStop(0.5, `rgba(0, 0, 0, ${stops[2]})`);
    glow.addColorStop(1, "rgba(0, 0, 0, 0)");
    g.fillStyle = glow;
    g.fillRect(0, 0, size, size);
    g.globalCompositeOperation = "source-in";   // keep the shape, take the colour
    g.fillStyle = style.getPropertyValue("--text").trim();
    g.fillRect(0, 0, size, size);
  }

  let width = 0, height = 0;   // viewport, in length units; 0 while not drawn
  let soupW = 0, soupH = 0;    // the size the soup was made for
  let density = 1;             // canvas pixels per CSS px
  let tau = 0;                 // height of the plane
  let depth = DEPTH;           // DEPTH, or STILL_DEPTH when held still
  let loops = [];
  let bins = [];

  /* ---------- random numbers ---------- */

  let spareGauss = null;
  function gauss() {           // standard normal, Box-Muller
    if (spareGauss !== null) {
      const g = spareGauss;
      spareGauss = null;
      return g;
    }
    const r = Math.sqrt(-2 * Math.log(1 - Math.random()));
    const a = 2 * Math.PI * Math.random();
    spareGauss = r * Math.sin(a);
    return r * Math.cos(a);
  }

  function poisson(mean) {
    if (mean > 30) return Math.max(0, Math.round(mean + Math.sqrt(mean) * gauss()));
    const limit = Math.exp(-mean);
    let k = 0;
    for (let p = Math.random(); p > limit; p *= Math.random()) k++;
    return k;
  }

  /* ---------- the soup ---------- */

  // Loop durations are split into log-spaced bins. Bin [lo, hi] holds
  // LOOP_DENSITY * C * (2/3) * (lo^-1.5 - hi^-1.5) loops per unit volume,
  // C = (2 pi)^-1.5.
  // Each bin is generated in its own slabs: about as thick as its loops are
  // wide, and kept `reach` ahead of the plane, which is further than its loops
  // extend in tau.
  function makeBins() {
    const count = Math.max(3, Math.ceil(Math.log(MAX_DURATION / MIN_DURATION) / Math.log(1.8)));
    const ratio = Math.pow(MAX_DURATION / MIN_DURATION, 1 / count);
    const C = Math.pow(2 * Math.PI, -1.5);
    const out = [];
    for (let b = 0; b < count; b++) {
      const lo = MIN_DURATION * Math.pow(ratio, b);
      const hi = lo * ratio;
      out.push({
        lo,
        hi,
        density: LOOP_DENSITY * C * (2 / 3) * (Math.pow(lo, -1.5) - Math.pow(hi, -1.5)),
        slab: Math.max(0.5, Math.sqrt(lo)),
        reach: 3 * Math.sqrt(hi) + 0.5,
        front: 0,              // generated up to here
      });
    }
    return out;
  }

  // a duration in [lo, hi] with density t^-2.5, by inverting the CDF
  function sampleDuration(bin) {
    const a = Math.pow(bin.lo, -1.5);
    const b = Math.pow(bin.hi, -1.5);
    return Math.pow(a + (b - a) * Math.random(), -2 / 3);
  }

  let scratch = new Float32Array(0);

  // A closed Brownian path (a Brownian bridge) of the given duration through
  // (x0, y0, z0), z being tau. Points are stored flat as x, y, z; the last
  // point repeats the first.
  function makeLoop(x0, y0, z0, duration) {
    const n = Math.max(8, Math.min(MAX_STEPS, Math.round(duration / STEP)));
    const sd = Math.sqrt(duration / n);
    const pts = new Float32Array(3 * (n + 1));

    let x = 0, y = 0, z = 0;
    for (let k = 1; k <= n; k++) {
      x += sd * gauss();
      y += sd * gauss();
      z += sd * gauss();
      pts[3 * k] = x;
      pts[3 * k + 1] = y;
      pts[3 * k + 2] = z;
    }
    // a free walk minus its drift is a bridge
    for (let k = 0; k <= n; k++) {
      const f = k / n;
      pts[3 * k] += x0 - f * x;
      pts[3 * k + 1] += y0 - f * y;
      pts[3 * k + 2] += z0 - f * z;
    }

    if (SMOOTH_PASSES && scratch.length < 3 * n) scratch = new Float32Array(3 * MAX_STEPS);
    for (let pass = 0; pass < SMOOTH_PASSES; pass++) {
      for (let k = 0; k < n; k++) {
        const prev = 3 * ((k + n - 1) % n), here = 3 * k, next = 3 * ((k + 1) % n);
        for (let c = 0; c < 3; c++) {
          scratch[here + c] = 0.25 * (pts[prev + c] + 2 * pts[here + c] + pts[next + c]);
        }
      }
      pts.set(scratch.subarray(0, 3 * n));
      pts.copyWithin(3 * n, 0, 3);
    }

    const blocks = Math.ceil(n / BLOCK);
    const blockLo = new Float32Array(blocks), blockHi = new Float32Array(blocks);
    let lo = Infinity, hi = -Infinity;
    for (let b = 0; b < blocks; b++) {
      let bl = Infinity, bh = -Infinity;
      // the curve pieces of a block reach to the points either side of it
      const end = Math.min(n, (b + 1) * BLOCK);
      for (let k = b * BLOCK - 1; k <= end; k++) {
        const zk = pts[3 * ((k + n) % n) + 2];
        if (zk < bl) bl = zk;
        if (zk > bh) bh = zk;
      }
      blockLo[b] = bl;
      blockHi[b] = bh;
      lo = Math.min(lo, bl);
      hi = Math.max(hi, bh);
    }

    return { pts, n, blockLo, blockHi, lo, hi };
  }

  function fill(bin) {
    while (bin.front < tau + bin.reach) {
      const count = poisson(bin.density * width * height * bin.slab);
      for (let i = 0; i < count; i++) {
        loops.push(makeLoop(
          width * Math.random(),
          height * Math.random(),
          bin.front + bin.slab * Math.random(),
          sampleDuration(bin)));
      }
      bin.front += bin.slab;
    }
  }

  // generate ahead of the plane, forget what is entirely behind its threads
  function stream() {
    bins.forEach(fill);
    const cut = tau - STILL_DEPTH - 0.5;   // kept for when it is held still
    loops = loops.filter((loop) => loop.hi >= cut);
  }

  // a fresh soup, already filled below the plane so the first frame is complete
  function reset() {
    soupW = width;
    soupH = height;
    tau = 0;
    loops = [];
    bins = makeBins();
    for (const bin of bins) {
      bin.front = -bin.reach - STILL_DEPTH;
      fill(bin);
    }
  }

  /* ---------- drawing ---------- */

  // Loops are stored unwrapped. Anything drawn is drawn once for every shift
  // by whole periods that puts part of it on the screen: once for most
  // things, twice across an edge and four times across a corner. This calls
  // visit(i, j) for each shift (i widths, j heights) that puts some of the box
  // [x0, x1] x [y0, y1], widened by `margin`, on the screen.
  function eachCopy(x0, x1, y0, y1, margin, visit) {
    for (let i = Math.ceil((-margin - x1) / width); i * width + x0 - margin <= width; i++) {
      for (let j = Math.ceil((-margin - y1) / height); j * height + y0 - margin <= height; j++) {
        visit(i, j);
      }
    }
  }

  // The copies of the thread being traced that are on the screen. Each copy
  // is collected as a run of curve pieces and added to its band's path when
  // the thread leaves that copy, breaks or changes band, so that every copy
  // is one continuous sub-path, with round joins between its pieces.
  const runs = [];             // { i, j, band, part, pts: x, y, then cx, cy, x, y per piece }
  let runCount = 0;

  function addPiece(i, j, band, part, x0, y0, xc, yc, x1, y1) {
    const dx = i * width, dy = j * height;
    let run = null;
    for (let r = 0; r < runCount && !run; r++) {
      if (runs[r].i === i && runs[r].j === j) run = runs[r];
    }
    if (!run) {
      run = runs[runCount] || (runs[runCount] = { pts: [] });
      runCount++;
      run.i = i;
      run.j = j;
      run.band = band;
      run.pts.length = 0;
      run.pts.push((x0 + dx) * UNIT_PX, (y0 + dy) * UNIT_PX);
    }
    run.part = part;
    run.pts.push((xc + dx) * UNIT_PX, (yc + dy) * UNIT_PX, (x1 + dx) * UNIT_PX, (y1 + dy) * UNIT_PX);
  }

  // adds every run not continued by `part` to its path; -1 adds them all
  function endRuns(bands, part) {
    let kept = 0;
    for (let r = 0; r < runCount; r++) {
      const run = runs[r];
      if (run.part === part) {
        runs[r] = runs[kept];
        runs[kept++] = run;
        continue;
      }
      const path = bands[run.band], q = run.pts;
      path.moveTo(q[0], q[1]);
      for (let k = 2; k < q.length; k += 4) path.quadraticCurveTo(q[k], q[k + 1], q[k + 2], q[k + 3]);
    }
    runCount = kept;
  }

  // A loop is drawn as one smooth closed curve, a quadratic piece per point:
  // from the midpoint before the point to the midpoint after it, with the
  // point as control. Each piece goes into one path per (colour, age band),
  // and the plane cuts a piece at the exact points where the curve reaches
  // it, so the curve is the same in every frame and only its shading moves
  // along it.

  // the point at t of the piece from a to b with control c
  const bezier = (a, c, b, t) => (1 - t) * (1 - t) * a + 2 * t * (1 - t) * c + t * t * b;

  // the control point of the part of that piece from s to e
  const control = (a, c, b, s, e) =>
    (1 - s) * (1 - e) * a + ((1 - s) * e + s * (1 - e)) * c + s * e * b;

  // Where a piece of heights za, zc, zb reaches the plane, in order, into
  // `roots`; returns how many times. A piece turns in tau at most once, so it
  // reaches the plane once if its ends are on opposite sides of it, twice if
  // it turns back beyond the plane, and otherwise not at all.
  const roots = [0, 0];
  function crossings(za, zc, zb, turn) {
    const A = za - 2 * zc + zb, B = 2 * (zc - za), C = za - tau;
    const r = () => Math.sqrt(Math.max(0, B * B - 4 * A * C));
    if ((za < tau) !== (zb < tau)) {
      if (Math.abs(A) < 1e-6) roots[0] = B ? -C / B : 0.5;   // B = 0 too: the whole piece is at the plane
      else {
        const t = (-B + r()) / (2 * A);
        roots[0] = t >= 0 && t <= 1 ? t : (-B - r()) / (2 * A);
      }
      return 1;
    }
    if (turn < 0 || (bezier(za, zc, zb, turn) < tau) === (za < tau)) return 0;
    const t1 = (-B - r()) / (2 * A), t2 = (-B + r()) / (2 * A);
    roots[0] = Math.min(t1, t2);
    roots[1] = Math.max(t1, t2);
    return 2;
  }

  // The piece of the curve being traced: from a to b with control c, each
  // with a height z, and where it turns in tau (-1 if it doesn't). One
  // record, filled for each piece in turn.
  const piece = { ax: 0, ay: 0, az: 0, cx: 0, cy: 0, cz: 0, bx: 0, by: 0, bz: 0, turn: -1 };

  function setPiece(loop, k) {
    const p = loop.pts, n = loop.n;
    const h = 3 * ((k + n - 1) % n), j = 3 * k, l = 3 * k + 3;  // points k - 1, k, k + 1
    piece.ax = (p[h] + p[j]) / 2;
    piece.ay = (p[h + 1] + p[j + 1]) / 2;
    piece.az = (p[h + 2] + p[j + 2]) / 2;
    piece.cx = p[j];
    piece.cy = p[j + 1];
    piece.cz = p[j + 2];
    piece.bx = (p[j] + p[l]) / 2;
    piece.by = (p[j + 1] + p[l + 1]) / 2;
    piece.bz = (p[j + 2] + p[l + 2]) / 2;
    const az = piece.az, cz = piece.cz, bz = piece.bz;
    piece.turn = (cz - az) * (cz - bz) > 0 ? (az - cz) / (az - 2 * cz + bz) : -1;
  }

  const pieceX = (t) => bezier(piece.ax, piece.cx, piece.bx, t);
  const pieceY = (t) => bezier(piece.ay, piece.cy, piece.by, t);
  const pieceZ = (t) => bezier(piece.az, piece.cz, piece.bz, t);
  // whether the piece is moving up in tau at t: a particle, or its thread
  const rising = (t) => (1 - t) * (piece.cz - piece.az) + t * (piece.bz - piece.cz) > 0;

  // Where the piece turns in tau, a pair is created (a minimum) or
  // annihilates (a maximum), and flashes for FLASH after the plane passes.
  function traceFlash(flashes) {
    if (piece.turn < 0) return;
    const since = tau - pieceZ(piece.turn);
    if (since < 0 || since >= FLASH) return;
    const x = pieceX(piece.turn), y = pieceY(piece.turn);
    eachCopy(x, x, y, y, Math.max(FLASH_RADIUS, INK_RADIUS) / UNIT_PX, (ci, cj) => {
      flashes.push((x + ci * width) * UNIT_PX, (y + cj * height) * UNIT_PX, since / FLASH);
    });
  }

  // A dot at each of the piece's crossings, which `crossings` left in `roots`.
  function traceDots(count, particles, antiparticles) {
    for (let i = 0; i < count; i++) {
      const x = pieceX(roots[i]), y = pieceY(roots[i]);
      const path = rising(roots[i]) ? particles : antiparticles;
      eachCopy(x, x, y, y, DOT_RADIUS / UNIT_PX, (ci, cj) => {
        const sx = (x + ci * width) * UNIT_PX, sy = (y + cj * height) * UNIT_PX;
        path.moveTo(sx + DOT_RADIUS, sy);
        path.arc(sx, sy, DOT_RADIUS, 0, 2 * Math.PI);
      });
    }
  }

  // The thread being traced: the piece it ends with (-2 if none), the band
  // of its last part, and a count of the parts drawn, to tell which runs go on.
  const thread = { last: -2, band: -1, part: 0 };

  // Only the stretches of the piece below the plane are drawn, as threads
  // are the past only: between its crossings, every other one. A thread
  // takes the colour of its own direction of travel in tau, the same rule as
  // the dots: it changes colour exactly where the curve turns, which is
  // where a pair flashed, so a dot always sits on a thread of its colour. A
  // stretch that holds the turn is drawn as two parts.
  function traceThreads(k, count, bands) {
    const follows = thread.last === k - 1;
    thread.last = -2;
    for (let i = tau < piece.az ? 1 : 0; i <= count; i += 2) {
      const s = i === 0 ? 0 : roots[i - 1], e = i === count ? 1 : roots[i];
      if (piece.turn > s && piece.turn < e) {
        tracePart(k, s, piece.turn, follows, bands);
        tracePart(k, piece.turn, e, follows, bands);
      } else {
        tracePart(k, s, e, follows, bands);
      }
    }
  }

  // The part of the piece from s to e, which is again a quadratic. Its age is
  // how far below the plane it is; older than depth, it has faded out.
  function tracePart(k, s, e, follows, bands) {
    const ageS = tau - pieceZ(s), ageE = tau - pieceZ(e);
    if (ageS > depth && ageE > depth) return;
    const age = Math.max(0, Math.min(AGE_BANDS - 1, Math.floor(((ageS + ageE) / 2 / depth) * AGE_BANDS)));
    const band = (rising((s + e) / 2) ? 0 : AGE_BANDS) + age;

    // A part carries on the thread if it starts where the last one
    // ended, in the same band; otherwise the thread breaks here.
    if (!(s === 0 && follows && band === thread.band)) endRuns(bands, -1);
    const x0 = pieceX(s), y0 = pieceY(s);
    const xc = control(piece.ax, piece.cx, piece.bx, s, e), yc = control(piece.ay, piece.cy, piece.by, s, e);
    const x1 = pieceX(e), y1 = pieceY(e);
    const part = ++thread.part;
    // the part lies within the box of its three points
    eachCopy(Math.min(x0, xc, x1), Math.max(x0, xc, x1), Math.min(y0, yc, y1), Math.max(y0, yc, y1),
      LINE / 2 / UNIT_PX, (ci, cj) => addPiece(ci, cj, band, part, x0, y0, xc, yc, x1, y1));
    endRuns(bands, part);
    if (e === 1) thread.last = k;
    thread.band = band;
  }

  // Adds one loop's flashes, crossings and threads, piece by piece, skipping
  // the blocks nowhere near the plane. `flashes` is null when nothing should
  // flash.
  function traceLoop(loop, bands, particles, antiparticles, flashes) {
    thread.last = -2;
    thread.band = -1;
    thread.part = 0;

    for (let b = 0; b < loop.blockLo.length; b++) {
      if (loop.blockLo[b] > tau || loop.blockHi[b] < tau - depth) continue;
      const end = Math.min(loop.n, (b + 1) * BLOCK);
      for (let k = b * BLOCK; k < end; k++) {
        setPiece(loop, k);
        if (flashes) traceFlash(flashes);
        const count = crossings(piece.az, piece.cz, piece.bz, piece.turn);
        // nothing else to draw of a piece wholly in the future, or faded out
        const ageA = tau - piece.az, ageB = tau - piece.bz;
        if (count === 0 && (ageA < 0 || (ageA > depth && ageB > depth))) continue;
        traceDots(count, particles, antiparticles);
        traceThreads(k, count, bands);
      }
    }
    endRuns(bands, -1);
  }

  function draw() {
    const particles = new Path2D(), antiparticles = new Path2D();
    const bands = Array.from({ length: 2 * AGE_BANDS }, () => new Path2D());
    const closedOnly = still();
    const flashes = closedOnly ? null : [];   // x, y, how far through, for each
    depth = closedOnly ? STILL_DEPTH : DEPTH;
    for (const loop of loops) {
      if (loop.lo <= tau && loop.hi >= tau - depth && !(closedOnly && loop.hi > tau)) {
        traceLoop(loop, bands, particles, antiparticles, flashes);
      }
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(density, 0, 0, density, 0, 0);   // draw in CSS px
    ctx.lineJoin = "round";
    ctx.lineCap = "butt";        // bands meet end to end
    bands.forEach((path, i) => {
      const age = ((i % AGE_BANDS) + 0.5) / AGE_BANDS;
      const hair = 1 / density;
      ctx.lineWidth = hair + (LINE - hair) * Math.max(0, 1 - age / THICK);
      ctx.globalAlpha = Math.min(1, ALPHA * Math.pow(1 - age, FADE) / Math.min(1, ctx.lineWidth));
      ctx.strokeStyle = i < AGE_BANDS ? plus : minus;
      ctx.stroke(path);
    });
    ctx.globalAlpha = DOT_ALPHA;
    ctx.fillStyle = plus;
    ctx.fill(particles);
    ctx.fillStyle = minus;
    ctx.fill(antiparticles);
    // Flashes are at full strength at once, then fade and shrink. On a dark
    // background they add light; on a light one they are ink.
    const glowing = isDark();
    if (glowing) ctx.globalCompositeOperation = "lighter";
    for (let i = 0; flashes && i < flashes.length; i += 3) {
      const f = flashes[i + 2], r = (glowing ? FLASH_RADIUS : INK_RADIUS) * (1 - 0.4 * f);
      ctx.globalAlpha = (glowing ? FLASH_ALPHA : INK_ALPHA) * (1 - f) * (1 - f);
      ctx.drawImage(spot, flashes[i] - r, flashes[i + 1] - r, 2 * r, 2 * r);
    }
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
  }

  /* ---------- clicks ---------- */

  // A loop born at (x0, y0) on the plane: its lowest point in tau is there,
  // so the pair is created under the pointer as it is clicked. Held still,
  // nothing is created, so the loop is instead one that has just closed
  // there, its highest point at the plane, and shows whole at once.
  function spawn(x0, y0, duration = MIN_DURATION * Math.pow(MAX_DURATION / MIN_DURATION, Math.random())) {
    // Clicks sample dt/t over the soup's range; hover hints use one-eighth of its lower cutoff.
    const loop = makeLoop(0, 0, 0, duration);
    const p = loop.pts, n = loop.n;
    const top = still();
    let k0 = 0;
    for (let k = 1; k < n; k++) {
      if (top ? p[3 * k + 2] > p[3 * k0 + 2] : p[3 * k + 2] < p[3 * k0 + 2]) k0 = k;
    }
    const h = 3 * ((k0 + n - 1) % n), j = 3 * k0, l = 3 * k0 + 3;
    // The point to put at the click. Held still, the extreme point itself: it
    // bounds the curve, so the whole loop is then below the plane. Moving,
    // the curve's own turning point beside it (the curve passes between the
    // points), so the flash is exactly where and when the click was.
    let x = p[j], y = p[j + 1], z = p[j + 2];
    if (!top) {
      const ax = (p[h] + x) / 2, ay = (p[h + 1] + y) / 2, az = (p[h + 2] + z) / 2;
      const bx = (x + p[l]) / 2, by = (y + p[l + 1]) / 2, bz = (z + p[l + 2]) / 2;
      const t = (az - z) / (az - 2 * z + bz);
      x = bezier(ax, x, bx, t);
      y = bezier(ay, y, by, t);
      z = bezier(az, z, bz, t);
    }
    const dx = x0 - x, dy = y0 - y, dz = tau - z;
    for (let k = 0; k <= n; k++) {
      p[3 * k] += dx;
      p[3 * k + 1] += dy;
      p[3 * k + 2] += dz;
    }
    for (let b = 0; b < loop.blockLo.length; b++) {
      loop.blockLo[b] += dz;
      loop.blockHi[b] += dz;
    }
    loop.lo += dz;
    loop.hi += dz;
    loops.push(loop);
    if (!raf) draw();
  }

  // Only the bare background counts: the page itself, the gaps between the
  // columns, and the write-up column while it is empty. The text columns sit
  // on their panes, and the canvas itself takes no clicks.
  function canCreate(t) {
    return width > 0 && roomy.matches && t instanceof Element
      && (t === root || t === document.body || t.classList.contains("page")
        || (t.classList.contains("reader") && !t.classList.contains("is-open")));
  }

  function onClick(e) {
    if (canCreate(e.target)) spawn(e.clientX / UNIT_PX, e.clientY / UNIT_PX);
  }

  // A pause over the bare background starts hover loops and a creation-operator
  // cursor; any movement ends both. WebKit would draw the cursor only on the
  // next move, so it gets the loops alone.
  const isWebKit = window.CSS && CSS.supports("-webkit-backdrop-filter", "none");
  let pointer = null;
  let cueTarget = null;
  let cueTimer = 0;
  const CUE_DELAY = 800;
  const HINT_DURATION = MIN_DURATION / 8;
  // Half the continuum mean active lifetime: about two active hover loops.
  // Fading trails remain visible beyond their active lifetimes.
  const HINT_MEAN_INTERVAL = 500 * Math.sqrt(Math.PI * HINT_DURATION / 2) / SPEED;
  let hintTimer = 0;

  function clearCue() {
    if (cueTarget) cueTarget.classList.remove("creation-ready");
    cueTarget = null;
    clearTimeout(hintTimer);
    hintTimer = 0;
  }

  function showHint() {
    hintTimer = 0;
    if (!pointer || !cueTarget || document.hidden || still()) return;
    if (!canCreate(document.elementFromPoint(pointer.x, pointer.y))) return hideCue();
    spawn(pointer.x / UNIT_PX, pointer.y / UNIT_PX, HINT_DURATION);
    // Exponential waiting times give Poisson emissions after the initial hint.
    const wait = -Math.log1p(-Math.random()) * HINT_MEAN_INTERVAL;
    hintTimer = setTimeout(showHint, wait);
  }

  function updateCue() {
    clearCue();
    if (!pointer || cueTimer || document.hidden) return;
    const target = document.elementFromPoint(pointer.x, pointer.y);
    if (canCreate(target)) {
      cueTarget = target;
      if (!isWebKit) cueTarget.classList.add("creation-ready");
      showHint();
    }
  }

  function hideCue() {
    clearTimeout(cueTimer);
    cueTimer = 0;
    pointer = null;
    clearCue();
  }

  function deferCue() {
    clearTimeout(cueTimer);
    cueTimer = 0;
    clearCue();
    if (!pointer) return;
    cueTimer = setTimeout(() => {
      cueTimer = 0;
      updateCue();
    }, CUE_DELAY);
  }

  function onPointer(e) {
    if (e.pointerType !== "mouse" || e.buttons || !canCreate(e.target)) return hideCue();
    pointer = { x: e.clientX, y: e.clientY };
    deferCue();
  }

  document.addEventListener("pointermove", onPointer, { passive: true });
  document.addEventListener("pointerover", onPointer, { passive: true });
  document.addEventListener("pointerdown", hideCue, { passive: true });
  document.addEventListener("pointerup", onPointer, { passive: true });
  document.addEventListener("pointerout", (e) => { if (!e.relatedTarget) hideCue(); });
  document.addEventListener("pointercancel", hideCue);
  document.addEventListener("scroll", deferCue, { passive: true, capture: true });
  document.addEventListener("visibilitychange", hideCue);
  window.addEventListener("blur", hideCue);
  window.addEventListener("resize", deferCue);
  // Opening a write-up can move content beneath a stationary pointer.
  document.addEventListener("click", () => requestAnimationFrame(() => updateCue()));

  /* ---------- size, animation, pausing ---------- */

  function resize() {
    if (!roomy.matches) {
      canvas.width = canvas.height = 0;
      width = height = soupW = soupH = 0;
      loops = [];
      return;
    }
    // Drawn at the screen's own resolution, so threads are sharp on
    // high-density screens, up to MAX_DENSITY. The size is the canvas's own
    // box, not the window's: the window includes a scrollbar, and a canvas
    // wider than its box is squashed onto it, which blurs every thread.
    density = Math.min(MAX_DENSITY, window.devicePixelRatio || 1);
    const pxW = canvas.clientWidth, pxH = canvas.clientHeight;
    canvas.width = Math.round(pxW * density);
    canvas.height = Math.round(pxH * density);
    width = pxW / UNIT_PX;
    height = pxH / UNIT_PX;
    // Phones resize the viewport as the address bar slides in and out; only
    // a real change from the size the soup was made for gets a new soup.
    if (Math.abs(width - soupW) > 0.5 || Math.abs(height - soupH) > 0.25 * soupH) reset();
    draw();
  }

  let raf = 0, lastTime = 0;

  // Time steps follow the real clock, so the speed doesn't depend on the frame
  // rate. A step is capped at 0.1 s, so the plane doesn't jump after a stall.
  function frame(now) {
    raf = 0;
    if (document.hidden || !roomy.matches) return;
    if (still()) {
      // Stop hover emission even if the media-query event arrives late.
      clearTimeout(hintTimer);
      hintTimer = 0;
      draw();
      return;
    }
    raf = requestAnimationFrame(frame);
    if (lastTime && now - lastTime < 1000 / (FPS + 1)) return;
    if (lastTime) tau += SPEED * Math.min(0.1, (now - lastTime) / 1000);
    lastTime = now;
    stream();
    draw();
  }

  function start() {
    if (raf || document.hidden || still() || !roomy.matches) return;
    lastTime = 0;
    raf = requestAnimationFrame(frame);
  }

  const onChange = (query, fn) =>
    query.addEventListener ? query.addEventListener("change", fn) : query.addListener(fn);   // addListener: Safari < 14

  // The canvas's box changes with the window and when a scrollbar comes or
  // goes, which fires no resize event; a ResizeObserver sees both.
  let resizeTimer = 0;
  const onResize = () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(resize, 150);
  };
  // Moving the window to a screen of another density changes
  // devicePixelRatio without a resize. The query matching the old density
  // stops matching; then watch the new one.
  function watchDensity() {
    const query = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    let done = false;
    onChange(query, () => {
      if (done) return;
      done = true;
      watchDensity();
      resize();
    });
  }

  readColors();
  resize();
  start();
  watchDensity();
  if (window.ResizeObserver) new ResizeObserver(onResize).observe(canvas);
  else window.addEventListener("resize", onResize);
  document.addEventListener("visibilitychange", start);
  document.addEventListener("click", onClick);
  const onLayoutChange = () => {
    hideCue();
    resize();
    start();
  };
  const onThemeChange = () => {
    readColors();
    if (width) draw();
  };
  const onMotionChange = () => {
    updateCue();
    if (width) draw();
    start();
  };
  // the switches (site.js) set data-theme and data-motion on the root
  new MutationObserver((changes) => {
    if (changes.some((c) => c.attributeName === "data-theme")) onThemeChange();
    if (changes.some((c) => c.attributeName === "data-motion")) onMotionChange();
  }).observe(root, { attributeFilter: ["data-theme", "data-motion"] });
  onChange(motion, onMotionChange);
  onChange(roomy, onLayoutChange);
  onChange(dark, onThemeChange);
})();
