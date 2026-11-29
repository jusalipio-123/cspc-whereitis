/* CSPC WhereITis — public/js/nexus-map.js
   Read-only campus map on the Nexus page. Pins and roof outlines are placed by admins in
   /admin/map; this file only displays them. All text is inserted with textContent. */
(function () {
  'use strict';

  var root = document.querySelector('[data-nxmap]');
  var mapEl = document.getElementById('nxmap');
  var statusEl = document.querySelector('[data-nxmap-status]');
  if (!root || !mapEl) return;

  function say(msg) { if (statusEl) statusEl.textContent = msg || ''; }

  function init() {
    if (!window.L) { say('The map could not load. Check your connection and refresh.'); return; }
    var L = window.L;

    var map = L.map(mapEl, { maxZoom: 21, scrollWheelZoom: false });
    var satellite = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
      maxZoom: 21, maxNativeZoom: 19, attribution: 'Imagery &copy; Esri, Maxar, Earthstar Geographics'
    });
    var street = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 21, maxNativeZoom: 19, attribution: '&copy; OpenStreetMap contributors'
    });
    satellite.addTo(map);
    L.control.layers({ 'Satellite': satellite, 'Street': street }, null, { position: 'topright' }).addTo(map);
    L.control.scale({ imperial: false }).addTo(map);

    // Scroll wheel zooms only after the map is clicked, so the page can still scroll past it.
    map.on('focus', function () { map.scrollWheelZoom.enable(); });
    map.on('blur', function () { map.scrollWheelZoom.disable(); });

    var layer = L.layerGroup().addTo(map);
    var fitted = false;

    function tone(total) {
      if (total >= 4) return { color: '#dc2626', fill: '#dc2626' };
      if (total >= 1) return { color: '#f59e0b', fill: '#f59e0b' };
      return { color: '#2563eb', fill: '#2563eb' };
    }

    function el(tag, text, cls) {
      var n = document.createElement(tag);
      if (text !== undefined && text !== null) n.textContent = text;
      if (cls) n.className = cls;
      return n;
    }

    function link(href, text) {
      var a = document.createElement('a');
      a.href = href;
      a.textContent = text;
      return a;
    }

    function popupFor(p) {
      var box = el('div', null, 'nxmap-pop');
      box.appendChild(el('h3', p.name));
      var total = p.lost + p.found;
      box.appendChild(el('p', total
        ? p.lost + ' lost \u00b7 ' + p.found + ' found still open'
        : 'Nothing open here right now.', total ? '' : 'nxmap-pop__quiet'));

      var busyRooms = p.rooms.filter(function (r) { return r.lost + r.found > 0; });
      if (busyRooms.length) {
        var ul = el('ul');
        busyRooms.slice(0, 8).forEach(function (r) {
          var li = el('li');
          li.appendChild(link('/reports?location_id=' + encodeURIComponent(r.id), r.name));
          li.appendChild(el('span', String(r.lost + r.found)));
          ul.appendChild(li);
        });
        box.appendChild(ul);
        if (busyRooms.length > 8) box.appendChild(el('p', '+' + (busyRooms.length - 8) + ' more', 'nxmap-pop__quiet'));
      } else if (p.rooms.length) {
        box.appendChild(el('p', p.rooms.length + ' room' + (p.rooms.length === 1 ? '' : 's') + ' inside.', 'nxmap-pop__quiet'));
      }
      box.appendChild(link('/reports?location_id=' + encodeURIComponent(p.id), 'See reports here'));
      return box;
    }

    function draw(places) {
      layer.clearLayers();
      var bounds = [];
      var placed = 0;
      var missing = 0;

      places.forEach(function (p) {
        if (!p.placed) { missing += 1; return; }
        placed += 1;
        var total = p.lost + p.found;
        var t = tone(total);
        var center = [p.lat, p.lng];
        var shape;

        if (p.outline && p.outline.length >= 3) {
          shape = L.polygon(p.outline, { color: t.color, weight: 2, fillColor: t.fill, fillOpacity: 0.32 });
          p.outline.forEach(function (pt) { bounds.push(pt); });
        } else {
          shape = L.circleMarker(center, { radius: 10, weight: 3, color: '#fff', fillColor: t.fill, fillOpacity: 1 });
          bounds.push(center);
        }
        shape.bindTooltip(p.name, { sticky: true, className: 'nxmap-tip' });
        shape.bindPopup(function () { return popupFor(p); });
        shape.addTo(layer);

        if (total > 0) {
          L.marker(center, {
            interactive: false,
            keyboard: false,
            icon: L.divIcon({ className: '', html: '<span class="nxmap-badge">' + total + '</span>', iconSize: [22, 22], iconAnchor: [11, 11] })
          }).addTo(layer);
        }
      });

      if (!placed) {
        mapEl.hidden = true;
        say('The campus map is being set up. Check back soon.');
        return false;
      }
      mapEl.hidden = false;
      if (!fitted && bounds.length) {
        map.fitBounds(L.latLngBounds(bounds), { padding: [30, 30], maxZoom: 19 });
        fitted = true;
      }
      say(missing ? missing + ' place' + (missing === 1 ? ' is' : 's are') + ' not on the map yet.' : '');
      return true;
    }

    function load() {
      return fetch('/api/nexus/map', { credentials: 'same-origin', headers: { 'Accept': 'application/json' } })
        .then(function (res) {
          if (!res.ok) throw new Error('Could not load the map (' + res.status + ').');
          return res.json();
        })
        .then(function (data) {
          var ok = draw(data.places || []);
          if (ok) map.invalidateSize();
        })
        .catch(function (err) { say(err.message); });
    }

    load();
    // Keep the open counts fresh without moving the map.
    window.setInterval(function () { if (!document.hidden) load(); }, 60000);
  }

  if (document.readyState === 'complete') init();
  else window.addEventListener('load', init);
})();
