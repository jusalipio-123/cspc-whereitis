// public/js/app.js
// Progressive enhancement ONLY. This file adds convenience behaviours on top of
// a fully-working server-rendered app. If JavaScript is off, every feature
// still works because the server is the source of truth. Permitted and nothing
// more:
//   1. Confirm before submitting a destructive form
//   2. Auto-dismiss the flash banner
//   3. Remember the sign-in email address (localStorage ONLY, never the password)
//   4. Character counter under textareas
//   5. Show/hide the holding_location field based on kind (Lost vs Found)
//   6. Dark / light mode toggle (stores 'light' or 'dark' in localStorage; nothing else)
//   7. Cosmetic polish only (see "Visual polish" at the bottom): header shadow on scroll,
//      scroll-reveal of cards, count-up of the stat numbers. No data, no requests.
//   8. Press "/" to jump to the home-page search box
// NO fetch, NO rendering, NO state management, NO framework.

document.addEventListener('DOMContentLoaded', function () {

  // -------------------------------------------------------------------
  // 1. Destructive form confirm
  // -------------------------------------------------------------------
  document.querySelectorAll('form[data-confirm]').forEach(function (form) {
    form.addEventListener('submit', function (e) {
      if (!confirm(form.dataset.confirm)) {
        e.preventDefault();
      }
    });
  });

  // -------------------------------------------------------------------
  // 2. Auto-dismiss flash
  // -------------------------------------------------------------------
  function dismissFlash(flashEl) {
    flashEl.classList.add('flash--leaving');
    setTimeout(function () {
      if (flashEl.parentNode) {
        flashEl.parentNode.removeChild(flashEl);
      }
    }, 300);
  }

  document.querySelectorAll('[data-autodismiss]').forEach(function (flashEl) {
    const delay = parseInt(flashEl.dataset.autodismiss, 10) || 6000;
    setTimeout(function () {
      dismissFlash(flashEl);
    }, delay);
  });

  document.querySelectorAll('[data-dismiss-flash]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      const flashEl = btn.closest('.flash');
      if (flashEl) {
        dismissFlash(flashEl);
      }
    });
  });

  // -------------------------------------------------------------------
  // 3. Remember me (sign-in email address) — localStorage ONLY,
  // NEVER the password. The password field is never stored by this file.
  // -------------------------------------------------------------------
  const EMAIL_KEY = 'whereitis_remember_email';
  const signInForm = document.querySelector('form[action="/sign-in"], form[action="/my-reports/sign-in"]');
  const emailField = signInForm ? signInForm.querySelector('#email') : null;
  const rememberCheckbox = signInForm ? signInForm.querySelector('[data-remember-email]') : null;

  if (emailField) {
    try {
      const savedEmail = localStorage.getItem(EMAIL_KEY);
      if (savedEmail && !emailField.value) {
        emailField.value = savedEmail;
        if (rememberCheckbox) {
          rememberCheckbox.checked = true;
        }
      }
    } catch (err) {
      // localStorage may be unavailable (private browsing, disabled) —
      // fail silently, the form still works without this convenience.
    }
  }

  if (signInForm && emailField && rememberCheckbox) {
    signInForm.addEventListener('submit', function () {
      try {
        if (rememberCheckbox.checked) {
          localStorage.setItem(EMAIL_KEY, emailField.value.trim());
        } else {
          localStorage.removeItem(EMAIL_KEY);
        }
      } catch (err) {
        // Same as above — never let storage failures block submission.
      }
    });
  }

  // -------------------------------------------------------------------
  // 4. Character counter
  // -------------------------------------------------------------------
  document.querySelectorAll('textarea[data-charcount]').forEach(function (textarea) {
    const min = parseInt(textarea.dataset.charcountMin, 10) || 0;
    const max = parseInt(textarea.dataset.charcountMax, 10) || null;

    const counter = document.createElement('p');
    counter.className = 'charcount';
    textarea.insertAdjacentElement('afterend', counter);

    function update() {
      const length = textarea.value.length;
      counter.textContent = max ? (length + ' / ' + max + ' characters') : (length + ' characters');

      const belowMin = length < min;
      const nearMax = max ? length > max * 0.9 : false;

      if (belowMin || nearMax) {
        counter.classList.add('charcount--warn');
        counter.classList.remove('charcount--ok');
      } else {
        counter.classList.add('charcount--ok');
        counter.classList.remove('charcount--warn');
      }
    }

    textarea.addEventListener('input', update);
    update();
  });

  // -------------------------------------------------------------------
  // 5. Kind toggle on report form — show/hide + enable/disable
  // holding_location based on the selected kind. Server-side validation
  // remains the source of truth: a curl request that bypasses this
  // entirely is still validated and rejected server-side if invalid.
  // -------------------------------------------------------------------
  document.querySelectorAll('form[action="/reports"], form[action$="/edit"]').forEach(function (form) {
    const kindRadios = form.querySelectorAll('input[type="radio"][name="kind"]');
    const foundOnlyEls = form.querySelectorAll('[data-found-only]');

    if (kindRadios.length === 0 || foundOnlyEls.length === 0) {
      return;
    }

    function applyToggle() {
      const checkedRadio = form.querySelector('input[type="radio"][name="kind"]:checked');
      const isFound = checkedRadio && checkedRadio.value === 'found';

      foundOnlyEls.forEach(function (el) {
        el.style.display = isFound ? '' : 'none';
        const input = el.querySelector('input, select, textarea');
        if (input) {
          input.disabled = !isFound;
          input.required = !!isFound;
        }
      });
    }

    kindRadios.forEach(function (radio) {
      radio.addEventListener('change', applyToggle);
    });

    applyToggle();
  });

  // -------------------------------------------------------------------
  // 5b. Claim verification fields: only for FOUND items, and the question
  // box only matters while "Protect this item's details" is ticked.
  // Progressive enhancement: with JS off both stay visible and the server
  // still validates (question required only when the box is ticked).
  // -------------------------------------------------------------------
  document.querySelectorAll('form[action="/reports"], form[action$="/edit"]').forEach(function (form) {
    const block = form.querySelector('[data-protect-block]');
    if (!block) return;
    const box = block.querySelector('input[name="protect_details"]');
    const qWrap = block.querySelector('[data-protect-question]');
    const q = block.querySelector('input[name="verification_question"]');
    const radios = form.querySelectorAll('input[type="radio"][name="kind"]');

    function syncProtect() {
      const checked = form.querySelector('input[type="radio"][name="kind"]:checked');
      const isFound = radios.length === 0 || !!(checked && checked.value === 'found');
      const on = isFound && !!(box && box.checked);
      block.style.display = isFound ? '' : 'none';
      if (box) box.disabled = !isFound;
      if (qWrap) qWrap.style.display = on ? '' : 'none';
      if (q) { q.disabled = !on; q.required = on; }
    }

    radios.forEach(function (r) { r.addEventListener('change', syncProtect); });
    if (box) box.addEventListener('change', syncProtect);
    syncProtect();
  });

  // -------------------------------------------------------------------
  // 6. Report an item form (progressive enhancement only)
  // -------------------------------------------------------------------
  const reportForm = document.querySelector('form[data-report-form]');
  if (reportForm) {
    // 6a. Wording and help panels follow the selected kind (lost / found).
    const kindOf = function () {
      const r = reportForm.querySelector('input[name="kind"]:checked');
      return r ? r.value : 'none';
    };
    const syncKind = function () {
      const kind = kindOf();
      document.querySelectorAll('[data-kind-label]').forEach(function (el) {
        if (kind === 'lost' || kind === 'found') { el.textContent = el.dataset[kind]; }
      });
      document.querySelectorAll('[data-show-for]').forEach(function (el) {
        el.hidden = el.dataset.showFor !== kind;
      });
    };
    reportForm.querySelectorAll('input[name="kind"]').forEach(function (r) { r.addEventListener('change', syncKind); });
    syncKind();

    // 6b. Cap tags at the server's limit (3).
    const picker = reportForm.querySelector('[data-max-tags]');
    if (picker) {
      const maxTags = parseInt(picker.dataset.maxTags, 10) || 3;
      const boxes = picker.querySelectorAll('input[type="checkbox"]');
      const syncTags = function () {
        const checked = picker.querySelectorAll('input[type="checkbox"]:checked').length;
        boxes.forEach(function (b) { b.disabled = !b.checked && checked >= maxTags; });
      };
      boxes.forEach(function (b) { b.addEventListener('change', syncTags); });
      syncTags();
    }

    // 6c. Photo link preview.
    const photoInput = reportForm.querySelector('#photo_url');
    const preview = reportForm.querySelector('[data-photo-preview]');
    if (photoInput && preview) {
      const img = preview.querySelector('[data-photo-img]');
      const msg = preview.querySelector('[data-photo-msg]');
      let timer = null;
      const showPreview = function () {
        const v = photoInput.value.trim();
        msg.hidden = true; img.hidden = false;
        if (!/^https?:\/\//i.test(v)) { preview.hidden = true; img.removeAttribute('src'); return; }
        preview.hidden = false; img.src = v;
      };
      img.addEventListener('error', function () { img.hidden = true; msg.hidden = false; });
      photoInput.addEventListener('input', function () { clearTimeout(timer); timer = setTimeout(showPreview, 400); });
      showPreview();

      // Chosen file: check size/type up front and preview it locally (the server re-checks everything).
      const fileInput = reportForm.querySelector('[data-photo-file]');
      if (fileInput) {
        fileInput.addEventListener('change', function () {
          const f = fileInput.files && fileInput.files[0];
          fileInput.setCustomValidity('');
          if (!f) { showPreview(); return; }
          if (f.size > 5 * 1024 * 1024) {
            fileInput.setCustomValidity('That photo is larger than 5 MB. Choose a smaller image.');
            fileInput.reportValidity(); return;
          }
          if (!/^image\/(jpeg|png|gif|webp)$/.test(f.type)) {
            fileInput.setCustomValidity('Photos must be JPG, PNG, GIF or WebP images.');
            fileInput.reportValidity(); return;
          }
          msg.hidden = true; img.hidden = false; preview.hidden = false;
          // Preview from a data: address (the site's security policy allows data: images but not blob: ones).
          const reader = new FileReader();
          reader.onload = function () { if (fileInput.files && fileInput.files[0] === f) { img.src = reader.result; } };
          reader.readAsDataURL(f);
        });

        // Upload card: replaces the browser's plain "Choose file" bar with a tidy card. It holds the gallery button,
        // a camera button (phones/tablets only: touch screen, no mouse hover), and once a photo is chosen the preview
        // with its file name and size plus Change / Remove buttons. The real file input stays in the form, so the
        // preview, size/type checks and upload work exactly as before.
        const isPhone = !!(window.matchMedia && window.matchMedia('(pointer: coarse) and (hover: none)').matches);
        const canCamera = isPhone && typeof DataTransfer !== 'undefined';
        const mk = function (tag, cls, html) {
          const el = document.createElement(tag);
          if (cls) el.className = cls;
          if (html) el.innerHTML = html;
          return el;
        };
        const mkBtn = function (cls, label, icon) {
          const b = mk('button', 'btn ' + cls, (icon || '') + '<span>' + label + '</span>');
          b.type = 'button';
          return b;
        };
        const svg = function (paths, size) {
          return '<svg viewBox="0 0 24 24" width="' + size + '" height="' + size + '" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + paths + '</svg>';
        };
        const ICON_IMAGE = '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/>';
        const ICON_CAMERA = '<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/>';
        const fmtSize = function (n) { return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; };

        const card = mk('div', 'photo-card');
        const oldPreviewParent = preview.parentNode;
        fileInput.parentNode.insertBefore(card, fileInput);
        fileInput.classList.add('photo-card__input');
        card.appendChild(preview);

        const empty = mk('div', 'photo-card__empty');
        empty.appendChild(mk('span', 'photo-card__icon', svg(ICON_IMAGE, 40)));
        empty.appendChild(mk('strong', 'photo-card__title', 'Add a photo'));
        const emptyActions = mk('div', 'photo-card__actions');
        const galleryBtn = mkBtn('btn--primary btn--sm', isPhone ? 'Choose from gallery' : 'Choose a photo');
        emptyActions.appendChild(galleryBtn);
        const camBtn = canCamera ? mkBtn('btn--ghost btn--sm', 'Take photo', svg(ICON_CAMERA, 18)) : null;
        if (camBtn) { camBtn.setAttribute('aria-label', 'Take a photo with the camera'); emptyActions.appendChild(camBtn); }
        empty.appendChild(emptyActions);

        const fileRow = mk('div', 'photo-card__file');
        fileRow.hidden = true;
        const nameEl = mk('span', 'photo-card__name');
        const sizeEl = mk('span', 'photo-card__size');
        const fileActions = mk('div', 'photo-card__actions');
        const changeBtn = mkBtn('btn--ghost btn--sm', 'Change photo');
        const removeBtn = mkBtn('btn--ghost btn--sm', 'Remove');
        fileActions.appendChild(changeBtn);
        fileActions.appendChild(removeBtn);
        fileRow.appendChild(nameEl);
        fileRow.appendChild(sizeEl);
        fileRow.appendChild(fileActions);

        const cardError = mk('p', 'field-error photo-card__error');
        cardError.setAttribute('role', 'alert');
        cardError.hidden = true;

        card.appendChild(empty);
        card.appendChild(fileRow);
        card.appendChild(cardError);
        card.appendChild(fileInput);
        // The preview used to sit in its own spot; if that spot is now empty, hide it so no gap is left.
        if (oldPreviewParent && oldPreviewParent !== card && oldPreviewParent.classList.contains('field') &&
            !Array.prototype.some.call(oldPreviewParent.children, function (c) { return c.type !== 'hidden'; })) {
          oldPreviewParent.style.display = 'none';
        }

        const refreshCard = function () {
          const f = fileInput.files && fileInput.files[0];
          const bad = !!(fileInput.validity && fileInput.validity.customError);
          const has = !!f && !bad;
          cardError.hidden = !bad;
          if (bad) { cardError.textContent = fileInput.validationMessage; preview.hidden = true; }
          card.classList.toggle('has-file', has);
          empty.hidden = has;
          fileRow.hidden = !has;
          if (has) { nameEl.textContent = f.name; sizeEl.textContent = fmtSize(f.size); }
        };
        fileInput.addEventListener('change', refreshCard);
        galleryBtn.addEventListener('click', function () { fileInput.click(); });
        changeBtn.addEventListener('click', function () { fileInput.click(); });
        removeBtn.addEventListener('click', function () {
          fileInput.value = '';
          fileInput.setCustomValidity('');
          fileInput.dispatchEvent(new Event('change', { bubbles: true }));
        });
        refreshCard();

        // Shrinks a photo: scales it so its longest side is at most maxSide px and re-saves it as a JPEG.
        // Reads the photo as a data: address (the site's security policy blocks blob: images). Any failure
        // gives back the original photo unchanged.
        const shrinkPhoto = function (file, maxSide, quality) {
          return new Promise(function (resolve) {
            const reader = new FileReader();
            const im = new Image();
            im.onload = function () {
              try {
                const scale = Math.min(1, maxSide / Math.max(im.naturalWidth, im.naturalHeight));
                const c = document.createElement('canvas');
                c.width = Math.max(1, Math.round(im.naturalWidth * scale));
                c.height = Math.max(1, Math.round(im.naturalHeight * scale));
                const ctx = c.getContext('2d');
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(0, 0, c.width, c.height);
                ctx.drawImage(im, 0, 0, c.width, c.height);
                c.toBlob(function (blob) {
                  if (!blob || blob.size >= file.size) { resolve(file); return; }
                  const base = String(file.name || 'photo').replace(/\.[^.]+$/, '');
                  resolve(new File([blob], base + '.jpg', { type: 'image/jpeg' }));
                }, 'image/jpeg', quality);
              } catch (err) { resolve(file); }
            };
            im.onerror = function () { resolve(file); };
            reader.onerror = function () { resolve(file); };
            reader.onload = function () { im.src = reader.result; };
            reader.readAsDataURL(file);
          });
        };

        // Any photo over 5 MB (gallery, laptop or camera) is shrunk automatically so it can be uploaded; photos
        // that are already small are left untouched. This runs before the size check above (capture phase on the
        // form), then hands the smaller photo on as a normal change. If it cannot get under 5 MB, the original
        // goes through and the usual "larger than 5 MB" message is shown.
        const LIMIT = 5 * 1024 * 1024;
        // Anything over ~1 MB is shrunk too (phones already do this for camera shots). Big raw files made the
        // server write dozens of database chunks and the request stalled/failed on laptops.
        const SHRINK_ABOVE = 1024 * 1024;
        const TARGET = 900 * 1024;
        const titleEl = card.querySelector('.photo-card__title');
        let handingOn = false;
        reportForm.addEventListener('change', function (e) {
          if (e.target !== fileInput || handingOn) return;
          const f = fileInput.files && fileInput.files[0];
          if (!f || f.size <= SHRINK_ABOVE || !/^image\/(jpeg|png|gif|webp)$/.test(f.type)) return;
          e.stopImmediatePropagation();
          titleEl.textContent = 'Optimizing photo\u2026';
          const steps = [[1600, 0.82], [1400, 0.75], [1200, 0.7], [1000, 0.65]];
          const next = function (i, current) {
            if (current.size <= TARGET || i >= steps.length) return Promise.resolve(current);
            return shrinkPhoto(f, steps[i][0], steps[i][1]).then(function (out) { return next(i + 1, out); });
          };
          next(0, f).then(function (photo) {
            try {
              if (photo !== f) {
                const dt = new DataTransfer();
                dt.items.add(photo);
                fileInput.files = dt.files;
              }
            } catch (err) { /* keep the original photo */ }
            titleEl.textContent = 'Add a photo';
            handingOn = true;
            fileInput.dispatchEvent(new Event('change', { bubbles: true }));
            handingOn = false;
          });
        }, true);

        if (camBtn) {
          const camInput = document.createElement('input');
          camInput.type = 'file';
          camInput.accept = 'image/*';
          camInput.setAttribute('capture', 'environment');
          camInput.hidden = true;
          camInput.tabIndex = -1;
          camInput.setAttribute('aria-hidden', 'true');
          card.appendChild(camInput);
          camBtn.addEventListener('click', function () { camInput.click(); });
          camInput.addEventListener('change', function () {
            const shot = camInput.files && camInput.files[0];
            if (!shot) return;
            shrinkPhoto(shot, 1600, 0.85).then(function (photo) {
              try {
                const dt = new DataTransfer();
                dt.items.add(photo);
                fileInput.files = dt.files;
                fileInput.dispatchEvent(new Event('change', { bubbles: true }));
              } catch (err) { /* leave the normal file chooser to do the job */ }
              camInput.value = '';
            });
          });
        }
      }
    }

    // 6d. Validate with the browser first, then lock the button so a double click cannot post twice.
    const submitBtn = reportForm.querySelector('[data-submit]');
    reportForm.addEventListener('submit', function (e) {
      if (!reportForm.checkValidity()) {
        e.preventDefault();
        reportForm.reportValidity();
        return;
      }
      if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Submitting\u2026'; }
    });

    // After a failed server-side validation, bring the error summary into view.
    const alertBox = document.getElementById('form-alert');
    if (alertBox) { alertBox.focus(); }
  }

  // -------------------------------------------------------------------
  // 7. Sign-in / sign-up / set-password pages: show/hide password, live strength
  //    meter + checklist, focus, no double submit. The server re-checks every rule.
  // -------------------------------------------------------------------
  const authForm = document.querySelector('form[data-auth-form]');
  if (authForm) {
    const pw = authForm.querySelector('#password');
    const pw2 = authForm.querySelector('#password_confirm');
    const toggle = authForm.querySelector('[data-toggle-password]');

    if (pw && toggle) {
      toggle.addEventListener('click', function () {
        const show = pw.type === 'password';
        pw.type = show ? 'text' : 'password';
        if (pw2) { pw2.type = pw.type; }
        toggle.textContent = show ? 'Hide' : 'Show';
        toggle.setAttribute('aria-pressed', show ? 'true' : 'false');
      });
    }

    // Staff access code is only relevant when the Staff role is chosen.
    // This is progressive enhancement: the server always validates the code.
    const roleSelect = authForm.querySelector('#role');
    const staffOnly = authForm.querySelector('[data-staff-only]');
    if (roleSelect && staffOnly) {
      const staffCodeInput = staffOnly.querySelector('#staff_code');
      const syncStaffCode = function () {
        const needed = roleSelect.value === 'staff';
        staffOnly.hidden = !needed;
        if (staffCodeInput) staffCodeInput.required = needed;
      };
      roleSelect.addEventListener('change', syncStaffCode);
      syncStaffCode();
    }

    // Strength meter + checklist (only on pages that include partials/passwordMeter).
    const meter = authForm.querySelector('[data-pw-meter]');
    const rules = authForm.querySelectorAll('[data-pw-rules] [data-rule]');
    if (pw && (meter || rules.length)) {
      const labels = ['', 'Too weak', 'Fair', 'Good', 'Strong'];
      const scorePassword = function (v) {
        const hasLetter = /[A-Za-z\u00C0-\u024F]/.test(v);
        const hasOther = /[^A-Za-z\u00C0-\u024F]/.test(v);
        const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter(function (re) { return re.test(v); }).length;
        const checks = {
          length: v.length >= 10,
          mix: hasLetter && hasOther,
          long: v.length >= 14,
        };
        let level = 0;
        if (v.length > 0) { level = 1; }
        if (checks.length && checks.mix) { level = 2; }
        if (checks.length && checks.mix && (v.length >= 12 || classes >= 3)) { level = 3; }
        if (checks.length && checks.mix && v.length >= 14 && (classes >= 3 || /\s/.test(v) || v.length >= 18)) { level = 4; }
        return { level: level, checks: checks };
      };
      const refresh = function () {
        const r = scorePassword(pw.value);
        if (meter) {
          meter.hidden = pw.value.length === 0;
          meter.setAttribute('data-level', String(r.level));
          const label = meter.querySelector('[data-pw-label]');
          if (label) { label.textContent = labels[r.level] ? 'Strength: ' + labels[r.level] : ''; }
        }
        rules.forEach(function (li) { li.classList.toggle('is-met', !!r.checks[li.dataset.rule]); });
      };
      pw.addEventListener('input', refresh);
      refresh();
    }

    const fullName = authForm.querySelector('#full_name');
    const sn = authForm.querySelector('#student_no');
    if (fullName) { if (!authForm.querySelector('.field-error')) fullName.focus(); }
    else if (sn && pw) { (sn.value ? pw : sn).focus(); }
    else if (pw && !authForm.querySelector('.field-error')) { pw.focus(); }

    const btn = authForm.querySelector('[data-submit]');
    const action = authForm.getAttribute('action') || '';
    authForm.addEventListener('submit', function (e) {
      if (pw2) { pw2.setCustomValidity(pw.value !== pw2.value ? 'The two passwords do not match.' : ''); }
      if (!authForm.checkValidity()) { e.preventDefault(); authForm.reportValidity(); return; }
      let label = 'Signing in\u2026';
      if (action.indexOf('forgot-password') !== -1) { label = 'Sending\u2026'; }
      else if (pw2) { label = fullName ? 'Creating account\u2026' : 'Saving\u2026'; }
      if (btn) { btn.disabled = true; btn.textContent = label; }
    });
  }

});


