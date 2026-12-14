(function () {
  'use strict';

  // us-atlas topojson keys states by numeric FIPS code; congress.gov gives
  // sponsor state as a 2-letter USPS code. This joins the two.
  var FIPS_TO_USPS = {
    '01': 'AL', '02': 'AK', '04': 'AZ', '05': 'AR', '06': 'CA', '08': 'CO',
    '09': 'CT', '10': 'DE', '11': 'DC', '12': 'FL', '13': 'GA', '15': 'HI',
    '16': 'ID', '17': 'IL', '18': 'IN', '19': 'IA', '20': 'KS', '21': 'KY',
    '22': 'LA', '23': 'ME', '24': 'MD', '25': 'MA', '26': 'MI', '27': 'MN',
    '28': 'MS', '29': 'MO', '30': 'MT', '31': 'NE', '32': 'NV', '33': 'NH',
    '34': 'NJ', '35': 'NM', '36': 'NY', '37': 'NC', '38': 'ND', '39': 'OH',
    '40': 'OK', '41': 'OR', '42': 'PA', '44': 'RI', '45': 'SC', '46': 'SD',
    '47': 'TN', '48': 'TX', '49': 'UT', '50': 'VT', '51': 'VA', '53': 'WA',
    '54': 'WV', '55': 'WI', '56': 'WY'
  };

  var STATE_NAME_LOOKUP = {
    AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California',
    CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', FL: 'Florida', GA: 'Georgia',
    HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa',
    KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland',
    MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri',
    MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey',
    NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio',
    OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina',
    SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont',
    VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
    DC: 'District of Columbia', PR: 'Puerto Rico', GU: 'Guam', VI: 'Virgin Islands',
    AS: 'American Samoa', MP: 'Northern Mariana Islands'
  };

  var STAGE_LABEL = {
    introduced: 'Introduced',
    referred_to_committee: 'Referred to committee',
    reported_by_committee: 'Advanced in committee',
    passed_one_chamber: 'Passed one chamber',
    passed_both_chambers: 'Passed both chambers',
    presented_to_president: 'Presented to President',
    became_law: 'Became law',
    vetoed: 'Vetoed'
  };

  // Least-to-most-advanced order, matching data.funnel (which ships
  // most-advanced-first) reversed.
  var PIPELINE = [
    'introduced',
    'referred_to_committee',
    'reported_by_committee',
    'passed_one_chamber',
    'passed_both_chambers',
    'presented_to_president'
  ];

  var DIE_LABEL = {
    introduced: 'Died — no further action',
    referred_to_committee: 'Died in committee',
    reported_by_committee: 'Died — no floor vote',
    passed_one_chamber: 'Died — other chamber never acted'
  };

  // Stacking order for the cumulative flow chart: each die-off stage as its
  // own layer (in the order bills actually drop out), then the still-active
  // band, then the two terminal outcomes.
  var CUMULATIVE_LAYERS = [
    { key: 'die_introduced', dieStage: 'introduced', label: 'Died — no further action', color: 'var(--die-introduced)' },
    { key: 'die_referred_to_committee', dieStage: 'referred_to_committee', label: 'Died in committee', color: 'var(--die-referred)' },
    { key: 'die_reported_by_committee', dieStage: 'reported_by_committee', label: 'Died — no floor vote', color: 'var(--die-committee)' },
    { key: 'die_passed_one_chamber', dieStage: 'passed_one_chamber', label: 'Died — other chamber never acted', color: 'var(--die-passed-one)' },
    { key: 'continuing', label: 'Still active at this stage', color: 'var(--accent)' },
    { key: 'vetoed', label: 'Vetoed', color: 'var(--veto)' },
    { key: 'became_law', label: 'Became law', color: 'var(--law)' }
  ];

  var DIE_NOTE = {
    introduced: 'No recorded action beyond introduction.',
    referred_to_committee: 'Assigned to a committee, then nothing further recorded: no hearing, no markup, no vote.',
    reported_by_committee: 'Had real committee activity — a hearing, markup, or report — but never got a floor vote.',
    passed_one_chamber: 'Passed a floor vote in its own chamber, but the other chamber never acted on it.'
  };

  var subtitleEl = document.getElementById('subtitle');
  var sankeyEl = document.getElementById('sankey');
  var cumulativeFlowEl = document.getElementById('cumulative-flow');
  var cumulativeFlowLegendEl = document.getElementById('cumulative-flow-legend');
  var detailEl = document.getElementById('detail');
  var btnSankey = document.getElementById('btn-sankey');
  var btnTiming = document.getElementById('btn-timing');
  var btnImpact = document.getElementById('btn-impact');
  var viewSankey = document.getElementById('view-sankey');
  var viewTiming = document.getElementById('view-timing');
  var viewImpact = document.getElementById('view-impact');
  var timingChartEl = document.getElementById('timing-chart');
  var timingLegendEl = document.getElementById('timing-legend');
  var timingScatterEl = document.getElementById('timing-scatter');
  var scatterPopupEl = document.getElementById('scatter-popup');
  var btnScatterReset = document.getElementById('btn-scatter-reset');
  var btnScatterZoomIn = document.getElementById('btn-scatter-zoom-in');
  var btnScatterZoomOut = document.getElementById('btn-scatter-zoom-out');
  var timingParetoEl = document.getElementById('timing-pareto');
  var btnParetoToggle = document.getElementById('btn-pareto-toggle');
  var impactMapEl = document.getElementById('impact-map');
  var impactPolicyEl = document.getElementById('impact-policy');
  var impactPartyEl = document.getElementById('impact-party');
  var impactTotalEl = document.getElementById('impact-total');
  var impactCostCaptionEl = document.getElementById('impact-cost-caption');
  var impactTerritoriesEl = document.getElementById('impact-territories');

  var PARTY_NAME = { D: 'Democrat', R: 'Republican', I: 'Independent', L: 'Libertarian', Unknown: 'Unknown' };
  var PARTY_COLOR = { D: '#1a4cc8', R: '#c0392b', I: '#8a6d3b', L: '#6b6b66', Unknown: '#a8a89f' };

  // Stacking order for the timing histogram: died-earliest at the bottom,
  // became_law/vetoed at the top.
  var TIMING_STAGE_ORDER = [
    'introduced', 'referred_to_committee', 'reported_by_committee',
    'passed_one_chamber', 'passed_both_chambers', 'presented_to_president',
    'vetoed', 'became_law'
  ];
  var TIMING_STAGE_COLOR = {
    introduced: 'var(--die-introduced)',
    referred_to_committee: 'var(--die-referred)',
    reported_by_committee: 'var(--die-committee)',
    passed_one_chamber: 'var(--die-passed-one)',
    passed_both_chambers: 'var(--passed-both)',
    presented_to_president: 'var(--presented)',
    vetoed: 'var(--veto)',
    became_law: 'var(--law)'
  };
  var TIMING_STAGE_LEGEND_LABEL = {
    introduced: 'Died — no further action',
    referred_to_committee: 'Died in committee',
    reported_by_committee: 'Died — no floor vote',
    passed_one_chamber: 'Died — other chamber never acted',
    passed_both_chambers: 'Passed both chambers',
    presented_to_president: 'Presented to President',
    vetoed: 'Vetoed',
    became_law: 'Became law'
  };

  var billData = null;
  var impactData = null;
  var usStates = null; // topojson feature collection, fetched once
  var policyAreaColorScale = null;
  var activeStages = null; // Set of stage keys currently shown in the timing views
  var cumulativeFlowActiveLayers = null; // Set of layer keys currently shown in the cumulative flow chart
  var paretoVisible = true;

  fetch('data/bill_flow.json')
    .then(function (r) { return r.json(); })
    .then(function (data) {
      billData = data;
      subtitleEl.textContent =
        'Where the ' + data.total_bills.toLocaleString() + ' bills introduced in the ' +
        ordinal(data.congress) + ' Congress actually ended up, based on the congress.gov API.';
      drawSankey(data);
      drawCumulativeFlow(data);
      window.addEventListener('resize', debounce(function () {
        if (!viewSankey.hidden) { drawSankey(data); drawCumulativeFlow(data); }
        if (!viewTiming.hidden) redrawTimingViews();
        if (!viewImpact.hidden && impactData) drawMap(impactData);
      }, 200));
    })
    .catch(function (err) {
      subtitleEl.textContent = 'Could not load bill flow data.';
      console.error(err);
    });

  btnSankey.addEventListener('click', function () { showView('sankey'); });
  btnTiming.addEventListener('click', function () { showView('timing'); });
  btnImpact.addEventListener('click', function () { showView('impact'); });

  function showView(name) {
    btnSankey.setAttribute('aria-pressed', String(name === 'sankey'));
    btnTiming.setAttribute('aria-pressed', String(name === 'timing'));
    btnImpact.setAttribute('aria-pressed', String(name === 'impact'));
    viewSankey.hidden = name !== 'sankey';
    viewTiming.hidden = name !== 'timing';
    viewImpact.hidden = name !== 'impact';
    detailEl.hidden = true;
    // Redraw in case the container was hidden (0 width) on first load.
    if (name === 'sankey' && billData) {
      drawSankey(billData);
      drawCumulativeFlow(billData);
    } else if (name === 'timing' && billData) {
      if (!activeStages) initTimingViews(billData);
      redrawTimingViews();
    } else if (name === 'impact') {
      loadImpact();
    }
  }

  function initTimingViews(data) {
    var hist = data.duration_histogram;
    activeStages = new Set();
    TIMING_STAGE_ORDER.forEach(function (k) {
      var total = hist.bins.reduce(function (s, b) { return s + (b.counts[k] || 0); }, 0);
      if (total > 0) activeStages.add(k);
    });
    buildTimingLegend(hist);

    btnParetoToggle.addEventListener('click', function () {
      paretoVisible = !paretoVisible;
      timingParetoEl.hidden = !paretoVisible;
      btnParetoToggle.setAttribute('aria-pressed', String(paretoVisible));
      btnParetoToggle.textContent = paretoVisible ? 'Hide Pareto chart' : 'Show Pareto chart';
    });
  }

  function redrawTimingViews() {
    if (!billData) return;
    drawHistogram(billData.duration_histogram);
    drawScatter(billData);
    if (paretoVisible) drawPareto(billData.duration_histogram);
  }

  function buildTimingLegend(hist) {
    timingLegendEl.innerHTML = '';
    TIMING_STAGE_ORDER.forEach(function (k) {
      var total = hist.bins.reduce(function (s, b) { return s + (b.counts[k] || 0); }, 0);
      if (total === 0) return;
      var item = document.createElement('button');
      item.type = 'button';
      item.className = 'timing-legend__item';
      item.setAttribute('aria-pressed', String(activeStages.has(k)));
      var sw = document.createElement('span');
      sw.className = 'timing-legend__swatch';
      sw.style.background = TIMING_STAGE_COLOR[k];
      var label = document.createElement('span');
      label.textContent = TIMING_STAGE_LEGEND_LABEL[k];
      item.appendChild(sw);
      item.appendChild(label);
      item.addEventListener('click', function () {
        if (activeStages.has(k)) { activeStages.delete(k); } else { activeStages.add(k); }
        item.setAttribute('aria-pressed', String(activeStages.has(k)));
        redrawTimingViews();
      });
      timingLegendEl.appendChild(item);
    });
  }

  function loadImpact() {
    var dataReady = impactData ? Promise.resolve(impactData) : fetch('data/impact.json').then(function (r) { return r.json(); });
    var mapReady = usStates ? Promise.resolve(usStates) :
      fetch('https://cdn.jsdelivr.net/npm/us-atlas@3/states-10m.json').then(function (r) { return r.json(); });

    Promise.all([dataReady, mapReady])
      .then(function (results) {
        impactData = results[0];
        if (!usStates) {
          var topo = results[1];
          usStates = topojson.feature(topo, topo.objects.states).features;
        }
        renderImpact(impactData);
      })
      .catch(function (err) {
        impactMapEl.innerHTML = '<p style="text-align:center;color:var(--muted);margin-top:60px;">Could not load impact data.</p>';
        console.error(err);
      });
  }

  function buildGraph(data) {
    var funnelByKey = {};
    data.funnel.forEach(function (f) { funnelByKey[f.key] = f.count; });
    var vetoedCount = data.vetoed_count || 0;
    var becameLaw = funnelByKey.became_law;

    var nodes = [];
    var nodeIndex = {};
    function addNode(id, label, count, kind) {
      if (nodeIndex[id] !== undefined) return nodeIndex[id];
      nodeIndex[id] = nodes.length;
      nodes.push({ id: id, label: label, count: count, kind: kind });
      return nodeIndex[id];
    }

    var links = [];

    for (var i = 0; i < PIPELINE.length - 1; i++) {
      var fromKey = PIPELINE[i];
      var toKey = PIPELINE[i + 1];
      var fromTotal = funnelByKey[fromKey];
      var continuing = funnelByKey[toKey];
      var died = fromTotal - continuing;

      var fromIdx = addNode(fromKey, STAGE_LABEL[fromKey], fromTotal, 'stage');
      var toIdx = addNode(toKey, STAGE_LABEL[toKey], continuing, 'stage');

      links.push({
        // d3-sankey needs a positive value even in the (unseen in this
        // dataset) case where nothing continues to the next stage.
        source: fromIdx, target: toIdx, value: continuing > 0 ? continuing : 1,
        realValue: continuing, kind: 'continue', from: fromKey, to: toKey
      });

      if (died > 0) {
        var dieIdx = addNode('die_' + fromKey, DIE_LABEL[fromKey], died, 'die');
        links.push({ source: fromIdx, target: dieIdx, value: died, realValue: died, kind: 'die', from: fromKey });
      }
    }

    // Terminal split: presented_to_president -> became_law / vetoed
    var presentedIdx = nodeIndex.presented_to_president;
    var lawIdx = addNode('became_law', STAGE_LABEL.became_law, becameLaw, 'law');
    links.push({ source: presentedIdx, target: lawIdx, value: becameLaw, realValue: becameLaw, kind: 'law' });

    if (vetoedCount > 0) {
      var vetoIdx = addNode('vetoed', STAGE_LABEL.vetoed, vetoedCount, 'veto');
      links.push({ source: presentedIdx, target: vetoIdx, value: vetoedCount, realValue: vetoedCount, kind: 'veto' });
    }

    // The leading "Introduced" node has no incoming links, so its count
    // wasn't set by the loop above — set it directly from the total.
    nodes[nodeIndex.introduced].count = data.total_bills;

    return { nodes: nodes, links: links, total: data.total_bills };
  }

  function drawSankey(data) {
    var width = sankeyEl.clientWidth;
    var height = sankeyEl.clientHeight;
    if (!width || !height) return;

    sankeyEl.innerHTML = '';

    var graph = buildGraph(data);

    var sankeyLayout = d3.sankey()
      .nodeId(function (d) { return d.index; })
      .nodeWidth(14)
      .nodePadding(28)
      .extent([[8, 12], [width - 8, height - 12]]);

    var nodesForLayout = graph.nodes.map(function (n, i) {
      return Object.assign({}, n, { index: i });
    });
    var linksForLayout = graph.links.map(function (l) {
      return Object.assign({}, l);
    });

    var sankeyGraph;
    try {
      sankeyGraph = sankeyLayout({
        nodes: nodesForLayout.map(function (n) { return Object.assign({}, n); }),
        links: linksForLayout
      });
    } catch (e) {
      console.error('Sankey layout failed', e);
      return;
    }

    var svg = d3.select(sankeyEl).append('svg')
      .attr('viewBox', '0 0 ' + width + ' ' + height)
      .attr('preserveAspectRatio', 'xMidYMid meet');

    var linkGroup = svg.append('g').attr('fill', 'none');

    var linkClass = {
      continue: 'sankey-link sankey-link--continue',
      die: 'sankey-link sankey-link--die',
      law: 'sankey-link sankey-link--law',
      veto: 'sankey-link sankey-link--veto'
    };

    linkGroup.selectAll('path')
      .data(sankeyGraph.links)
      .join('path')
      .attr('class', function (d) { return linkClass[d.kind]; })
      .attr('d', d3.sankeyLinkHorizontal())
      .attr('stroke-width', function (d) { return Math.max(1, d.width); })
      .on('click', function (event, d) { showLinkDetail(d); })
      .append('title')
      .text(function (d) {
        return d.realValue.toLocaleString() + ' bills';
      });

    var nodeGroup = svg.append('g');

    var node = nodeGroup.selectAll('g')
      .data(sankeyGraph.nodes)
      .join('g')
      .attr('class', 'sankey-node')
      .on('click', function (event, d) { showNodeDetail(d, graph.total); });

    var nodeFill = {
      stage: 'var(--accent)',
      die: 'var(--die)',
      law: 'var(--law)',
      veto: 'var(--veto)'
    };

    node.append('rect')
      .attr('x', function (d) { return d.x0; })
      .attr('y', function (d) { return d.y0; })
      .attr('height', function (d) { return Math.max(1, d.y1 - d.y0); })
      .attr('width', function (d) { return d.x1 - d.x0; })
      .attr('fill', function (d) { return nodeFill[d.kind]; })
      .attr('rx', 2);

    var labelParts = node.append('text')
      .attr('y', function (d) { return (d.y1 + d.y0) / 2; })
      .attr('x', function (d) { return d.x0 < width / 2 ? d.x1 + 8 : d.x0 - 8; })
      .attr('text-anchor', function (d) { return d.x0 < width / 2 ? 'start' : 'end'; })
      .attr('dominant-baseline', 'middle');

    labelParts.each(function (d) {
      var el = d3.select(this);
      el.append('tspan').attr('x', el.attr('x')).attr('dy', '-0.35em').text(d.label);
      el.append('tspan').attr('class', 'sankey-node__count')
        .attr('x', el.attr('x')).attr('dy', '1.25em').text(d.count.toLocaleString());
    });
  }

  // A stacked-area reading of the same numbers behind the Sankey, running
  // as a cumulative total left to right: each die-off stage gets its own
  // layer (matching the Sankey's individual die branches), stacking up and
  // staying flat once those bills are out, with the still-active band
  // (blue) resolving into became_law/vetoed only at the final point.
  function drawCumulativeFlow(data) {
    var width = cumulativeFlowEl.clientWidth;
    var height = cumulativeFlowEl.clientHeight;
    if (!width || !height) return;
    cumulativeFlowEl.innerHTML = '';

    var timelineRows = data.bill_timeline;
    if (!timelineRows || !timelineRows.length) return;
    if (!codeToStage) {
      codeToStage = {};
      Object.keys(data.stage_codes || {}).forEach(function (k) { codeToStage[data.stage_codes[k]] = k; });
    }
    var total = data.total_bills;

    // Each bill's own introduced/resolved day, from the same per-bill
    // timeline data the scatterplot uses — not the stage funnel, so the
    // x-axis is real elapsed days in the session, not abstract stages.
    var bills = timelineRows.map(function (row) {
      return { introduced: row[0], resolved: row[0] + row[1], stage: codeToStage[row[2]] };
    });
    var maxDay = d3.max(bills, function (b) { return b.resolved; });
    var stepDays = Math.max(7, Math.ceil(maxDay / 50));
    var sampleDays = [];
    for (var d0 = 0; d0 < maxDay; d0 += stepDays) sampleDays.push(d0);
    sampleDays.push(maxDay);

    var days = sampleDays.map(function (d) {
      var row = { day: d };
      CUMULATIVE_LAYERS.forEach(function (layer) { row[layer.key] = 0; });
      bills.forEach(function (b) {
        if (b.introduced > d) return; // not yet introduced as of this day
        if (b.resolved > d) { row.continuing++; return; }
        if (b.stage === 'vetoed') { row.vetoed++; }
        else if (b.stage === 'became_law') { row.became_law++; }
        else {
          var layer = CUMULATIVE_LAYERS.filter(function (l) { return l.dieStage === b.stage; })[0];
          if (layer) row[layer.key]++;
        }
      });
      return row;
    });

    if (!cumulativeFlowActiveLayers) {
      cumulativeFlowActiveLayers = new Set(CUMULATIVE_LAYERS.map(function (l) { return l.key; }));
    }
    var activeLayers = CUMULATIVE_LAYERS.filter(function (l) { return cumulativeFlowActiveLayers.has(l.key); });

    buildCumulativeFlowLegend(data);

    if (!activeLayers.length) {
      cumulativeFlowEl.innerHTML = '<p style="text-align:center;color:var(--muted);margin-top:60px;">No layers selected — click a legend item below to show one.</p>';
      return;
    }

    var seriesKeys = activeLayers.map(function (l) { return l.key; });
    var stack = d3.stack().keys(seriesKeys).order(d3.stackOrderNone).offset(d3.stackOffsetNone);
    var stacked = stack(days);

    var margin = { top: 16, right: 16, bottom: 36, left: 56 };
    var innerW = width - margin.left - margin.right;
    var innerH = height - margin.top - margin.bottom;

    var maxY = d3.max(days, function (r) {
      return seriesKeys.reduce(function (s, k) { return s + (r[k] || 0); }, 0);
    });

    var x = d3.scaleLinear().domain([0, maxDay]).range([0, innerW]);
    var y = d3.scaleLinear().domain([0, maxY]).nice().range([innerH, 0]);

    var svg = d3.select(cumulativeFlowEl).append('svg')
      .attr('viewBox', '0 0 ' + width + ' ' + height)
      .attr('preserveAspectRatio', 'xMidYMid meet');
    var g = svg.append('g').attr('transform', 'translate(' + margin.left + ',' + margin.top + ')');

    var area = d3.area()
      .x(function (d, i) { return x(days[i].day); })
      .y0(function (d) { return y(d[0]); })
      .y1(function (d) { return y(d[1]); })
      .curve(d3.curveMonotoneX);

    var layerByKey = {};
    CUMULATIVE_LAYERS.forEach(function (l) { layerByKey[l.key] = l; });

    g.selectAll('path.flow-band')
      .data(stacked)
      .join('path')
      .attr('class', function (d) { return 'flow-band flow-band--' + d.key; })
      .style('fill', function (d) { return layerByKey[d.key].color; })
      .attr('d', area)
      .on('click', function (event, d) {
        var last = d[d.length - 1];
        var count = last[1] - last[0];
        var pct = total ? (count / total * 100) : 0;
        render(layerByKey[d.key].label, count, pct, cumulativeFlowNote(d.key));
      })
      .append('title')
      .text(function (d) {
        var last = d[d.length - 1];
        return layerByKey[d.key].label + ': ' + (last[1] - last[0]).toLocaleString() + ' bills';
      });

    var xAxis = d3.axisBottom(x).ticks(8).tickFormat(function (d) { return d + 'd'; });
    g.append('g').attr('class', 'axis').attr('transform', 'translate(0,' + innerH + ')').call(xAxis);
    g.append('g').attr('class', 'axis').call(d3.axisLeft(y).ticks(5).tickFormat(d3.format('~s')));
  }

  function buildCumulativeFlowLegend(data) {
    cumulativeFlowLegendEl.innerHTML = '';
    CUMULATIVE_LAYERS.forEach(function (layer) {
      var item = document.createElement('button');
      item.type = 'button';
      item.className = 'timing-legend__item';
      item.setAttribute('aria-pressed', String(cumulativeFlowActiveLayers.has(layer.key)));
      var sw = document.createElement('span');
      sw.className = 'timing-legend__swatch';
      sw.style.background = layer.color;
      var label = document.createElement('span');
      label.textContent = layer.label;
      item.appendChild(sw);
      item.appendChild(label);
      item.addEventListener('click', function () {
        if (cumulativeFlowActiveLayers.has(layer.key)) {
          cumulativeFlowActiveLayers.delete(layer.key);
        } else {
          cumulativeFlowActiveLayers.add(layer.key);
        }
        drawCumulativeFlow(data);
      });
      cumulativeFlowLegendEl.appendChild(item);
    });
  }

  function cumulativeFlowNote(key) {
    if (key === 'die_introduced') return DIE_NOTE.introduced;
    if (key === 'die_referred_to_committee') return DIE_NOTE.referred_to_committee;
    if (key === 'die_reported_by_committee') return DIE_NOTE.reported_by_committee;
    if (key === 'die_passed_one_chamber') return DIE_NOTE.passed_one_chamber;
    if (key === 'continuing') return 'Bills that had reached at least this stage as of their most recent recorded action, and whose outcome (law or veto) isn\'t determined yet at this point in the chart.';
    if (key === 'became_law') return 'Signed by the President, or allowed to become law without a signature.';
    if (key === 'vetoed') return 'Rejected by the President. A veto can still be overridden by a two-thirds vote in both chambers.';
    return '';
  }

  function showNodeDetail(d, total) {
    var pct = total ? (d.count / total * 100) : 0;
    var note = d.kind === 'die' ? (DIE_NOTE[d.id.replace('die_', '')] || '')
      : d.kind === 'law' ? 'Signed by the President, or allowed to become law without a signature.'
      : d.kind === 'veto' ? 'Rejected by the President. A veto can still be overridden by a two-thirds vote in both chambers.'
      : '';
    render(d.label, d.count, pct, note);
  }

  function showLinkDetail(d) {
    var srcLabel = d.source.label || '';
    var tgtLabel = d.target.label || '';
    var note = d.kind === 'die' ? 'These bills stopped here — this was the furthest their most recent recorded action reached.'
      : d.kind === 'law' ? 'Signed by the President, or allowed to become law without a signature.'
      : d.kind === 'veto' ? 'Rejected by the President.'
      : 'Continued on to the next stage.';
    render(srcLabel + ' → ' + tgtLabel, d.realValue, null, note);
  }

  function render(title, count, pct, note) {
    detailEl.hidden = false;
    detailEl.innerHTML = '';
    var h3 = document.createElement('h3');
    h3.textContent = title + ' — ' + count.toLocaleString() + ' bills' +
      (pct != null ? ' (' + pct.toFixed(1) + '% of all introduced)' : '');
    var p = document.createElement('p');
    p.textContent = note;
    detailEl.appendChild(h3);
    detailEl.appendChild(p);
  }

  function drawHistogram(hist) {
    if (!hist || !hist.bins || !hist.bins.length) return;
    var width = timingChartEl.clientWidth;
    var height = timingChartEl.clientHeight;
    if (!width || !height) return;
    timingChartEl.innerHTML = '';

    var margin = { top: 16, right: 16, bottom: 36, left: 46 };
    var innerW = width - margin.left - margin.right;
    var innerH = height - margin.top - margin.bottom;

    var bins = hist.bins;
    var keys = TIMING_STAGE_ORDER.filter(function (k) {
      return activeStages.has(k) && bins.some(function (b) { return (b.counts[k] || 0) > 0; });
    });

    if (!keys.length) {
      timingChartEl.innerHTML = '<p style="text-align:center;color:var(--muted);margin-top:60px;">No outcomes selected — click a legend item below to show one.</p>';
      return;
    }

    var stackGen = d3.stack().keys(keys).value(function (d, key) { return d.counts[key] || 0; });
    var series = stackGen(bins);

    var indices = bins.map(function (_, i) { return i; });
    var x = d3.scaleBand().domain(indices).range([0, innerW]).padding(0.15);
    var maxY = d3.max(bins, function (b) {
      return keys.reduce(function (s, k) { return s + (b.counts[k] || 0); }, 0);
    });
    var y = d3.scaleLinear().domain([0, maxY]).nice().range([innerH, 0]);

    var svg = d3.select(timingChartEl).append('svg')
      .attr('viewBox', '0 0 ' + width + ' ' + height)
      .attr('preserveAspectRatio', 'xMidYMid meet');

    var g = svg.append('g').attr('transform', 'translate(' + margin.left + ',' + margin.top + ')');

    var layer = g.selectAll('g.layer')
      .data(series)
      .join('g')
      .attr('fill', function (d) { return TIMING_STAGE_COLOR[d.key]; });

    layer.selectAll('rect')
      .data(function (d) { return d.map(function (seg) { seg.key = d.key; return seg; }); })
      .join('rect')
      .attr('class', 'bar-seg')
      .attr('x', function (d, i) { return x(i); })
      .attr('width', x.bandwidth())
      .attr('y', function (d) { return y(d[1]); })
      .attr('height', function (d) { return Math.max(0, y(d[0]) - y(d[1])); })
      .on('click', function (event, d) {
        var bin = d.data;
        var count = bin.counts[d.key] || 0;
        showHistogramDetail(d.key, bin, count);
      })
      .append('title')
      .text(function (d) { return (d.data.counts[d.key] || 0).toLocaleString() + ' bills'; });

    var xAxis = d3.axisBottom(x)
      .tickValues(indices.filter(function (i) { return i % 3 === 0; }))
      .tickFormat(function (i) {
        var b = bins[i];
        return b ? Math.round(b.start / 30) + 'mo' : '';
      });
    g.append('g').attr('class', 'axis').attr('transform', 'translate(0,' + innerH + ')').call(xAxis);
    g.append('g').attr('class', 'axis').call(d3.axisLeft(y).ticks(5));
  }

  function showHistogramDetail(key, bin, count) {
    detailEl.hidden = false;
    detailEl.innerHTML = '';
    var h3 = document.createElement('h3');
    h3.textContent = TIMING_STAGE_LEGEND_LABEL[key] + ' — ' + count.toLocaleString() +
      ' bills, ' + bin.start + '–' + bin.end + ' days after introduction';
    var p = document.createElement('p');
    p.textContent = 'These bills’ latest recorded action fell in this window — for a bill that died, that’s usually when it stopped moving, not when the Congress ended.';
    detailEl.appendChild(h3);
    detailEl.appendChild(p);
  }

  var resolvedColorCache = {};
  function resolveVar(varExpr) {
    if (resolvedColorCache[varExpr]) return resolvedColorCache[varExpr];
    var m = /var\((--[a-zA-Z0-9-]+)\)/.exec(varExpr);
    var resolved = m ? getComputedStyle(document.documentElement).getPropertyValue(m[1]).trim() : varExpr;
    resolvedColorCache[varExpr] = resolved || '#999';
    return resolvedColorCache[varExpr];
  }

  function hexToSoftBg(color) {
    try {
      return d3.interpolateRgb(resolveVar('var(--bg)'), color)(0.16);
    } catch (e) {
      return 'var(--accent-bg)';
    }
  }

  var codeToStage = null;
  var scatterMargin = { top: 10, right: 16, bottom: 28, left: 46 };
  var scatterZoomBehavior = null;
  var scatterTransform = null; // d3.zoomIdentity once d3 is available
  var scatterXBase = null;
  var scatterYBase = null;
  var scatterQuadtree = null;
  var scatterInnerW = 0;
  var scatterInnerH = 0;
  var scatterListenersBound = false;

  function drawScatter(data) {
    var rows = data.bill_timeline;
    if (!rows || !rows.length) return;
    if (!codeToStage) {
      codeToStage = {};
      Object.keys(data.stage_codes || {}).forEach(function (k) { codeToStage[data.stage_codes[k]] = k; });
    }
    if (!scatterTransform) scatterTransform = d3.zoomIdentity;

    var cssWidth = timingScatterEl.clientWidth;
    var cssHeight = timingScatterEl.clientHeight;
    if (!cssWidth || !cssHeight) return;
    var dpr = window.devicePixelRatio || 1;
    timingScatterEl.width = cssWidth * dpr;
    timingScatterEl.height = cssHeight * dpr;

    scatterInnerW = cssWidth - scatterMargin.left - scatterMargin.right;
    scatterInnerH = cssHeight - scatterMargin.top - scatterMargin.bottom;

    var maxOffset = d3.max(rows, function (r) { return r[0]; }) || 1;
    var maxDuration = d3.max(rows, function (r) { return r[1]; }) || 1;
    scatterXBase = d3.scaleLinear().domain([0, maxOffset]).range([0, scatterInnerW]);
    scatterYBase = d3.scaleLinear().domain([0, maxDuration]).nice().range([scatterInnerH, 0]);

    scatterQuadtree = d3.quadtree()
      .x(function (d) { return scatterXBase(d[0]); })
      .y(function (d) { return scatterYBase(d[1]); })
      .addAll(rows);

    if (!scatterZoomBehavior) {
      scatterZoomBehavior = d3.zoom()
        .scaleExtent([1, 60])
        .on('zoom', function (event) {
          scatterTransform = event.transform;
          renderScatterFrame(data);
        });
    }
    scatterZoomBehavior
      .translateExtent([[0, 0], [scatterInnerW, scatterInnerH]])
      .extent([[0, 0], [scatterInnerW, scatterInnerH]]);

    if (!scatterListenersBound) {
      scatterListenersBound = true;
      d3.select(timingScatterEl).call(scatterZoomBehavior);
      timingScatterEl.addEventListener('click', function (event) { handleScatterClick(event, data); });
      btnScatterReset.addEventListener('click', function () {
        d3.select(timingScatterEl).transition().duration(300)
          .call(scatterZoomBehavior.transform, d3.zoomIdentity);
        scatterPopupEl.hidden = true;
      });
      btnScatterZoomIn.addEventListener('click', function () {
        d3.select(timingScatterEl).transition().duration(200).call(scatterZoomBehavior.scaleBy, 1.6);
      });
      btnScatterZoomOut.addEventListener('click', function () {
        d3.select(timingScatterEl).transition().duration(200).call(scatterZoomBehavior.scaleBy, 1 / 1.6);
      });
    } else {
      // Keep the current pan/zoom across filter toggles and resizes instead
      // of snapping back to identity every redraw.
      d3.select(timingScatterEl).call(scatterZoomBehavior.transform, scatterTransform);
    }

    renderScatterFrame(data);
  }

  function renderScatterFrame(data) {
    var dpr = window.devicePixelRatio || 1;
    var ctx = timingScatterEl.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, timingScatterEl.width / dpr, timingScatterEl.height / dpr);

    var rows = data.bill_timeline;
    var t = scatterTransform;

    ctx.save();
    ctx.translate(scatterMargin.left, scatterMargin.top);
    ctx.save();
    ctx.translate(t.x, t.y);
    ctx.scale(t.k, t.k);
    ctx.globalAlpha = Math.min(0.5, 0.28 * Math.sqrt(t.k));
    var r = Math.max(0.5, 1.6 / Math.sqrt(t.k));
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      var stage = codeToStage[row[2]];
      if (!activeStages.has(stage)) continue;
      ctx.fillStyle = resolveVar(TIMING_STAGE_COLOR[stage]);
      ctx.beginPath();
      ctx.arc(scatterXBase(row[0]), scatterYBase(row[1]), r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.restore(); // undo zoom transform, keep margin translate for axes

    var x = t.rescaleX(scatterXBase);
    var y = t.rescaleY(scatterYBase);

    ctx.strokeStyle = resolveVar('var(--border)');
    ctx.fillStyle = resolveVar('var(--muted)');
    ctx.font = '11px -apple-system, sans-serif';
    ctx.beginPath();
    ctx.moveTo(0, scatterInnerH); ctx.lineTo(scatterInnerW, scatterInnerH);
    ctx.moveTo(0, 0); ctx.lineTo(0, scatterInnerH);
    ctx.stroke();

    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    y.ticks(5).forEach(function (tick) {
      var py = y(tick);
      if (py < -5 || py > scatterInnerH + 5) return;
      ctx.fillText(tick, -8, py);
    });

    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    x.ticks(8).forEach(function (tick) {
      var px = x(tick);
      if (px < -20 || px > scatterInnerW + 20) return;
      ctx.fillText(Math.round(tick / 30) + 'mo', px, scatterInnerH + 6);
    });

    ctx.restore();
  }

  function handleScatterClick(event, data) {
    var rect = timingScatterEl.getBoundingClientRect();
    var mx = event.clientX - rect.left - scatterMargin.left;
    var my = event.clientY - rect.top - scatterMargin.top;
    var t = scatterTransform;
    // Undo the zoom transform to get back to base (unzoomed) pixel space,
    // which is the coordinate system the quadtree was built in.
    var bx = (mx - t.x) / t.k;
    var by = (my - t.y) / t.k;
    var searchRadius = 8 / t.k;
    var found = scatterQuadtree.find(bx, by, searchRadius);
    if (!found) {
      scatterPopupEl.hidden = true;
      return;
    }
    showScatterPopup(found, mx + scatterMargin.left, my + scatterMargin.top);
  }

  function showScatterPopup(row, screenX, screenY) {
    var stage = codeToStage[row[2]];
    var billLabel = row[3] + '.' + row[4];
    var title = row[5] || '(no title on record)';
    scatterPopupEl.innerHTML = '';
    var h = document.createElement('p');
    h.className = 'scatter-popup__title';
    h.textContent = billLabel + ' — ' + title;
    var meta = document.createElement('p');
    meta.className = 'scatter-popup__meta';
    meta.textContent = TIMING_STAGE_LEGEND_LABEL[stage] + ' · ' + row[1].toLocaleString() + ' day' + (row[1] === 1 ? '' : 's') + ' to last action';
    scatterPopupEl.appendChild(h);
    scatterPopupEl.appendChild(meta);
    scatterPopupEl.hidden = false;

    // Keep the popup inside the chart area regardless of which edge was clicked.
    var wrapW = timingScatterEl.parentElement.clientWidth;
    var popupW = 320;
    var left = Math.min(Math.max(0, screenX + 12), wrapW - popupW - 8);
    scatterPopupEl.style.left = left + 'px';
    scatterPopupEl.style.top = Math.max(0, screenY - 10) + 'px';
  }

  function drawPareto(hist) {
    if (!hist || !hist.bins || !hist.bins.length) return;
    var width = timingParetoEl.clientWidth;
    var height = timingParetoEl.clientHeight;
    if (!width || !height) return;
    timingParetoEl.innerHTML = '';

    var rows = hist.bins.map(function (b) {
      var count = 0;
      activeStages.forEach(function (k) { count += b.counts[k] || 0; });
      return { start: b.start, end: b.end, count: count };
    }).filter(function (r) { return r.count > 0; });

    if (!rows.length) {
      timingParetoEl.innerHTML = '<p style="text-align:center;color:var(--muted);margin-top:60px;">No outcomes selected.</p>';
      return;
    }

    rows.sort(function (a, b) { return b.count - a.count; });
    var grandTotal = d3.sum(rows, function (r) { return r.count; });
    var cumulative = 0;
    rows.forEach(function (r) {
      cumulative += r.count;
      r.cumPct = (cumulative / grandTotal) * 100;
    });

    var margin = { top: 16, right: 42, bottom: 48, left: 46 };
    var innerW = width - margin.left - margin.right;
    var innerH = height - margin.top - margin.bottom;

    var x = d3.scaleBand().domain(rows.map(function (_, i) { return i; })).range([0, innerW]).padding(0.15);
    var yCount = d3.scaleLinear().domain([0, d3.max(rows, function (r) { return r.count; })]).nice().range([innerH, 0]);
    var yPct = d3.scaleLinear().domain([0, 100]).range([innerH, 0]);

    var svg = d3.select(timingParetoEl).append('svg')
      .attr('viewBox', '0 0 ' + width + ' ' + height)
      .attr('preserveAspectRatio', 'xMidYMid meet');
    var g = svg.append('g').attr('transform', 'translate(' + margin.left + ',' + margin.top + ')');

    g.selectAll('rect')
      .data(rows)
      .join('rect')
      .attr('class', 'bar-seg')
      .attr('fill', 'var(--accent)')
      .attr('x', function (d, i) { return x(i); })
      .attr('width', x.bandwidth())
      .attr('y', function (d) { return yCount(d.count); })
      .attr('height', function (d) { return innerH - yCount(d.count); })
      .on('click', function (event, d) {
        render(d.start + '–' + d.end + ' days', d.count, null,
          'Ranked ' + (rows.indexOf(d) + 1) + ' of ' + rows.length + ' time windows by volume. Cumulative through here: ' + d.cumPct.toFixed(1) + '% of the ' + grandTotal.toLocaleString() + ' bills shown.');
      })
      .append('title')
      .text(function (d) { return d.start + '–' + d.end + ' days: ' + d.count.toLocaleString() + ' bills'; });

    var line = d3.line().x(function (d, i) { return x(i) + x.bandwidth() / 2; }).y(function (d) { return yPct(d.cumPct); });
    g.append('path').datum(rows).attr('class', 'pareto-line').attr('d', line);
    g.selectAll('circle')
      .data(rows)
      .join('circle')
      .attr('class', 'pareto-dot')
      .attr('r', 2.5)
      .attr('cx', function (d, i) { return x(i) + x.bandwidth() / 2; })
      .attr('cy', function (d) { return yPct(d.cumPct); });

    // Bars are ranked by count, not chronological order, so labeling them
    // by day-range would jump around non-sequentially in the noisy tail —
    // rank position is what the axis actually represents. Day-range is
    // still available on hover/click.
    var xAxis = d3.axisBottom(x)
      .tickValues(x.domain().filter(function (i) { return i % Math.ceil(rows.length / 8) === 0; }))
      .tickFormat(function (i) { return '#' + (i + 1); });
    g.append('g').attr('class', 'axis').attr('transform', 'translate(0,' + innerH + ')').call(xAxis);
    g.append('g').attr('class', 'axis').call(d3.axisLeft(yCount).ticks(5));
    g.append('g').attr('class', 'axis').attr('transform', 'translate(' + innerW + ',0)')
      .call(d3.axisRight(yPct).ticks(5).tickFormat(function (d) { return d + '%'; }));
  }

  var POLICY_AREA_LIMIT = 8;
  var selectedImpact = null; // { type: 'policy'|'party', id, color, label, states }

  function getPolicyAreaColor(data) {
    if (!policyAreaColorScale) {
      var names = data.by_policy_area.map(function (a) { return a.name; });
      policyAreaColorScale = d3.scaleOrdinal()
        .domain(names)
        .range(d3.quantize(function (t) { return d3.interpolateSinebow(t); }, names.length));
    }
    return policyAreaColorScale;
  }

  function pctLabel(count, total, entry) {
    var ofTotal = total ? (count / total * 100).toFixed(1) + '%' : '—';
    var enacted = entry && entry.enactment_rate != null ? entry.enactment_rate.toFixed(1) + '%' : '—';
    return ' (' + ofTotal + ' of total | ' + enacted + ' enacted)';
  }

  function renderImpact(data) {
    impactTotalEl.textContent = data.total_laws.toLocaleString();
    if (data.total_cost_estimate && data.total_cost_estimate.total != null) {
      impactCostCaptionEl.textContent = 'Estimated full-attention cost across all enacted laws: ' +
        formatUSD(data.total_cost_estimate.total) + ' — an illustrative upper bound built from public ' +
        'salary figures and assumed committee sizes, not a real dollar figure. See the notes below.';
    }
    drawMap(data, selectedImpact);

    var areaColor = getPolicyAreaColor(data);
    var areas = data.by_policy_area;
    var shown = areas.slice(0, POLICY_AREA_LIMIT);
    drawBars(impactPolicyEl, shown.map(function (a) {
      return {
        id: a.name, label: a.name + pctLabel(a.count, data.total_laws, a),
        count: a.count, color: areaColor(a.name), area: a
      };
    }), data.total_laws, function (row) { return row.color; }, function (row) {
      showPolicyAreaDetail(row.area, data.total_laws);
      toggleImpactSelection('policy', row.id, row.color, row.label.split(' (')[0], row.area.states);
    }, selectedImpact && selectedImpact.type === 'policy' ? selectedImpact.id : null);
    if (areas.length > POLICY_AREA_LIMIT) {
      var rest = areas.slice(POLICY_AREA_LIMIT);
      var restCount = rest.reduce(function (s, a) { return s + a.count; }, 0);
      var more = document.createElement('p');
      more.style.fontSize = '0.8rem';
      more.style.color = 'var(--muted)';
      more.style.margin = '6px 0 0';
      more.textContent = '+ ' + rest.length + ' more area' + (rest.length === 1 ? '' : 's') +
        ' (' + restCount + ' law' + (restCount === 1 ? '' : 's') + ')';
      impactPolicyEl.appendChild(more);
    }

    var partyRows = Object.keys(data.by_party).sort(function (a, b) {
      return data.by_party[b].count - data.by_party[a].count;
    }).map(function (p) {
      var entry = data.by_party[p];
      var label = (PARTY_NAME[p] || p) + pctLabel(entry.count, data.total_laws, entry);
      return { id: p, label: label, count: entry.count, color: PARTY_COLOR[p], party: entry };
    });
    drawBars(impactPartyEl, partyRows, data.total_laws, function (row) { return row.color; }, function (row) {
      var partyLabel = row.label.split(' (')[0];
      showPartyDetail(row.party, partyLabel, data.total_laws);
      toggleImpactSelection('party', row.id, row.color, partyLabel, row.party.states);
    }, selectedImpact && selectedImpact.type === 'party' ? selectedImpact.id : null);

    var territoryCodes = Object.keys(data.by_territory || {});
    if (territoryCodes.length) {
      var territoryTotal = territoryCodes.reduce(function (s, c) { return s + data.by_territory[c].count; }, 0);
      impactTerritoriesEl.textContent =
        'Not shown on the map: ' + territoryTotal + ' law' + (territoryTotal === 1 ? '' : 's') +
        ' sponsored by delegates from ' + territoryCodes.join(', ') + ' (territories and D.C. delegates aren’t voting members and aren’t states on this map).';
    } else {
      impactTerritoriesEl.textContent = '';
    }
  }

  function toggleImpactSelection(type, id, color, label, states) {
    if (selectedImpact && selectedImpact.type === type && selectedImpact.id === id) {
      selectedImpact = null;
    } else {
      selectedImpact = { type: type, id: id, color: color, label: label, states: states || [] };
    }
    renderImpact(impactData);
  }

  function drawBars(container, rows, total, colorFn, onClick, selectedId) {
    container.innerHTML = '';
    var max = rows.reduce(function (m, r) { return Math.max(m, r.count); }, 1);
    rows.forEach(function (row) {
      var wrap = document.createElement(onClick ? 'button' : 'div');
      wrap.className = 'impact-bar-row';
      if (onClick) {
        wrap.type = 'button';
        var isSelected = selectedId != null && row.id === selectedId;
        wrap.setAttribute('aria-pressed', String(isSelected));
        if (isSelected) {
          wrap.style.setProperty('--selected-color', row.color || 'var(--accent)');
          wrap.style.setProperty('--selected-bg', row.color ? hexToSoftBg(row.color) : 'var(--accent-bg)');
        }
        wrap.addEventListener('click', function () { onClick(row); });
      }

      var labelWrap = document.createElement('div');
      labelWrap.className = 'impact-bar-row__label';
      var labelText = document.createElement('span');
      labelText.textContent = row.label;
      var track = document.createElement('div');
      track.className = 'impact-bar-row__track';
      var fill = document.createElement('div');
      fill.className = 'impact-bar-row__fill';
      fill.style.width = ((row.count / max) * 100) + '%';
      if (colorFn) fill.style.background = colorFn(row) || 'var(--accent)';
      track.appendChild(fill);
      labelWrap.appendChild(labelText);
      labelWrap.appendChild(track);

      var count = document.createElement('span');
      count.className = 'impact-bar-row__count';
      count.textContent = row.count.toLocaleString();

      wrap.appendChild(labelWrap);
      wrap.appendChild(count);
      container.appendChild(wrap);
    });
  }

  function drawMap(data, highlight) {
    var width = impactMapEl.clientWidth;
    var height = impactMapEl.clientHeight;
    if (!width || !height) return;
    impactMapEl.innerHTML = '';

    // Default mode colors every state by its total sponsored-law count.
    // Highlight mode (a policy area or party is selected) instead colors
    // only the states with laws in that category, using that category's
    // own color, so the selection reads as "these are the states" rather
    // than just restating the same blue scale.
    var byState = {};
    var max = 1;
    var color;
    var unit = 'law';
    if (highlight) {
      highlight.states.forEach(function (s) { byState[s.state] = s; });
      max = highlight.states.reduce(function (m, s) { return Math.max(m, s.count); }, 1);
      var neutral = resolveVar('var(--surface)');
      var interp = d3.interpolateRgb(neutral, highlight.color);
      color = function (v) { return interp(v / max); };
    } else {
      byState = data.by_state || {};
      max = Object.keys(byState).reduce(function (m, k) { return Math.max(m, byState[k].count); }, 1);
      var seq = d3.scaleSequential(d3.interpolateBlues).domain([0, max]);
      color = function (v) { return seq(v); };
    }

    var svg = d3.select(impactMapEl).append('svg')
      .attr('viewBox', '0 0 ' + width + ' ' + height)
      .attr('preserveAspectRatio', 'xMidYMid meet');

    var projection = d3.geoAlbersUsa().fitSize([width, height - 30], { type: 'FeatureCollection', features: usStates });
    var path = d3.geoPath(projection);

    svg.append('g').selectAll('path')
      .data(usStates)
      .join('path')
      .attr('class', 'state')
      .attr('d', path)
      .attr('fill', function (d) {
        var usps = FIPS_TO_USPS[d.id];
        var entry = usps ? byState[usps] : null;
        return entry ? color(entry.count) : 'var(--surface)';
      })
      .on('click', function (event, d) {
        var usps = FIPS_TO_USPS[d.id];
        var entry = usps ? (data.by_state || {})[usps] : null;
        showStateDetail(usps, entry, data.total_laws);
      })
      .append('title')
      .text(function (d) {
        var usps = FIPS_TO_USPS[d.id];
        var entry = usps ? byState[usps] : null;
        var name = entry ? entry.name : (usps || '');
        return name + ': ' + (entry ? entry.count : 0) + ' ' + unit + (entry && entry.count === 1 ? '' : 's') +
          (highlight ? ' (' + highlight.label + ')' : ' sponsored');
      });

    // Legend
    var legendW = 140, legendH = 10;
    var legend = svg.append('g')
      .attr('class', 'impact-legend')
      .attr('transform', 'translate(16,' + (height - 22) + ')');
    var gradId = 'impact-legend-gradient';
    var defs = svg.append('defs');
    var grad = defs.append('linearGradient').attr('id', gradId);
    grad.append('stop').attr('offset', '0%').attr('stop-color', color(0));
    grad.append('stop').attr('offset', '100%').attr('stop-color', color(max));
    legend.append('rect').attr('width', legendW).attr('height', legendH).attr('fill', 'url(#' + gradId + ')');
    legend.append('text').attr('x', 0).attr('y', legendH + 14).text('0');
    legend.append('text').attr('x', legendW).attr('y', legendH + 14).attr('text-anchor', 'end')
      .text(max + ' ' + unit + (max === 1 ? '' : 's') + (highlight ? '' : ' sponsored'));
    if (highlight) {
      legend.append('text').attr('x', 0).attr('y', -8).attr('fill', highlight.color).style('font-weight', 600)
        .text(highlight.label);
    }
  }

  function formatUSD(n) {
    if (n == null) return null;
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(1) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + (n / 1e3).toFixed(0) + 'K';
    return '$' + Math.round(n).toLocaleString();
  }

  function lawListItem(law, areaColor) {
    var li = document.createElement('li');
    li.className = 'law-item';

    var titleRow = document.createElement('div');
    titleRow.className = 'law-item__title-row';
    if (areaColor) {
      var dot = document.createElement('span');
      dot.className = 'law-tag';
      dot.style.background = areaColor(law.policy_area);
      dot.title = law.policy_area;
      titleRow.appendChild(dot);
    }
    var titleSpan = document.createElement('span');
    titleSpan.className = 'law-item__title';
    titleSpan.textContent = law.type + '.' + law.number + ' — ' + law.title;
    titleRow.appendChild(titleSpan);
    if (law.is_appropriations) {
      var funded = document.createElement('span');
      funded.className = 'law-badge law-badge--funded';
      funded.textContent = 'funded';
      titleRow.appendChild(funded);
    }
    li.appendChild(titleRow);

    var meta = document.createElement('div');
    meta.className = 'law-item__meta';
    var sponsor = law.sponsor_name || 'Sponsor not on record';
    var stateName = law.sponsor_state ? (STATE_NAME_LOOKUP[law.sponsor_state] || law.sponsor_state) : '';
    var costText = law.cost_estimate ? ' — ' + formatUSD(law.cost_estimate.total) + ' est. full-attention cost' : '';
    meta.textContent = sponsor + (stateName ? ' — ' + stateName : '') + costText;
    li.appendChild(meta);

    if (law.key_goal && law.key_goal.trim() !== law.title.trim()) {
      var goal = document.createElement('p');
      goal.className = 'law-item__goal';
      goal.textContent = law.key_goal;
      li.appendChild(goal);
    }

    if (law.divisions && law.divisions.length > 1) {
      var riders = document.createElement('p');
      riders.className = 'law-item__riders';
      var names = law.divisions.map(function (d) { return d.name; }).slice(0, 6).join('; ');
      var extra = law.divisions.length > 6 ? '; +' + (law.divisions.length - 6) + ' more' : '';
      riders.textContent = 'Bundles ' + law.divisions.length + ' divisions: ' + names + extra;
      li.appendChild(riders);
    }

    return li;
  }

  function groupedLawList(laws, areaColor) {
    var wrap = document.createElement('div');
    wrap.className = 'law-groups';
    var groups = [
      { label: 'Substantive', rows: laws.filter(function (l) { return !l.is_ceremonial; }) },
      { label: 'Ceremonial / commemorative', rows: laws.filter(function (l) { return l.is_ceremonial; }) }
    ];
    groups.forEach(function (group) {
      if (!group.rows.length) return;
      var h4 = document.createElement('h4');
      h4.className = 'law-group__heading';
      h4.textContent = group.label + ' (' + group.rows.length + ')';
      wrap.appendChild(h4);
      var ul = document.createElement('ul');
      ul.className = 'law-group__list';
      group.rows.forEach(function (law) { ul.appendChild(lawListItem(law, areaColor)); });
      wrap.appendChild(ul);
    });
    return wrap;
  }

  function fundedSummary(laws) {
    var funded = laws.reduce(function (s, l) { return s + (l.is_appropriations ? 1 : 0); }, 0);
    return funded ? funded + ' of these are appropriations/funding bills; the rest carry no funding designation of their own.' :
      'None of these are appropriations bills in their own right — see the notes on why dollar amounts aren’t shown per bill.';
  }

  function costSummary(costEstimate) {
    if (!costEstimate || costEstimate.total == null) return '';
    var missing = costEstimate.laws_missing_duration;
    return ' Estimated full-attention cost: ' + formatUSD(costEstimate.total) +
      (missing ? ' (' + missing + ' law' + (missing === 1 ? '' : 's') + ' excluded, no duration on record)' : '') +
      ' — an illustrative upper bound, not a real dollar figure; see the notes.';
  }

  function showStateDetail(usps, entry, total) {
    if (!entry) {
      render(usps ? (usps) : 'No sponsored laws', 0, 0, 'No enacted laws in this Congress were sponsored by this state’s delegation.');
      return;
    }
    var pct = total ? (entry.count / total * 100) : 0;
    detailEl.hidden = false;
    detailEl.innerHTML = '';
    var h3 = document.createElement('h3');
    h3.textContent = entry.name + ' — ' + entry.count.toLocaleString() + ' law' + (entry.count === 1 ? '' : 's') +
      ' sponsored (' + pct.toFixed(1) + '% of all enacted)';
    detailEl.appendChild(h3);
    var p = document.createElement('p');
    p.textContent = entry.substantive + ' substantive, ' + entry.ceremonial + ' ceremonial/commemorative (facility namings, Gold Medals, and the like) — see the notes for how that split is determined. ' + fundedSummary(entry.laws) + costSummary(entry.cost_estimate);
    detailEl.appendChild(p);
    detailEl.appendChild(groupedLawList(entry.laws, impactData ? getPolicyAreaColor(impactData) : null));
  }

  function showPolicyAreaDetail(area, total) {
    var pct = total ? (area.count / total * 100) : 0;
    detailEl.hidden = false;
    detailEl.innerHTML = '';
    var h3 = document.createElement('h3');
    h3.textContent = area.name + ' — ' + area.count.toLocaleString() + ' law' + (area.count === 1 ? '' : 's') +
      ' (' + pct.toFixed(1) + '% of total' +
      (area.enactment_rate != null ? ', ' + area.enactment_rate.toFixed(1) + '% of ' + area.introduced_count.toLocaleString() + ' introduced became law' : '') + ')';
    detailEl.appendChild(h3);
    var p1 = document.createElement('p');
    p1.textContent = area.substantive + ' substantive, ' + area.ceremonial + ' ceremonial/commemorative. ' + fundedSummary(area.laws) + costSummary(area.cost_estimate);
    detailEl.appendChild(p1);
    detailEl.appendChild(groupedLawList(area.laws, null));
  }

  function showPartyDetail(entry, label, total) {
    var pct = total ? (entry.count / total * 100) : 0;
    detailEl.hidden = false;
    detailEl.innerHTML = '';
    var h3 = document.createElement('h3');
    h3.textContent = label + ' — ' + entry.count.toLocaleString() + ' law' + (entry.count === 1 ? '' : 's') +
      ' (' + pct.toFixed(1) + '% of total' +
      (entry.enactment_rate != null ? ', ' + entry.enactment_rate.toFixed(1) + '% of ' + entry.introduced_count.toLocaleString() + ' introduced became law' : '') + ')';
    detailEl.appendChild(h3);
    var p1 = document.createElement('p');
    p1.textContent = entry.substantive + ' substantive, ' + entry.ceremonial + ' ceremonial/commemorative. ' + fundedSummary(entry.laws) + costSummary(entry.cost_estimate);
    detailEl.appendChild(p1);
    detailEl.appendChild(groupedLawList(entry.laws, impactData ? getPolicyAreaColor(impactData) : null));
  }

  function ordinal(n) {
    var s = ['th', 'st', 'nd', 'rd'];
    var v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  }

  function debounce(fn, ms) {
    var t;
    return function () {
      clearTimeout(t);
      var args = arguments;
      t = setTimeout(function () { fn.apply(null, args); }, ms);
    };
  }
}());
