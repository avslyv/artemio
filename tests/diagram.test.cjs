const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { Marked } = require('marked');
const { parseHTML } = require('linkedom');
const dagre = require('@dagrejs/dagre');
const { buildRequest, defaultModes } = require('../src/conversation/prompts.cjs');
const ArtemioI18n = require('../src/shared/i18n.js');

function renderer() {
  const { window, document } = parseHTML('<html><body></body></html>');
  const marked = new Marked();
  Object.assign(window, { marked, dagre });
  const context = vm.createContext({ window, document, ArtemioI18n });
  for (const file of ['../shared/controls.js', 'diagram-icons.js', 'diagram-routing.js', 'diagram.js']) {
    vm.runInContext(fs.readFileSync(require.resolve('../src/renderer/panel/' + file), 'utf8'), context);
  }
  return (source, options) => {
    document.body.innerHTML = marked.parse(source, { diagramLocale: 'ru', ...options });
    return document.body;
  };
}

const fence = '```';
const block = value => [fence + 'artemio-diagram', JSON.stringify(value), fence].join('\n');

test('General and System design can request the diagram format in normal assistant turns', () => {
  for (const mode of defaultModes().filter(mode => ['general', 'system-design'].includes(mode.id))) {
    const request = buildRequest({ text: 'Построй систему типа Twitter', mode, session: { transcript: [] } });
    assert.match(request.instructions, /artemio-diagram/);
    assert.equal(request.prompt, 'Построй систему типа Twitter');
  }
});

test('the prompt example produces switchable paths that keep their shared edge highlighted', () => {
  const mode = defaultModes().find(mode => mode.id === 'system-design');
  const { instructions } = buildRequest({
    text: 'Покажи архитектуру магазина', mode, preferences: { uiLocale: 'ru' }, session: { transcript: [] },
  });
  const graph = instructions.split('\n').find(line => line.startsWith('{') && line.includes('"nodes"'));
  assert.ok(graph, 'The system prompt should include a graph example');
  const example = JSON.parse(graph);
  const view = renderer()(block(example));
  const tabs = Array.from(view.querySelectorAll('.diagram-flow'));
  assert.equal(tabs.length, 2);
  assert.deepEqual(tabs.map(tab => tab.textContent), example.flows);
  const shared = view.querySelector('[data-edge-flows="0 1"]');
  const activeEdges = () => Array.from(view.querySelectorAll('.diagram-edge-active'));
  const firstPath = activeEdges();
  assert.ok(firstPath.includes(shared));
  tabs[1].dispatchEvent(new view.ownerDocument.defaultView.Event('click', { bubbles: true }));
  const secondPath = activeEdges();
  assert.ok(secondPath.includes(shared));
  assert.ok(firstPath.some(edge => !secondPath.includes(edge)));
  assert.ok(secondPath.some(edge => !firstPath.includes(edge)));
});

test('a single path without flow metadata keeps zoom controls and has no flow selector', () => {
  const view = renderer()(block({
    nodes: [{ id: 'api', label: 'API' }, { id: 'db', label: 'Database' }],
    edges: [{ from: 'api', to: 'db', label: 'SQL' }],
  }));
  assert.ok(view.querySelector('.diagram-zoom'));
  assert.equal(view.querySelector('.diagram-flows'), null);
});

test('architecture blocks show flow controls and update which linked nodes and edges are highlighted', () => {
  const render = renderer();
  const view = render(block({
    nodes: [{ id: 'api', label: 'API' }, { id: 'db', label: 'Database' }, { id: 'queue', label: 'Queue' }],
    edges: [{ from: 'api', to: 'db', flows: ['Чтение'] }, { from: 'api', to: 'queue', flows: ['Запись'] }],
    flows: ['Запись', 'Чтение'],
  }));
  assert.equal(view.querySelectorAll('.diagram-node').length, 3);
  assert.equal(view.querySelector('.diagram-flow[aria-pressed=true]').textContent, 'Запись');
  const read = view.querySelector('[data-flow="1"]');
  read.dispatchEvent(new view.ownerDocument.defaultView.Event('click', { bubbles: true }));
  assert.equal(read.getAttribute('aria-pressed'), 'true');
  assert.equal(view.querySelector('.diagram-edge-active').getAttribute('data-edge-flows'), '1');
  assert.match(view.querySelector('.diagram-node-end').textContent, /Database/);
});

