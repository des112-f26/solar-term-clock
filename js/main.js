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

  // Opened from the home-screen icon, the page runs full screen under the status bar and home bar.
  var standalone = window.navigator.standalone === true ||
    (window.matchMedia && window.matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches);

  // The phone's safe-area insets (status bar at the top, home bar at the bottom), read through a probe.
  var probe = document.createElement('div');
  probe.setAttribute('aria-hidden', 'true');
  probe.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none;' +
    'padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)';
  document.body.appendChild(probe);
  function insets() {
    var s = getComputedStyle(probe);
    return { top: parseFloat(s.paddingTop) || 0, bottom: parseFloat(s.paddingBottom) || 0 };
  }

  // The full height to fill. iPhones in home-screen mode report a height that leaves out the status bar,
  // even though the page starts under it, which leaves a band at the bottom; use the screen height there.
  function fullHeight() {
    var h = window.innerHeight || document.documentElement.clientHeight;
    if (standalone && window.screen) {
      var portrait = (window.innerHeight || 0) >= (window.innerWidth || 0);
      var sh = portrait ? Math.max(screen.width, screen.height) : Math.min(screen.width, screen.height);
      if (sh > h) h = sh;
    }
    return h;
  }

  // Scale so the layout's design size fits inside the safe area, then grow the canvas in the other
  // direction so it covers that area exactly: no bands, no scrolling, at any size or shape. The space
  // under the status bar and home bar shows the sky behind the clock.
  function layout() {
    var w = window.innerWidth || document.documentElement.clientWidth;
    var full = fullHeight();
    var ins = insets();
    var h = Math.max(200, full - ins.top - ins.bottom);
    var device = params.get('device') || (w < 600 ? 'mobile' : w / h >= 1.15 ? 'desktop' : 'tablet');
    if (!BASE[device]) device = 'tablet';
    var scale = Math.min(w / BASE[device][0], h / BASE[device][1]);
    return { device: device, W: Math.ceil(w / scale), H: Math.ceil(h / scale), scale: scale, full: full, top: ins.top };
  }

  var current = layout();
  function applyScale() {
    // in home-screen mode, size the stage to the whole screen ourselves rather than trust the reported height
    stage.style.height = standalone ? current.full + 'px' : '';
    stage.style.bottom = standalone ? 'auto' : '';
    app.style.top = current.top + 'px';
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
    // The visible sky is the glow layer drawn over the base gradient; use that layer when it's there,
    // so the backdrop around the clock looks exactly like the clock's own edges.
    var glow = root.querySelector('div[aria-hidden="true"] > div');
    var sky = (glow && glow.style.background) || root.style.background || '';
    stage.style.background = sky;
    var colours = sky.match(/rgba?\([^)]*\)|#[0-9a-f]{3,8}\b/gi);
    // the outermost colour of the last (base) layer is the colour at the screen's edges
    if (colours && colours.length) colours = colours.filter(function (c) { return !/rgba\([^)]*,\s*0(\.0+)?\)/.test(c); });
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

  // Add ?debug=1 to the address to show the screen measurements on the page, for fixing layout on phones.
  if (params.get('debug') === '1') {
    var box = document.createElement('pre');
    box.style.cssText = 'position:fixed;left:8px;right:8px;top:50%;z-index:99999;margin:0;padding:10px 12px;' +
      'background:rgba(0,0,0,0.82);color:#fff;font:12px/1.45 ui-monospace,Menlo,monospace;border-radius:10px;' +
      'white-space:pre-wrap;pointer-events:none';
    document.body.appendChild(box);
    var show = function () {
      var vv = window.visualViewport, s = stage.getBoundingClientRect(), a = app.getBoundingClientRect(), ins = insets();
      var dm = ['fullscreen', 'standalone', 'minimal-ui', 'browser'].filter(function (m) {
        return window.matchMedia && window.matchMedia('(display-mode: ' + m + ')').matches; })[0] || '?';
      box.textContent = 'version 20261201d\n' +
        'standalone: ' + standalone + ' (navigator ' + window.navigator.standalone + ', mode ' + dm + ')\n' +
        'window: ' + window.innerWidth + ' x ' + window.innerHeight + '   screen: ' + screen.width + ' x ' + screen.height + '\n' +
        'visualViewport: ' + (vv ? Math.round(vv.width) + ' x ' + Math.round(vv.height) + ' top ' + Math.round(vv.offsetTop) : 'none') + '\n' +
        'html: ' + document.documentElement.clientHeight + '   safe top/bottom: ' + ins.top + ' / ' + ins.bottom + '\n' +
        'stage: top ' + Math.round(s.top) + ' bottom ' + Math.round(s.bottom) + '   clock: top ' + Math.round(a.top) + ' bottom ' + Math.round(a.bottom);
    };
    show(); setInterval(show, 1000);
  }

  var t = null;
  function refit() {
    clearTimeout(t);
    t = setTimeout(function () {
      var next = layout();
      if (next.W === current.W && next.H === current.H && next.device === current.device &&
        next.full === current.full && next.top === current.top) return;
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
