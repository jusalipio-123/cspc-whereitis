// CSPC WhereITis — public/js/intro.js
// Landing-page intro ("Where it is?" + magnifier sweep).
// Loaded as a plain (non-deferred) script directly after the #intro markup in
// views/home.ejs, so a returning visitor never sees a flash of the overlay.
(function () {
  'use strict';

  // true  = play on every visit to the home page
  // false = play once per browser session (recommended)
  var ALWAYS_PLAY = false;
  var STORAGE_KEY = 'whereitis_intro_seen';
  var SWEEP_SECONDS = 2;   // must match the introSweep duration in intro.css

  var el = document.getElementById('intro');
  if (!el) return;

  function drop() {
    document.documentElement.classList.remove('intro-on');
    if (el && el.parentNode) el.parentNode.removeChild(el);
    el = null;
  }

  var seen = false;
  try { seen = sessionStorage.getItem(STORAGE_KEY) === '1'; } catch (e) {}
  var reduce = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  if ((seen && !ALWAYS_PLAY) || reduce) { drop(); return; }
  try { sessionStorage.setItem(STORAGE_KEY, '1'); } catch (e) {}

  document.documentElement.classList.add('intro-on');

  var word = el.querySelector('.intro__word');
  var mag = el.querySelector('.intro__mag');
  var text = word.getAttribute('data-text') || 'Where it is?';
  var itStart = text.toLowerCase().indexOf(' it ') + 1;   // highlight the "it" in "Where it is?"

  // Build one span per letter (keeping the magnifier node).
  var letters = [];
  while (word.firstChild && word.firstChild !== mag) word.removeChild(word.firstChild);
  for (var i = 0; i < text.length; i++) {
    var s = document.createElement('span');
    s.className = 'intro__l' + (itStart > 0 && (i === itStart || i === itStart + 1) ? ' it' : '');
    s.textContent = text.charAt(i) === ' ' ? ' ' : text.charAt(i);
    word.insertBefore(s, mag);
    letters.push(s);
  }

  // Time each letter's pop to the moment the magnifier lens passes over it.
  var em = parseFloat(window.getComputedStyle(word).fontSize) || 60;
  var W = word.offsetWidth;
  word.style.setProperty('--w', W + 'px');
  letters.forEach(function (s) {
    var centre = s.offsetLeft + s.offsetWidth / 2;
    var t = Math.max(0, (centre + 0.59 * em) / (W + em)) * SWEEP_SECONDS;
    s.style.setProperty('--d', t.toFixed(2) + 's');
  });

  el.classList.add('intro--go');

  // Finish: skip button, click anywhere, any key, or the CSS timeline ending.
  var finished = false;
  function finish() {
    if (finished) return;
    finished = true;
    el.classList.add('is-out');
    document.documentElement.classList.remove('intro-on');
    setTimeout(drop, 450);
  }
  el.addEventListener('click', finish);
  document.addEventListener('keydown', finish, { once: true });
  el.addEventListener('animationend', function (e) {
    if (e.target === el && e.animationName === 'introHide') drop();
  });
})();
