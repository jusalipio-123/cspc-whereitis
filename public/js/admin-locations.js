// CSPC WhereITis — public/js/admin-locations.js
// Search + filter chips for Admin > Manage locations. The page works without this file;
// it only reveals the search bar and hides rows that do not match.
(function () {
  'use strict';

  var tools = document.querySelector('[data-loc-tools]');
  var body = document.querySelector('[data-loc-body]');
  if (!tools || !body) return;

  var rows = Array.prototype.slice.call(body.querySelectorAll('[data-loc-row]'));
  var empty = body.querySelector('[data-loc-empty]');
  var search = tools.querySelector('[data-loc-search]');
  var count = tools.querySelector('[data-loc-count]');
  var chips = Array.prototype.slice.call(tools.querySelectorAll('[data-loc-filter]'));
  var filter = 'all';

  tools.hidden = false;

  function matchesFilter(row) {
    if (filter === 'all') return true;
    if (row.getAttribute('data-system') === '1') return false;     // the system "Other" row never counts as public/staff/unplaced
    if (filter === 'public') return row.getAttribute('data-public') === '1';
    if (filter === 'staff') return row.getAttribute('data-public') === '0';
    if (filter === 'unplaced') return row.getAttribute('data-unplaced') === '1';
    return true;
  }

  function apply() {
    var q = (search.value || '').trim().toLowerCase();
    var shown = 0;
    rows.forEach(function (row) {
      var ok = matchesFilter(row) && (!q || row.getAttribute('data-name').indexOf(q) !== -1);
      row.hidden = !ok;
      if (ok) shown += 1;
    });
    if (empty) empty.hidden = shown !== 0;
    count.textContent = (q || filter !== 'all') ? 'Showing ' + shown + ' of ' + rows.length : '';
  }

  search.addEventListener('input', apply);
  search.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { search.value = ''; apply(); }
  });
  chips.forEach(function (chip) {
    chip.addEventListener('click', function () {
      filter = chip.getAttribute('data-loc-filter');
      chips.forEach(function (c) { c.setAttribute('aria-pressed', c === chip ? 'true' : 'false'); });
      apply();
    });
  });

  // Landing on /admin/locations#add-location opens the form and focuses the name box.
  function openFromHash() {
    if (location.hash !== '#add-location') return;
    var d = document.getElementById('add-location');
    if (!d) return;
    d.open = true;
    var name = document.getElementById('name');
    if (name) name.focus();
  }
  window.addEventListener('hashchange', openFromHash);
  openFromHash();
})();
