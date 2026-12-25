/* RestaurantOS landing — motion is limited to 3 things:
   1) scroll reveal (once), 2) hover/press feedback (CSS), 3) one hero signature moment. */
(function () {
  'use strict';

  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---- motion 1: scroll reveal, once per element ---- */
  var targets = document.querySelectorAll('.reveal');
  if (reduce || !('IntersectionObserver' in window)) {
    for (var i = 0; i < targets.length; i++) targets[i].classList.add('in');
  } else {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) {
          e.target.classList.add('in');
          io.unobserve(e.target);
        }
      });
    }, { rootMargin: '0px 0px -6% 0px', threshold: 0.12 });
    for (var j = 0; j < targets.length; j++) io.observe(targets[j]);
  }

  /* ---- motion 3: the one signature moment — a new ticket slides in,
         then gets marked ready. Plays once, then the page stays still. ---- */
  var chit = document.getElementById('newChit');
  var chip = document.getElementById('chitStatus');
  var chipText = document.getElementById('chitStatusText');

  function markReady() {
    if (!chip) return;
    chip.classList.add('is-ready');
    if (chipText) chipText.textContent = 'Ready';
  }

  if (chit) {
    if (reduce) {
      chit.classList.add('in');
      markReady();
    } else {
      window.setTimeout(function () { chit.classList.add('in'); }, 450);
      window.setTimeout(markReady, 2050);
    }
  }

  /* ---- CTA: land on the signup form, not the sign-in form ---- */
  var signups = document.querySelectorAll('.js-signup');
  for (var k = 0; k < signups.length; k++) {
    signups[k].addEventListener('click', function () {
      try { window.sessionStorage.setItem('restaurantos_auth_mode', 'signup'); } catch (e) {}
    });
  }
})();
