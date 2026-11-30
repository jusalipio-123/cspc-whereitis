/* CSPC WhereITis — public/js/nexus-map.js
   Read-only campus map on the Nexus page, with a radar sweep that scans every pinned place.
   Pins and roof outlines are placed by admins in /admin/map; this file only displays them.
   Colours: red = a lost item is open, orange = found items only, blue = nothing open.
   All text is inserted with textContent. */
(function () {
  'use strict';

  var root = document.querySelector('[data-nxmap]');
  var mapEl = document.getElementById('nxmap');
  var statusEl = document.querySelector('[data-nxmap-status]');
  var toggleEl = document.querySelector('[data-nxmap-sweep]');
  if (!root || !mapEl) return;

  // Esri has no satellite photos past this zoom in many areas and serves a grey
  // "Map data not yet available" tile instead. If you still see grey tiles, lower it to 17.
  var SAT_NATIVE_ZOOM = 18;
  var SWEEP_MS = 9000;          // one full turn of the radar
  var LEAD_DEG = 8;             // places react a moment before the beam's edge arrives, so it feels instant

  function say(msg) { if (statusEl) statusEl.textContent = msg || ''; }

  function init() {
    if (!window.L) { say('The map could not load. Check your connection and refresh.'); return; }
    var L = window.L;

    // On a touch screen one finger must scroll the PAGE (a one-finger drag used to get trapped inside the map).
    // Pinching with two fingers still zooms and pans the map.
    var touchOnly = !!(window.matchMedia && window.matchMedia('(hover: none) and (pointer: coarse)').matches);
    var map = L.map(mapEl, { maxZoom: 21, scrollWheelZoom: false, dragging: !touchOnly });
    var satellite = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
      maxZoom: 21, maxNativeZoom: SAT_NATIVE_ZOOM, attribution: 'Imagery &copy; Esri, Maxar, Earthstar Geographics'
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
    var targets = [];             // every pinned place the radar can ping

    /* ---------- colours: lost = red, found = orange, nothing = blue ---------- */

    function tone(p) {
      if (p.lost > 0) return { key: 'lost', color: '#f01414' };
      if (p.found > 0) return { key: 'found', color: '#ff8a00' };
      return { key: 'none', color: '#1d4ed8' };
    }

    /* ---------- radar overlay (rings + rotating sweep) ---------- */
    // It lives in its own pane above the map photos but below the coloured shapes, so the beam
    // never tints a place's red / orange / blue.

    var pane = map.createPane('nxsweep');
    pane.style.zIndex = 300;
    pane.style.pointerEvents = 'none';

    var radarEl = document.createElement('div');
    radarEl.className = 'nxmap-radar';
    radarEl.setAttribute('aria-hidden', 'true');
    var ringsEl = document.createElement('span');
    ringsEl.className = 'nxmap-rings';
    var sweepEl = document.createElement('span');
    sweepEl.className = 'nxmap-sweep';
    radarEl.appendChild(ringsEl);
    radarEl.appendChild(sweepEl);
    pane.appendChild(radarEl);

    // Keep the overlay pinned to the screen while the map pane slides under it.
    function placeRadar() {
      var s = map.getSize();
      var pos = L.DomUtil.getPosition(map.getPane('mapPane')) || L.point(0, 0);
      radarEl.style.width = s.x + 'px';
      radarEl.style.height = s.y + 'px';
      radarEl.style.transform = 'translate3d(' + (-pos.x) + 'px,' + (-pos.y) + 'px,0)';
      var d = Math.ceil(Math.sqrt(s.x * s.x + s.y * s.y));
      sweepEl.style.width = d + 'px';
      sweepEl.style.height = d + 'px';
      sweepEl.style.marginLeft = (-d / 2) + 'px';
      sweepEl.style.marginTop = (-d / 2) + 'px';
    }
    map.on('move moveend zoom zoomend resize viewreset', placeRadar);
    placeRadar();

    var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var scanning = !reduceMotion;
    var visible = true;
    var clock = 0;                // time the radar has actually been scanning on screen
    var lastFrame = null;
    var booted = false;
    var lastAngle = null;

    function syncToggle() {
      radarEl.style.display = scanning ? '' : 'none';
      if (toggleEl) {
        toggleEl.setAttribute('aria-pressed', scanning ? 'true' : 'false');
        toggleEl.textContent = 'Radar sweep: ' + (scanning ? 'on' : 'off');
      }
    }
    if (toggleEl) {
      toggleEl.addEventListener('click', function () {
        scanning = !scanning;
        lastAngle = null;
        syncToggle();
      });
    }
    syncToggle();

    if ('IntersectionObserver' in window) {
      new window.IntersectionObserver(function (entries) {
        visible = entries[0].isIntersecting;
        lastAngle = null;
      }).observe(mapEl);
    }

    function restart(node, cls) {
      if (!node) return;
      node.classList.remove(cls);
      void node.getBoundingClientRect();   // restart the animation
      node.classList.add(cls);
    }

    function ping(t) {
      var m = t.marker && t.marker.getElement && t.marker.getElement();
      restart(m && m.firstChild, 'is-on');                                            // glowing ring
      restart(t.shape && t.shape.getElement && t.shape.getElement(), 'nxmap-hit');    // the shape flashes
    }

    // The first time the map is on screen every place reacts at once, so the colours announce themselves.
    function bootPing() {
      if (booted || !visible || !targets.length) return;
      booted = true;
      targets.forEach(ping);
    }

    function frame(now) {
      window.requestAnimationFrame(frame);
      bootPing();
      if (!scanning || !visible || !targets.length) { lastFrame = null; return; }
      var dt = lastFrame === null ? 0 : Math.min(now - lastFrame, 100);
      lastFrame = now;
      clock += dt;

      placeRadar();
      var size = map.getSize();
      var cx = size.x / 2;
      var cy = size.y / 2;
      var angle = (clock % SWEEP_MS) / SWEEP_MS * 360;   // clockwise from the top
      sweepEl.style.transform = 'rotate(' + angle.toFixed(2) + 'deg)';

      if (lastAngle !== null) {
        for (var i = 0; i < targets.length; i++) {
          var t = targets[i];
          var pt = map.latLngToContainerPoint([t.lat, t.lng]);
          if (pt.x < 0 || pt.y < 0 || pt.x > size.x || pt.y > size.y) continue;
          var bearing = Math.atan2(pt.x - cx, -(pt.y - cy)) * 180 / Math.PI;
          if (bearing < 0) bearing += 360;
          var from = (lastAngle + LEAD_DEG) % 360;
          var to = (angle + LEAD_DEG) % 360;
          var crossed = from <= to
            ? (bearing > from && bearing <= to)
            : (bearing > from || bearing <= to);
          if (crossed) ping(t);
        }
      }
      lastAngle = angle;
    }
    window.requestAnimationFrame(frame);

    /* ---------- popups and drawing ---------- */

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
          li.appendChild(link('/reports?location=' + encodeURIComponent(r.id) + '&status=open', r.name));
          li.appendChild(el('span', String(r.lost + r.found)));
          ul.appendChild(li);
        });
        box.appendChild(ul);
        if (busyRooms.length > 8) box.appendChild(el('p', '+' + (busyRooms.length - 8) + ' more', 'nxmap-pop__quiet'));
      } else if (p.rooms.length) {
        box.appendChild(el('p', p.rooms.length + ' room' + (p.rooms.length === 1 ? '' : 's') + ' inside.', 'nxmap-pop__quiet'));
      }
      box.appendChild(link('/reports?location=' + encodeURIComponent(p.id) + '&status=open', 'See reports here'));
      return box;
    }

    var pendingFit = null;        // bounds to fit once the map box has a real size
    var drawnSig = null;          // what is currently drawn, so an unchanged refresh does not redraw

    function sigOf(places) {
      return places.map(function (p) { return [p.id, p.lost, p.found, p.placed ? 1 : 0, p.lat, p.lng].join(':'); }).join('|');
    }

    function draw(places) {
      var bounds = [];
      var placed = 0;
      var missing = 0;

      places.forEach(function (p) {
        if (!p.placed) { missing += 1; return; }
        placed += 1;
        if (p.outline && p.outline.length >= 3) p.outline.forEach(function (pt) { bounds.push(pt); });
        else bounds.push([p.lat, p.lng]);
      });

      if (!placed) {
        layer.clearLayers();
        targets = [];
        mapEl.hidden = true;
        say('The campus map is being set up. Check back soon.');
        return false;
      }
      mapEl.hidden = false;

      // Give the map its view BEFORE any shape is made. Leaflet holds back every shape added to a map that has
      // no view yet, so drawing first meant the colours, glow rings and flashes did not exist until a later
      // redraw. With the view set first, every place is on the map the moment it is created.
      if (!fitted && bounds.length) {
        map.invalidateSize();
        var box = L.latLngBounds(bounds);
        var size = map.getSize();
        if (size.x > 0 && size.y > 0) {
          map.fitBounds(box, { padding: [30, 30], maxZoom: SAT_NATIVE_ZOOM, animate: false });
        } else {
          map.setView(box.getCenter(), SAT_NATIVE_ZOOM - 1, { animate: false });   // still show everything now,
          pendingFit = box;                                                         // and fit properly once sized
        }
        fitted = true;
      }

      layer.clearLayers();
      targets = [];

      places.forEach(function (p) {
        if (!p.placed) return;
        var total = p.lost + p.found;
        var t = tone(p);
        var center = [p.lat, p.lng];
        var isPoly = !!(p.outline && p.outline.length >= 3);
        var shape = isPoly
          ? L.polygon(p.outline, { color: t.color, weight: 2, opacity: 0.85, fillColor: t.color, fillOpacity: 0.4 })
          : L.circleMarker(center, { radius: 11, weight: 2, color: '#fff', fillColor: t.color, fillOpacity: 0.8 });

        shape.bindTooltip(p.name, { sticky: true, className: 'nxmap-tip' });
        shape.bindPopup(function () { return popupFor(p); });

        // Tag the drawn shape for the flash animation whenever it is (re)added to the map.
        function decorate() {
          var shapeEl = shape.getElement && shape.getElement();
          if (!shapeEl) return;
          shapeEl.style.setProperty('--hit', t.color);
          shapeEl.classList.add(isPoly ? 'nxmap-poly' : 'nxmap-pin');
        }
        shape.on('add', decorate);
        shape.addTo(layer);
        decorate();

        // The ring the radar sets off when its beam passes this place.
        var pingMarker = L.marker(center, {
          interactive: false,
          keyboard: false,
          icon: L.divIcon({ className: '', html: '<span class="nxmap-ping nxmap-ping--' + t.key + '"></span>', iconSize: [72, 72], iconAnchor: [36, 36] })
        }).addTo(layer);
        targets.push({ lat: p.lat, lng: p.lng, shape: shape, marker: pingMarker });

        if (total > 0) {
          L.marker(center, {
            interactive: false,
            keyboard: false,
            icon: L.divIcon({ className: '', html: '<span class="nxmap-badge">' + total + '</span>', iconSize: [22, 22], iconAnchor: [11, 11] })
          }).addTo(layer);
        }
      });

      say(missing ? missing + ' place' + (missing === 1 ? ' is' : 's are') + ' not on the map yet.' : '');
      placeRadar();
      bootPing();                 // colours light up immediately, without waiting for the next animation frame
      return true;
    }

    function render(places) {
      var sig = sigOf(places);
      if (sig === drawnSig) return;           // nothing changed: leave the map (and its animation) alone
      if (draw(places)) { drawnSig = sig; map.invalidateSize(); placeRadar(); }
      else drawnSig = null;
    }

    function load() {
      return fetch('/api/nexus/map', { credentials: 'same-origin', headers: { 'Accept': 'application/json' } })
        .then(function (res) {
          if (!res.ok) throw new Error('Could not load the map (' + res.status + ').');
          return res.json();
        })
        .then(function (data) { render(data.places || []); })
        .catch(function (err) { say(err.message); });
    }

    // The page already carries the map data, so draw straight away. Nothing here waits for
    // images, fonts or satellite tiles, which can take minutes on a slow connection.
    var inline = null;
    try {
      var dataNode = document.getElementById('nxmap-data');
      inline = dataNode ? JSON.parse(dataNode.textContent) : null;
    } catch (e) { inline = null; }
    if (inline && inline.length !== undefined) render(inline);
    else load();

    if ('ResizeObserver' in window) {
      new window.ResizeObserver(function () {
        map.invalidateSize();
        if (pendingFit && map.getSize().x > 0 && map.getSize().y > 0) {
          map.fitBounds(pendingFit, { padding: [30, 30], maxZoom: SAT_NATIVE_ZOOM, animate: false });
          pendingFit = null;
        }
        placeRadar();
      }).observe(mapEl);
    }
    // Keep the open counts fresh without moving the map.
    window.setInterval(function () { if (!document.hidden) load(); }, 60000);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
