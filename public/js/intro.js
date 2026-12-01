// CSPC WhereITis — public/js/intro.js (Map Ping)
// 0-4s   lost-item pings blink on a map, "Where it is?" resolves, a pin drops on "it"
// 4-6s   the full text is held, "it" glowing
// 6-8s   the site opens in a circle from the pin
// Plain (non-deferred) script placed right after the #intro markup in views/home.ejs.
(function () {
  'use strict';

  // Plays EVERY time the site is opened (typed address, bookmark, link from another site,
  // refresh). It does not replay when a visitor clicks "Home" from inside the site.
  var PLAY_ON_INTERNAL_LINKS = false;      // true = also replay when clicking Home inside the site
  // Visitors whose system has animations turned off still get the intro, as a calm
  // version with no movement (fade only), so it always shows but stays accessible.
  var FORCE = !!window.__INTRO_FORCE;      // preview page only

  // Timeline in seconds — tweak here.
  var T = { letters: .3, stagger: .14, drop: 2.3, land: 2.6, tag: 2.9, hold: 6.0, end: 8.0 };

  var el = document.getElementById('intro');
  if (!el) return;

  var root = document.documentElement, raf = 0, safety = 0, done = false;
  var W0 = window.innerWidth;
  // Only a real width change (rotate / big resize) ends the intro. Browsers also fire
  // 'resize' for scrollbars, toolbars and sidebars (Edge does this a lot), and those
  // must not cut the animation short.
  function onResize() {
    // ignore the resize burst right after the page becomes visible
    if (!startedAt || Date.now() - startedAt < 800) return;
    if (Math.abs(window.innerWidth - W0) > 80) finish();
  }

  function drop() {
    done = true;
    cancelAnimationFrame(raf); clearTimeout(safety);
    window.removeEventListener('resize', onResize);
    root.classList.remove('intro-on');
    root.classList.add('intro-done');      // hook: e.g. animate the hero in after the intro
    if (el && el.parentNode) el.parentNode.removeChild(el);
    el = null;
  }

  var internal = false;
  try { internal = !!document.referrer && new URL(document.referrer).origin === window.location.origin; } catch (e) {}
  if (!FORCE && internal && !PLAY_ON_INTERNAL_LINKS) { drop(); return; }
  var calm = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  // The overlay is "playing" from now on (this also cancels the CSS no-JS fallback).
  root.classList.add('intro-on');
  el.classList.add('is-run');

  // ---------- helpers ----------
  function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function oCubic(p) { return 1 - Math.pow(1 - p, 3); }
  function ioQuart(p) { return p < .5 ? 8 * p * p * p * p : 1 - Math.pow(-2 * p + 2, 4) / 2; }
  function oBounce(x) {
    var n = 7.5625, d = 2.75;
    if (x < 1 / d) return n * x * x;
    if (x < 2 / d) return n * (x -= 1.5 / d) * x + .75;
    if (x < 2.5 / d) return n * (x -= 2.25 / d) * x + .9375;
    return n * (x -= 2.625 / d) * x + .984375;
  }
  function rnd(i, k) { var x = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453; return x - Math.floor(x); }
  function setHole(x, y, r) {
    var m = 'radial-gradient(circle at ' + x + 'px ' + y + 'px, transparent ' + r + 'px, #000 ' + (r + 1.5) + 'px)';
    el.style.webkitMaskImage = m; el.style.maskImage = m;
  }

  // ---------- start only when the page is really on screen ----------
  // Browsers (Edge especially) pre-render a page while you are still typing its address,
  // and background tabs load hidden. In both cases the page has no real size yet and
  // requestAnimationFrame is paused. Measuring at that point
  // breaks it, so everything below waits until frames are actually being painted.
  var t0 = 0, lit = false, startedAt = 0;
  var rings = [], dots = [], L = [], word, stage, tag, pin, em, it, tipX, tipY, cy, pinS, maxR;

  function begin(tries) {
    if (done) return;
    if ((window.innerWidth < 50 || window.innerHeight < 50) && tries < 120) {
      raf = requestAnimationFrame(function () { begin(tries + 1); });
      return;
    }
    start();
  }
  raf = requestAnimationFrame(function () { raf = requestAnimationFrame(function () { begin(0); }); });

  function start() {
    el.classList.add('is-ready');
    startedAt = Date.now();
    W0 = window.innerWidth;
    safety = setTimeout(drop, 12000);      // never trap the visitor

    // ---------- build ----------
    word = el.querySelector('.intro__word');
    stage = el.querySelector('.intro__stage');
    tag = el.querySelector('.intro__tag');
    pin = el.querySelector('.intro__pin');
    var text = word.getAttribute('data-text') || 'Where it is?';
    it = text.toLowerCase().indexOf(' it ') + 1;

    word.textContent = '';
    var i;
    for (i = 0; i < text.length; i++) {
      var s = document.createElement('span');
      s.className = 'intro__l';
      s.textContent = text.charAt(i);
      word.appendChild(s); L.push(s);
    }

    if (calm) {                            // no-motion version: fades only
      for (i = 0; i < L.length; i++) L[i].style.opacity = 1;
      pin.style.display = 'none';
      stage.style.opacity = 0;
      raf = requestAnimationFrame(calmFrame);
      return;
    }

    em = parseFloat(getComputedStyle(word).fontSize) || 60;
    var H = word.offsetHeight, r0 = word.getBoundingClientRect();
    var itCx = it > 0 ? (L[it].offsetLeft + L[it].offsetWidth / 2 + L[it + 1].offsetLeft + L[it + 1].offsetWidth / 2) / 2 : word.offsetWidth / 2;
    var midY = L[0].offsetTop + L[0].offsetHeight * .56;          // visual centre of the glyphs
    tipX = r0.left + itCx; tipY = r0.top + H * .1; cy = r0.top + midY;
    pinS = .9 * em;
    pin.style.width = pin.style.height = pinS + 'px';

    // lost-item beacons
    for (i = 0; i < 16; i++) {
      var d = document.createElement('i');
      d.className = 'intro__dot';
      d.style.left = (6 + rnd(i, 1) * 88) + '%';
      d.style.top = (8 + rnd(i, 2) * 84) + '%';
      d.innerHTML = '<b></b>';
      el.insertBefore(d, stage);
      dots.push({ e: d, b: d.firstChild, t: .3 + rnd(i, 3) * 2.4 });
    }
    // sonar rings
    for (i = 0; i < 3; i++) {
      var rg = document.createElement('div');
      rg.className = 'intro__ring';
      rg.style.left = tipX + 'px'; rg.style.top = cy + 'px';
      rg.style.width = rg.style.height = (1.1 * em) + 'px';
      el.appendChild(rg); rings.push(rg);
    }
    maxR = Math.hypot(Math.max(tipX, window.innerWidth - tipX), Math.max(cy, window.innerHeight - cy)) + 40;

    raf = requestAnimationFrame(frame);
  }

  // ---------- calm timeline (reduced motion): fade in, glow "it", fade out, 3.4s ----------
  function calmFrame(now) {
    if (done) return;
    if (!t0) t0 = now;
    var t = (now - t0) / 1000;
    if (t >= 3.4) { drop(); return; }
    stage.style.opacity = clamp(t / .6, 0, 1).toFixed(3);
    tag.style.opacity = clamp((t - .8) / .6, 0, 1).toFixed(3);
    if (!lit && t >= 1 && it > 0) { lit = true; L[it].classList.add('hot'); L[it + 1].classList.add('hot'); }
    el.style.opacity = (1 - clamp((t - 2.6) / .8, 0, 1)).toFixed(3);
    raf = requestAnimationFrame(calmFrame);
  }

  // ---------- timeline ----------
  function frame(now) {
    if (done) return;
    if (!t0) t0 = now;
    var t = (now - t0) / 1000;
    if (t >= T.end) { drop(); return; }

    // beacons ping
    var fadeOut = 1 - clamp((t - T.hold) / .6, 0, 1);
    for (var k = 0; k < dots.length; k++) {
      var dd = dots[k], v = clamp((t - dd.t) / .3, 0, 1);
      dd.e.style.opacity = (v * (t > T.land + .6 ? .35 : 1) * fadeOut).toFixed(3);
      if (t > dd.t) {
        var p = ((t - dd.t) % 2.2) / 2.2;
        dd.b.style.transform = 'scale(' + (1 + 5 * p).toFixed(2) + ')';
        dd.b.style.opacity = (.7 * (1 - p)).toFixed(3);
      }
    }

    // letters resolve out of the blur
    for (k = 0; k < L.length; k++) {
      var q = oCubic(clamp((t - (T.letters + k * T.stagger)) / .7, 0, 1));
      L[k].style.opacity = q.toFixed(3);
      L[k].style.filter = q < 1 ? 'blur(' + ((1 - q) * 8).toFixed(1) + 'px)' : 'none';
      L[k].style.transform = 'translateY(' + ((1 - q) * .5 * em).toFixed(1) + 'px)';
    }

    // pin drops and bounces onto "it"
    var y = lerp(-pinS, tipY, oBounce(clamp((t - T.drop) / .8, 0, 1)));
    pin.style.opacity = (t >= T.drop ? 1 : 0) * (1 - clamp((t - T.hold) / .5, 0, 1));
    pin.style.transform = 'translate(' + (tipX - pinS / 2).toFixed(1) + 'px,' + (y - pinS * .96).toFixed(1) + 'px)';

    // landing: "it" ignites, rings go out
    if (!lit && t >= T.land && it > 0) { lit = true; L[it].classList.add('hot'); L[it + 1].classList.add('hot'); }
    for (k = 0; k < rings.length; k++) {
      var rp = (t - T.land - k * .18) / 1.3;
      rings[k].style.opacity = rp > 0 && rp < 1 ? (.85 * (1 - rp)).toFixed(3) : 0;
      rings[k].style.transform = 'translate(-50%,-50%) scale(' + (.3 + 3.4 * clamp(rp, 0, 1)).toFixed(3) + ')';
    }
    tag.style.opacity = oCubic(clamp((t - T.tag) / .7, 0, 1));

    // outro: the site opens in a circle from the pin
    if (t >= T.hold) {
      var o = (t - T.hold) / (T.end - T.hold);
      el.style.pointerEvents = 'none';
      setHole(tipX, cy, lerp(0, maxR, ioQuart(o)));
      stage.style.opacity = (1 - clamp(o * 1.8, 0, 1)).toFixed(3);
    }
    raf = requestAnimationFrame(frame);
  }

  // ---------- finish early: Skip, click, any key, rotate/resize ----------
  function finish() {
    if (done || !el) return;
    cancelAnimationFrame(raf);
    el.style.webkitMaskImage = el.style.maskImage = 'none';
    el.classList.add('is-out');
    root.classList.remove('intro-on');
    setTimeout(drop, 450);
  }
  el.addEventListener('click', finish);
  document.addEventListener('keydown', function () { finish(); }, { once: true });
  window.addEventListener('resize', onResize);
})();
