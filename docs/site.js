// Shared by every page: shows the GitHub star count.
fetch('https://api.github.com/repos/deka/carlito')
  .then(function (r) { return r.ok ? r.json() : null; })
  .then(function (repo) {
    if (!repo || typeof repo.stargazers_count !== 'number') return;
    document.querySelectorAll('.star-count').forEach(function (el) {
      el.textContent = repo.stargazers_count;
      el.hidden = false;
    });
  })
  .catch(function () {});

