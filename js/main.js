/*
 * Boots the clock and keeps it fitted to the screen.
 * Picks the phone, tablet or desktop layout from the window size, stretches the layout's height to the
 * screen's shape, and scales it to fill the window. It updates on resize and rotation.
 */
(function () {
  'use strict';
  var stage = document.getElementById('stage');
  var app = document.getElementById('app');
  var BASE = { mobile: [390, 844], tablet: [820, 1180], desktop: [1440, 900] };
  var params = new URLSearchParams(location.search);

  // Scale so the layout's design size fits, then grow the canvas in the other direction so it covers
  // the whole window exactly: no bands, no scrolling, at any size or shape.
  function layout() {
    var w = window.innerWidth || document.documentElement.clientWidth;
    // the stage's own size is the real visible area, including when a phone browser's toolbar shrinks
    var h = stage.clientHeight || window.innerHeight || document.documentElement.clientHeight;
    var device = params.get('device') || (w < 600 ? 'mobile' : w / h >= 1.15 ? 'desktop' : 'tablet');
    if (!BASE[device]) device = 'tablet';
    var scale = Math.min(w / BASE[device][0], h / BASE[device][1]);
    return { device: device, W: Math.ceil(w / scale), H: Math.ceil(h / scale), scale: scale };
  }

  var current = layout();
  function applyScale() {
    app.style.width = current.W + 'px';
    app.style.height = current.H + 'px';
    app.style.transform = 'scale(' + current.scale + ')';
  }
  applyScale();

  var lang = params.get('lang');
  var view = SolarTermRuntime.mount(app, Component, document.getElementById('clock-template'), function () {
    var p = { device: current.device, fitW: current.W, fitH: current.H };
    if (lang === 'zh' || lang === 'en') p.language = lang;
    return p;
  });

  // keep the page background in step with the clock's sky, so any edge around the scaled clock blends in.
  // The page behind the stage takes the sky's bottom colour, which is what shows if a phone briefly
  // reveals extra space below the clock.
  function syncBackground() {
    var root = app.firstElementChild;
    if (!root) return;
    var sky = root.style.background || '';
    stage.style.background = sky;
    var colours = sky.match(/rgba?\([^)]*\)|#[0-9a-f]{3,8}\b/gi);
    if (colours && colours.length) {
      var bottom = colours[colours.length - 1];
      document.documentElement.style.backgroundColor = bottom;
      document.body.style.backgroundColor = bottom;
      // phone browsers paint the strip behind their bottom toolbar and home bar with theme-color
      var meta = document.querySelector('meta[name="theme-color"]');
      if (meta && meta.getAttribute('content') !== bottom) meta.setAttribute('content', bottom);
    }
  }
  syncBackground();
  setInterval(syncBackground, 2000);

  var t = null;
  function refit() {
    clearTimeout(t);
    t = setTimeout(function () {
      var next = layout();
      if (next.W === current.W && next.H === current.H && next.device === current.device) return;
      current = next; applyScale(); view.refresh(); syncBackground();
    }, 80);
  }
  window.addEventListener('resize', refit);
  window.addEventListener('orientationchange', refit);
  // phone browsers resize the visual viewport when their toolbars slide in and out
  if (window.visualViewport) window.visualViewport.addEventListener('resize', refit);
  // stop the page itself from being dragged, which is what makes the toolbars move in the first place
  document.addEventListener('touchmove', function (e) {
    if (!e.target.closest || !e.target.closest('[data-scroll], textarea, input')) {
      var el = e.target, scrollable = false;
      while (el && el !== stage) {
        var s = getComputedStyle(el);
        if ((s.overflowY === 'auto' || s.overflowY === 'scroll') && el.scrollHeight > el.clientHeight) { scrollable = true; break; }
        el = el.parentElement;
      }
      if (!scrollable) e.preventDefault();
    }
  }, { passive: false });
})();