test('database diagrams display keys and references and escape labels as text', () => {
  const view = renderer()(block({
    tables: [
      { name: 'users', store: 'Postgres', fields: [{ name: 'id', type: 'uuid', keys: ['PK'] }] },
      { name: 'posts', store: 'Postgres', description: '<img src="local">', fields: [
        { name: 'author_id', type: 'uuid', keys: ['FK'], references: 'users.id', nullable: true },
      ] },
    ],
  }));
  assert.equal(view.querySelectorAll('.diagram-table').length, 2);
  assert.equal(view.querySelectorAll('.diagram-edge').length, 1);
  assert.equal(view.querySelector('.diagram-key-FK').textContent, 'FK');
  assert.equal(view.querySelector('.diagram-reference').textContent, '→ users.id');
  assert.equal(view.querySelector('.diagram-nullable').textContent, '?');
  assert.equal(view.querySelector('.diagram-table-description').textContent, '<img src="local">');
  assert.equal(view.querySelector('img'), null);
});

test('unfinished and malformed blocks preserve neighboring Markdown and have a code fallback', () => {
  const render = renderer();
  const unfinished = `Пояснение\n\n${fence}artemio-diagram\n{"nodes": [`;
  const streaming = render(unfinished, { diagramWorking: true });
  assert.equal(streaming.querySelector('p').textContent, 'Пояснение');
  assert.equal(streaming.querySelector('.diagram-loading').textContent, 'Готовлю схему…');
  assert.equal(streaming.querySelector('pre'), null);
  assert.ok(render(unfinished).querySelector('pre > code.language-artemio-diagram'));
  const invalid = block({ nodes: [{ id: 'api', label: 'API' }], edges: [{ from: 'api', to: 'unknown' }] });
  assert.ok(render(invalid).querySelector('pre > code.language-artemio-diagram'));
});

test('legacy database inventories and ASCII chains render alongside ordinary Markdown tables', () => {
  const code = [
    fence, '[Пользователь: веб]', '│ HTTPS', '▼', '[API — FastAPI]', '├── Публикация постов',
    '│ SQL', '▼', '[PostgreSQL]', '└── posts — посты', fence,
  ].join('\n');
  const schema = '| Таблица | Что хранит |\n| --- | --- |\n| posts | Посты |';
  const ordinary = '| Задача | Статус |\n| --- | --- |\n| Тесты | Готово |';
  const view = renderer()([code, schema, ordinary].join('\n\n'));
  assert.equal(view.querySelectorAll('.diagram-node').length, 3);
  assert.equal(view.querySelectorAll('.diagram-table').length, 2);
  assert.equal(view.querySelectorAll('table').length, 1);
  assert.match(view.querySelector('.diagram-edge-label').textContent, /HTTPS/);
});

test('routes from parallel and returning edges avoid unrelated node cards', () => {
  const view = renderer()(block({
    nodes: [
      { id: 'a', label: '0 A A A A A A A', detail: 'xxxxxxxxxxx' },
      { id: 'b', label: '1 A A A A A A', detail: 'xxxxxxx' },
      { id: 'c', label: '2 A A A A A A A A A', detail: 'xxx' },
      { id: 'd', label: '3 A A A A A A', detail: 'xxxxxxxxxxxxxxx' },
    ],
    edges: [
      { from: 'd', to: 'a', label: 'p'.repeat(16) }, { from: 'b', to: 'd', label: 'ppp' },
      { from: 'd', to: 'a', label: 'p'.repeat(18) }, { from: 'b', to: 'c', label: 'p'.repeat(11) },
      { from: 'b', to: 'd', label: 'ppppp' }, { from: 'a', to: 'b', label: 'p'.repeat(10) },
    ],
  }));
  const edges = Array.from(view.querySelectorAll('.diagram-edge polyline'));
  assert.equal(edges.length, 6);
  const obstacle = Array.from(view.querySelectorAll('.diagram-node'))[2];
  const [x, y] = obstacle.getAttribute('transform').slice(10, -1).split(' ').map(Number);
  const card = obstacle.querySelector('.diagram-node-card');
  const width = Number(card.getAttribute('width')), height = Number(card.getAttribute('height'));
  const points = edges[1].getAttribute('points').split(' ').map(point => point.split(',').map(Number));
  for (let i = 1; i < points.length; i++) {
    // Sample the segment interiors, so this detects diagonal paths from the old renderer as well.
    const [ax, ay] = points[i - 1], [bx, by] = points[i];
    for (let step = 0; step <= 100; step++) {
      const px = ax + (bx - ax) * step / 100, py = ay + (by - ay) * step / 100;
      assert.ok(px <= x || px >= x + width || py <= y || py >= y + height, 'edge cuts through an unrelated card');
    }
  }
});
