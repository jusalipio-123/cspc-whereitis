// public/js/report-edit.js
// Small progressive enhancements for the Edit report page. The form works without this file;
// the server validates everything again.
(function () {
  'use strict';
  var form = document.querySelector('form[data-edit-form]');
  if (!form) { return; }

  // 1. Tags: at most 3 (same limit the server enforces).
  var picker = form.querySelector('[data-max-tags]');
  if (picker) {
    var max = parseInt(picker.getAttribute('data-max-tags'), 10) || 3;
    var boxes = picker.querySelectorAll('input[type="checkbox"]');
    var syncTags = function () {
      var n = picker.querySelectorAll('input[type="checkbox"]:checked').length;
      Array.prototype.forEach.call(boxes, function (b) { b.disabled = !b.checked && n >= max; });
    };
    Array.prototype.forEach.call(boxes, function (b) { b.addEventListener('change', syncTags); });
    syncTags();
  }

  // 2. "Remove this photo" dims the current photo so the choice is visible.
  var current = form.querySelector('[data-photo-current]');
  var remove = form.querySelector('[data-remove-photo]');
  if (current && remove) {
    var syncRemove = function () { current.classList.toggle('is-removing', remove.checked); };
    remove.addEventListener('change', syncRemove);
    syncRemove();
  }

  // 3. Choosing a new file: check it, then preview it (data: URL, because the site's CSP blocks blob:).
  var file = form.querySelector('[data-photo-file]');
  var box = form.querySelector('[data-photo-new]');
  var img = form.querySelector('[data-photo-new-img]');
  if (file && box && img) {
    file.addEventListener('change', function () {
      var f = file.files && file.files[0];
      file.setCustomValidity('');
      box.hidden = true;
      if (!f) { return; }
      if (f.size > 5 * 1024 * 1024) {
        file.setCustomValidity('That photo is larger than 5 MB. Choose a smaller image.');
        file.reportValidity();
        return;
      }
      if (!/^image\/(jpeg|png|gif|webp)$/.test(f.type)) {
        file.setCustomValidity('Photos must be JPG, PNG, GIF or WebP images.');
        file.reportValidity();
        return;
      }
      var reader = new FileReader();
      reader.onload = function () {
        if (file.files && file.files[0] === f) { img.src = reader.result; box.hidden = false; }
      };
      reader.readAsDataURL(f);
      // A new photo replaces the old one, so "remove" no longer applies.
      if (remove && remove.checked) { remove.checked = false; remove.dispatchEvent(new Event('change')); }
    });
  }

  // 4. After a failed save, put keyboard focus on the error summary.
  var alertBox = document.getElementById('form-alert');
  if (alertBox) { alertBox.focus(); }
})();
