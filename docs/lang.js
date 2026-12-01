// The English pages send French and Spanish browsers (fr, fr-FR, fr-CA, es-ES,
// es-MX…) to their translation. A French or Spanish page is never redirected:
// whoever lands there, from a link or a search engine, chose it.
(function () {
  if (document.documentElement.lang !== 'en') return;
  if (/bot|crawl|spider|slurp|preview/i.test(navigator.userAgent)) return;
  var prefs = navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || ''];
  var wanted = 'en';
  for (var i = 0; i < prefs.length; i++) {
    var code = String(prefs[i]).toLowerCase().slice(0, 2);
    if (code === 'fr' || code === 'es' || code === 'en') { wanted = code; break; }
  }
  if (wanted === 'en') return;
  location.replace(location.pathname.replace(/\/([^/]*)$/, '/' + wanted + '/$1') + location.search + location.hash);
})();
