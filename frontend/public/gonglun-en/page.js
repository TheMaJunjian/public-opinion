(() => {
  'use strict';
  const get = id => document.getElementById(id);
  const captions = {
    list: 'Read the same eight messages in time order. As each new issue comes up, the previous one slips out of view.',
    graph: get('caption').textContent,
    focus: 'The reply at the bottom right is tucked away. You can focus on the other two branches and reopen that one later.'
  };
  const views = [...document.querySelectorAll('[data-view]')];
  const rounds = [...document.querySelectorAll('[data-round]')];
  const viewer = get('viewer');
  const full = get('full');
  const movie = get('movie');
  const media = viewer.querySelector('.media');
  let active = 'graph';
  for (const button of views) {
    button.addEventListener('click', () => {
      active = button.dataset.view;
      for (const tab of views) {
        const selected = button === tab;
        tab.setAttribute('aria-pressed', String(selected));
        get(tab.dataset.view).hidden = !selected;
      }
      get('caption').textContent = captions[active];
    });
  }

  // Recorded settlements for one test account. Returns include the original stake.
  // Round 2 supersedes round 1 and withdraws 11 before allocating 0.
  const data = {
    '1': { against: 15, count: 1, returned: 11,
      text: get('explain').textContent },
    '2': { against: 27, count: 2, returned: 0,
      text: 'Another participant adds 12 points against. The previous 11 are withdrawn. The participant who put 6 points in favor receives 0 and loses the original 6.' }
  };
  for (const button of rounds) {
    button.addEventListener('click', () => {
      const result = data[button.dataset.round];
      const change = result.returned - 6;
      for (const tab of rounds) tab.setAttribute('aria-pressed', String(tab === button));
      get('against').textContent = String(result.against);
      get('people').textContent = result.count === 1 ? '1 participant' : result.count + ' participants';
      document.querySelector('.bar i').style.width = (1600 / (16 + result.against)) + '%';
      get('returned').textContent = String(result.returned);
      get('change').textContent = (change < 0 ? '−' : '+') + Math.abs(change);
      get('change').classList.toggle('loss', change < 0);
      get('explain').textContent = result.text;
    });
  }
  function setScale(zoomed) {
    full.classList.toggle('large', zoomed);
    get('scale').textContent = zoomed ? 'Fit image' : 'Actual size';
    media.scrollTo(0, 0);
  }
  function display(video) {
    const img = get(active);
    movie.hidden = !video;
    full.hidden = video;
    get('scale').hidden = video;
    get('viewer-title').textContent = video ? 'Gonglun · 20 seconds' : views.find(b => b.dataset.view === active).textContent;
    get('media-note').textContent = video
      ? 'The same eight posts switch from list to graph. One branch folds and reopens. A separate test follows a 6-point stake through a reversal. All messages and points are simulated.'
      : captions[active];
    if (!video) {
      full.src = img.src;
      full.alt = img.alt;
    }
    viewer.showModal();
    setScale(false);
    get('close').focus();
    if (video) movie.play().catch(() => {
      if (!movie.error) return;
      get('media-note').textContent = 'Video unavailable in this browser. Use the three views on the page to explore the same discussion.';
    });
  }
  get('play').addEventListener('click', () => display(true));
  get('zoom').addEventListener('click', () => display(false));
  document.querySelectorAll('.screens img').forEach(img => img.addEventListener('click', () => display(false)));
  get('scale').addEventListener('click', () => setScale(!full.classList.contains('large')));
  get('close').addEventListener('click', () => viewer.close());
  viewer.addEventListener('close', () => {
    movie.pause();
    if (movie.readyState) movie.currentTime = 0;
    full.removeAttribute('src');
  });
  viewer.addEventListener('click', event => {
    if (event.target !== viewer) return;
    const box = viewer.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right ||
        event.clientY < box.top || event.clientY > box.bottom) viewer.close();
  });
  document.documentElement.classList.add('ready');
})();
