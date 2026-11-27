// The dashboard is plain script: it reads window.RADAR (main.ts writes it next to
// the dashboard folder) and draws the ranked board, the filters, and a detail drawer
// for each protocol with the model's own inputs and its farm plan. It fetches nothing:
// everything on screen comes from data.js.
(function () {
  'use strict';

  var FEED = window.RADAR;
  if (!FEED) return;
  var mount = document.getElementById('board');
  var view = { q: '', category: 'all', tab: 'pre-token', sort: 'implied', dir: -1, selected: null };

  var moneyFmt = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function money(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return moneyFmt.format(n);
  }
  function pct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function ageText(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  // One function scores a row from the snapshot figures, and the page checks its
  // answer against the number board.json carries, so the page and the board visibly
  // run the same arithmetic.
  function recompute(row, mdl) {
    var rawGrowth = row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d;
    var growth = Math.min(mdl.growth_cap, Math.max(mdl.growth_floor, rawGrowth));
    var growthMult = 1 + (growth / 100) * mdl.growth_weight;
    var age = row.age_days === null || row.age_days === undefined ? mdl.unknown_age_days : row.age_days;
    var maturity = mdl.maturity_floor + (Math.min(Math.max(age, 0), mdl.maturity_days) / mdl.maturity_days) * mdl.maturity_range;
    var catMult = row.category_multiple === null || row.category_multiple === undefined ? FEED.overall_multiple : row.category_multiple;
    return Math.max(1, Math.round(row.tvl_usd * catMult * growthMult * maturity));
  }

  function h(kind, props) {
    var elm = document.createElement(kind);
    if (props) {
      Object.keys(props).forEach(function (key) {
        if (key === 'class') elm.className = props[key];
        else if (key === 'text') elm.textContent = props[key];
        else if (key === 'html') elm.innerHTML = props[key];
        else if (key.slice(0, 2) === 'on') elm.addEventListener(key.slice(2), props[key]);
        else if (props[key] !== null && props[key] !== undefined) elm.setAttribute(key, props[key]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var kid = arguments[i];
      if (kid === null || kid === undefined) continue;
      if (Array.isArray(kid)) kid.forEach(function (c) { if (c) elm.appendChild(c); });
      else if (typeof kid === 'string') elm.appendChild(document.createTextNode(kid));
      else elm.appendChild(kid);
    }
    return elm;
  }

  // The farm plan is derived the same way main.ts derives the one in board.json: the
  // category, the chains, the TVL and the age pick the action, the stake, the hold and
  // every cost and time. No protocol is treated as a special case.
  function mainChain(p) { return p.chains && p.chains.length > 0 ? p.chains[0] : 'its main chain'; }
  function stakeFor(p) {
    if (p.tvl_usd >= 5e9) return 250;
    if (p.tvl_usd >= 1e9) return 150;
    if (p.tvl_usd >= 1e8) return 100;
    return 50;
  }
  function holdFor(age) {
    if (age === null || age === undefined) return 30;
    if (age < 180) return 60;
    if (age < 365) return 45;
    return 30;
  }
  function firstAction(p, stake, net) {
    var cat = (p.category || '').toLowerCase();
    var label = p.name;
    if (cat.indexOf('lend') >= 0 || cat.indexOf('cdp') >= 0 || cat.indexOf('collateral') >= 0) return 'Supply $' + stake + ' of USDC to ' + label + ' on ' + net + ' and keep the position open.';
    if (cat.indexOf('dex') >= 0 || cat.indexOf('yield') >= 0 || cat.indexOf('leveraged farm') >= 0) return 'Provide $' + stake + ' of liquidity to ' + label + "'s main pool on " + net + ' and keep the position open.';
    if (cat.indexOf('bridge') >= 0) return 'Bridge $' + stake + ' of USDC to ' + net + ' through ' + label + ' and use the bridged funds in its app.';
    if (cat.indexOf('staking') >= 0 || cat.indexOf('restak') >= 0) return "Stake $" + stake + " of the chain's staking asset through " + label + ' and keep the receipt.';
    if (cat.indexOf('perpetual') >= 0 || cat.indexOf('derivative') >= 0) return 'Deposit $' + stake + ' of USDC as margin on ' + label + ' and open one small hedge.';
    if (cat.indexOf('prediction') >= 0) return 'Fund $' + stake + ' and place one market position on ' + label + '.';
    if (cat.indexOf('curator') >= 0 || cat.indexOf('allocator') >= 0) return 'Deposit $' + stake + ' into a ' + label + ' vault on ' + net + ' and keep the shares.';
    if (cat.indexOf('stable') >= 0) return 'Mint or deposit $' + stake + ' of the stable asset through ' + label + ' on ' + net + '.';
    if (cat.indexOf('rwa') >= 0) return "Mint $" + stake + " of the protocol's yield asset on " + net + ' and hold it.';
    if (cat.indexOf('insurance') >= 0) return 'Buy $' + stake + ' of cover from ' + label + ' on ' + net + ' and keep the policy.';
    return 'Deposit $' + stake + ' of USDC into ' + label + ' on ' + net + ' and keep the position open.';
  }
  function secondAction(p, stake, net) {
    var cat = (p.category || '').toLowerCase();
    var label = p.name;
    var small = Math.max(10, Math.round(stake / 5));
    if (cat.indexOf('lend') >= 0 || cat.indexOf('cdp') >= 0 || cat.indexOf('collateral') >= 0) return 'Borrow $' + small + ' against the supplied collateral on ' + label + ' once, then repay it the same week.';
    if (cat.indexOf('dex') >= 0 || cat.indexOf('yield') >= 0 || cat.indexOf('leveraged farm') >= 0) return 'Swap $' + small + " through " + label + "'s main pool on " + net + ' once a week.';
    if (cat.indexOf('bridge') >= 0) return 'Bridge $' + small + ' back through ' + label + ' once, so the round trip is on record.';
    if (cat.indexOf('staking') >= 0 || cat.indexOf('restak') >= 0) return 'Claim or restake the staking rewards ' + label + ' pays once, and keep the receipt.';
    if (cat.indexOf('perpetual') >= 0 || cat.indexOf('derivative') >= 0) return 'Close the hedge on ' + label + ' and open a fresh one half its size the next week.';
    if (cat.indexOf('prediction') >= 0) return 'Settle one market on ' + label + ' and place a second small position in another.';
    if (cat.indexOf('curator') >= 0 || cat.indexOf('allocator') >= 0) return 'Vote on one ' + label + ' vault proposal or rebalance, if the vault offers one.';
    if (cat.indexOf('stable') >= 0) return 'Redeem a small part of the stable position on ' + label + ' and mint it back the next week.';
    if (cat.indexOf('rwa') >= 0) return 'Claim the yield ' + label + ' paid on the position once and leave the principal in place.';
    if (cat.indexOf('insurance') >= 0) return 'File one test claim or renew the cover on ' + label + ' before it lapses.';
    return 'Do one more qualifying action in the same position, such as a deposit, a swap or a vote.';
  }
  function stepLine(step) {
    var s = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
    if (s.length > 600) s = s.slice(0, 596) + '...';
    if (s.length < 20) s = s + " Hold the position and check the protocol's own page.";
    return s;
  }
  function planSteps(p) {
    var net = mainChain(p);
    var stake = stakeFor(p);
    var hold = holdFor(p.age_days);
    return [
      { text: 'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.', cost: 'under $3 of gas for the first transaction', time: '5 minutes' },
      { text: firstAction(p, stake, net), cost: '$' + stake + ' of capital and about $' + (stake >= 150 ? 8 : 4) + ' of gas', time: '15 minutes to set up' },
      { text: secondAction(p, stake, net), cost: 'about $2 of gas a week', time: '10 minutes a week' },
      { text: 'Hold the position for at least ' + hold + ' days so the activity is counted in more than one snapshot.', cost: 'the $' + stake + ' stays in the position', time: hold + ' days' },
      { text: "Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.", cost: 'no fee to check, and never pay to claim', time: '10 minutes' },
      { text: 'Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.', cost: 'nothing but the log', time: '5 minutes' }
    ].map(stepLine);
  }

  function loadHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    if (params.get('q')) view.q = params.get('q');
    if (params.get('p')) view.selected = params.get('p');
    if (params.get('category')) view.category = params.get('category');
  }
  function saveHash() {
    var params = new URLSearchParams();
    if (view.q) params.set('q', view.q);
    if (view.category !== 'all') params.set('category', view.category);
    if (view.selected) params.set('p', view.selected);
    var next = params.toString();
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  function visibleRows() {
    var q = view.q.trim().toLowerCase();
    return FEED.rows.filter(function (r) {
      if (view.category !== 'all' && r.category !== view.category) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }
  function orderedRows(list) {
    var key = view.sort;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? Infinity : a.age_days; bv = b.age_days === null ? Infinity : b.age_days; }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }
      if (av < bv) return -view.dir;
      if (av > bv) return view.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  function topBar() {
    return h('header', { class: 'top' },
      h('div', { class: 'brand' }, h('span', { class: 'mark' }), h('span', { class: 'brand-name', text: 'Token Radar' })),
      h('div', { class: 'top-meta' },
        h('span', { text: 'Snapshot ' + FEED.as_of }),
        h('span', { text: 'DefiLlama protocol index' }),
        h('span', { text: FEED.model_version + ' model' })
      )
    );
  }

  function intro() {
    return h('section', { class: 'lede' },
      h('div', null,
        h('h1', { text: FEED.watchlist_size + ' watchlist protocols, ranked by implied value' }),
        h('p', { text: 'The watchlist is the floor: every protocol with at least $' + Math.round(FEED.floor_usd / 1e6) + 'M of TVL and no token on record. The early radar adds ' + FEED.early_size + ' pre-token protocols below that floor. Implied value is a model, not a promise.' })
      ),
      h('div', { class: 'facts' },
        h('div', { class: 'fact' }, h('span', { text: 'Watchlist covered' }), h('b', { text: FEED.watchlist_size + ' / ' + FEED.watchlist_size })),
        h('div', { class: 'fact' }, h('span', { text: 'Pre-token rows scored' }), h('b', { text: String(FEED.board_size) })),
        h('div', { class: 'fact' }, h('span', { text: 'Early rows below the floor' }), h('b', { text: String(FEED.early_size) })),
        h('div', { class: 'fact' }, h('span', { text: 'Live-token protocols set aside' }), h('b', { text: String(FEED.live_size) }))
      )
    );
  }

  function filters() {
    var categories = Array.from(new Set(FEED.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var search = h('input', { type: 'search', id: 'q', placeholder: 'Search name, category or chain', value: view.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { view.q = search.value; saveHash(); draw(); });
    var select = h('select', { id: 'category', 'aria-label': 'Filter by category' },
      h('option', { value: 'all', text: 'All categories' }),
      categories.map(function (c) { return h('option', { value: c, text: c, selected: c === view.category ? 'selected' : null }); })
    );
    select.addEventListener('change', function () { view.category = select.value; saveHash(); draw(); });
    var pre = h('button', { type: 'button', 'aria-pressed': view.tab === 'pre-token' ? 'true' : 'false', text: 'Pre-token', onclick: function () { view.tab = 'pre-token'; draw(); } });
    var live = h('button', { type: 'button', 'aria-pressed': view.tab === 'live' ? 'true' : 'false', text: 'Live token', onclick: function () { view.tab = 'live'; draw(); } });
    return h('div', { class: 'controls' },
      h('div', { class: 'field' }, h('label', { for: 'q', text: 'Search' }), search),
      h('div', { class: 'field' }, h('label', { for: 'category', text: 'Category' }), select),
      h('div', { class: 'field' }, h('span', { class: 'sub', text: 'Token status' }), h('div', { class: 'tabs' }, pre, live)),
      h('span', { class: 'count', text: view.tab === 'pre-token' ? visibleRows().length + ' rows shown' : FEED.live.length + ' live-token protocols' })
    );
  }

  function sortCell(key, label) {
    return h('th', { scope: 'col' },
      h('button', { type: 'button', onclick: function () { if (view.sort === key) view.dir = -view.dir; else { view.sort = key; view.dir = -1; } draw(); } },
        label,
        view.sort === key ? h('span', { 'aria-hidden': 'true', text: view.dir < 0 ? ' v' : ' ^' }) : null
      )
    );
  }

  function board() {
    var list = orderedRows(visibleRows());
    if (list.length === 0) {
      return h('div', { class: 'panel' }, h('div', { class: 'empty' },
        h('h2', { text: 'No protocol matches that filter' }),
        h('p', { text: 'Clear the search or pick another category to see the board again.' }),
        h('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () { view.q = ''; view.category = 'all'; saveHash(); draw(); } })
      ));
    }
    var max = list[0].implied_value_usd || 1;
    var tbody = h('tbody');
    list.forEach(function (r) {
      var growth = r.change_7d === null ? 'n/a' : pct(r.change_7d);
      var growthClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      var tr = h('tr', {
        'data-selected': view.selected === r.slug ? 'true' : 'false',
        tabindex: '0',
        onclick: function () { showDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); showDetail(r.slug); } }
      },
        h('td', { class: 'num', text: String(r.rank) }),
        h('td', null, h('div', { class: 'name' },
          h('b', { text: r.name }),
          h('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') })
        )),
        h('td', { class: 'num', text: money(r.tvl_usd) }),
        h('td', { class: 'num ' + growthClass, text: growth }),
        h('td', { class: 'num', text: ageText(r.age_days) }),
        h('td', null, h('div', { class: 'implied' },
          h('div', { class: 'bar', 'aria-hidden': 'true' }, h('i', { style: 'width:' + Math.max(3, Math.round((r.implied_value_usd / max) * 100)) + '%' })),
          h('span', { class: 'num', text: money(r.implied_value_usd) })
        )),
        h('td', null, h('span', { class: 'status', text: 'no token' }))
      );
      tbody.appendChild(tr);
    });
    return h('div', { class: 'panel' },
      h('div', { class: 'table-wrap' },
        h('table', null,
          h('caption', { class: 'sub', text: 'Pre-token protocols, strongest implied value first. Select a row for its model and farm plan.' }),
          h('thead', null, h('tr', null,
            sortCell('implied', 'Rank'),
            sortCell('name', 'Protocol'),
            sortCell('tvl', 'TVL'),
            sortCell('growth', '7d'),
            sortCell('age', 'Age'),
            sortCell('implied', 'Implied value'),
            h('th', { scope: 'col', text: 'Token' })
          )),
          tbody
        )
      )
    );
  }

  function liveBoard() {
    var tbody = h('tbody');
    FEED.live.forEach(function (r) {
      tbody.appendChild(h('tr', null,
        h('td', { class: 'num', text: 'live' }),
        h('td', null, h('div', { class: 'name' }, h('b', { text: r.name }), h('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') }))),
        h('td', { class: 'num', text: money(r.tvl_usd) }),
        h('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: pct(r.change_7d) }),
        h('td', { class: 'num', text: money(r.mcap_usd) }),
        h('td', null, h('span', { class: 'status', text: 'already trades' }))
      ));
    });
    return h('div', { class: 'panel' },
      h('div', { class: 'table-wrap' },
        h('table', null,
          h('caption', { class: 'sub', text: 'Token live: these protocols already trade, so their market cap is a fact, not a model. They are set aside from the pre-token ranking.' }),
          h('thead', null, h('tr', null, h('th', { scope: 'col', text: 'Status' }), h('th', { scope: 'col', text: 'Protocol' }), h('th', { scope: 'col', text: 'TVL' }), h('th', { scope: 'col', text: '7d' }), h('th', { scope: 'col', text: 'Market cap' }), h('th', { scope: 'col', text: 'Token' }))),
          tbody
        )
      )
    );
  }

  function modelNote() {
    var mdl = FEED.model;
    var mults = Object.keys(FEED.category_multiples || {}).sort();
    var multRows = mults.map(function (c) {
      return h('div', null, h('span', { text: c }), h('b', { class: 'num', text: FEED.category_multiples[c].toFixed(2) + 'x' }));
    });
    return h('section', { class: 'panel model' },
      h('h2', { text: 'How implied value is computed' }),
      h('p', { class: 'sub', text: 'Every row is scored by one function of the snapshot figures. No protocol name is special-cased, and no row is hand-picked.' }),
      h('div', { class: 'formula' },
        'implied = round( tvl_usd x categoryMultiple x (1 + clamp(change_7d, ' + mdl.growth_floor + ', ' + mdl.growth_cap + ') / 100 x ' + mdl.growth_weight + ') x (' + mdl.maturity_floor + ' + min(age_days, ' + mdl.maturity_days + ') / ' + mdl.maturity_days + ' x ' + mdl.maturity_range + ') )'
      ),
      h('p', { class: 'sub', text: 'categoryMultiple is the median FDV/TVL of the live-token protocols in the row\u2019s own category, winsorized to [' + mdl.ratio_floor + ', ' + mdl.ratio_cap + '] and shrunk toward the overall median ' + FEED.overall_multiple.toFixed(2) + 'x (weight ' + mdl.shrink_weight + '), so a thin category cannot run away on one outlier. Categories with no live peer use the overall median. TVL and seven-day growth come from the snapshot. Age is the time since the protocol was first listed, the best record of how long it has run with no token; an unlisted age uses ' + mdl.unknown_age_days + ' days. The early radar is every pre-token protocol below the watchlist floor that passes the house\u2019s own exclusion rule, and the live-token protocols are set aside with their market caps shown.' }),
      h('h3', { text: 'Category multiples (median FDV/TVL of live peers, shrunk toward the overall median)' }),
      h('div', { class: 'equation' }, multRows)
    );
  }

  var detailDlg = h('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  detailDlg.addEventListener('close', function () { view.selected = null; saveHash(); });

  function showDetail(slug) {
    var row = FEED.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    view.selected = slug;
    saveHash();
    detailDlg.textContent = '';
    var steps = planSteps(row);
    detailDlg.appendChild(h('div', { class: 'detail-head' },
      h('div', null,
        h('span', { class: 'brand-name', text: 'Rank ' + row.rank + ' of ' + FEED.board_size }),
        h('h2', { id: 'detail-title', text: row.name }),
        h('p', { class: 'sub', text: (row.category || 'Other') + ' on ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain') })
      ),
      h('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { detailDlg.close(); } })
    ));
    detailDlg.appendChild(h('section', { class: 'detail-section' },
      h('h3', { text: 'Implied value' }),
      h('div', { class: 'equation' },
        h('div', null, h('span', { text: 'TVL' }), h('b', { class: 'num', text: money(row.tvl_usd) })),
        h('div', null, h('span', { text: 'Category multiple (' + (row.category || 'Other') + ')' }), h('b', { class: 'num', text: String(row.category_multiple) + 'x' })),
        h('div', null, h('span', { text: 'Seven-day growth' }), h('b', { class: 'num', text: pct(row.change_7d) })),
        h('div', null, h('span', { text: 'Age with no token' }), h('b', { class: 'num', text: ageText(row.age_days) })),
        h('div', null, h('span', { text: 'Growth multiplier' }), h('b', { class: 'num', text: String(row.growth_multiplier) })),
        h('div', null, h('span', { text: 'Maturity multiplier' }), h('b', { class: 'num', text: String(row.maturity_multiplier) })),
        h('div', null, h('span', { text: 'Implied value' }), h('b', { class: 'num', text: money(row.implied_value_usd) }))
      ),
      h('p', { class: 'sub', text: 'Model ' + FEED.model_version + ': the same function scores every protocol. The page recomputes this row as ' + money(recompute(row, FEED.model)) + (recompute(row, FEED.model) === row.implied_value_usd ? ', the same number board.json carries.' : ', which differs from the board: the data would be stale.') + ' This is an estimate, not a price.' })
    ));
    detailDlg.appendChild(h('section', { class: 'detail-section' },
      h('h3', { text: 'Farm plan' }),
      h('ol', { class: 'steps' }, steps.map(function (s) {
        var at = s.indexOf(' Cost: ');
        var action = at >= 0 ? s.slice(0, at) : s;
        var tail = at >= 0 ? s.slice(at + 1) : '';
        return h('li', null, h('b', { text: action }), h('span', { class: 'cost', text: tail }));
      }))
    ));
    if (typeof detailDlg.showModal === 'function') {
      if (!detailDlg.open) detailDlg.showModal();
    } else {
      detailDlg.setAttribute('open', '');
    }
  }

  function draw() {
    mount.textContent = '';
    var shell = h('div', { class: 'shell' });
    shell.appendChild(topBar());
    shell.appendChild(intro());
    shell.appendChild(filters());
    shell.appendChild(view.tab === 'pre-token' ? board() : liveBoard());
    if (view.tab === 'pre-token') shell.appendChild(modelNote());
    mount.appendChild(shell);
    mount.setAttribute('aria-busy', 'false');
    if (!detailDlg.isConnected) mount.appendChild(detailDlg);
    if (view.selected) showDetail(view.selected);
  }

  loadHash();
  draw();
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && detailDlg.open) detailDlg.close();
  });
})();
