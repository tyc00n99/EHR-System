/* EVVora home page motion bands (see motion-bands.css).
   Band A loops only while it is on screen; Band B draws with scroll and runs its
   ambient loops only for the active stop while the band is on screen.
   ?static and prefers-reduced-motion both show the settled, completed state. */
(function () {
  "use strict";
  var root = document.documentElement;
  var isStatic = /(?:^|[?&])static(?:[=&]|$)/.test(location.search.slice(1));
  var rmq = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };
  if (isStatic) root.classList.add("ev-static");
  function still() { return isStatic || rmq.matches; }
  var hasIO = "IntersectionObserver" in window;

  /* ------------------------------------------------------------------ */
  /* Band A: connected ecosystem hub                                     */
  /* ------------------------------------------------------------------ */
  (function hub() {
    var sec = document.getElementById("ecosystem");
    if (!sec) return;
    var stage = document.getElementById("ev-hub-stage");
    var fx = document.getElementById("ev-hub-fx");
    var core = document.getElementById("ev-hub-core");
    var toggle = document.getElementById("ev-hub-toggle");
    var srcs = [].slice.call(sec.querySelectorAll("[data-hub-src]"));
    var cards = [].slice.call(sec.querySelectorAll("[data-hub-card]"));
    var NS = "http://www.w3.org/2000/svg";
    var inFlows = [], outFlows = [];
    var timers = [], visible = false, paused = false, running = false;

    function el(tag, attrs) { var n = document.createElementNS(NS, tag); for (var k in attrs) n.setAttribute(k, attrs[k]); return n; }

    function layoutWires() {
      while (fx.firstChild) fx.removeChild(fx.firstChild);
      inFlows = []; outFlows = [];
      if (getComputedStyle(fx).display === "none") return;
      var s = stage.getBoundingClientRect();
      var c = core.querySelector(".ev-hub-circle").getBoundingClientRect();
      var hx = c.left + c.width / 2 - s.left, hy = c.top + c.height / 2 - s.top, hr = c.width / 2;
      fx.setAttribute("viewBox", "0 0 " + s.width.toFixed(1) + " " + s.height.toFixed(1));
      function add(x1, y1, x2, y2, color, list) {
        var d = "M " + x1.toFixed(1) + " " + y1.toFixed(1) + " L " + x2.toFixed(1) + " " + y2.toFixed(1);
        fx.appendChild(el("path", { d: d, "class": "ev-hub-wire" }));
        var f = el("path", { d: d, "class": "ev-hub-flow", stroke: color });
        fx.appendChild(f); list.push(f);
      }
      srcs.forEach(function (r) {
        var b = r.getBoundingClientRect();
        add(b.right - s.left, b.top + b.height / 2 - s.top, hx - hr - 2, hy, r.style.getPropertyValue("--ev-hub-c").trim(), inFlows);
      });
      cards.forEach(function (r) {
        var b = r.getBoundingClientRect();
        var panel = r.closest(".ev-hub-panel").getBoundingClientRect();
        add(hx + hr + 2, hy, panel.left - s.left, b.top + b.height / 2 - s.top, r.style.getPropertyValue("--ev-hub-c").trim(), outFlows);
      });
      syncFlows();
    }
    function syncFlows() {
      inFlows.forEach(function (f, i) { f.classList.toggle("is-on", srcs[i].classList.contains("is-on")); });
      outFlows.forEach(function (f, i) { f.classList.toggle("is-on", cards[i].classList.contains("is-live")); });
    }

    function setCard(i, cls) {
      var c = cards[i];
      ["is-ask", "is-scan", "is-push", "st1", "st2", "is-done"].forEach(function (k) { c.classList.remove(k); });
      if (cls) cls.split(" ").forEach(function (k) { c.classList.add(k); });
    }
    function spot(i) { cards.forEach(function (c, k) { c.classList.toggle("is-spot", k === i); }); }

    function reset() {
      sec.classList.remove("is-synced", "is-done");
      srcs.forEach(function (r) { r.classList.remove("is-on"); });
      cards.forEach(function (c, i) { c.classList.remove("is-live"); setCard(i, ""); });
      spot(-1); syncFlows();
    }
    function finalState() {
      sec.classList.add("is-synced", "is-done");
      srcs.forEach(function (r) { r.classList.add("is-on"); });
      cards.forEach(function (c, i) { c.classList.add("is-live"); setCard(i, "is-done"); });
      spot(-1); syncFlows();
    }

    var STEPS = [
      [250, function () { srcs[0].classList.add("is-on"); syncFlows(); }],
      [600, function () { srcs[1].classList.add("is-on"); syncFlows(); }],
      [950, function () { srcs[2].classList.add("is-on"); syncFlows(); }],
      [1300, function () { srcs[3].classList.add("is-on"); syncFlows(); }],
      [1650, function () { srcs[4].classList.add("is-on"); sec.classList.add("is-synced"); syncFlows(); }],
      [2350, function () { cards[0].classList.add("is-live"); syncFlows(); }],
      [2550, function () { cards[1].classList.add("is-live"); syncFlows(); }],
      [2750, function () { cards[2].classList.add("is-live"); syncFlows(); }],
      [2950, function () { cards[3].classList.add("is-live"); syncFlows(); }],
      [4400, function () { spot(0); }],
      [5100, function () { setCard(0, "is-ask"); }],
      [6650, function () { setCard(0, "is-done"); }],
      [7400, function () { spot(1); setCard(1, "is-scan"); }],
      [8950, function () { setCard(1, "is-done"); }],
      [10000, function () { spot(2); setCard(2, "st1"); }],
      [11100, function () { setCard(2, "st2"); }],
      [12400, function () { setCard(2, "is-done"); }],
      [13800, function () { spot(3); setCard(3, "is-push"); }],
      [15200, function () { setCard(3, "is-done"); }],
      [15800, function () { spot(-1); sec.classList.add("is-done"); }],
      [18500, function () { reset(); }],
      [19200, function () { if (running) play(); }]
    ];
    function clear() { timers.forEach(clearTimeout); timers = []; }
    function play() {
      clear(); reset();
      STEPS.forEach(function (s) { timers.push(setTimeout(s[1], s[0])); });
    }
    function update() {
      var want = visible && !paused && !still();
      if (want === running) return;
      running = want;
      sec.classList.toggle("is-run", running);
      if (running) play();
      else { clear(); if (still() || paused) finalState(); }
    }

    toggle.addEventListener("click", function () {
      paused = !paused;
      toggle.setAttribute("aria-pressed", paused ? "true" : "false");
      toggle.setAttribute("aria-label", paused ? "Play animation" : "Pause animation");
      update();
    });

    if (still()) finalState();
    layoutWires();
    if ("ResizeObserver" in window) new ResizeObserver(function () { layoutWires(); }).observe(stage);
    else window.addEventListener("resize", layoutWires);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(layoutWires);

    if (hasIO) {
      new IntersectionObserver(function (es) { visible = es[0].isIntersecting; update(); }, { threshold: 0.2 }).observe(sec);
    } else { visible = true; update(); }
    if (rmq.addEventListener) rmq.addEventListener("change", function () { update(); if (still()) finalState(); });
  })();

  /* ------------------------------------------------------------------ */
  /* Band B: dark obsidian S-curve journey                               */
  /* ------------------------------------------------------------------ */
  (function journey() {
    var sec = document.getElementById("how-it-works");
    if (!sec) return;
    var stage = document.getElementById("ev-journey-stage");
    var active = document.getElementById("activePath");
    var head = document.getElementById("drawHead");
    var halo = head.querySelector(".ev-journey-halo");
    var dot = head.querySelector(".ev-journey-core");
    var sun = document.getElementById("ev-journey-sun");
    var finale = document.getElementById("ev-journey-finale");
    var rail = sec.querySelector(".ev-journey-rail-active");
    var nodes = [].slice.call(sec.querySelectorAll(".ev-journey-node"));
    var cards = [].slice.call(sec.querySelectorAll(".ev-journey-card"));
    var visible = false;

    var rays = "";
    for (var i = 0; i < 16; i++) {
      var a = (i / 16) * Math.PI * 2;
      rays += '<line x1="' + (560 + Math.cos(a) * 35).toFixed(1) + '" y1="' + (1650 + Math.sin(a) * 35).toFixed(1) +
        '" x2="' + (560 + Math.cos(a) * 49).toFixed(1) + '" y2="' + (1650 + Math.sin(a) * 49).toFixed(1) +
        '" stroke="#FF501B" stroke-width="2.6" stroke-linecap="round"/>';
    }
    sun.innerHTML = rays;

    var total = active.getTotalLength();
    active.style.strokeDasharray = String(total);
    var railLen = rail.getTotalLength();
    rail.style.strokeDasharray = String(railLen);

    var STOPS = [[0, [91, 168, 214]], [.28, [111, 194, 176]], [.56, [200, 178, 107]], [.8, [232, 137, 64]], [1, [255, 80, 27]]];
    function colorForY(y) {
      var t = Math.max(0, Math.min(1, (y - 108) / (1650 - 108)));
      for (var k = 0; k < STOPS.length - 1; k++) {
        var A = STOPS[k], B = STOPS[k + 1];
        if (t <= B[0]) {
          var l = (t - A[0]) / (B[0] - A[0]);
          return "rgb(" + [0, 1, 2].map(function (j) { return Math.round(A[1][j] + (B[1][j] - A[1][j]) * l); }).join(", ") + ")";
        }
      }
      return "rgb(255, 80, 27)";
    }

    var thresholds = nodes.map(function (n) {
      var nx = +n.getAttribute("data-x"), ny = +n.getAttribute("data-y"), best = 0, bd = Infinity;
      for (var s = 0; s <= 600; s++) {
        var len = (s / 600) * total, p = active.getPointAtLength(len), d = Math.hypot(p.x - nx, p.y - ny);
        if (d < bd) { bd = d; best = len; }
      }
      return best / total;
    });

    function progress() {
      var r = stage.getBoundingClientRect(), vh = window.innerHeight;
      return Math.max(0.03, Math.min(1, (vh * 0.48 - r.top) / (r.height - vh * 0.36)));
    }
    function render(p) {
      var c = still() ? 1 : Math.max(0.03, Math.min(1, p));
      var len = total * c;
      active.style.strokeDashoffset = String(total - len);
      rail.style.strokeDashoffset = String(railLen * (1 - c));
      var pt = active.getPointAtLength(len), col = colorForY(pt.y);
      head.setAttribute("transform", "translate(" + pt.x.toFixed(1) + " " + pt.y.toFixed(1) + ")");
      halo.setAttribute("fill", col); dot.setAttribute("fill", col);
      head.style.opacity = c >= 0.96 || still() ? "0" : "1";
      var top = 0;
      nodes.forEach(function (n, k) {
        var hit = k === 0 || c >= thresholds[k] - 0.01;
        n.classList.toggle("is-on", hit);
        if (cards[k]) { cards[k].classList.toggle("is-on", hit); if (hit) top = k; }
      });
      cards.forEach(function (cd, k) { cd.classList.toggle("is-active", !still() && k === top); });
      var fin = c >= 0.96;
      sun.classList.toggle("is-on", fin);
      finale.classList.toggle("is-on", fin);
    }

    var pending = false;
    function onScroll() {
      if (!visible || pending) return;
      pending = true;
      requestAnimationFrame(function () { pending = false; render(progress()); });
    }
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);

    if (window.matchMedia && window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
      cards.forEach(function (cd) {
        cd.addEventListener("click", function () {
          if (still() || !cd.classList.contains("is-on")) return;
          cards.forEach(function (o) { o.classList.remove("is-active"); });
          cd.classList.remove("is-on");
          void cd.offsetWidth;
          cd.classList.add("is-on", "is-active");
        });
      });
    }

    function setVisible(v) {
      visible = v;
      sec.classList.toggle("is-run", v && !still());
      render(progress());
    }
    if (hasIO) new IntersectionObserver(function (es) { setVisible(es[0].isIntersecting); }, { threshold: 0 }).observe(sec);
    else setVisible(true);
    if (rmq.addEventListener) rmq.addEventListener("change", function () { setVisible(visible); });
    render(progress());
  })();
})();
