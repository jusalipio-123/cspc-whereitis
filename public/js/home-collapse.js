// public/js/home-collapse.js
// Home page, phones only (the CSS hides every control below on wider screens):
//   1. "How it works": tap a step to read its sentence in the box under the row.
//   2. "Why trust WhereITis?": tap the row to open or close the three items.
// Without this script nothing is hidden, so the full text stays visible.
(function () {
  var how = document.querySelector('[data-how]');
  var detail = how && how.querySelector('[data-how-detail]');
  var steps = how ? Array.prototype.slice.call(how.querySelectorAll('[data-how-step]')) : [];
  if (how && detail && steps.length) {
    how.classList.add('is-interactive');
    var current = null;

    var closeStep = function () {
      if (current) {
        current.classList.remove('is-active');
        current.querySelector('[data-how-tap]').setAttribute('aria-expanded', 'false');
      }
      current = null;
      detail.hidden = true;
      detail.textContent = '';
    };

    steps.forEach(function (li) {
      var tap = li.querySelector('[data-how-tap]');
      var text = li.querySelector('p');
      if (!tap || !text) return;
      tap.addEventListener('click', function () {
        if (current === li) { closeStep(); return; }
        closeStep();
        current = li;
        li.classList.add('is-active');
        tap.setAttribute('aria-expanded', 'true');
        detail.textContent = text.textContent.trim();
        detail.hidden = false;
      });
    });
  }

  var strip = document.querySelector('[data-trust-strip]');
  var btn = strip && strip.querySelector('[data-trust-toggle]');
  if (!strip || !btn) return;

  strip.classList.add('is-collapsible');
  btn.addEventListener('click', function () {
    var open = strip.classList.toggle('is-open');
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  });
})();
