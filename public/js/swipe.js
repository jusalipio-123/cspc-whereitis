/* CSPC WhereITis — public/js/swipe.js
   Phone swipe rows on the home page. The swiping itself is pure CSS (scroll-snap);
   this only adds the dots and "1 / 10" counter under each row and keeps them in sync.
   Without JavaScript the rows still swipe, there is just no counter. */
(function () {
  'use strict';

  var MAX_DOTS = 5;

  function init(root) {
    var track = root.querySelector('.swipe-track');
    if (!track) return;

    var slides = Array.prototype.slice.call(track.children);
    var total = slides.filter(function (s) { return !s.classList.contains('swipe-more'); }).length;
    if (slides.length < 2) return;

    var dotCount = Math.min(MAX_DOTS, slides.length);

    var ind = document.createElement('div');
    ind.className = 'swipe-ind';

    var dotsWrap = document.createElement('div');
    dotsWrap.className = 'swipe-ind__dots';
    dotsWrap.setAttribute('aria-hidden', 'true');
    var dots = [];
    for (var i = 0; i < dotCount; i++) {
      var d = document.createElement('span');
      d.className = 'swipe-ind__dot';
      dotsWrap.appendChild(d);
      dots.push(d);
    }

    var counter = document.createElement('span');
    counter.className = 'swipe-ind__count';

    ind.appendChild(dotsWrap);
    ind.appendChild(counter);
    root.appendChild(ind);

    function currentIndex() {
      var step = slides[1].offsetLeft - slides[0].offsetLeft;
      if (!step) return 0; // row is hidden (desktop)
      var idx = Math.round(track.scrollLeft / step);
      return Math.max(0, Math.min(slides.length - 1, idx));
    }

    function render() {
      var idx = currentIndex();
      var active = dotCount === slides.length
        ? idx
        : Math.round((idx / (slides.length - 1)) * (dotCount - 1));
      dots.forEach(function (dot, n) { dot.classList.toggle('is-active', n === active); });
      counter.textContent = idx < total ? (idx + 1) + ' / ' + total : 'See all';
    }

    var queued = false;
    function schedule() {
      if (queued) return;
      queued = true;
      window.requestAnimationFrame(function () { queued = false; render(); });
    }

    track.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    render();
  }

  function boot() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-swipe]'), init);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
