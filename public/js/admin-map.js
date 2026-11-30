// public/js/admin-map.js
// Admin-only campus map editor (/admin/map). Pick a place, trace its roof or drop a pin, save.
// All writes go to /admin/map/* which is guarded by requireAdmin on the server; nothing here is trusted.

(function () {
  'use strict';

  var root = document.querySelector('[data-map-admin]');
  if (!root) return;

  var statusEl = root.querySelector('[data-status]');
  function say(msg, kind) {
    statusEl.textContent = msg || '';
    statusEl.className = 'mapadm__status' + (kind ? ' is-' + kind : '');
  }
  if (typeof L === 'undefined') {
    say('The map library could not load. Reload the page and try again.', 'bad');
    return;
  }

  var listView = root.querySelector('[data-list-view]');
  var detailView = root.querySelector('[data-detail-view]');
  var listEl = root.querySelector('[data-list]');
  var searchEl = root.querySelector('[data-search]');
  var progressEl = root.querySelector('[data-progress]');
  var barEl = root.querySelector('[data-bar]');
  var VIEW_KEY = 'cspc.mapadm.view';

  var state = {
    locs: [], byId: {}, kids: {},
    selected: null,
    draft: null,        // { type: 'outline', outline: [[lat,lng],...] } | { type: 'pin', pin: [lat,lng]|null }
    adding: false,      // map clicks add corners / move the pin
    dirty: false,
    filter: 'all',
    q: '',
    start: { lat: 13.4078, lng: 123.3729, zoom: 16 }
  };

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function r6(n) { return Math.round(n * 1e6) / 1e6; }
  function isPlaced(l) { return l.lat !== null && l.lng !== null; }
  function isTop(l) { return !l.parent_id && !l.is_other; }

  /* ---------- server calls ---------- */

  function post(path, body) {
    return fetch('/admin/map/' + path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json', 'X-Requested-With': 'fetch' },
      body: JSON.stringify(body)
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok || !data.ok) throw new Error(data.error || 'Could not save (' + res.status + '). You may need to sign in again.');
        return data;
      });
    });
  }

  function load() {
    return fetch('/admin/map/data', { credentials: 'same-origin', headers: { 'Accept': 'application/json' } })
      .then(function (res) {
        if (!res.ok) throw new Error('Could not load places (' + res.status + ').');
        return res.json();
      })
      .then(function (data) {
        state.locs = data.locations || [];
        if (data.start) state.start = data.start;
        state.byId = {};
        state.kids = {};
        state.locs.forEach(function (l) { state.byId[l.id] = l; });
        state.locs.forEach(function (l) {
          if (l.parent_id && state.byId[l.parent_id]) {
            (state.kids[l.parent_id] = state.kids[l.parent_id] || []).push(l);
          }
        });
      });
  }

  /* ---------- map ---------- */

  var map = L.map('mapadm-map', { maxZoom: 21 });
  var satellite = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    maxZoom: 21, maxNativeZoom: 18,
    attribution: 'Imagery &copy; Esri, Maxar, Earthstar Geographics'
  });
  var street = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 21, maxNativeZoom: 19,
    attribution: '&copy; OpenStreetMap contributors'
  });
  satellite.addTo(map);
  L.control.layers({ 'Satellite': satellite, 'Street': street }, null, { position: 'topright' }).addTo(map);
  L.control.scale({ imperial: false }).addTo(map);

  var overview = L.layerGroup().addTo(map);
  var drawLayer = L.layerGroup().addTo(map);
  var draftShape = null;

  var STYLE_PLAIN = { color: '#2563eb', weight: 2, fillColor: '#2563eb', fillOpacity: 0.28 };
  var STYLE_HILITE = { color: '#f59e0b', weight: 3, fillColor: '#f59e0b', fillOpacity: 0.3 };

  function savedView() {
    try {
      var v = JSON.parse(window.localStorage.getItem(VIEW_KEY) || 'null');
      if (v && isFinite(v.lat) && isFinite(v.lng) && isFinite(v.zoom)) return v;
    } catch (e) { /* storage blocked: fine */ }
    return null;
  }
  map.on('moveend', function () {
    try {
      var c = map.getCenter();
      window.localStorage.setItem(VIEW_KEY, JSON.stringify({ lat: c.lat, lng: c.lng, zoom: map.getZoom() }));
    } catch (e) { /* ignore */ }
  });

  function boundsOf(l) {
    if (l.outline) return L.latLngBounds(l.outline);
    if (isPlaced(l)) return L.latLngBounds([[l.lat, l.lng], [l.lat, l.lng]]);
    return null;
  }
  function fitAllPlaced() {
    var all = null;
    state.locs.forEach(function (l) {
      if (!isTop(l)) return;
      var b = boundsOf(l);
      if (!b) return;
      all = all ? all.extend(b) : L.latLngBounds(b.getSouthWest(), b.getNorthEast());
    });
    if (!all) return false;
    map.fitBounds(all, { padding: [40, 40], maxZoom: 19 });
    return true;
  }
  function focusOn(l) {
    var target = l.parent_id && state.byId[l.parent_id] ? state.byId[l.parent_id] : l;
    var b = boundsOf(target);
    if (!b) return;
    if (target.outline) map.fitBounds(b, { padding: [60, 60], maxZoom: 20 });
    else map.setView([target.lat, target.lng], Math.max(map.getZoom(), 18));
  }

  /* ---------- overview layer (everything already placed) ---------- */

  function highlightId() {
    var l = state.selected ? state.byId[state.selected] : null;
    if (!l) return null;
    return l.parent_id || l.id;
  }

  function renderOverview() {
    overview.clearLayers();
    var interactive = !state.adding;
    var hi = highlightId();
    state.locs.forEach(function (l) {
      if (!isTop(l) || !isPlaced(l)) return;
      if (state.draft && state.selected === l.id) return;          // drawn by the editor instead
      var kids = (state.kids[l.id] || []).length;
      var label = l.name + (kids ? ' (' + kids + ' rooms)' : '');
      var shape;
      if (l.outline) {
        shape = L.polygon(l.outline, L.extend({ interactive: interactive, bubblingMouseEvents: false }, l.id === hi ? STYLE_HILITE : STYLE_PLAIN));
      } else {
        shape = L.circleMarker([l.lat, l.lng], {
          radius: 9, weight: 3, color: '#fff', fillColor: l.id === hi ? '#f59e0b' : '#2563eb', fillOpacity: 1,
          interactive: interactive, bubblingMouseEvents: false
        });
      }
      shape.bindTooltip(esc(label), { sticky: true, className: 'mapadm-tip' });
      shape.on('click', function () { select(l.id); });
      shape.addTo(overview);
    });
  }

  /* ---------- editor layer (the selected place) ---------- */

  function vtxIcon(n) {
    return L.divIcon({ className: '', html: '<div class="mapadm-vtx">' + n + '</div>', iconSize: [20, 20], iconAnchor: [10, 10] });
  }
  function pinIcon() {
    return L.divIcon({ className: '', html: '<div class="mapadm-pinmk"></div>', iconSize: [26, 26], iconAnchor: [13, 13] });
  }

  function drawDraft() {
    drawLayer.clearLayers();
    draftShape = null;
    root.classList.toggle('mapadm--adding', !!(state.adding && state.draft));
    var d = state.draft;
    if (!d) return;
    var sel = state.byId[state.selected];

    if (d.type === 'outline') {
      var pts = d.outline;
      if (pts.length >= 3) draftShape = L.polygon(pts, STYLE_HILITE);
      else if (pts.length === 2) draftShape = L.polyline(pts, { color: '#f59e0b', weight: 3 });
      if (draftShape) {
        draftShape.addTo(drawLayer);
        if (pts.length >= 3 && sel) draftShape.bindTooltip(esc(sel.name), { permanent: true, direction: 'center', className: 'mapadm-tip' });
      }
      pts.forEach(function (pt, i) {
        var m = L.marker(pt, { draggable: true, icon: vtxIcon(i + 1), keyboard: false, title: 'Drag to move. Right-click to remove.' });
        m.on('drag', function (e) {
          var ll = e.target.getLatLng();
          pts[i] = [r6(ll.lat), r6(ll.lng)];
          if (draftShape) draftShape.setLatLngs(pts);
        });
        m.on('dragend', function () { state.dirty = true; updatePlacementUI(); });
        m.on('contextmenu', function () {
          pts.splice(i, 1);
          state.dirty = true;
          drawDraft();
          updatePlacementUI();
        });
        m.addTo(drawLayer);
      });
    } else if (d.type === 'pin' && d.pin) {
      var pm = L.marker(d.pin, { draggable: true, icon: pinIcon(), keyboard: false, title: 'Drag to move' });
      pm.on('dragend', function (e) {
        var ll = e.target.getLatLng();
        d.pin = [r6(ll.lat), r6(ll.lng)];
        state.dirty = true;
        updatePlacementUI();
      });
      if (sel) pm.bindTooltip(esc(sel.name), { permanent: true, direction: 'top', offset: [0, -14], className: 'mapadm-tip' });
      pm.addTo(drawLayer);
    }
  }

  map.on('click', function (e) {
    var d = state.draft;
    if (!state.adding || !d) return;
    var pt = [r6(e.latlng.lat), r6(e.latlng.lng)];
    if (d.type === 'outline') {
      if (d.outline.length >= 60) { say('An outline can have at most 60 corners.', 'bad'); return; }
      d.outline.push(pt);
    } else {
      d.pin = pt;
    }
    state.dirty = true;
    drawDraft();
    updatePlacementUI();
  });

  /* ---------- list ---------- */

  function matches(l, q) {
    return (l.name + ' ' + (l.zone || '')).toLowerCase().indexOf(q) !== -1;
  }

  function renderList() {
    var q = state.q.trim().toLowerCase();
    var rows = [];
    var tops = state.locs.filter(isTop);
    tops.forEach(function (l) {
      var placed = isPlaced(l);
      if (state.filter === 'placed' && !placed) return;
      if (state.filter === 'unplaced' && placed) return;
      var kids = state.kids[l.id] || [];
      var hitKids = q ? kids.filter(function (k) { return matches(k, q); }) : [];
      if (q && !matches(l, q) && !hitKids.length) return;
      rows.push(
        '<li><button type="button" class="mapadm__row" data-id="' + l.id + '"' + (state.selected === l.id ? ' aria-current="true"' : '') + '>' +
        '<span class="mapadm__dot' + (placed ? ' is-placed' : '') + '" title="' + (placed ? 'Placed' : 'Not placed') + '"></span>' +
        '<span class="mapadm__name">' + esc(l.name) + '<span class="mapadm__sub">' + esc(l.zone || '') + (l.is_public ? '' : ' · hidden') + '</span></span>' +
        (kids.length ? '<span class="mapadm__badge">' + kids.length + ' rooms</span>' : '') +
        '</button></li>'
      );
      hitKids.forEach(function (k) {
        rows.push('<li><button type="button" class="mapadm__row mapadm__row--room" data-id="' + k.id + '">' +
          '<span class="mapadm__name">' + esc(k.name) + '</span></button></li>');
      });
    });
    listEl.innerHTML = rows.length ? rows.join('') : '<li class="mapadm__empty">Nothing matches.</li>';
  }

  function renderProgress() {
    var tops = state.locs.filter(isTop);
    var placed = tops.filter(isPlaced).length;
    progressEl.textContent = placed + ' of ' + tops.length + ' places on the map';
    barEl.style.width = (tops.length ? Math.round((placed / tops.length) * 100) : 0) + '%';
  }

  /* ---------- detail panel ---------- */

  function placementHtml(l) {
    if (l.parent_id) {
      var p = state.byId[l.parent_id];
      return '<p class="mapadm__note">This room shows at ' + esc(p ? p.name : 'its building') + '. Place the building to move it.</p>' +
        (p ? '<div class="mapadm__btns"><button type="button" class="btn btn--ghost btn--sm" data-act="goto" data-id="' + p.id + '">Go to ' + esc(p.name) + '</button></div>' : '');
    }
    var d = state.draft;
    var html = '';
    if (!d) {
      html += '<p class="mapadm__note">Not on the map yet. Zoom to the building first, then choose how to mark it.</p>';
    } else if (d.type === 'outline') {
      html += '<p class="mapadm__note">' + d.outline.length + ' corner' + (d.outline.length === 1 ? '' : 's') +
        (d.outline.length < 3 ? ' (need at least 3). ' : '. ') +
        (state.adding ? 'Click the map to add corners.' : 'Drag a corner to adjust, right-click one to remove it.') + '</p>';
    } else {
      html += '<p class="mapadm__note">' + (d.pin ? 'Drag the pin to adjust it.' : 'Click the map to drop the pin.') + '</p>';
    }
    html += '<div class="mapadm__btns">' +
      '<button type="button" class="btn btn--ghost btn--sm" data-act="trace">' + (d && d.type === 'outline' ? 'Start outline over' : 'Trace roof outline') + '</button>' +
      '<button type="button" class="btn btn--ghost btn--sm" data-act="pin">Drop a pin</button>';
    if (d && d.type === 'outline') {
      html += '<button type="button" class="btn btn--ghost btn--sm" data-act="add-toggle">' + (state.adding ? 'Stop adding' : 'Add corners') + '</button>' +
        '<button type="button" class="btn btn--ghost btn--sm" data-act="undo"' + (d.outline.length ? '' : ' disabled') + '>Undo last corner</button>';
    }
    html += '</div>';
    var valid = d && ((d.type === 'outline' && d.outline.length >= 3) || (d.type === 'pin' && d.pin));
    html += '<div class="mapadm__btns">' +
      '<button type="button" class="btn btn--primary btn--sm" data-act="save-place"' + (valid && state.dirty ? '' : ' disabled') + '>Save position</button>' +
      '<button type="button" class="btn btn--ghost btn--sm" data-act="cancel"' + (state.dirty ? '' : ' disabled') + '>Discard changes</button>' +
      (isPlaced(l) ? '<button type="button" class="btn btn--ghost btn--sm" data-act="clear-place">Remove from map</button>' : '') +
      '</div>';
    return html;
  }

  function updatePlacementUI() {
    var l = state.byId[state.selected];
    var box = detailView.querySelector('[data-placement]');
    if (l && box) box.innerHTML = placementHtml(l);
  }

  function renderDetail() {
    var l = state.byId[state.selected];
    if (!l) {
      detailView.hidden = true;
      detailView.innerHTML = '';
      listView.hidden = false;
      return;
    }
    listView.hidden = true;
    detailView.hidden = false;
    var kids = state.kids[l.id] || [];
    var parents = state.locs.filter(function (x) { return isTop(x) && x.id !== l.id; });
    var parentOpts = '<option value="">Stand-alone (its own spot on the map)</option>' + parents.map(function (x) {
      return '<option value="' + x.id + '"' + (l.parent_id === x.id ? ' selected' : '') + '>' + esc(x.name) + '</option>';
    }).join('');
    var roomsHtml = kids.length
      ? '<section><h3>Rooms in this place (' + kids.length + ')</h3><ul class="mapadm__rooms">' + kids.map(function (k) {
        return '<li><button type="button" class="mapadm__row mapadm__row--room" data-act="goto" data-id="' + k.id + '"><span class="mapadm__name">' + esc(k.name) + '</span></button></li>';
      }).join('') + '</ul></section>'
      : '';

    detailView.innerHTML =
      '<div class="mapadm__detail">' +
      '<button type="button" class="btn btn--ghost btn--sm" data-act="back">&larr; All places</button>' +
      '<h2>' + esc(l.name) + '</h2>' +
      '<section><h3>Map position</h3><div data-placement>' + placementHtml(l) + '</div></section>' +
      '<section><h3>Details</h3>' +
      '<label>Name<input class="input" data-f="name" maxlength="120" value="' + esc(l.name) + '"></label>' +
      '<label>Zone<input class="input" data-f="zone" maxlength="60" value="' + esc(l.zone || '') + '"></label>' +
      '<label class="is-check"><input type="checkbox" data-f="public"' + (l.is_public ? ' checked' : '') + '> Visible on public report forms</label>' +
      '<div class="mapadm__btns"><button type="button" class="btn btn--primary btn--sm" data-act="save-details">Save details</button></div>' +
      '</section>' +
      '<section><h3>Inside a building</h3>' +
      (kids.length
        ? '<p class="mapadm__note">This place has rooms under it, so it cannot go inside another one.</p>'
        : '<label>Belongs to<select class="input" data-f="parent">' + parentOpts + '</select></label>' +
          '<div class="mapadm__btns"><button type="button" class="btn btn--ghost btn--sm" data-act="save-parent">Save grouping</button></div>') +
      '</section>' +
      roomsHtml +
      '</div>';
  }

  /* ---------- selection ---------- */

  function renderAll() {
    renderProgress();
    renderList();
    renderDetail();
    renderOverview();
    drawDraft();
  }

  function select(id, force, noFocus) {
    if (!force && state.dirty && !window.confirm('You have unsaved map changes. Discard them?')) return;
    var l = state.byId[id];
    state.selected = l ? l.id : null;
    state.dirty = false;
    state.adding = false;
    state.draft = null;
    if (l && !l.parent_id) {
      if (l.outline) state.draft = { type: 'outline', outline: l.outline.map(function (p) { return [p[0], p[1]]; }) };
      else if (isPlaced(l)) state.draft = { type: 'pin', pin: [l.lat, l.lng] };
    }
    renderAll();
    if (l && !noFocus) focusOn(l);
    say('');
  }

  function reload(selectId) {
    return load().then(function () {
      state.dirty = false;
      if (selectId) select(selectId, true, true);
      else renderAll();
    });
  }

  /* ---------- actions ---------- */

  function fieldVal(name) { var e = detailView.querySelector('[data-f="' + name + '"]'); return e; }

  detailView.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-act]');
    if (!btn || btn.disabled) return;
    var act = btn.getAttribute('data-act');
    var l = state.byId[state.selected];
    if (!l && act !== 'back') return;

    if (act === 'back') {
      if (state.dirty && !window.confirm('You have unsaved map changes. Discard them?')) return;
      state.selected = null; state.draft = null; state.dirty = false; state.adding = false;
      renderAll();
    } else if (act === 'goto') {
      select(Number(btn.getAttribute('data-id')));
    } else if (act === 'trace') {
      if (state.draft && state.draft.type === 'outline' && state.draft.outline.length &&
          !window.confirm('Start the outline over? The current corners will be removed until you save.')) return;
      state.draft = { type: 'outline', outline: [] };
      state.adding = true; state.dirty = true;
      renderOverview(); drawDraft(); updatePlacementUI();
      say('Click each corner of the roof, in order.');
    } else if (act === 'pin') {
      state.draft = { type: 'pin', pin: state.draft && state.draft.type === 'pin' ? state.draft.pin : null };
      state.adding = true; state.dirty = true;
      renderOverview(); drawDraft(); updatePlacementUI();
      say('Click the map to drop the pin.');
    } else if (act === 'add-toggle') {
      state.adding = !state.adding;
      renderOverview(); drawDraft(); updatePlacementUI();
    } else if (act === 'undo') {
      if (state.draft && state.draft.outline) { state.draft.outline.pop(); state.dirty = true; drawDraft(); updatePlacementUI(); }
    } else if (act === 'cancel') {
      select(l.id, true, true);
    } else if (act === 'save-place') {
      var d = state.draft;
      var body = { id: l.id };
      if (d && d.type === 'outline') body.outline = d.outline;
      else if (d && d.type === 'pin' && d.pin) { body.lat = d.pin[0]; body.lng = d.pin[1]; }
      else return;
      btn.disabled = true;
      post('placement', body).then(function () { return reload(l.id); })
        .then(function () { say('Position saved.', 'ok'); })
        .catch(function (err) { say(err.message, 'bad'); updatePlacementUI(); });
    } else if (act === 'clear-place') {
      if (!window.confirm('Remove "' + l.name + '" from the map? Its rooms and reports are not affected.')) return;
      post('clear', { id: l.id }).then(function () { return reload(l.id); })
        .then(function () { say('Removed from the map.', 'ok'); })
        .catch(function (err) { say(err.message, 'bad'); });
    } else if (act === 'save-details') {
      var name = fieldVal('name').value;
      var zone = fieldVal('zone').value;
      var pub = fieldVal('public').checked;
      post('update', { id: l.id, name: name, zone: zone, is_public: pub })
        .then(function () { return reload(l.id); })
        .then(function () { say('Details saved.', 'ok'); })
        .catch(function (err) { say(err.message, 'bad'); });
    } else if (act === 'save-parent') {
      var sel = fieldVal('parent');
      var pid = sel && sel.value ? Number(sel.value) : null;
      post('parent', { id: l.id, parent_id: pid })
        .then(function () { return reload(l.id); })
        .then(function () { say('Grouping saved.', 'ok'); })
        .catch(function (err) { say(err.message, 'bad'); });
    }
  });

  listEl.addEventListener('click', function (e) {
    var row = e.target.closest('[data-id]');
    if (row) select(Number(row.getAttribute('data-id')));
  });

  searchEl.addEventListener('input', function () { state.q = searchEl.value; renderList(); });

  root.querySelectorAll('[data-filter]').forEach(function (b) {
    b.addEventListener('click', function () {
      state.filter = b.getAttribute('data-filter');
      root.querySelectorAll('[data-filter]').forEach(function (x) {
        x.setAttribute('aria-pressed', x === b ? 'true' : 'false');
      });
      renderList();
    });
  });

  root.querySelector('[data-fit]').addEventListener('click', function () {
    if (!fitAllPlaced()) say('Nothing is placed yet.');
  });

  window.addEventListener('beforeunload', function (e) {
    if (!state.dirty) return;
    e.preventDefault();
    e.returnValue = '';
  });

  /* ---------- start ---------- */

  load().then(function () {
    var sv = savedView();
    map.setView([state.start.lat, state.start.lng], state.start.zoom);
    renderAll();
    if (!fitAllPlaced() && sv) map.setView([sv.lat, sv.lng], sv.zoom);
    var anyPlaced = state.locs.some(function (l) { return isTop(l) && isPlaced(l); });
    say(anyPlaced
      ? 'Pick a place from the list to edit it, or click a shape on the map.'
      : 'Pan and zoom to the CSPC campus first, then pick a place from the list and trace its roof.');

    // Arriving from Manage locations with ?select=<id>: open that place straight away.
    var wanted = Number(new URLSearchParams(window.location.search).get('select'));
    if (wanted && state.byId[wanted]) {
      select(wanted, true);
      if (!isPlaced(state.byId[wanted])) say('Pan and zoom to where this place is, then trace its roof or drop a pin.');
    }
  }).catch(function (err) {
    map.setView([state.start.lat, state.start.lng], state.start.zoom);
    say(err.message, 'bad');
  });
})();
