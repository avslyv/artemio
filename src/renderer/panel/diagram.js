(() => {
  const icons = window.ArtemioDiagramIcons;
  const { graphlib, layout } = window.dagre;
  const { routeEdges } = window.ArtemioDiagramRouting;
  const zoomLevels = [25, 50, 75, 100, 150, 200];
  const { translator, count } = ArtemioI18n;
  const text = value => typeof value === 'string' ? value.trim() : '';
  const array = value => Array.isArray(value) ? value : [];
  const { escapeHtml: escape } = window.ArtemioControls;
  const keys = new Set(['PK', 'FK', 'UQ', 'SK']);
  const icon = kind => `<svg viewBox="0 0 24 24" aria-hidden="true">${icons[kind]}</svg>`;

  function parseDiagram(source) {
    const value = JSON.parse(source);
    if (!value || typeof value !== 'object') return null;
    const { nodes = [], edges = [], tables = [], flows = [] } = value;
    if (![nodes, edges, tables, flows].every(Array.isArray) ||
        nodes.length > 24 || edges.length > 64 || tables.length > 20 || flows.length > 8) return null;

    const ids = new Set();
    const diagram = { title: text(value.title), direction: value.direction === 'TB' ? 'TB' : 'LR', nodes: [], edges: [], tables: [], flows: [] };
    for (const node of nodes) {
      const id = text(node?.id);
      const label = text(node?.label);
      const detail = text(node?.detail);
      if (!id || ids.has(id) || !label || label.length > 120 || detail.length > 160) return null;
      ids.add(id);
      const kind = Object.hasOwn(icons, node.kind) ? node.kind : 'component';
      diagram.nodes.push({ id, label, kind, detail });
    }
    diagram.flows = [...new Set(flows.map(text).filter(Boolean))];
    for (const edge of edges) {
      const from = text(edge?.from);
      const to = text(edge?.to);
      const label = text(edge?.label);
      if (!ids.has(from) || !ids.has(to) || label.length > 80) return null;
      const flows = array(edge.flows).map(text).filter(flow => diagram.flows.includes(flow));
      diagram.edges.push({ from, to, label, flows });
    }
    diagram.flows = diagram.flows.filter(flow => diagram.edges.some(edge => edge.flows.includes(flow)));

    const tableNames = new Set();
    for (const table of tables) {
      const name = text(table?.name);
      const fields = array(table?.fields);
      if (!name || tableNames.has(name) || fields.length > 64) return null;
      tableNames.add(name);
      const columns = fields.map(field => ({
        name: text(field?.name), type: text(field?.type), keys: [...new Set(array(field?.keys).filter(key => keys.has(key)))],
        references: text(field?.references), nullable: field?.nullable === true,
      }));
      if (columns.some(field => !field.name)) return null;
      diagram.tables.push({ name, store: text(table.store), description: text(table.description), fields: columns });
    }
    if (!diagram.nodes.length) addTableRelations(diagram);
    return diagram.nodes.length || diagram.tables.length ? diagram : null;
  }

  function addTableRelations(diagram) {
    const names = new Set(diagram.tables.map(table => table.name));
    for (const table of diagram.tables) {
      for (const field of table.fields) {
        const separator = field.references.lastIndexOf('.');
        const target = names.has(field.references) || separator < 0
          ? field.references : field.references.slice(0, separator);
        if (names.has(target)) {
          diagram.edges.push({ from: table.name, to: target, label: field.name, flows: [] });
        }
      }
    }
    if (diagram.edges.length && diagram.edges.length <= 64) {
      diagram.nodes = diagram.tables.map(table => ({ id: table.name, label: table.name, kind: 'table', detail: table.store }));
    } else diagram.edges = [];
  }

  function legacyKind(label) {
    if (/postgres|mysql|sqlite|cassandra|mongodb|database|база данных/iu.test(label)) return 'database';
    if (/клиент|пользователь|client|\buser\b/iu.test(label)) return 'client';
    if (/gateway|шлюз/iu.test(label)) return 'gateway';
    if (/\bapi\b|сервис|service/iu.test(label)) return 'service';
    if (/redis|cache|кэш/iu.test(label)) return 'cache';
    if (/queue|очередь/iu.test(label)) return 'queue';
    if (/worker|воркер/iu.test(label)) return 'worker';
    return 'component';
  }

  // Older answers sometimes contain a vertical chain of bracketed nodes with tree branches.
  function legacyDiagram(source) {
    if (source.length > 3200) return null;
    const lines = source.trim().split('\n').map(line => line.trim()).filter(Boolean);
    const nodes = [], edges = [], tables = [];
    let connector, arrow = false;
    for (const line of lines) {
      const heading = /^\[([^[\]]+)\]$/u.exec(line);
      const branch = /^(?:├|└)─+\s+(.+)$/u.exec(line);
      const pipe = /^[│|](?:\s+(.*))?$/u.exec(line);
      const previous = nodes.at(-1);
      if (heading && (!previous || arrow)) {
        const [label, ...detail] = heading[1].split(/:\s+|\s+[—–]\s+/u);
        const id = String(nodes.length);
        nodes.push({ id, label, detail: detail.join(' · '), kind: legacyKind(heading[1]), items: [] });
        if (previous) edges.push({ from: previous.id, to: id, label: connector || '', flows: [] });
        connector = undefined;
        arrow = false;
      } else if (previous && branch && connector === undefined && !arrow) {
        previous.items.push(branch[1]);
      } else if (previous && pipe && connector === undefined && !arrow) {
        connector = pipe[1] || '';
      } else if (previous && /^[▼↓]$/u.test(line) && !arrow) {
        arrow = true;
      } else return null;
    }
    if (!edges.length || nodes.length > 12 || arrow || connector !== undefined) return null;
    for (const node of nodes.filter(node => node.kind === 'database')) {
      const entries = node.items.map(item => /^(\w+)\s+[—–-]\s+(.+)$/u.exec(item));
      if (entries.length && entries.every(Boolean)) {
        tables.push(...entries.map(([, name, description]) => ({ name, store: node.label, description, fields: [] })));
        node.items = [];
      }
    }
    return { nodes, edges, tables, flows: [], direction: 'LR' };
  }

  // Recognize an explicit database inventory without restyling general Markdown tables.
  function legacyTables({ header, rows }) {
    const plain = value => value.trim().replace(/^`([^`]+)`$/u, '$1');
    if (header.length !== 2 || !/^(?:таблица(?: бд)?|(?:database )?table)$/iu.test(plain(header[0].text)) ||
        !/^(?:что хранит|назначение|описание|purpose|description|what it stores)$/iu.test(plain(header[1].text)) ||
        !rows.length || rows.length > 20) return null;
    const tables = rows.map(([name, description]) => ({ name: plain(name.text), description: plain(description.text), fields: [] }));
    if (!tables.every(table => /^[\p{L}_][\p{L}\p{N}_.]*$/u.test(table.name) && table.description)) return null;
    return { nodes: [], edges: [], flows: [], tables };
  }

  // Reserve room for the text before Dagre positions nodes and edges.
  function wrap(value, limit) {
    const lines = [];
    for (const word of value.split(/\s+/u).filter(Boolean)) {
      let remaining = word;
      const previous = lines.at(-1);
      if (previous && previous.length + 1 + word.length <= limit) {
        lines[lines.length - 1] = `${previous} ${word}`;
        continue;
      }
      while (remaining.length > limit) {
        lines.push(remaining.slice(0, limit));
        remaining = remaining.slice(limit);
      }
      lines.push(remaining);
    }
    return lines;
  }

  function nodeSize(node) {
    const title = wrap(node.label, 25);
    const detail = [node.detail, ...array(node.items)].filter(Boolean).flatMap(line => wrap(line, 29));
    return {
      title, detail,
      width: Math.max(124, 52 + Math.max(...title.map(line => line.length * 8.5), ...detail.map(line => line.length * 7.3))),
      height: Math.max(43, 15 + title.length * 16 + detail.length * 13),
    };
  }

  function graphNode(node, position, endingFlows, nodeFlows) {
    const { width, height, title, detail } = position;
    const x = position.x - width / 2, y = position.y - height / 2;
    const label = title.map((line, i) => `<tspan x="45" y="${18 + i * 16}">${escape(line)}</tspan>`).join('');
    const subtitle = detail.map((line, i) => `<tspan x="45" y="${15 + title.length * 16 + i * 13}">${escape(line)}</tspan>`).join('');
    const titleOffset = detail.length || title.length > 1 ? 0 : 4;
    const active = nodeFlows.includes(0) ? ' diagram-node-active' : '';
    const ending = endingFlows.includes(0) ? ' diagram-node-end' : '';
    return `<g class="diagram-node diagram-kind-${node.kind}${active}${ending}" transform="translate(${x} ${y})" data-node-flows="${nodeFlows.join(' ')}" data-ending-flows="${endingFlows.join(' ')}">
      <rect class="diagram-node-card" width="${width}" height="${height}" rx="10"/>
      <rect class="diagram-icon-tile" x="11" y="9" width="25" height="25" rx="7"/>
      <svg class="diagram-node-icon" x="15.5" y="13.5" width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">${icons[node.kind]}</svg>
      <text class="diagram-node-label" transform="translate(0 ${titleOffset})">${label}</text>
      <text class="diagram-node-detail">${subtitle}</text>
    </g>`;
  }

  function edgeLabel(label) {
    const lines = wrap(label, 22);
    return {
      lines, width: lines.length ? Math.max(...lines.map(line => line.length)) * 7 + 12 : 0,
      height: lines.length ? lines.length * 13 + 5 : 0,
    };
  }

  function graphEdge(edge, position, flows, lines) {
    const points = position.points;
    const last = points.at(-1), before = points.at(-2);
    const angle = Math.atan2(last.y - before.y, last.x - before.x) * 180 / Math.PI;
    const path = points.map(({ x, y }) => `${x},${y}`).join(' ');
    const { label, width, height } = position;
    const caption = label ? `<g transform="translate(${label.x} ${label.y})">
      <rect class="diagram-edge-label-bg" x="${-width / 2}" y="${-height / 2}" width="${width}" height="${height}" rx="5"/>
      <text class="diagram-edge-label" text-anchor="middle">${lines.map((line, i) =>
        `<tspan x="0" y="${12 - height / 2 + i * 13}">${escape(line)}</tspan>`).join('')}</text>
    </g>` : '';
    return `<g class="diagram-edge${flows.includes(0) ? ' diagram-edge-active' : ''}" data-edge-flows="${flows.join(' ')}">
      ${edge.label ? `<title>${escape(edge.label)}</title>` : ''}
      <polyline points="${path}"/>
      <path class="diagram-arrow" transform="translate(${last.x} ${last.y}) rotate(${angle})" d="M0 0l-7-3.5v7z"/>
      ${caption}
    </g>`;
  }

  function renderGraph({ nodes, edges, direction, flows }, t) {
    const graph = new graphlib.Graph({ multigraph: true });
    graph.setGraph({
      rankdir: direction, ranksep: 34, nodesep: 42, marginx: 24, marginy: 24,
    });
    const indexes = new Map(nodes.map((node, i) => [node.id, String(i)]));
    for (const node of nodes) graph.setNode(indexes.get(node.id), nodeSize(node));
    const endpoints = edges.map(({ from, to }) => [indexes.get(from), indexes.get(to)]);
    const labels = edges.map(({ label }) => edgeLabel(label));
    labels.forEach(({ width, height }, i) =>
      graph.setEdge(...endpoints[i], { width, height, labelpos: 'c' }, String(i)));
    layout(graph);

    const routes = edges.length ? routeEdges(nodes.map(node => graph.node(indexes.get(node.id))),
      endpoints.map(([from, to], i) => ({ from: Number(from), to: Number(to), position: graph.edge(from, to, String(i)) })),
      direction, graph.graph()) : [];
    const connections = edges.map((edge, i) =>
      graphEdge(edge, routes[i], edge.flows.map(flow => flows.indexOf(flow)), labels[i].lines)).join('');
    const components = nodes.map(node => {
      const incoming = edges.filter(edge => edge.to === node.id);
      const outgoing = edges.filter(edge => edge.from === node.id);
      const belongsTo = flows.flatMap((flow, i) => [...incoming, ...outgoing].some(edge => edge.flows.includes(flow)) ? [i] : []);
      const endsAt = belongsTo.filter(i => !outgoing.some(edge => edge.flows.includes(flows[i])));
      return graphNode(node, graph.node(indexes.get(node.id)), endsAt, belongsTo);
    }).join('');
    const toggles = flows.map((flow, i) => `<button type="button" class="diagram-flow" data-flow="${i}" aria-pressed="${i === 0}"><span></span>${escape(flow)}</button>`).join('');
    const names = new Map(nodes.map(node => [node.id, node.label]));
    const description = edges.map(edge => `${names.get(edge.from)} → ${names.get(edge.to)}${edge.label ? ` (${edge.label})` : ''}`).join('. ');
    const { width, height } = graph.graph();
    const graphWidth = Math.ceil(width), graphHeight = Math.ceil(height);
    const tall = height > 190 || width > 820 ? ' diagram-viewport-tall' : '';
    const label = escape(t('Diagram'));
    const zoom = zoomLevels.map(level =>
      `<button type="button" class="diagram-zoom" data-zoom-level="${level}" aria-pressed="false">${level}%</button>`).join('');
    return `<div class="diagram-canvas${flows.length ? ' diagram-has-flows' : ''}"${flows.length ? ' data-flow-color="0"' : ''}>
      <div class="diagram-controls">
        ${toggles ? `<div class="diagram-flows" role="group" aria-label="${escape(t('Data flows'))}">${toggles}</div>` : ''}
        <div class="diagram-zooms" role="group" aria-label="${escape(t('Diagram zoom'))}">
          <button type="button" class="diagram-zoom" data-zoom-level="fit" aria-pressed="true" title="${escape(t('Fit diagram to view'))}">${escape(t('Fit'))}</button>
          ${zoom}
        </div>
      </div>
      <div class="diagram-viewport${tall}" data-zoom="fit" tabindex="0" role="region" aria-label="${label}" title="${escape(t('Hold and drag to move around the diagram'))}">
        <div class="diagram-stage">
          <svg class="diagram-graph" width="${graphWidth}" height="${graphHeight}" viewBox="0 0 ${graphWidth} ${graphHeight}" role="img" aria-label="${label}">
            <desc>${escape(description || nodes.map(node => node.label).join(', '))}</desc>
            ${connections}${components}
          </svg>
        </div>
      </div>
    </div>`;
  }

  function renderTables(tables, t, locale) {
    const stores = [...new Set(tables.map(table => table.store).filter(Boolean))];
    const cards = tables.map(({ name, store, description, fields }) => {
      const color = store ? stores.indexOf(store) % 4 : 0;
      const columns = fields.map(field => {
        const badges = field.keys.map(key => `<span class="diagram-key diagram-key-${key}">${key}</span>`).join('');
        return `<div class="diagram-field${field.keys.includes('PK') ? ' diagram-primary-field' : ''}">
          <dt>${escape(field.name)}${field.nullable ? '<span class="diagram-nullable">?</span>' : ''}</dt>
          <dd>${field.type ? `<span class="diagram-field-type">${escape(field.type)}</span>` : ''}${badges}${field.references ? `<span class="diagram-reference">→ ${escape(field.references)}</span>` : ''}</dd>
        </div>`;
      }).join('');
      return `<div class="diagram-table diagram-store-${color}">
        <div class="diagram-table-heading"><strong>${escape(name)}</strong>${store ? `<span class="diagram-store"><i></i>${escape(store)}</span>` : ''}</div>
        ${columns ? `<dl>${columns}</dl>` : ''}
        ${description ? `<div class="diagram-table-description">${escape(description)}</div>` : ''}
      </div>`;
    }).join('');
    const label = escape(t('Data model'));
    const summary = stores.length && tables.every(table => table.store)
      ? count(locale, stores.length, 'diagram stores') : count(locale, tables.length, 'diagram tables');
    return `<section class="diagram-model" aria-label="${label}">
      <div class="diagram-model-heading"><span class="diagram-model-icon">${icon('database')}</span><strong>${label}</strong><span class="diagram-model-count">${escape(summary)}</span></div>
      <div class="diagram-tables">${cards}</div>
    </section>`;
  }

  function renderDiagram(diagram, locale) {
    const t = translator(locale);
    const { nodes, tables, title } = diagram;
    return `<figure class="diagram">
      ${title ? `<figcaption>${escape(title)}</figcaption>` : ''}
      <div class="diagram-body${nodes.length && tables.length ? ' diagram-combined' : ''}">
        ${nodes.length ? renderGraph(diagram, t) : ''}
        ${tables.length ? renderTables(tables, t, locale) : ''}
      </div>
    </figure>`;
  }

  function closedFence(raw) {
    const lines = raw.trimEnd().split('\n');
    const opening = /^ {0,3}(`{3,}|~{3,})/u.exec(lines[0]);
    const closing = /^ {0,3}(`{3,}|~{3,})\s*$/u.exec(lines.at(-1));
    return lines.length > 1 && opening && closing && closing[1].startsWith(opening[1]);
  }

  // Marked reparses the entire answer as more text arrives after a closed fence.
  const renderedDiagrams = new Map();
  function renderStructuredDiagram(source, locale) {
    if (source.length > 40000) return false;
    const cacheKey = `${locale}\n${source}`;
    const cached = renderedDiagrams.get(cacheKey);
    if (cached) return cached;
    const diagram = parseDiagram(source);
    if (!diagram) return false;
    const markup = renderDiagram(diagram, locale);
    renderedDiagrams.set(cacheKey, markup);
    if (renderedDiagrams.size > 12) renderedDiagrams.delete(renderedDiagrams.keys().next().value);
    return markup;
  }

  window.marked?.use({
    renderer: {
      code({ text: source, lang, raw }) {
        const locale = this.options.diagramLocale || 'en';
        const language = (lang || '').trim().toLowerCase();
        try {
          if (language === 'artemio-diagram') {
            if (!closedFence(raw)) {
              return this.options.diagramWorking ? `<p class="diagram-loading">${escape(translator(locale)('Preparing diagram…'))}</p>` : false;
            }
            return renderStructuredDiagram(source, locale);
          }
          if (!['', 'text', 'plaintext', 'ascii'].includes(language)) return false;
          const diagram = legacyDiagram(source);
          return diagram ? renderDiagram(diagram, locale) : false;
        } catch {
          return false;
        }
      },
      table(token) {
        const diagram = legacyTables(token);
        return diagram ? renderDiagram(diagram, this.options.diagramLocale || 'en') : false;
      },
    },
  });

  function setZoom(canvas, level) {
    const viewport = canvas.querySelector('.diagram-viewport');
    const graph = viewport?.querySelector('.diagram-graph');
    if (!graph || viewport.dataset.zoom === level) return;
    if (level !== 'fit' && !zoomLevels.includes(Number(level))) return;

    const before = graph.getBoundingClientRect(), frame = viewport.getBoundingClientRect();
    const centerX = frame.left + viewport.clientWidth / 2, centerY = frame.top + viewport.clientHeight / 2;
    const graphX = before.width ? (centerX - before.left) / before.width : 0.5;
    const graphY = before.height ? (centerY - before.top) / before.height : 0.5;
    const [, , width, height] = graph.getAttribute('viewBox').split(' ').map(Number);
    const factor = level === 'fit' ? 1 : Number(level) / 100;
    graph.setAttribute('width', String(width * factor));
    graph.setAttribute('height', String(height * factor));
    viewport.dataset.zoom = level;

    if (level === 'fit') {
      viewport.scrollLeft = viewport.scrollTop = 0;
    } else {
      const after = graph.getBoundingClientRect();
      viewport.scrollLeft += after.left + graphX * after.width - centerX;
      viewport.scrollTop += after.top + graphY * after.height - centerY;
    }
    for (const toggle of canvas.querySelectorAll('button.diagram-zoom')) {
      toggle.setAttribute('aria-pressed', String(toggle.dataset.zoomLevel === level));
    }
  }

  let drag;
  document.addEventListener('pointerdown', event => {
    if (drag || event.button !== 0 || !event.isPrimary) return;
    const viewport = event.target.closest('.diagram-stage')?.parentElement;
    if (!viewport?.classList.contains('diagram-viewport') ||
        (viewport.scrollWidth <= viewport.clientWidth && viewport.scrollHeight <= viewport.clientHeight)) return;
    event.preventDefault();
    viewport.focus({ preventScroll: true });
    viewport.setPointerCapture(event.pointerId);
    viewport.classList.add('diagram-dragging');
    drag = {
      viewport, pointerId: event.pointerId, x: event.clientX, y: event.clientY,
      left: viewport.scrollLeft, top: viewport.scrollTop,
    };
  });
  document.addEventListener('pointermove', event => {
    if (drag?.pointerId !== event.pointerId) return;
    drag.viewport.scrollLeft = drag.left + drag.x - event.clientX;
    drag.viewport.scrollTop = drag.top + drag.y - event.clientY;
  });
  function stopDragging(event) {
    if (drag?.pointerId !== event.pointerId) return;
    drag.viewport.classList.remove('diagram-dragging');
    drag = undefined;
  }
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    document.addEventListener(event, stopDragging);
  }

  document.addEventListener('click', event => {
    const zoom = event.target.closest('button.diagram-zoom');
    if (zoom) {
      const canvas = zoom.closest('.diagram-canvas');
      if (canvas) setZoom(canvas, zoom.dataset.zoomLevel);
      return;
    }
    const button = event.target.closest('button.diagram-flow');
    const canvas = button?.closest('.diagram-canvas');
    if (!canvas) return;
    const selected = button.dataset.flow;
    canvas.dataset.flowColor = String(Number(selected) % 4);
    for (const edge of canvas.querySelectorAll('[data-edge-flows]')) {
      edge.classList.toggle('diagram-edge-active', edge.dataset.edgeFlows.split(' ').includes(selected));
    }
    for (const node of canvas.querySelectorAll('[data-node-flows]')) {
      node.classList.toggle('diagram-node-active', node.dataset.nodeFlows.split(' ').includes(selected));
      node.classList.toggle('diagram-node-end', node.dataset.endingFlows.split(' ').includes(selected));
    }
    for (const toggle of canvas.querySelectorAll('button.diagram-flow')) {
      toggle.setAttribute('aria-pressed', String(toggle === button));
    }
  });
})();
