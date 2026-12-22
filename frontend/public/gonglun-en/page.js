(() => {
  'use strict';
  const get = id => document.getElementById(id);
  const t = (zh, en) => document.documentElement.lang === 'en' ? en : zh;
  const views = [...document.querySelectorAll('[data-view]')];
  const rounds = [...document.querySelectorAll('[data-round]')];
  const languageLinks = [...document.querySelectorAll('[data-language]')];
  const answers = [...document.querySelectorAll('.answers details')];
  const board = document.querySelector('.illustration');
  const posts = board.querySelector('ol');
  const messages = [...posts.children];
  const captions = {
    list: t('按发布时间看，三个问题的回应交错在一起。编号表示发言顺序。',
      'The eight messages in time order. Replies to different questions are interleaved.'),
    graph: get('caption').textContent,
    focus: t('第 4 条消息的回复已折叠。展开后可以继续读第 7 条。其他分支保持原样。',
      'The reply to message 4 is folded. Reopen it to read message 7. The other branches stay in view.'),
  };
  const viewer = get('viewer');
  const full = get('full');
  const movie = get('movie');
  const media = viewer.querySelector('.media');

  // Keep the state in the fragment on language links so both offline URLs
  // still match the precached static files. Only copy known demo choices.
  const [section, query] = location.hash.slice(1).split('?');
  const params = new URLSearchParams(query);
  const initial = key => params.get(key) ?? history.state?.demo?.[key];
  let active = views.find(button => button.dataset.view === initial('view'))?.dataset.view ?? 'graph';
  let round = initial('round') === '2' ? '2' : '1';
  const currentSection = () => ['main','map','points','questions'].includes(location.hash.slice(1))
    ? location.hash.slice(1) : 'map';

  function syncLinks(anchor = currentSection()) {
    const state = new URLSearchParams();
    if (active !== 'graph') state.set('view', active);
    if (round === '2') state.set('round', round);
    const open = answers.flatMap((answer, index) => answer.open ? [index] : []);
    if (open.length) state.set('open', open.join(','));
    const hash = '#' + anchor;
    const saved = { view: active, round, open: open.join(',') };
    history.replaceState({ ...history.state, demo: saved }, '', hash === '#map' && !location.hash ? location.href : hash);
    for (const link of languageLinks) link.hash = hash + (state.size ? '?' + state : '');
  }

  function renderView() {
    board.dataset.mode = active;
    for (const tab of views) tab.setAttribute('aria-pressed', String(tab.dataset.view === active));
    // The same eight posts, in chronological order or grouped by reply.
    const order = active === 'list' ? [1,2,3,4,5,6,7,8] : [1,2,6,3,5,4,7,8];
    posts.replaceChildren(...order.map(n => messages[n - 1]));
    messages[6].hidden = active === 'focus';
    get('unfold').hidden = active !== 'focus';
    get('caption').textContent = captions[active];
    get('zoom').href = 'gonglun-en/' + active + '.png';
  }
  for (const button of views) button.addEventListener('click', () => {
    active = button.dataset.view;
    renderView();
    syncLinks('map');
  });
  get('unfold').addEventListener('click', () => {
    active = 'graph';
    renderView();
    syncLinks('map');
    document.querySelector('[data-view="graph"]').focus({ preventScroll: true });
  });

  const first = get('explain').textContent;
  function renderRound() {
    const second = round === '2';
    const against = second ? 27 : 15;
    const payout = second ? 0 : 11;
    const net = payout - 6 - 1; // One stake and one protocol fee across both rounds.
    for (const tab of rounds) tab.setAttribute('aria-pressed', String(tab.dataset.round === round));
    get('against').textContent = against;
    get('people').textContent = second ? t('2 人','2 participants') : t('1 人','1 participant');
    document.querySelector('.bar i').style.width = (1600 / (16 + against)) + '%';
    get('returned').textContent = payout;
    get('change').textContent = (net < 0 ? '−' : '+') + Math.abs(net);
    get('change').classList.toggle('loss', net < 0);
    get('explain').textContent = second
      ? t('另一人向反对方投入 12 点。先撤回上轮分到的 11 点，再按累计投入重算。你分到 0 点，连同协议费共减少 7 点。',
          'Another person stakes 12 against. The first payout of 11 is reversed and the pool is split again. You receive 0, for a net loss of 7 including the fee.')
      : first;
  }
  for (const button of rounds) button.addEventListener('click', () => {
    round = button.dataset.round;
    renderRound();
    syncLinks('points');
  });

  const expanded = String(initial('open') ?? '').split(',');
  answers.forEach((answer, index) => {
    if (expanded.includes(String(index))) answer.open = true;
    // Restoring an open answer also queues a toggle. Only a new change
    // should move the reader from the graph or ledger back to the FAQ.
    let wasOpen = answer.open;
    answer.addEventListener('toggle', () => {
      if (answer.open === wasOpen) return;
      wasOpen = answer.open;
      syncLinks('questions');
    });
  });
  renderView();
  renderRound();
  document.documentElement.classList.add('ready');
  if (query && ['main','map','points','questions'].includes(section)) {
    syncLinks(section);
    get(section).scrollIntoView({ behavior: 'instant' });
  } else syncLinks();
  window.addEventListener('hashchange', () => syncLinks());

  function setScale(zoomed) {
    full.classList.toggle('large', zoomed);
    get('scale').textContent = zoomed ? t('适应窗口', 'Fit image') : t('原始尺寸', 'Actual size');
    media.scrollTo(0, 0);
  }
  function display(video) {
    movie.hidden = !video;
    full.hidden = video;
    get('scale').hidden = video;
    get('viewer-title').textContent = video ? t('公论 · 20 秒演示', 'Gonglun · 20 seconds') : views.find(b => b.dataset.view === active).textContent;
    get('media-note').textContent = video
      ? t('同一组消息从列表切到消息图，再折叠和展开分支。后半段用另一组测试数据演示一笔投入如何经历两轮结算。',
          'The same posts switch from list to graph. One branch folds and reopens. A separate test follows a 6-point stake through a reversal.')
      : captions[active];
    if (!video) {
      full.src = get('zoom').href;
      full.alt = captions[active];
    }
    viewer.showModal();
    setScale(false);
    get('close').focus();
    if (video) movie.play().catch(() => {
      if (!movie.error) return;
      get('media-note').textContent = t('当前浏览器无法播放视频。可在演示页切换视图和结算轮次。', 'Video unavailable. Explore the views and rounds on this page instead.');
    });
  }
  get('play').addEventListener('click', () => display(true));
  get('zoom').addEventListener('click', event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    display(false);
  });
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
})();
