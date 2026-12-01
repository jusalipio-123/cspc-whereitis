// CSPC WhereITis — public/js/hero-filters.js
// Phone-only: collapses the All Reports filters behind a "Filters" button and shows how many are active.
// Without this file the fields simply stay visible. Desktop never shows the button (see mobile.css).
(function () {
  'use strict';
  var form = document.querySelector('.hero-filters');
  if (!form) return;
  var toggle = form.querySelector('[data-hf-toggle]');
  var panel = form.querySelector('[data-hf-panel]');
  var badge = form.querySelector('[data-hf-count]');
  if (!toggle || !panel) return;

  form.classList.add('hf-ready');

  function activeCount() {
    var n = 0;
    ['category', 'location', 'from', 'to'].forEach(function (name) {
      var el = panel.querySelector('[name="' + name + '"]');
      if (el && el.value) n += 1;
    });
    var sort = panel.querySelector('[name="sort"]');
    if (sort && sort.value && sort.value !== 'newest') n += 1;
    return n;
  }

  function refresh() {
    var n = activeCount();
    if (badge) { badge.textContent = String(n); badge.hidden = n === 0; }
  }

  toggle.addEventListener('click', function () {
    var open = form.classList.toggle('hf-open');
    toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  });
  panel.addEventListener('change', refresh);
  refresh();
})();
