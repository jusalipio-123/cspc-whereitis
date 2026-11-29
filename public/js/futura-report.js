(function () {
  'use strict';

  var form = document.querySelector('[data-report-form]');
  if (!form) return;

  var titleInput = document.getElementById('title');
  var categorySelect = document.getElementById('category_id');
  var locationSelect = document.getElementById('location_id');
  var descInput = document.getElementById('description');
  var dateInput = document.getElementById('occurred_on');
  var kindLost = document.getElementById('kind-lost');
  var kindFound = document.getElementById('kind-found');
  var statusEl = document.getElementById('futura-hud-status');
  var locationChipsEl = document.getElementById('futura-location-chips');

  function setStatus(msg) {
    if (statusEl) statusEl.textContent = msg;
  }

  function matchSelectByKeywords(selectEl, keywords) {
    if (!selectEl) return false;
    var opts = Array.prototype.slice.call(selectEl.options);
    for (var i = 0; i < keywords.length; i++) {
      var kw = keywords[i].toLowerCase();
      for (var j = 0; j < opts.length; j++) {
        if (!opts[j].value) continue;
        if (opts[j].text.toLowerCase().indexOf(kw) !== -1) {
          selectEl.value = opts[j].value;
          selectEl.dispatchEvent(new Event('change', { bubbles: true }));
          return true;
        }
      }
    }
    return false;
  }

  // 1. Populate Quick-Location Chips from #location_id
  if (locationSelect && locationChipsEl) {
    var locOpts = Array.prototype.slice.call(locationSelect.options)
      .filter(function (o) { return o.value && o.text.toLowerCase().indexOf('other') === -1; })
      .slice(0, 7);

    locOpts.forEach(function (opt) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'futura-chip';
      btn.textContent = opt.text;
      btn.addEventListener('click', function () {
        locationSelect.value = opt.value;
        locationSelect.dispatchEvent(new Event('change', { bubbles: true }));
        Array.prototype.forEach.call(locationChipsEl.children, function (c) {
          c.classList.remove('is-active');
        });
        btn.classList.add('is-active');
        setStatus('Location set to "' + opt.text + '".');
      });
      locationChipsEl.appendChild(btn);
    });
  }

  // 2. Quick-Item Presets
  var presetBtns = document.querySelectorAll('[data-futura-preset]');
  Array.prototype.forEach.call(presetBtns, function (btn) {
    btn.addEventListener('click', function () {
      var presetTitle = btn.getAttribute('data-title') || '';
      var presetCats = (btn.getAttribute('data-cats') || '').split(',');

      if (titleInput && !titleInput.value.trim()) {
        titleInput.value = presetTitle;
        titleInput.dispatchEvent(new Event('input', { bubbles: true }));
      }
      if (descInput && !descInput.value.trim()) {
        descInput.value = presetTitle + ' — add color, brand, or distinguishing marks.';
        descInput.dispatchEvent(new Event('input', { bubbles: true }));
      }
      matchSelectByKeywords(categorySelect, presetCats);

      if (dateInput && !dateInput.value) {
        dateInput.value = new Date().toISOString().slice(0, 10);
      }

      Array.prototype.forEach.call(presetBtns, function (b) { b.classList.remove('is-active'); });
      btn.classList.add('is-active');
      setStatus('Preset applied: ' + presetTitle + '. Add color/brand details below.');
      if (titleInput) titleInput.focus();
    });
  });

  // 4. Offline-Safe Auto-Draft
  var DRAFT_KEY = 'cspc_whereitis_report_draft_v1';
  try {
    var saved = localStorage.getItem(DRAFT_KEY);
    if (saved && titleInput && !titleInput.value) {
      var data = JSON.parse(saved);
      if (data.title) titleInput.value = data.title;
      if (data.description && descInput && !descInput.value) descInput.value = data.description;
      if (data.category_id && categorySelect && !categorySelect.value) categorySelect.value = data.category_id;
      if (data.location_id && locationSelect && !locationSelect.value) locationSelect.value = data.location_id;
    }

    form.addEventListener('input', function () {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({
        title: titleInput ? titleInput.value : '',
        description: descInput ? descInput.value : '',
        category_id: categorySelect ? categorySelect.value : '',
        location_id: locationSelect ? locationSelect.value : ''
      }));
    });

    form.addEventListener('submit', function () {
      localStorage.removeItem(DRAFT_KEY);
    });
  } catch (e) {
    // Ignore storage errors in private browsing
  }
  // 5. Snap / Upload Photo in HUD (syncs to form's file input)
  var quickPhotoInput = document.getElementById('futura-quick-photo');
  var photoPreviewEl = document.getElementById('futura-photo-preview');
  var formFileInput = form.querySelector('input[type="file"]');

  if (quickPhotoInput && photoPreviewEl) {
    quickPhotoInput.addEventListener('change', function () {
      var file = quickPhotoInput.files && quickPhotoInput.files[0];
      if (!file) return;

      if (formFileInput && formFileInput !== quickPhotoInput) {
        try {
          var dt = new DataTransfer();
          dt.items.add(file);
          formFileInput.files = dt.files;
          formFileInput.dispatchEvent(new Event('change', { bubbles: true }));
        } catch (e) {
          // Fallback if DataTransfer is not supported
        }
      }

      var reader = new FileReader();
      reader.onload = function (ev) {
        photoPreviewEl.innerHTML = '<img src="' + ev.target.result + '" alt="Selected item preview"><span><strong>Photo attached:</strong> ' + file.name + '</span>';
        photoPreviewEl.hidden = false;

        // 5. AI Photo Auto-Tagging: detect dominant color via canvas
        var img = new Image();
        img.onload = function () {
          try {
            var canvas = document.createElement('canvas');
            canvas.width = 24;
            canvas.height = 24;
            var ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0, 24, 24);
            var data = ctx.getImageData(0, 0, 24, 24).data;
            var r = 0, g = 0, b = 0, count = 0;
            for (var i = 0; i < data.length; i += 4) {
              r += data[i]; g += data[i + 1]; b += data[i + 2]; count++;
            }
            r = Math.round(r / count); g = Math.round(g / count); b = Math.round(b / count);
            var colorName = 'Multi-colored';
            if (r < 60 && g < 60 && b < 60) colorName = 'Black';
            else if (r > 200 && g > 200 && b > 200) colorName = 'White';
            else if (r > g + 40 && r > b + 40) colorName = 'Red';
            else if (g > r + 30 && g > b + 30) colorName = 'Green';
            else if (b > r + 30 && b > g + 30) colorName = 'Blue';
            else if (r > 180 && g > 150 && b < 100) colorName = 'Yellow/Gold';
            else if (Math.abs(r - g) < 20 && Math.abs(g - b) < 20) colorName = 'Gray/Silver';

            if (descInput && descInput.value.toLowerCase().indexOf(colorName.toLowerCase()) === -1) {
              descInput.value = 'Color: ' + colorName + (descInput.value ? '\n' + descInput.value : '');
              descInput.dispatchEvent(new Event('input', { bubbles: true }));
            }
            setStatus('Photo attached! Detected dominant color: ' + colorName + '.');
          } catch (err) {
            setStatus('Photo attached! Tap a Quick Preset or Location chip to finish.');
          }
        };
        img.src = ev.target.result;
      };
      reader.readAsDataURL(file);

      if (dateInput && !dateInput.value) {
        dateInput.value = new Date().toISOString().slice(0, 10);
      }
    });
  }

  // 6. Live Possible Matches Preview
  var matchesBox = document.getElementById('futura-live-matches');
  var matchesList = document.getElementById('futura-live-matches-list');
  var matchTimer = null;

  function fetchLiveMatches(query) {
    if (!matchesBox || !matchesList || !query || query.length < 3) {
      if (matchesBox) matchesBox.hidden = true;
      return;
    }
    fetch('/reports?q=' + encodeURIComponent(query))
      .then(function (res) { return res.text(); })
      .then(function (html) {
        var doc = new DOMParser().parseFromString(html, 'text/html');
        var cards = doc.querySelectorAll('.report-card, article.card');
        matchesList.innerHTML = '';
        var shown = 0;
        Array.prototype.forEach.call(cards, function (card) {
          if (shown >= 3) return;
          var link = card.querySelector('a[href*="/reports/"]');
          if (!link) return;
          var a = document.createElement('a');
          a.className = 'futura-match-card';
          a.href = link.getAttribute('href');
          a.target = '_blank';
          a.innerHTML = '<strong>' + link.textContent.trim() + '</strong><span>Tap to view existing report →</span>';
          matchesList.appendChild(a);
          shown++;
        });
        matchesBox.hidden = shown === 0;
      })
      .catch(function () {
        matchesBox.hidden = true;
      });
  }

  if (titleInput) {
    titleInput.addEventListener('input', function () {
      clearTimeout(matchTimer);
      matchTimer = setTimeout(function () {
        fetchLiveMatches(titleInput.value.trim());
      }, 450);
    });
  }

  // 7. QR Smart Tag Pre-fill (?tag=...&item=...)
  var params = new URLSearchParams(window.location.search);
  var tagParam = params.get('tag');
  var itemParam = params.get('item');
  if (tagParam && titleInput && !titleInput.value) {
    titleInput.value = itemParam || ('Tagged Item #' + tagParam);
    if (kindFound) kindFound.checked = true;
    if (dateInput && !dateInput.value) dateInput.value = new Date().toISOString().slice(0, 10);
    setStatus('Smart Tag #' + tagParam + ' scanned! Select the location and submit.');
  }
})();