// ---------------------------------------------------------------------
// Visual polish — COSMETIC ONLY. Pages work identically without it.
// Skipped entirely for visitors who prefer reduced motion.
// ---------------------------------------------------------------------
(function () {
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Header gets a soft shadow once the page is scrolled.
  const header = document.querySelector('.site-header');
  if (header) {
    let ticking = false;
    const apply = function () {
      header.classList.toggle('is-scrolled', window.scrollY > 8);
      ticking = false;
    };
    window.addEventListener('scroll', function () {
      if (!ticking) { ticking = true; window.requestAnimationFrame(apply); }
    }, { passive: true });
    apply();
  }

  if (reduce || !('IntersectionObserver' in window)) { return; }

  // Switching a status tab / sort / filter / page on the page you are already on is a refinement, not a new
  // page: no entrance effects (head.ejs marks <html class="nav-refine">), so nothing hides, pops or counts up
  // again. A prerendered page is only marked once it is shown, so wait for that before deciding.
  function visualPolish() {
  const refining = document.documentElement.classList.contains('nav-refine');
  if (refining) { return; }

  // Scroll reveal: only content that starts BELOW the fold is hidden, then eased in as it
  // scrolls into view (so nothing flickers on first paint, and no-JS users see everything).
  const revealSel = '.card-grid > li, .board > li, .missing-list > li, .cat-tiles li, ' +
                    '.section-header, .expiring, .detail__body, .form-section, .empty-state';
  const below = Array.prototype.filter.call(document.querySelectorAll(revealSel), function (el) {
    return el.getBoundingClientRect().top > window.innerHeight * 0.92;
  });
  if (below.length) {
    const io = new IntersectionObserver(function (entries) {
      let n = 0;
      entries.forEach(function (en) {
        if (!en.isIntersecting) { return; }
        en.target.style.setProperty('--d', (Math.min(n++, 6) * 70) + 'ms');   // gentle stagger
        en.target.classList.add('is-in');
        io.unobserve(en.target);
      });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.05 });
    below.forEach(function (el) { el.classList.add('reveal'); io.observe(el); });
  }

  // Count-up for the stat numbers (the real number is already in the HTML).
  document.querySelectorAll('.stat-card strong, .counter strong').forEach(function (el) {
    const target = parseInt(el.textContent.replace(/[^\d]/g, ''), 10);
    if (!isFinite(target) || target < 1) { return; }
    const text = el.textContent;
    const run = function () {
      const t0 = performance.now(), dur = 900;
      const step = function (now) {
        const p = Math.min((now - t0) / dur, 1);
        el.textContent = p < 1 ? String(Math.round(target * (1 - Math.pow(1 - p, 3)))) : text;
        if (p < 1) { window.requestAnimationFrame(step); }
      };
      window.requestAnimationFrame(step);
    };
    const seen = new IntersectionObserver(function (entries) {
      if (entries[0].isIntersecting) { seen.disconnect(); run(); }
    }, { threshold: 0.4 });
    seen.observe(el);
  });
  }
  if (document.prerendering) { document.addEventListener('prerenderingchange', visualPolish, { once: true }); }
  else { visualPolish(); }
})();


