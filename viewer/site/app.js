(function () {
  "use strict";
  var reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var K = 10, BINS = 30, GAP = 0.3, ROWS = 4;
  var S = { n: 207, mode: "five", fps: 5, map: "grat", five: {}, time: {}, tiles: [], players: [] };
  var NS = "http://www.w3.org/2000/svg";

  /* ---------- helpers ---------- */
  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === "text") n.textContent = attrs[k]; else if (k === "cls") n.className = attrs[k]; else n.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (c) { if (c) n.appendChild(typeof c === "string" ? document.createTextNode(c) : c); });
    return n;
  }
  function sv(tag, attrs, parent) {
    var n = document.createElementNS(NS, tag);
    Object.keys(attrs || {}).forEach(function (k) { if (k === "text") n.textContent = attrs[k]; else n.setAttribute(k, attrs[k]); });
    if (parent) parent.appendChild(n);
    return n;
  }
  function fmt(v, d) { if (v === null || v === undefined || isNaN(v)) return "n/a"; return (v >= 0 ? "+" : "−") + Math.abs(v).toFixed(d === undefined ? 2 : d); }
  function deg(v) { return v === null || v === undefined || isNaN(v) ? "n/a" : Math.round(v) + "°"; }
  function dirWord(a) {
    var w = ["right", "up-right", "up", "up-left", "left", "down-left", "down", "down-right"];
    return w[Math.round(((a % 360) + 360) % 360 / 45) % 8];
  }
  function safeUrl(u) { u = u && u.replace(/^http:\/\/creativecommons\.org\//, "https://creativecommons.org/"); return /^https:\/\/(commons\.wikimedia\.org|creativecommons\.org)\//.test(u || "") ? u : null; }
  function json(u) { return fetch(u).then(function (r) { if (!r.ok) throw new Error(u); return r.json(); }); }
  function bin(u) { return fetch(u).then(function (r) { if (!r.ok) throw new Error(u); return r.arrayBuffer(); }); }
  function pad2(k) { return (k < 10 ? "0" : "") + k; }
  var cache = {};
  function once(key, f) { if (!cache[key]) cache[key] = f(); return cache[key]; }
  /* Indices of the K highest or lowest values, ties by index; with group, at most one per group. */
  function ranked(values, highest, group) {
    var order = Array.from(values, function (_, i) { return i; }), seen = {};
    order.sort(function (a, b) { return (highest ? values[b] - values[a] : values[a] - values[b]) || a - b; });
    if (group) order = order.filter(function (i) { if (seen[group[i]]) return false; seen[group[i]] = true; return true; });
    return order.slice(0, K);
  }

  var tip = document.getElementById("tip");
  function showTip(x, y, rows) {
    tip.textContent = "";
    rows.forEach(function (r) {
      var line = el("div", { cls: "flex items-center gap-2 whitespace-nowrap" });
      if (r.key) line.appendChild(el("span", { cls: "inline-block h-0.5 w-3 rounded " + r.key }));
      line.appendChild(el("b", { cls: "font-semibold", text: r.v }));
      if (r.l) line.appendChild(el("span", { cls: "text-ink-2", text: r.l }));
      tip.appendChild(line);
    });
    tip.hidden = false; tip.classList.remove("hidden");
    var w = tip.offsetWidth, h = tip.offsetHeight;
    tip.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, x + 14)) + "px";
    tip.style.top = Math.max(8, Math.min(window.innerHeight - h - 8, y - h - 12)) + "px";
  }
  function hideTip() { tip.classList.add("hidden"); }

  /* ---------- neuron picker ---------- */
  function neuronLabel(n) {
    var N = S.N, s = "Neuron " + n + ", " + N.cls[n] + ", monkey " + N.monkey[n];
    if (N.flat.indexOf(n) >= 0) s += ", flat prediction";
    if (N.r2) s += ", test R² " + (N.r2[n] === null ? "n/a" : N.r2[n].toFixed(2));
    return s + ", reliability " + N.rel[n].toFixed(2);
  }
  function buildPicker() {
    var N = S.N, sel = document.getElementById("neuron-select");
    var key = N.r2 ? function (i) { return N.r2[i] === null ? -9 : N.r2[i]; } : function (i) { return N.rel[i]; };
    var order = N.cls.map(function (_, i) { return i; }).sort(function (a, b) { return key(b) - key(a) || a - b; });
    order.forEach(function (n) { sel.appendChild(el("option", { value: n, text: neuronLabel(n) })); });
    sel.addEventListener("change", function () { select(parseInt(sel.value, 10)); });
    var go = document.getElementById("neuron-go");
    go.max = N.cls.length - 1;
    go.addEventListener("change", function () {
      var v = parseInt(go.value, 10);
      if (v >= 0 && v < N.cls.length) select(v);
    });
    var chips = document.getElementById("chips");
    N.featured.forEach(function (n) {
      var b = el("button", { type: "button", "data-n": n, "aria-pressed": "false",
        cls: "rounded-full bg-sheet px-3 py-1 text-sm shadow-sheet hover:bg-hover nums aria-pressed:bg-ink aria-pressed:text-on-ink",
        text: n + " " + N.cls[n] });
      b.addEventListener("click", function () { select(n); });
      chips.appendChild(el("li", {}, [b]));
    });
  }
  function renderFacts(n) {
    var N = S.N, dl = document.getElementById("neuron-facts");
    dl.textContent = "";
    document.getElementById("flat-note").hidden = N.flat.indexOf(n) < 0;
    var pcName = { p: "Pattern cell", c: "Component cell", u: "Unclassified", f: "n/a" }[N.pc[n]];
    var items = [
      ["Cell class, monkey", N.cls[n] + ", " + N.monkey[n]],
      [N.r2 ? "Test R², reliability" : "Reliability", (N.r2 ? (N.r2[n] === null ? "n/a" : N.r2[n].toFixed(2)) + ", " : "") + N.rel[n].toFixed(3)],
      ["Drifting gratings: direction", deg(N.g_dir[n]) + " (" + (N.g_dir[n] === null ? "not driven" : dirWord(N.g_dir[n])) + ")"],
      ["Dots: direction", deg(N.d_dir[n]) + " (" + (N.d_dir[n] === null ? "not driven" : dirWord(N.d_dir[n])) + ")"],
      ["Natural clips: direction", N.n_dir[n] === null ? "n/a" : deg(N.n_dir[n]) + " (" + dirWord(N.n_dir[n]) + ")"],
      ["Best grating SF, speed", N.g_sf[n] + " c/deg, " + N.g_speed[n] + "°/s"],
      ["Plaids", pcName + ", " + deg(N.pl_dir[n])],
      ["Squares, images: direction", deg(N.sq_dir[n]) + ", " + deg(N.im_dir[n])],
      ["Still gratings: orientation", N.st_ori[n] === null ? "n/a" : deg(N.st_ori[n])],
    ];
    items.forEach(function (it) {
      dl.appendChild(el("div", {}, [el("dt", { cls: "text-ink-2", text: it[0] }), el("dd", { cls: "mt-0.5 font-medium nums", text: it[1] })]));
    });
  }

  /* ---------- five-frame tiles ---------- */
  function fiveScores(n) {
    var c = Math.floor(n / S.meta.chunk), M = S.W.v.length;
    return once("five" + c, function () { return bin("data/five/s" + pad2(c) + ".bin").then(function (b) { return new Int16Array(b); }); })
      .then(function (arr) { var off = (n % S.meta.chunk) * M; return arr.subarray(off, off + M); });
  }
  function arrow(fx, fy) {
    var sp = Math.hypot(fx, fy), svg = sv("svg", { viewBox: "-12 -12 24 24", width: 18, height: 18, "aria-hidden": "true", "class": "shrink-0" });
    sv("circle", { r: 11, fill: "none", stroke: "currentColor", "stroke-opacity": 0.18 }, svg);
    if (sp < 0.5) { sv("circle", { r: 2, fill: "currentColor" }, svg); return svg; }
    var L = 3 + 7 * Math.min(1, sp / 16), a = Math.atan2(-fy, fx);
    var x = Math.cos(a) * L, y = Math.sin(a) * L;
    sv("line", { x1: -x * 0.6, y1: -y * 0.6, x2: x, y2: y, stroke: "currentColor", "stroke-width": 2, "stroke-linecap": "round" }, svg);
    var h = a + Math.PI, s = 0.5;
    sv("path", { d: "M" + x + "," + y + "L" + (x + 4 * Math.cos(h - s)) + "," + (y + 4 * Math.sin(h - s)) + "L" + (x + 4 * Math.cos(h + s)) + "," + (y + 4 * Math.sin(h + s)) + "Z", fill: "currentColor" }, svg);
    return svg;
  }
  function tile(w, score, rank) {
    var vid = S.videos[S.W.v[w]], row = S.W.r[w], fx = S.W.fx[w], fy = S.W.fy[w], sp = Math.hypot(fx, fy);
    var box = el("div", { cls: "tile aspect-square w-full rounded-md", role: "img",
      "aria-label": "Five-frame clip " + vid.id + "-" + row + ", predicted " + fmt(score) + ", mean motion " + (sp < 0.5 ? "none" : dirWord(Math.atan2(fy, fx) * 180 / Math.PI) + " at " + sp.toFixed(1) + " degrees per second") });
    box.style.backgroundImage = box.dataset.bg = "url(data/five/v/" + vid.id + ".webp)";
    box.style.backgroundSize = "500% " + ROWS * 100 + "%";
    var t = { box: box, row: row, hover: false };
    box.addEventListener("pointerenter", function () { t.hover = true; });
    box.addEventListener("pointerleave", function () { t.hover = false; });
    S.tiles.push(t);
    setFrame(t, 2);
    var url = safeUrl(vid.page);
    var frame = el("div", { cls: "relative" }, [box]);
    if (rank) frame.appendChild(el("span", { cls: "absolute top-1 left-1 rounded bg-sheet/85 px-1 text-[11px] leading-4 font-medium nums", text: rank, "aria-hidden": "true" }));
    return el("li", { cls: "min-w-0" }, [
      frame,
      el("div", { cls: "mt-1.5 flex flex-wrap items-center justify-between gap-x-1 nums" }, [
        el("span", { cls: "text-sm font-semibold", text: fmt(score) }),
        el("span", { cls: "flex items-center gap-0.5 text-[11px] text-ink-2", title: "Mean motion in the crop" }, [arrow(fx, fy), sp < 0.5 ? "still" : sp.toFixed(1) + "°/s"]),
      ]),
      el("p", { cls: "mt-0.5 truncate text-xs text-ink-3", title: vid.title + " (" + vid.author + ", " + vid.license + ")" },
        [url ? el("a", { href: url, rel: "noopener", text: vid.title }) : vid.title]),
    ]);
  }
  function setFrame(t, f) {
    if (f < 0) { t.box.style.backgroundImage = "none"; t.blank = true; return; }
    if (t.blank) { t.box.style.backgroundImage = t.box.dataset.bg; t.blank = false; }
    t.box.style.backgroundPosition = (f * 25) + "% " + (t.row * 100 / (ROWS - 1)) + "%";
  }
  function animate(now) {
    var cycle = 5 / S.fps + GAP, ph = (now / 1000) % cycle, f = ph < 5 / S.fps ? Math.floor(ph * S.fps) : -1;
    S.tiles.forEach(function (t) {
      if (!t.box.isConnected) return;
      if (reduceMotion && !t.hover) { if (t.f !== 2) { setFrame(t, 2); t.f = 2; } return; }
      if (t.f !== f) { setFrame(t, f); t.f = f; }
    });
    S.tiles = S.tiles.filter(function (t) { return t.box.isConnected; });
    S.players.forEach(function (p) {
      if (!p.video.paused && p.dot) p.dot(p.video.currentTime);
    });
    requestAnimationFrame(animate);
  }

  function renderFive(n) {
    return fiveScores(n).then(function (s) {
      if (S.n !== n) return;
      var r = { most: ranked(s, true, S.W.v), least: ranked(s, false, S.W.v) };
      ["most", "least"].forEach(function (k) {
        var ol = document.getElementById(k); ol.textContent = "";
        r[k].forEach(function (w, i) { ol.appendChild(tile(w, s[w] / 1000, i + 1)); });
      });
      histogram(s);
    });
  }

  function histogram(s) {
    var M = s.length, lo = Infinity, hi = -Infinity, i;
    for (i = 0; i < M; i++) { if (s[i] < lo) lo = s[i]; if (s[i] > hi) hi = s[i]; }
    lo /= 1000; hi /= 1000;
    var step = (hi - lo) / BINS || 1, bins = [];
    for (i = 0; i < BINS; i++) bins.push([]);
    for (i = 0; i < M; i++) bins[Math.min(BINS - 1, Math.floor((s[i] / 1000 - lo) / step))].push(i);
    var host = document.getElementById("hist"), Wd = Math.max(300, host.clientWidth || 720), Ht = 190, L = 44, R = 20, T = 10, B = 34, pw = Wd - L - R, ph = Ht - T - B;
    var maxc = Math.max.apply(null, bins.map(function (b) { return b.length; }));
    var svg = sv("svg", { viewBox: "0 0 " + Wd + " " + Ht, "class": "chart w-full", role: "group", "aria-label": "Histogram of predicted responses to " + M + " clips" });
    var y = function (c) { return T + ph - c / maxc * ph; }, x = function (v) { return L + (v - lo) / (hi - lo) * pw; };
    [0, 0.5, 1].forEach(function (f) {
      var c = Math.round(maxc * f), yy = y(c);
      sv("line", { "class": f ? "grid" : "axis", x1: L, x2: Wd - R, y1: yy, y2: yy }, svg);
      sv("text", { x: L - 6, y: yy + 4, "text-anchor": "end", text: c }, svg);
    });
    var ticks = niceTicks(lo, hi, Wd < 500 ? 3 : 6);
    ticks.forEach(function (t) { sv("text", { x: x(t), y: Ht - B + 16, "text-anchor": "middle", text: fmt(t, 1) }, svg); });
    sv("text", { x: L + pw / 2, y: Ht - 2, "text-anchor": "middle", text: "Predicted response (z)" }, svg);
    if (lo < 0 && hi > 0) sv("line", { "class": "base", x1: x(0), x2: x(0), y1: T, y2: T + ph }, svg);
    var bw = pw / BINS, bars = [];
    bins.forEach(function (b, k) {
      var h = b.length ? Math.max(2, ph - (y(b.length) - T)) : 0;
      bars.push(sv("rect", { "class": "bar", x: L + k * bw + 1, y: T + ph - h, width: Math.max(1, bw - 2), height: h, rx: Math.min(2, h / 2) }, svg));
    });
    bins.forEach(function (b, k) {
      var a = lo + k * step, hit = sv("rect", { "class": "hit", x: L + k * bw, y: T, width: bw, height: ph, tabindex: b.length ? 0 : -1,
        role: "button", "aria-label": b.length + " clips from " + fmt(a) + " to " + fmt(a + step) });
      svg.appendChild(hit);
      function on(ev) {
        bars.forEach(function (r, j) { r.classList.toggle("on", j === k); });
        pickBin(b, s, a, a + step);
        if (ev && ev.clientX) showTip(ev.clientX, ev.clientY, [{ v: b.length + " clips", l: fmt(a) + " to " + fmt(a + step) }]);
      }
      hit.addEventListener("pointerenter", on);
      hit.addEventListener("pointermove", function (ev) { showTip(ev.clientX, ev.clientY, [{ v: b.length + " clips", l: fmt(a) + " to " + fmt(a + step) }]); });
      hit.addEventListener("pointerleave", hideTip);
      hit.addEventListener("focus", function () { on(null); });
      hit.addEventListener("keydown", function (ev) {
        if (ev.key === "ArrowRight" || ev.key === "ArrowLeft") {
          ev.preventDefault();
          var hits = svg.querySelectorAll(".hit[tabindex='0']"), arr = Array.prototype.slice.call(hits), i2 = arr.indexOf(hit);
          var nx = arr[i2 + (ev.key === "ArrowRight" ? 1 : -1)]; if (nx) nx.focus();
        }
      });
    });
    host.textContent = ""; host.appendChild(svg);
    document.getElementById("hist-sub").textContent = M.toLocaleString("en-US") + " five-frame clips from " + new Set(S.W.v).size.toLocaleString("en-US") +
      " videos, in " + BINS + " bins. Point at or tab to a bar to see up to eight clips from it.";
    var top = bins.length - 1; while (top > 0 && !bins[top].length) top--;
    var mid = Math.floor(BINS / 2); while (mid < BINS - 1 && !bins[mid].length) mid++;
    bars[mid].classList.add("on"); pickBin(bins[mid], s, lo + mid * step, lo + (mid + 1) * step);
  }
  function pickBin(b, s, a, z) {
    var host = document.getElementById("hist-pick"); host.textContent = "";
    var sorted = b.slice().sort(function (p, q) { return s[p] - s[q] || p - q; }), pick = [], seen = {};
    var n = Math.min(8, sorted.length);
    for (var i = 0; i < n; i++) {
      var w = sorted[Math.floor((i + 0.5) * sorted.length / n)];
      if (!seen[w]) { seen[w] = 1; pick.push(w); }
    }
    host.appendChild(el("p", { cls: "text-sm text-ink-2 nums", text: b.length + " clips predicted between " + fmt(a) + " and " + fmt(z) + ":" }));
    var ol = el("ol", { cls: "mt-2 grid grid-cols-4 gap-3 sm:grid-cols-8" });
    pick.forEach(function (w) { ol.appendChild(tile(w, s[w] / 1000, 0)); });
    host.appendChild(ol);
  }
  function niceTicks(lo, hi, n) {
    var span = hi - lo, step = Math.pow(10, Math.floor(Math.log10(span / n))), err = span / n / step;
    if (err >= 5) step *= 5; else if (err >= 2) step *= 2;
    var out = [];
    for (var t = Math.ceil(lo / step) * step; t <= hi + 1e-9; t += step) out.push(Math.round(t * 1e6) / 1e6);
    return out;
  }

  /* ---------- whole clips ---------- */
  function timeChunk(n) {
    var c = Math.floor(n / S.meta.chunk);
    return once("time" + c, function () { return bin("data/time/t" + pad2(c) + ".bin").then(function (b) { return new Uint8Array(b); }); });
  }
  function clearPlayers() {
    S.players.forEach(function (p) { p.video.pause(); p.video.removeAttribute("src"); p.video.load(); });
    S.players = [];
  }
  var blobs = {};
  function clipSrc(f) {
    if (!blobs[f]) blobs[f] = fetch(f).then(function (r) { if (!r.ok) throw new Error(f); return r.blob(); }).then(function (b) { return URL.createObjectURL(b); });
    return blobs[f];
  }
  var io = "IntersectionObserver" in window ? new IntersectionObserver(function (entries) {
    entries.forEach(function (e) {
      var p = S.players.filter(function (q) { return q.video === e.target; })[0];
      if (!p) return; p.visible = e.isIntersecting;
      if (!p.visible) p.video.pause(); else if (p.want) p.video.play().catch(function () {});
    });
  }) : null;
  function clipCard(n, c, rank, tl) {
    var clip = S.clips[c], avg = S.clipmean[n * S.clips.length + c];
    var video = el("video", { muted: "", playsinline: "", loop: "", preload: "auto", "aria-label": "Clip " + clip.id + ", crop only" });
    video.muted = true;
    video.style.cssText = "position:absolute;width:426.667%;max-width:none;left:-173.333%;top:-76.667%";
    var play = el("button", { type: "button", cls: "absolute right-1.5 bottom-1.5 grid size-8 place-items-center rounded-full bg-sheet/90 shadow-float", "aria-label": "Pause" },
      [el("span", { cls: "icon-[hugeicons--pause] size-4", "aria-hidden": "true" })]);
    var wrap = el("div", { cls: "relative aspect-square w-full overflow-hidden rounded-md bg-[#808080]" }, [video, play]);
    var p = { video: video, want: !reduceMotion, visible: true };
    function setIcon() {
      play.firstChild.className = (video.paused ? "icon-[hugeicons--play]" : "icon-[hugeicons--pause]") + " size-4";
      play.setAttribute("aria-label", video.paused ? "Play" : "Pause");
    }
    play.addEventListener("click", function () { if (video.paused) { p.want = true; video.play().catch(function () {}); } else { p.want = false; video.pause(); } });
    video.addEventListener("play", setIcon); video.addEventListener("pause", setIcon);
    video.addEventListener("loadeddata", function () { if (p.want && p.visible) video.play().catch(function () {}); setIcon(); });
    S.players.push(p);
    clipSrc(clip.file).then(function (u) { if (S.players.indexOf(p) >= 0) video.src = u; }).catch(function () { video.src = clip.file; });
    if (io) io.observe(video);
    var spark = sparkline(n, c, tl, p);
    var url = safeUrl(clip.page);
    return el("li", { cls: "min-w-0" }, [wrap, spark,
      el("p", { cls: "mt-1 text-sm nums" }, [el("b", { cls: "font-semibold", text: rank + ". " + fmt(avg) }), el("span", { cls: "text-ink-2", text: " clip average, " + clip.dur.toFixed(0) + " s" })]),
      el("p", { cls: "truncate text-xs text-ink-3", title: clip.title + " (" + clip.author + ", " + clip.license + ")" }, [url ? el("a", { href: url, rel: "noopener", text: clip.title }) : clip.title]),
    ]);
  }
  function sparkline(n, c, tl, p) {
    var off = 0; for (var i = 0; i < c; i++) off += S.clips[i].windows;
    var len = S.clips[c].windows, M = S.timeTotal, base = (n % S.meta.chunk) * M + off;
    var lo = S.tscale.lo[n], hi = S.tscale.hi[n], vals = [];
    for (i = 0; i < len; i++) vals.push(lo + tl[base + i] / 255 * (hi - lo));
    var Wd = 200, Ht = 48, pad = 4;
    var y = function (v) { return pad + (hi - v) / (hi - lo || 1) * (Ht - 2 * pad); }, x = function (k) { return k / Math.max(1, len - 1) * Wd; };
    var svg = sv("svg", { viewBox: "0 0 " + Wd + " " + Ht, preserveAspectRatio: "none", "class": "chart mt-1.5 h-12 w-full", role: "img",
      "aria-label": "Prediction over the whole clip, from " + fmt(Math.min.apply(null, vals)) + " to " + fmt(Math.max.apply(null, vals)) });
    if (lo < 0 && hi > 0) sv("line", { "class": "base", x1: 0, x2: Wd, y1: y(0), y2: y(0), "vector-effect": "non-scaling-stroke" }, svg);
    sv("polyline", { "class": "s-grat", "stroke-width": 1.5, "vector-effect": "non-scaling-stroke", points: vals.map(function (v, k) { return x(k).toFixed(1) + "," + y(v).toFixed(1); }).join(" ") }, svg);
    var dot = sv("line", { "class": "hair", x1: 0, x2: 0, y1: 0, y2: Ht, "vector-effect": "non-scaling-stroke" }, svg);
    p.dot = function (t) {
      var k = Math.min(len - 1, Math.floor(t * S.meta.fps / S.meta.stride));
      dot.setAttribute("x1", x(k)); dot.setAttribute("x2", x(k));
    };
    return svg;
  }
  function renderTime(n) {
    return timeChunk(n).then(function (tl) {
      if (S.n !== n) return;
      clearPlayers();
      var C = S.clips.length, vals = [];
      for (var c = 0; c < C; c++) vals.push(S.clipmean[n * C + c]);
      var r = { most: ranked(vals, true), least: ranked(vals, false) };
      [["tmost", r.most], ["tleast", r.least]].forEach(function (a) {
        var ol = document.getElementById(a[0]); ol.textContent = "";
        a[1].forEach(function (c, i) { ol.appendChild(clipCard(n, c, i + 1, tl)); });
      });
    });
  }

  /* ---------- tuning ---------- */
  function tuningData() {
    return once("tuning", function () { return bin("data/tuning.bin").then(function (b) { return new Int16Array(b); }); });
  }
  function unpack(arr, n) {
    var T = S.meta.tuning, P = T.per_neuron, nd = T.dirs.length, nf = T.sfs.length, nv = T.speeds.length, nc = T.contrasts.length;
    var o = n * P, v = function (i) { var q = arr[o + i]; return q === -32768 ? NaN : q / 1000; };
    var g = function (d, f, s) { return v(d * nf * nv + f * nv + s); };
    var G = nd * nf * nv, dots = function (d, s) { return v(G + 2 * nc + d * nv + s); };
    var best = [0, 0, 0], bv = -Infinity;
    for (var d = 0; d < nd; d++) for (var f = 0; f < nf; f++) for (var s = 0; s < nv; s++) { var x = g(d, f, s); if (x > bv) { bv = x; best = [d, f, s]; } }
    var bd = [0, 0], dv = -Infinity;
    for (d = 0; d < nd; d++) for (s = 0; s < nv; s++) { x = dots(d, s); if (x > dv) { dv = x; bd = [d, s]; } }
    var pc = [], nc2 = [];
    for (var k = 0; k < nc; k++) { pc.push(v(G + k)); nc2.push(v(G + nc + k)); }
    return { g: g, dots: dots, best: best, bestDots: bd, pc: pc, nc: nc2, blank: v(G + 2 * nc + nd * nv), nd: nd, nf: nf, nv: nv };
  }
  /* Line samples with their names, above a chart: items are [line class, text]. */
  function legend(host, items) {
    host.textContent = "";
    items.forEach(function (it) {
      var s = sv("svg", { "class": "chart", width: 20, height: 4, "aria-hidden": "true" });
      sv("line", { "class": it[0], x1: 0, x2: 20, y1: 2, y2: 2 }, s);
      host.appendChild(el("span", { cls: "flex items-center gap-2" }, [s, it[1]]));
    });
  }
  function lineChart(host, o) {
    var Wd = Math.max(300, Math.min(o.w || 640, host.clientWidth || 640)), Ht = 210, L = 44, R = 20, T = 12, B = 40, pw = Wd - L - R, ph = Ht - T - B;
    var all = [o.base];
    o.series.forEach(function (s) { s.ys.forEach(function (v) { if (!isNaN(v)) all.push(v); }); });
    var lo = Math.min.apply(null, all), hi = Math.max.apply(null, all), padv = (hi - lo) * 0.08 || 0.5;
    lo -= padv; hi += padv;
    var nx = o.xs.length, x = function (i) { return L + i / (nx - 1) * pw; }, y = function (v) { return T + (hi - v) / (hi - lo) * ph; };
    var svg = sv("svg", { viewBox: "0 0 " + Wd + " " + Ht, "class": "chart w-full", role: "img", "aria-label": o.label });
    var yt = niceTicks(lo, hi, 4), ydec = yt.length > 1 && yt[1] - yt[0] < 0.1 ? 2 : 1;
    yt.forEach(function (t) {
      sv("line", { "class": "grid", x1: L, x2: Wd - R, y1: y(t), y2: y(t) }, svg);
      sv("text", { x: L - 6, y: y(t) + 4, "text-anchor": "end", text: fmt(t, ydec) }, svg);
    });
    sv("line", { "class": "axis", x1: L, x2: Wd - R, y1: T + ph, y2: T + ph }, svg);
    var every = o.every ? o.every * (Wd < 500 ? 2 : 1) : 0;
    o.xs.forEach(function (lab, i) { if (every && i % every) return; sv("text", { x: x(i), y: T + ph + 16, "text-anchor": "middle", text: lab }, svg); });
    sv("text", { x: L + pw / 2, y: Ht - 4, "text-anchor": "middle", text: o.xTitle }, svg);
    sv("line", { "class": "base", x1: L, x2: Wd - R, y1: y(o.base), y2: y(o.base) }, svg);
    o.series.forEach(function (s) {
      var pts = [], segs = [];
      s.ys.forEach(function (v, i) { if (isNaN(v)) { if (pts.length) segs.push(pts); pts = []; } else pts.push(x(i).toFixed(1) + "," + y(v).toFixed(1)); });
      if (pts.length) segs.push(pts);
      segs.forEach(function (p) { sv("polyline", { "class": s.cls, points: p.join(" ") }, svg); });
      if (!s.nopts) s.ys.forEach(function (v, i) { if (!isNaN(v)) sv(s.sq ? "rect" : "circle", s.sq ? { "class": s.pcls, x: x(i) - 4, y: y(v) - 4, width: 8, height: 8, rx: 1.5 } : { "class": s.pcls, cx: x(i), cy: y(v), r: 4 }, svg); });
    });
    var hair = sv("line", { "class": "hair", x1: 0, x2: 0, y1: T, y2: T + ph, visibility: "hidden" }, svg);
    var hit = sv("rect", { "class": "hit", x: L - 10, y: 0, width: pw + 20, height: Ht }, svg);
    function at(ev) {
      var r = svg.getBoundingClientRect(), px = (ev.clientX - r.left) / r.width * Wd;
      var i = Math.max(0, Math.min(nx - 1, Math.round((px - L) / pw * (nx - 1))));
      hair.setAttribute("x1", x(i)); hair.setAttribute("x2", x(i)); hair.setAttribute("visibility", "visible");
      var rows = [{ v: o.xs[i] + (o.unit || ""), l: o.xTitle }];
      o.series.forEach(function (s) { rows.push({ key: s.key, v: isNaN(s.ys[i]) ? "not shown" : fmt(s.ys[i]), l: s.name }); });
      rows.push({ v: fmt(o.base), l: "blank screen" });
      showTip(ev.clientX, ev.clientY, rows);
    }
    hit.addEventListener("pointermove", at);
    hit.addEventListener("pointerleave", function () { hair.setAttribute("visibility", "hidden"); hideTip(); });
    host.textContent = ""; host.appendChild(svg);
  }
  function heatmap(host, o) {
    var nr = o.rows.length, nc = o.cols.length, Wd = Math.max(300, Math.min(500, host.clientWidth || 500)), L = 70, T = 12, R = 12, B = 82, cw = (Wd - L - R) / nc, ch = 24, Ht = T + nr * ch + B;
    var svg = sv("svg", { viewBox: "0 0 " + Wd + " " + Ht, "class": "chart w-full", role: "img", "aria-label": o.label });
    var m = 0; o.val.forEach(function (row) { row.forEach(function (v) { if (!isNaN(v)) m = Math.max(m, Math.abs(v - o.base)); }); });
    m = m || 1;
    sv("text", { x: -(T + (nr * ch) / 2), y: 16, transform: "rotate(-90)", "text-anchor": "middle", "font-weight": "500", text: o.rowTitle }, svg);
    o.val.forEach(function (row, i) {
      var yy = T + (nr - 1 - i) * ch;
      sv("text", { x: L - 8, y: yy + ch / 2 + 4, "text-anchor": "end", text: o.rows[i] }, svg);
      row.forEach(function (v, j) {
        var c = sv("rect", { x: L + j * cw + 1, y: yy + 1, width: Math.max(1, cw - 2), height: ch - 2, rx: 2 }, svg);
        if (isNaN(v)) { c.setAttribute("fill", "var(--band)"); }
        else {
          var t = Math.round(Math.abs(v - o.base) / m * 100);
          c.setAttribute("fill", "color-mix(in oklab, " + (v >= o.base ? "var(--plum)" : "var(--moss)") + " " + t + "%, var(--mid))");
        }
        c.addEventListener("pointermove", function (ev) {
          showTip(ev.clientX, ev.clientY, [{ v: isNaN(v) ? "not measured" : fmt(v), l: o.cols[j] + ", " + o.rows[i] + (o.rowUnit || "") }, { v: fmt(o.base), l: "blank screen" }]);
        });
        c.addEventListener("pointerleave", hideTip);
      });
    });
    var every2 = nc > 16 ? 3 : 2;
    o.cols.forEach(function (lab, j) { if (j % every2) return; sv("text", { x: L + j * cw + cw / 2, y: T + nr * ch + 16, "text-anchor": "middle", text: lab }, svg); });
    sv("text", { x: L + (Wd - L - R) / 2, y: T + nr * ch + 32, "text-anchor": "middle", text: o.colTitle }, svg);
    var g = Ht - 14, lx = L, lw = Math.min(200, Wd - L - R);
    for (var k = 0; k < 22; k++) {
      var f = k / 21 * 2 - 1, t2 = Math.round(Math.abs(f) * 100);
      sv("rect", { x: lx + k * (lw / 22), y: g - 8, width: lw / 22 + 0.5, height: 8, fill: "color-mix(in oklab, " + (f >= 0 ? "var(--plum)" : "var(--moss)") + " " + t2 + "%, var(--mid))" }, svg);
    }
    sv("text", { x: lx, y: g - 12, text: fmt(o.base - m, 1) }, svg);
    sv("text", { x: lx + lw / 2, y: g - 12, "text-anchor": "middle", text: "blank " + fmt(o.base, 1) }, svg);
    sv("text", { x: lx + lw, y: g - 12, "text-anchor": "end", text: fmt(o.base + m, 1) }, svg);
    host.textContent = ""; host.appendChild(svg);
  }
  var previews = { grat: null, dots: null };
  function preview(n, d) {
    pvT0 = null;
    var T = S.meta.tuning, N = S.N;
    var dirG = (N && N.g_dir && N.g_dir[n] !== null) ? N.g_dir[n] : T.dirs[d.best[0]];
    var sf = T.sfs[d.best[1]], spG = T.speeds[d.best[2]];
    var dirD = (N && N.d_dir && N.d_dir[n] !== null) ? N.d_dir[n] : T.dirs[d.bestDots[0]];
    var spD = T.speeds[d.bestDots[1]], ppd = 64 / 14.887;
    function canvasLoop(id, draw) {
      var cv = document.getElementById(id), ctx = cv.getContext("2d"), img = ctx.createImageData(64, 64);
      return function (k) { draw(img.data, k); ctx.putImageData(img, 0, 0); };
    }
    previews.grat = canvasLoop("pv-grat", function (px, k) {
      var th = dirG * Math.PI / 180, c = Math.cos(th), s = Math.sin(th), t = k / 24;
      for (var r = 0; r < 64; r++) for (var q = 0; q < 64; q++) {
        var xd = (q + 0.5 - 32) / ppd, yd = -(r + 0.5 - 32) / ppd, L = 0.5 + 0.5 * Math.sin(2 * Math.PI * sf * (xd * c + yd * s - spG * t));
        var i = (r * 64 + q) * 4, v = Math.round(L * 255); px[i] = px[i + 1] = px[i + 2] = v; px[i + 3] = 255;
      }
    });
    var rnd = mulberry(n + 1), nd = Math.round(0.5 * 14.887 * 14.887), pts = [];
    for (var i = 0; i < nd; i++) pts.push([rnd() * 14.887, rnd() * 14.887, i % 2]);
    previews.dots = canvasLoop("pv-dots", function (px, k) {
      for (var j = 0; j < px.length; j += 4) { px[j] = px[j + 1] = px[j + 2] = 128; px[j + 3] = 255; }
      var th = dirD * Math.PI / 180, dx = Math.cos(th) * spD * k / 24, dy = Math.sin(th) * spD * k / 24;
      pts.forEach(function (p) {
        var x = ((p[0] + dx) % 14.887 + 14.887) % 14.887, y = ((p[1] + dy) % 14.887 + 14.887) % 14.887;
        var cx = Math.floor(x * ppd), cy = Math.floor((14.887 - y) * ppd), v = p[2] ? 0 : 255;
        for (var a = 0; a < 2; a++) for (var b = 0; b < 2; b++) {
          var yy = cy + a - 1, xx = cx + b - 1; if (yy < 0 || yy > 63 || xx < 0 || xx > 63) continue;
          var o = (yy * 64 + xx) * 4; px[o] = px[o + 1] = px[o + 2] = v;
        }
      });
    });
  }
  function mulberry(a) { return function () { a |= 0; a = a + 0x6d2b79f5 | 0; var t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  var pvT0 = null;
  function previewTick(now) {
    if (S.mode === "tune" && previews.grat) {
      var cycle = 5 / 24 + GAP, ph = (now / 1000) % cycle, k = ph < 5 / 24 ? Math.floor(ph * 24) : -1;
      if (reduceMotion) k = 0;
      if (k !== pvT0) {
        pvT0 = k;
        if (k >= 0) { previews.grat(k); previews.dots(k); }
        else ["pv-grat", "pv-dots"].forEach(function (id) { var c = document.getElementById(id).getContext("2d"); c.fillStyle = "#808080"; c.fillRect(0, 0, 64, 64); });
      }
    }
    requestAnimationFrame(previewTick);
  }

  function renderTune(n) {
    return tuningData().then(function (arr) {
      if (S.n !== n) return;
      var T = S.meta.tuning, d = unpack(arr, n), b = d.best, bd = d.bestDots;
      var dirs = T.dirs.concat([360]), di = function (i) { return i % d.nd; };
      var gd = dirs.map(function (_, i) { return d.g(di(i), b[1], b[2]); }), dd = dirs.map(function (_, i) { return d.dots(di(i), bd[1]); });
      var sG = { cls: "s-grat", pcls: "p-grat", key: "key-grat", sq: true }, sD = { cls: "s-dots", pcls: "p-dots", key: "key-dots" };
      lineChart(document.getElementById("c-dir"), { label: "Direction tuning", xs: dirs.map(function (x) { return x + "°"; }), every: 2, xTitle: "Direction of motion (0° right, 90° up, 180° left)", base: d.blank, w: 420,
        series: [Object.assign({ name: "Gratings, " + T.sfs[b[1]] + " c/deg, " + T.speeds[b[2]] + "°/s", ys: gd }, sG), Object.assign({ name: "Dots, " + T.speeds[bd[1]] + "°/s", ys: dd }, sD)] });
      lineChart(document.getElementById("c-speed"), { label: "Speed tuning", xs: T.speeds.map(String), unit: "°/s", xTitle: "Speed (°/s, log steps)", base: d.blank, w: 320,
        series: [Object.assign({ name: "Gratings at " + T.dirs[b[0]] + "°", ys: T.speeds.map(function (_, s) { return d.g(b[0], b[1], s); }) }, sG),
          Object.assign({ name: "Dots at " + T.dirs[bd[0]] + "°", ys: T.speeds.map(function (_, s) { return d.dots(bd[0], s); }) }, sD)] });
      lineChart(document.getElementById("c-sf"), { label: "Spatial frequency tuning", xs: T.sfs.map(String), unit: " c/deg", xTitle: "Spatial frequency (cycles/deg, log steps)", base: d.blank, w: 320,
        series: [Object.assign({ name: "Gratings at " + T.dirs[b[0]] + "°, " + T.speeds[b[2]] + "°/s", ys: T.sfs.map(function (_, f) { return d.g(b[0], f, b[2]); }) }, sG)] });
      lineChart(document.getElementById("c-con"), { label: "Contrast response", xs: T.contrasts.map(function (c) { return Math.round(c * 1000) / 10 + "%"; }), xTitle: "Michelson contrast (log steps)", base: d.blank, w: 320,
        series: [Object.assign({ name: "Preferred, " + T.dirs[b[0]] + "°", ys: d.pc }, sG), Object.assign({ name: "Opposite, " + ((T.dirs[b[0]] + 180) % 360) + "°", ys: d.nc }, sG, { cls: "s-null" })] });
      legend(document.getElementById("l-dir"), [["s-grat", T.sfs[b[1]] + " c/deg, " + T.speeds[b[2]] + "°/s"], ["s-dots", T.speeds[bd[1]] + "°/s"]]);
      legend(document.getElementById("l-con"), [["s-grat", "Preferred, " + T.dirs[b[0]] + "°"], ["s-null", "Opposite, " + (T.dirs[b[0]] + 180) % 360 + "°"]]);
      renderMap(d);
      preview(n, d);
      S.tuneData = d;
      return renderMore(n, d);
    });
  }
  function renderMap(d) {
    d = d || S.tuneData; if (!d) return;
    var T = S.meta.tuning, b = d.best, cols = T.dirs.map(function (x) { return x + "°"; }), val = [], o;
    var titles = { grat: "Direction × speed", dots: "Direction × speed", sf: "Direction × spatial frequency", plaid: "Plaid direction × component speed", sq: "Square direction × speed", img: "Image direction × speed" };
    document.getElementById("map-title").textContent = titles[S.map];
    function filterRows(rawVal, rawRows) {
      var kv = [], kr = [];
      rawVal.forEach(function (r, idx) {
        if (r.some(function (v) { return !isNaN(v); })) { kv.push(r); kr.push(rawRows[idx]); }
      });
      return { val: kv, rows: kr };
    }
    if (S.map === "plaid" || S.map === "sq" || S.map === "img") {
      var u = S.tune2; if (!u) return;
      var nd2 = S.map === "plaid" ? 24 : 16, dl = S.map === "plaid" ? S.meta.tuning2.dirs24 : T.dirs;
      T.speeds.forEach(function (_, s) { var r = []; for (var i = 0; i < nd2; i++) r.push(S.map === "plaid" ? u.plaid(s, i) : S.map === "sq" ? u.sq(i, s) : u.img(i, s)); val.push(r); });
      var fr = filterRows(val, T.speeds.map(String));
      o = { rows: fr.rows, rowUnit: "°/s", rowTitle: S.map === "plaid" ? "component speed (°/s)" : "speed (°/s)",
        label: titles[S.map] + (S.map === "plaid" ? " at " + S.N.g_sf[S.n] + " c/deg" : "") };
      o.cols = dl.map(function (x) { return x + "°"; }); o.val = fr.val; o.base = d.blank; o.colTitle = "Direction of motion";
      heatmap(document.getElementById("c-map"), o);
      return;
    }
    if (S.map === "sf") {
      T.sfs.forEach(function (_, f) { val.push(T.dirs.map(function (_, i) { return d.g(i, f, b[2]); })); });
      var fr2 = filterRows(val, T.sfs.map(String));
      o = { rows: fr2.rows, rowUnit: " c/deg", rowTitle: "spatial frequency (c/deg)", label: "Gratings, direction by spatial frequency at " + T.speeds[b[2]] + " deg/s", cols: cols, val: fr2.val };
    } else {
      T.speeds.forEach(function (_, s) { val.push(T.dirs.map(function (_, i) { return S.map === "dots" ? d.dots(i, s) : d.g(i, b[1], s); })); });
      var fr3 = filterRows(val, T.speeds.map(String));
      o = { rows: fr3.rows, rowUnit: "°/s", rowTitle: "speed (°/s)", label: (S.map === "dots" ? "Dots" : "Gratings at " + T.sfs[b[1]] + " c/deg") + ", direction by speed", cols: cols, val: fr3.val };
    }
    o.base = d.blank; o.colTitle = "Direction of motion";
    heatmap(document.getElementById("c-map"), o);
  }

  /* ---------- more stimuli (plaids, squares, images, still gratings) ---------- */
  function tune2(n) {
    var c = Math.floor(n / S.meta.chunk), P = S.meta.tuning2.per_neuron;
    return once("tune2" + c, function () { return bin("data/tune2/u" + pad2(c) + ".bin").then(function (b) { return new Int16Array(b); }); })
      .then(function (arr) {
        var o = (n % S.meta.chunk) * P, v = function (i) { var q = arr[o + i]; return q === -32768 ? NaN : q / 1000; };
        return {
          plaid: function (s, d) { return v(s * 24 + d); }, pat: function (d) { return v(144 + d); }, comp: function (d) { return v(168 + d); },
          sq: function (d, s) { return v(192 + d * 6 + s); }, img: function (d, s) { return v(288 + d * 6 + s); },
          st: function (o2, f) { return v(384 + o2 * 5 + f); }, scon: function (k) { return v(424 + k); },
          pcon: function (opp, k) { return v(430 + opp * 6 + k); },
        };
      });
  }
  function argmaxDS(f, nd, nv) {
    var best = [0, 0], bv = -Infinity;
    for (var d = 0; d < nd; d++) for (var s = 0; s < nv; s++) { var x = f(d, s); if (x > bv) { bv = x; best = [d, s]; } }
    return best;
  }
  function renderMore(n, d) {
    return tune2(n).then(function (u) {
      if (S.n !== n) return;
      S.tune2 = u;
      var T = S.meta.tuning, T2 = S.meta.tuning2, N = S.N, sG = { cls: "s-grat", pcls: "p-grat", key: "key-grat", sq: true };
      var d24 = T2.dirs24.concat([360]), i24 = function (i) { return i % 24; };
      var vi = T.speeds.indexOf(N.g_speed[n]);
      lineChart(document.getElementById("c-plaid"), { label: "Plaid direction tuning with pattern and component predictions", xs: d24.map(function (x) { return x + "°"; }), every: 3, w: 420,
        xTitle: "Pattern direction (components at ±60°)", base: d.blank,
        series: [
          Object.assign({ name: "Plaid", ys: d24.map(function (_, i) { return u.plaid(vi, i24(i)); }) }, sG),
          { name: "Pattern prediction", cls: "s-pat", key: "key-pat", nopts: true, ys: d24.map(function (_, i) { return u.pat(i24(i)); }) },
          { name: "Component prediction", cls: "s-comp", key: "key-comp", nopts: true, ys: d24.map(function (_, i) { return u.comp(i24(i)); }) },
        ] });
      var word = { p: "Pattern cell", c: "Component cell", u: "Unclassified", f: "Flat neuron, not classified" }[N.pc[n]];
      document.getElementById("pc-label").textContent = word + ": Zp " + fmt(N.zp[n]) + ", Zc " + fmt(N.zc[n]);
      var dirs = T.dirs.concat([360]), di = function (i) { return i % T.dirs.length; };
      var bs = argmaxDS(u.sq, 16, 6), bi = argmaxDS(u.img, 16, 6);
      lineChart(document.getElementById("c-sq"), { label: "Drifting square direction tuning", xs: dirs.map(function (x) { return x + "°"; }), every: 4, xTitle: "Direction at " + T.speeds[bs[1]] + "°/s, its best speed", base: d.blank, w: 420,
        series: [Object.assign({ name: "Square, " + T.speeds[bs[1]] + "°/s", ys: dirs.map(function (_, i) { return u.sq(di(i), bs[1]); }) }, sG)] });
      lineChart(document.getElementById("c-img"), { label: "Drifting image direction tuning", xs: dirs.map(function (x) { return x + "°"; }), every: 4, xTitle: "Direction at " + T.speeds[bi[1]] + "°/s, its best speed", base: d.blank, w: 420,
        series: [Object.assign({ name: "Images, " + T.speeds[bi[1]] + "°/s", ys: dirs.map(function (_, i) { return u.img(di(i), bi[1]); }) }, sG)] });
      var oris = T2.oris.concat([180]), fi = T.sfs.indexOf(N.st_sf[n]);
      lineChart(document.getElementById("c-ori"), { label: "Still grating orientation tuning", xs: oris.map(function (x) { return x + "°"; }), every: 2, xTitle: "Stripe orientation (0° horizontal, 90° vertical)", base: d.blank, w: 420,
        series: [Object.assign({ name: "Still, full contrast", ys: oris.map(function (_, i) { return u.st(i % 8, fi); }) }, sG)] });
      lineChart(document.getElementById("c-scon"), { label: "Still grating contrast response", xs: T.contrasts.map(function (c) { return Math.round(c * 1000) / 10 + "%"; }), xTitle: "Michelson contrast, best orientation and SF", base: d.blank, w: 420,
        series: [Object.assign({ name: "Still grating", ys: T.contrasts.map(function (_, k) { return u.scon(k); }) }, sG)] });
      legend(document.getElementById("l-ori"), [["s-grat", N.st_sf[n] + " c/deg, full contrast"]]);
      document.getElementById("c-pcon").textContent = document.getElementById("l-pcon").textContent = "";
      if (N.pl_dir[n] !== null) {
        var pd = Math.round(N.pl_dir[n] / 15) * 15 % 360;
        legend(document.getElementById("l-pcon"), [["s-grat", "Preferred, " + pd + "°"], ["s-null", "Opposite, " + (pd + 180) % 360 + "°"]]);
        lineChart(document.getElementById("c-pcon"), { label: "Plaid contrast response", xs: T.contrasts.map(function (c) { return Math.round(c * 1000) / 10 + "%"; }), xTitle: "Plaid contrast, best SF and speed", base: d.blank, w: 420,
          series: [Object.assign({ name: "Preferred, " + pd + "°", ys: T.contrasts.map(function (_, k) { return u.pcon(0, k); }) }, sG),
            Object.assign({ name: "Opposite, " + (pd + 180) % 360 + "°", ys: T.contrasts.map(function (_, k) { return u.pcon(1, k); }) }, sG, { cls: "s-null" })] });
      }
      var ul = document.getElementById("img-thumbs");
      if (!ul.childNodes.length) T2.image_clips.forEach(function (c) {
        var clip = S.clips.filter(function (x) { return x.id === c; })[0];
        ul.appendChild(el("li", {}, [el("img", { src: "data/images/" + c + ".webp", alt: "Still from " + (clip ? clip.title : c), title: clip ? clip.title + " (" + clip.author + ", " + clip.license + ")" : c, width: 64, height: 64, cls: "tile aspect-square w-full rounded" })]));
      });
      renderMap();
    });
  }

  /* ---------- optimal clip (MEI) ---------- */
  var meiImg = null, meiN = -1;
  function renderMei(n) {
    var N = S.N, missing = !N.mei || N.flat.indexOf(n) >= 0;
    document.getElementById("mei-missing").textContent = N.mei ? "This neuron's prediction is flat, so it has no optimal clip." : "The optimal clips have not been computed (run_mei.py).";
    document.getElementById("mei-missing").hidden = !missing; document.getElementById("mei-body").hidden = missing;
    if (missing) return Promise.resolve();
    var c = Math.floor(n / S.meta.chunk), row = n % S.meta.chunk;
    return once("mei" + c, function () {
      return new Promise(function (ok, bad) { var im = new Image(); im.onload = function () { ok(im); }; im.onerror = function () { bad(new Error("mei sprite")); }; im.src = "data/mei/m" + pad2(c) + ".webp"; });
    }).then(function (im) {
      if (S.n !== n) return;
      meiImg = { im: im, row: row }; meiN = n;
      var strip = document.getElementById("mei-strip"); strip.textContent = "";
      for (var f = 0; f < 5; f++) {
        var cv = el("canvas", { width: 64, height: 64, cls: "tile aspect-square w-full rounded", "aria-label": "Frame " + (f + 1) });
        cv.getContext("2d").drawImage(im, f * 64, row * 64, 64, 64, 0, 0, 64, 64);
        strip.appendChild(el("li", {}, [cv, el("span", { cls: "mt-0.5 block text-center text-[11px] text-ink-2 nums", text: Math.round(f * 1000 / 24) + " ms" })]));
      }
      var g = N.g_dir[n], md = N.mei_dir[n], diff = g === null ? null : Math.abs(((md - g) % 360 + 540) % 360 - 180);
      var facts = [
        ["Optimal clip", fmt(N.mei[n])], ["Best natural clip", fmt(N.mei_nat[n])], ["Best grating", fmt(N.mei_grat[n])],
        ["Two starts", fmt(N.mei_s[n][0]) + ", " + fmt(N.mei_s[n][1])],
        ["Motion in the clip", N.mei_sp[n] < 0.5 ? "none measured" : deg(md) + " (" + dirWord(md) + "), " + N.mei_sp[n].toFixed(1) + "°/s"],
        ["Grating direction", g === null ? "not driven" : deg(g) + (diff === null || N.mei_sp[n] < 0.5 ? "" : ", " + Math.round(diff) + "° apart")],
      ];
      var dl = document.getElementById("mei-facts"); dl.textContent = "";
      facts.forEach(function (it) { dl.appendChild(el("div", {}, [el("dt", { cls: "text-ink-2", text: it[0] }), el("dd", { cls: "mt-0.5 text-base font-semibold nums", text: it[1] })])); });
      var d = S.tuneData, bars = [["Optimal clip", N.mei[n]], ["Best natural clip", N.mei_nat[n]], ["Best grating", N.mei_grat[n]]];
      if (d) bars.push(["Blank screen", d.blank]);
      hbars(document.getElementById("mei-bars"), bars);
    }).catch(function () { document.getElementById("mei-missing").hidden = false; document.getElementById("mei-missing").textContent = "Could not load the optimal clips."; });
  }
  function hbars(host, rows) {
    var Wd = Math.max(300, host.clientWidth || 560), bh = 26, L = 130, R = 50, Ht = rows.length * bh + 24;
    var vals = rows.map(function (r) { return r[1]; }), lo = Math.min(0, Math.min.apply(null, vals)), hi = Math.max.apply(null, vals);
    var x = function (v) { return L + (v - lo) / (hi - lo || 1) * (Wd - L - R); };
    var svg = sv("svg", { viewBox: "0 0 " + Wd + " " + Ht, "class": "chart w-full", role: "img", "aria-label": rows.map(function (r) { return r[0] + " " + fmt(r[1]); }).join(", ") });
    rows.forEach(function (r, i) {
      var yy = 4 + i * bh, a = x(Math.min(0, r[1])), b = x(Math.max(0, r[1]));
      sv("text", { x: L - 8, y: yy + bh / 2 + 3, "text-anchor": "end", text: r[0] }, svg);
      sv("rect", { "class": i === 0 ? "bar me" : "bar", x: a, y: yy + 4, width: Math.max(1, b - a), height: bh - 10, rx: 2 }, svg);
      sv("text", { x: b + 6, y: yy + bh / 2 + 3, text: fmt(r[1]) }, svg);
    });
    sv("line", { "class": "axis", x1: x(0), x2: x(0), y1: 2, y2: Ht - 20 }, svg);
    sv("text", { x: x(0), y: Ht - 6, "text-anchor": "middle", text: "0 (z)" }, svg);
    host.textContent = ""; host.appendChild(svg);
  }
  function meiTick(now) {
    if (S.mode === "mei" && meiImg) {
      var cycle = 5 / S.fps + GAP, ph = (now / 1000) % cycle, k = ph < 5 / S.fps ? Math.floor(ph * S.fps) : -1;
      if (reduceMotion) k = 2;
      if (k !== meiTick.k || meiTick.n !== meiN || meiTick.fps !== S.fps) {
        meiTick.k = k; meiTick.n = meiN; meiTick.fps = S.fps;
        var ctx = document.getElementById("mei-big").getContext("2d");
        if (k < 0) { ctx.fillStyle = "#808080"; ctx.fillRect(0, 0, 64, 64); }
        else ctx.drawImage(meiImg.im, k * 64, meiImg.row * 64, 64, 64, 0, 0, 64, 64);
      }
    }
    requestAnimationFrame(meiTick);
  }

  /* ---------- modes, selection, state ---------- */
  var tabs = ["five", "time", "tune", "mei"];
  function setMode(m, focus, quiet) {
    S.mode = m;
    tabs.forEach(function (t) {
      var b = document.getElementById("tab-" + t), on = t === m;
      b.setAttribute("aria-selected", String(on)); b.tabIndex = on ? 0 : -1;
      document.getElementById("panel-" + t).hidden = !on;
      if (on && focus) b.focus();
    });
    if (m !== "time") clearPlayers();
    if (!quiet) render();
  }
  function render() {
    var n = S.n, flat = S.N.flat.indexOf(n) >= 0;
    document.querySelectorAll("[data-flat]").forEach(function (e) { e.hidden = (e.dataset.flat === "show") !== flat; });
    if (flat) clearPlayers();
    if (S.mode === "five") { if (!flat) renderFive(n); }
    else if (S.mode === "time") { if (!flat) renderTime(n); }
    else if (S.mode === "tune") renderTune(n);
    else renderTune(n).then(function () { return renderMei(n); });
    try { history.replaceState(null, "", "#n=" + n + "&mode=" + S.mode); } catch (e) { /* file:// */ }
  }
  function select(n) {
    S.n = n;
    document.getElementById("neuron-select").value = n;
    document.getElementById("neuron-go").value = n;
    Array.prototype.forEach.call(document.querySelectorAll("#chips button"), function (b) { b.setAttribute("aria-pressed", String(parseInt(b.dataset.n, 10) === n)); });
    renderFacts(n);
    render();
  }
  function wire() {
    tabs.forEach(function (t, i) {
      var b = document.getElementById("tab-" + t);
      b.addEventListener("click", function () { setMode(t); });
      b.addEventListener("keydown", function (ev) {
        var k = ev.key === "ArrowRight" ? 1 : ev.key === "ArrowLeft" ? -1 : 0;
        if (k) { ev.preventDefault(); setMode(tabs[(i + k + tabs.length) % tabs.length], true); }
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll("[data-speed]"), function (b) {
      b.addEventListener("click", function () {
        S.fps = parseInt(b.dataset.speed, 10);
        document.querySelectorAll("[data-speed]").forEach(function (x) { x.setAttribute("aria-pressed", String(x === b)); });
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll("[data-map]"), function (b) {
      b.addEventListener("click", function () {
        S.map = b.dataset.map;
        document.querySelectorAll("[data-map]").forEach(function (x) { x.setAttribute("aria-pressed", String(x === b)); });
        renderMap();
      });
    });
    var credits = document.getElementById("credits");
    credits.addEventListener("toggle", function () {
      var tb = document.getElementById("credit-table");
      if (!credits.open || tb.childNodes.length) return;
      function row(id, c) {
        var u = safeUrl(c.page), lu = safeUrl(c.license_url);
        tb.appendChild(el("tr", { cls: tb.childNodes.length % 2 ? "" : "bg-sheet/60" }, [
          el("td", { cls: "py-1 pr-4 nums", text: id }),
          el("td", { cls: "pr-4" }, [u ? el("a", { href: u, rel: "noopener", text: c.title }) : c.title]),
          el("td", { cls: "pr-4", text: c.author }),
          el("td", {}, [lu ? el("a", { href: lu, rel: "noopener", text: c.license }) : c.license]),
        ]));
      }
      S.clips.forEach(function (c) { row(c.id, c); });
      S.videos.forEach(function (c) { row(c.id, c); });
    });
  }

  function parseHash() {
    var m = /n=(\d+)/.exec(location.hash), md = /mode=(five|time|tune|mei)/.exec(location.hash);
    return { n: m ? parseInt(m[1], 10) : null, mode: md ? md[1] : "five" };
  }

  Promise.all([json("data/meta.json"), json("data/neurons.json"), json("data/five/windows.json"), json("data/five/videos.json"),
    json("data/clips.json"), json("data/time/scale.json"), bin("data/clipmean.bin")]).then(function (r) {
    S.meta = r[0]; S.N = r[1]; S.W = r[2]; S.videos = r[3]; S.clips = r[4]; S.tscale = r[5]; S.clipmean = new Float32Array(r[6]);
    S.timeTotal = S.clips.reduce(function (a, c) { return a + c.windows; }, 0);
    buildPicker(); wire();
    var h = parseHash();
    S.n = h.n !== null && h.n < S.N.cls.length ? h.n : S.N.featured[0];
    S.mode = h.mode;
    document.getElementById("status").hidden = true;
    setMode(h.mode, false, true);
    select(S.n);
    requestAnimationFrame(animate);
    requestAnimationFrame(previewTick);
    requestAnimationFrame(meiTick);
  }).catch(function (e) {
    document.getElementById("status").textContent = "Could not load the data files (" + e.message + "). Serve this folder over http; opening index.html from disk does not work.";
  });
})();