// ---------------------------------------------------------------------
// Dark / light mode. The saved choice is applied before paint by a tiny script in head.ejs;
// this part only wires up the button. Without JS the page simply follows the device setting.
// ---------------------------------------------------------------------
(function () {
  const btn = document.querySelector('[data-theme-toggle]');
  if (!btn) { return; }
  const root = document.documentElement;
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const KEY = 'whereitis_theme';

  const current = function () { return root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light'; };
  const label = function () {
    const text = current() === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
    btn.setAttribute('aria-label', text);
    btn.setAttribute('title', text);
  };
  const set = function (theme) {
    root.setAttribute('data-theme', theme);
    try { localStorage.setItem(KEY, theme); } catch (err) { /* private mode: still works for this visit */ }
    label();
  };

  btn.hidden = false;
  label();

  btn.addEventListener('click', function () {
    const next = current() === 'dark' ? 'light' : 'dark';
    if (reduce || !document.startViewTransition) { set(next); return; }

    // circular reveal that grows from the button
    const r = btn.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
    root.classList.add('theme-switching');
    const vt = document.startViewTransition(function () { set(next); });
    vt.ready.then(function () {
      root.animate(
        { clipPath: ['circle(0px at ' + x + 'px ' + y + 'px)', 'circle(' + radius + 'px at ' + x + 'px ' + y + 'px)'] },
        { duration: 650, easing: 'cubic-bezier(.22, 1, .36, 1)', pseudoElement: '::view-transition-new(root)' }
      );
    }).catch(function () { /* transition skipped: theme is already switched */ });
    vt.finished.finally(function () { root.classList.remove('theme-switching'); });
  });

  // Follow the device setting live, but only until the visitor makes their own choice.
  if (window.matchMedia) {
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function (e) {
      let saved = null;
      try { saved = localStorage.getItem(KEY); } catch (err) {}
      if (saved !== 'light' && saved !== 'dark') { root.setAttribute('data-theme', e.matches ? 'dark' : 'light'); label(); }
    });
  }
})();


// ---------------------------------------------------------------------
// Press "/" to focus the search box on the home page (ignored while typing in a field).
// ---------------------------------------------------------------------
(function () {
  const q = document.getElementById('hero-q');
  if (!q) { return; }
  document.addEventListener('keydown', function (e) {
    if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) { return; }
    const t = e.target, tag = t && t.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable)) { return; }
    e.preventDefault();
    q.focus();
    q.select();
  });
})();


// ---------------------------------------------------------------------
// FX pass — COSMETIC ONLY (same rules as "Visual polish" above: no data, no requests, no state).
// Adds classes / CSS variables that the "FX PASS" block at the end of style.css reacts to.
//   a. spotlight that follows the cursor over cards
//   b. match score -> meter width + strength colour
//   c. holding-period bars wait until they are seen, then fill
//   d. photos: shimmer while loading, soft focus-in when ready
//   e. phones: header slides away when scrolling down, back when scrolling up
// ---------------------------------------------------------------------
(function () {
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const fine = window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches;

  // b. Match score -> meter. 125 is the most the rubric in lib/matching.js can award. Static, so reduced-motion users get it too.
  document.querySelectorAll('.match-card').forEach(function (card) {
    const ribbon = card.querySelector('.match-card__ribbon');
    const m = ribbon && /Score\s+(\d+)/i.exec(ribbon.textContent);
    if (!m) { return; }
    const s = Math.max(0, Math.min(1, Number(m[1]) / 125));
    card.style.setProperty('--score', s.toFixed(3));
    card.dataset.strength = s >= 0.64 ? 'high' : s >= 0.44 ? 'mid' : 'low';
  });

  if (reduce) { return; }

  // a. Spotlight
  if (fine) {
    const SEL = '.report-card, .custody, .missing, .match-card, .stat-card, .how__steps li';
    let raf = 0, el = null, px = 0, py = 0;
    document.addEventListener('pointermove', function (e) {
      if (e.pointerType !== 'mouse' || !e.target.closest) { return; }
      const hit = e.target.closest(SEL);
      if (!hit) { return; }
      el = hit; px = e.clientX; py = e.clientY;
      if (raf) { return; }
      raf = window.requestAnimationFrame(function () {
        raf = 0;
        const r = el.getBoundingClientRect();
        el.style.setProperty('--mx', (px - r.left) + 'px');
        el.style.setProperty('--my', (py - r.top) + 'px');
      });
    }, { passive: true });
  }

  // c. Holding bars below the fold wait (bar empty) until they scroll into view. Bars already on screen just animate on load.
  if ('IntersectionObserver' in window) {
    const bars = Array.prototype.filter.call(document.querySelectorAll('.retention'), function (r) {
      return r.getBoundingClientRect().top > window.innerHeight * 0.95;
    });
    if (bars.length) {
      const io = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) {
          if (!en.isIntersecting) { return; }
          en.target.classList.remove('fx-wait');
          io.unobserve(en.target);
        });
      }, { threshold: 0.6 });
      bars.forEach(function (r) { r.classList.add('fx-wait'); io.observe(r); });
    }
  }

  // d. Photos that are not loaded yet get a shimmer; once loaded they ease in. (The report page's own photo is left
  //    alone on purpose: it is the target of the card -> report morph and must be ready when the morph lands.)
  //    The photo is never left hidden: the shimmer is only a backdrop, and it is cleared on load, on error, on a
  //    missed load event (cached / lazy images) and after a short safety timeout.
  document.querySelectorAll('.report-card__photo-wrap img, .custody__photo img, .registry__thumb img').forEach(function (img) {
    const wrap = img.parentElement;
    if (img.complete && img.naturalWidth > 0) { return; }
    wrap.classList.add('img-pending');
    let finished = false;
    const done = function (ok) {
      if (finished) { return; }
      finished = true;
      wrap.classList.remove('img-pending');
      if (ok) { img.classList.add('img-in'); }
    };
    // A photo that cannot load falls back to the placeholder instead of a blank box.
    const fallback = function () {
      if ((img.getAttribute('src') || '').indexOf('/img/placeholder.svg') === -1) {
        img.addEventListener('load', function () { done(true); }, { once: true });
        img.src = '/img/placeholder.svg';
      } else {
        done(false);
      }
    };
    img.addEventListener('load', function () { done(true); }, { once: true });
    img.addEventListener('error', fallback, { once: true });
    if (img.complete) { img.naturalWidth > 0 ? done(true) : fallback(); }
    window.setTimeout(function () { done(img.complete && img.naturalWidth > 0); }, 6000);
  });

  // e. Header tucks away on phones while reading (CSS only applies this at <= 860px, and never while focus is inside it).
  const header = document.querySelector('.site-header');
  if (header) {
    let last = window.scrollY, ticking = false;
    window.addEventListener('scroll', function () {
      if (ticking) { return; }
      ticking = true;
      window.requestAnimationFrame(function () {
        const y = window.scrollY, d = y - last;
        if (Math.abs(d) >= 8) {
          header.classList.toggle('is-tucked', d > 0 && y > 200);
          last = y;
        }
        ticking = false;
      });
    }, { passive: true });
  }
})();

// ---------------------------------------------------------------------
// "Other (please specify)": the text box under the Category / Location
// select appears only while the "Other" option is chosen.
// ---------------------------------------------------------------------
(function () {
  document.querySelectorAll('[data-specify-for]').forEach(function (box) {
    const select = document.getElementById(box.getAttribute('data-specify-for'));
    const input = box.querySelector('input');
    if (!select || !input) { return; }
    const sync = function () {
      const opt = select.options[select.selectedIndex];
      const other = !!(opt && opt.getAttribute('data-other') === '1');
      box.hidden = !other;
      input.required = other;
      if (!other) { input.value = ''; }
    };
    select.addEventListener('change', function () {
      sync();
      if (!box.hidden) { input.focus(); }
    });
    sync();
  });
})();

// Register the PWA service worker (progressive enhancement).
if ('serviceWorker' in navigator) {
  window.addEventListener('load', function () {
    navigator.serviceWorker.register('/sw.js').catch(function () {});
  });
}
