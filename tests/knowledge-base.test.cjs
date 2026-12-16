const testDirectory = require('./helpers/test-directory.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { KnowledgeBase } = require('../src/knowledge/library.cjs');
const { SemanticIndex } = require('../src/knowledge/semantic-index.cjs');
const { DIMENSIONS } = require('../src/knowledge/embedding-model.cjs');
const { retrieveKnowledge } = require('../src/knowledge/retrieval.cjs');
const { CodexClient } = require('../src/providers/codex/client.cjs');
const { EventEmitter } = require('node:events');
const harness = require('./helpers/workflow-harness.cjs');

async function temporaryDirectory(t) {
  const directory = await testDirectory(t, 'knowledge');
  return directory;
}

test('semantic matches are retrieved without any shared keywords and reused after reopening', async t => {
  const directory = await temporaryDirectory(t);
  const library = new KnowledgeBase(path.join(directory, 'files'));
  await library.add('policy.txt', 'Клиенту положена компенсация на протяжении двух недель.');
  await library.add('schedule.txt', 'Отделение принимает посетителей ежедневно.');
  assert.deepEqual(library.rank('Когда мне вернут деньги?'), []);

  const createIndex = () => new SemanticIndex({ documents: library.documents, directory, onChange() {} });
  const writer = createIndex();
  writer.embed = async ([text]) => {
    const vector = new Float32Array(DIMENSIONS);
    vector[text.includes('компенсация') ? 0 : 1] = 1;
    return vector;
  };
  writer.refresh();
  await writer.indexing;
  writer.close();

  const reader = createIndex();
  t.after(() => reader.close());
  reader.embed = async (_texts, query) => {
    assert.ok(query, 'cached passages should not be embedded again');
    const vector = new Float32Array(DIMENSIONS);
    vector[0] = 1;
    return vector;
  };
  reader.refresh();
  await reader.indexing;
  const [match] = await retrieveKnowledge(library, reader, 'Когда мне вернут деньги?');
  assert.equal(match.name, 'policy.txt');
  const [{ id }] = library.list();
  await library.remove(id);
  await reader.remove(id);
  assert.deepEqual(await retrieveKnowledge(library, reader, 'Когда мне вернут деньги?'), []);
});

test('the optional agent expands only the query and the variants are searched locally', async t => {
  const directory = await temporaryDirectory(t);
  const library = new KnowledgeBase(directory);
  await library.add('policy.txt', 'Клиенту положена компенсация на протяжении двух недель.');
  const query = 'Когда мне вернут деньги?';
  const semantic = { search: async () => [] };
  assert.deepEqual(await retrieveKnowledge(library, semantic, query), []);
  const matches = await retrieveKnowledge(library, semantic, query, async (text, instructions) => {
    assert.deepEqual(JSON.parse(text), { question: query });
    assert.match(instructions, /JSON array of strings/);
    return '\x60\x60\x60json\n["компенсация","аннулирование тарифа"]\n\x60\x60\x60';
  });
  assert.equal(matches[0].name, 'policy.txt');
  assert.deepEqual(await retrieveKnowledge(library, semantic, query, async () => { throw new Error('offline'); }), []);
});

test('a chat refines queries only when enabled and both local searches are sparse', async t => {
  const h = harness({ dataDir: await temporaryDirectory(t) });
  await h.run("knowledgeBase.add('refunds.md', 'Subscription refunds arrive in two weeks.')");
  await h.run("knowledgeBase.add('billing.md', 'Subscription charges appear on invoices.')");
  const refine = t.mock.fn(async () => '["subscription"]');
  h.codex.refineKnowledgeQuery = refine;
  h.run('semanticIndex = { search: async () => [] }');

  await h.run("action('ask', {text:'When will I get my money back?'})");
  assert.equal(refine.mock.callCount(), 0);

  h.run('busy = false');
  await h.run("action('widget-preferences', {knowledgeAgent:true})");
  await h.run("action('ask', {text:'Tell me about my subscription'})");
  assert.equal(refine.mock.callCount(), 0);

  h.run("busy = false; semanticIndex.search = async () => knowledgeBase.rank('subscription')");
  await h.run("action('ask', {text:'When will I get my money back?'})");
  assert.equal(refine.mock.callCount(), 0);

  h.run("busy = false; semanticIndex.search = async () => knowledgeBase.rank('invoices')");
  await h.run("action('ask', {text:'When will my refund arrive?'})");
  assert.equal(refine.mock.callCount(), 1);
  assert.equal(h.calls.length, 4);
});

test('brief replies retain keyword matches without waiting for embeddings or model refinement', async t => {
  const h = harness({ dataDir: await temporaryDirectory(t) });
  await h.run("knowledgeBase.add('schedule.txt', 'The event starts at noon.')");
  await h.run("action('widget-preferences', {knowledgeAgent:true, replyPace:'always'})");
  const refine = t.mock.fn();
  h.codex.refineKnowledgeQuery = refine;
  h.run("semanticIndex = { search: async () => { throw new Error('Unexpected embedding request'); } }");
  await h.run("action('ask', {text:'When does the event start?'})");
  assert.equal(refine.mock.callCount(), 0);
  assert.match(h.calls[0].text, /The event starts at noon/);
});

test('Codex expands the query in a temporary thread without changing the open chat', async () => {
  const client = new CodexClient('/tmp');
  const rpc = new EventEmitter();
  const requests = [];
  client.rpc = rpc;
  client.thread = 'open-chat';
  client.watch(rpc);
  rpc.request = async (method, params) => {
    requests.push({ method, params });
    if (method === 'thread/start') return { thread: { id: 'temporary' } };
    if (method === 'turn/start') {
      rpc.emit('notification', { method: 'item/agentMessage/delta', params: { threadId: 'other', delta: 'ignore' } });
      rpc.emit('notification', { method: 'item/agentMessage/delta', params: { threadId: 'temporary', delta: '["refund policy"]' } });
      rpc.emit('notification', { method: 'turn/completed', params: { threadId: 'temporary', turn: { id: 'turn', status: 'completed' } } });
      return { turn: { id: 'turn' } };
    }
  };
  const result = await client.refineKnowledgeQuery({
    text: 'When do I get my money back?', instructions: 'Rewrite the search query.', signal: AbortSignal.timeout(1000),
  });
  assert.equal(result, '["refund policy"]');
  assert.equal(client.thread, 'open-chat');
  assert.equal(requests[0].params.ephemeral, true);
  assert.equal(requests[0].params.config.features.shell_tool, false);
  assert.deepEqual(requests.at(-1), { method: 'thread/unsubscribe', params: { threadId: 'temporary' } });
});

test('search finds relevant fragments near the end of a large file and updates after removal', async t => {
  const directory = await temporaryDirectory(t);
  const library = new KnowledgeBase(directory);
  const earlyText = 'Early archival material about library opening hours.\n\n'.repeat(2500);
  const relevantText = 'Срок возврата за подписку составляет четырнадцать дней.';
  await library.add('policy.txt', `${earlyText}${relevantText}`);
  await library.add('maintenance.md', 'Срок обслуживания оборудования составляет месяц.');

  const query = 'Какой срок возвратов за подписку?';
  const [best] = library.search(query);
  assert.equal(best.name, 'policy.txt');
  assert.match(best.text, /четырнадцать дней/);
  assert.ok(best.number > 1);
  assert.ok(best.text.length <= 1200);
  assert.deepEqual(library.search('абракадабра'), []);

  const reopened = new KnowledgeBase(directory);
  assert.equal(await reopened.load(), 0);
  assert.deepEqual(reopened.search(query)[0], best);
  await reopened.remove(reopened.list().find(doc => doc.name === 'policy.txt').id);
  assert.ok(reopened.search(query).every(excerpt => excerpt.name !== 'policy.txt'));
  const afterRemoval = new KnowledgeBase(directory);
  await afterRemoval.load();
  assert.deepEqual(afterRemoval.list().map(doc => doc.name), ['maintenance.md']);
});

test('imported excerpts and system context have independent chat controls', async t => {
  const dataDir = await temporaryDirectory(t);
  const input = {
    'pricing.custom': 'Velvet subscriptions cost 19 credits.',
    'roadmap.md': 'Unrelated roadmap text about airport lanes.',
  };
  const files = Object.keys(input).map(name => path.join(dataDir, name));
  await Promise.all(files.map(file => fs.writeFile(file, input[path.basename(file)])));
  const h = harness({
    dataDir,
    fileSystem: { readFile: fs.readFile },
  });
  h.electron.dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files });
  await h.run("action('add-knowledge-files')");
  h.run("contextItems=[{name:'Personal profile', text:'I work on forecasting.', enabled:true}];");
  await h.run("action('ask', {text:'How much does a Velvet subscription cost?'})");

  assert.match(h.calls[0].instructions, /I work on forecasting/);
  assert.doesNotMatch(h.calls[0].instructions, /19 credits/);
  assert.match(h.calls[0].text, /quoted reference material/);
  assert.match(h.calls[0].text, /19 credits/);
  assert.doesNotMatch(h.calls[0].text, /airport lanes/);
  assert.doesNotMatch(h.run('active().messages[0].prompt'), /19 credits/);
  assert.equal(h.run('active().messages[0].context.knowledgeSources[0].name'), 'pricing.custom');
  assert.equal(h.run('snapshot().knowledgeDocuments[0].text'), undefined);

  h.run('busy=false;');
  await h.run("action('widget-preferences', {systemContext:false})");
  await h.run("action('ask', {text:'How much do Velvet subscriptions cost?'})");
  assert.doesNotMatch(h.calls[1].instructions, /I work on forecasting/);
  assert.match(h.calls[1].text, /19 credits/);

  h.run('busy=false;');
  await h.run("action('widget-preferences', {systemContext:true, knowledgeSearch:false})");
  await h.run("action('ask', {text:'How much do Velvet subscriptions cost?'})");
  assert.match(h.calls[2].instructions, /I work on forecasting/);
  assert.doesNotMatch(h.calls[2].text, /19 credits/);
  assert.equal(h.run('active().messages.at(-2).context.knowledgeSources'), undefined);

  h.run('busy=false;');
  await h.run("action('widget-preferences', {systemContext:false, knowledgeSearch:true})");
  await h.run("action('retry')");
  assert.doesNotMatch(h.calls[3].instructions, /I work on forecasting/);
  assert.match(h.calls[3].text, /19 credits/);
});

test('a chat profile scopes notes and knowledge, and old files and new chats use Global', async t => {
  const dataDir = await temporaryDirectory(t);
  const libraryDir = path.join(dataDir, 'knowledge');
  await fs.mkdir(libraryDir);
  await fs.writeFile(path.join(libraryDir, 'a5469d52-c107-4f16-8693-79608191d7ce.json'),
    JSON.stringify({ name: 'legacy.md', text: 'Velvet subscriptions cost 19 credits.' }));
  const h = harness({
    dataDir,
    fileSystem: { writeFile: fs.writeFile, rename: fs.rename, readFile: fs.readFile },
  });
  assert.equal(await h.run('knowledgeBase.load()'), 0);
  h.run("contextItems=[{name:'Global note',text:'Global background',enabled:true}];");
  const { createdMaterialProfileId: id } = await h.run("action('save-material-profile',{name:'Interview'})");
  const profile = JSON.stringify(id);
  const file = path.join(dataDir, 'interview.md');
  await fs.writeFile(file, 'Velvet subscriptions cost 42 credits.');
  h.electron.dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
  await h.run(`action('add-knowledge-files', ${profile})`);
  await h.run(`action('add-context-text', {profileId:${profile},name:'Interview note',text:'Interview background'})`);

  await h.run("action('ask', {text:'How much do Velvet subscriptions cost?'})");
  assert.match(h.calls[0].instructions, /Global background/);
  assert.match(h.calls[0].text, /19 credits/);
  assert.doesNotMatch(h.calls[0].text, /42 credits/);
  h.run('busy=false;');
  await h.run(`action('material-profile', ${profile})`);
  await h.run("action('ask', {text:'How much do Velvet subscriptions cost?'})");
  assert.match(h.calls[1].instructions, /Interview background/);
  assert.doesNotMatch(h.calls[1].instructions, /Global background/);
  assert.match(h.calls[1].text, /42 credits/);
  assert.doesNotMatch(h.calls[1].text, /19 credits/);

  await h.run('writeState()');
  const restored = await h.run('historyStore.load({ applicationAudio: false })');
  assert.equal(restored.sessions[0].materialProfileId, id);
  assert.equal(restored.materialProfiles[0].name, 'Interview');
  const reopened = new KnowledgeBase(libraryDir);
  assert.equal(await reopened.load(), 0);
  assert.equal(reopened.list().find(doc => doc.name === 'interview.md').profileId, id);
  assert.equal(reopened.list().find(doc => doc.name === 'legacy.md').profileId, 'global');

  h.run('busy=false; previousChat=active().id; newSession();');
  assert.equal(h.run('snapshot().materialProfileId'), 'global');
  await h.run("action('session', previousChat)");
  assert.equal(h.run('snapshot().materialProfileId'), id);
  await h.run('clearTimeout(saveTimer); writeState();');
});

test('deleting a profile saves the Global fallback and removes only its local materials', async t => {
  const dataDir = await temporaryDirectory(t);
  const h = harness({ dataDir, fileSystem: { writeFile: fs.writeFile, rename: fs.rename, readFile: fs.readFile } });
  const { createdMaterialProfileId: id } = await h.run("action('save-material-profile', {name:'Interview'})");
  h.run(`
    const profileId = ${JSON.stringify(id)};
    const first = active();
    first.messages.push({role:'user',text:'Keep my chat'});
    first.materialProfileId = profileId;
    newSession().materialProfileId = profileId;
    contextItems = [
      {id:'legacy',kind:'text',name:'Global note',text:'Global background',enabled:true},
      {id:'linked',kind:'file',name:'original.txt',path:path.join(dataDir, 'original.txt'),profileId,text:'Original file',enabled:true},
    ];
  `);
  const original = path.join(dataDir, 'original.txt');
  await fs.writeFile(original, 'Original file');
  await h.run("knowledgeBase.add('global.md', 'Global reference')");
  await h.run("knowledgeBase.add('interview.md', 'Interview reference', profileId)");
  const documentId = h.run("knowledgeBase.list().find(doc => doc.profileId === profileId).id");
  const cacheDir = path.join(dataDir, 'knowledge', 'semantic', 'vectors');
  await fs.mkdir(cacheDir, { recursive: true });
  const vectors = path.join(cacheDir, `${documentId}.bin`);
  await fs.writeFile(vectors, 'cached vectors');
  h.run(`
    semanticIndex = new SemanticIndex({ documents: knowledgeBase.documents, directory: path.join(dataDir, 'knowledge', 'semantic'), onChange() {} });
  `);
  h.electron.dialog.showMessageBox = async () => ({ response: 1 });
  await assert.rejects(h.run("action('delete-material-profile', 'global')"), /cannot be deleted/);
  const result = await h.run("action('delete-material-profile', profileId)");
  assert.equal(result.materialProfileId, 'global');
  assert.equal(result.materialProfiles.length, 1);
  assert.deepEqual(Array.from(result.contextItems, item => item.id), ['legacy']);
  assert.deepEqual(Array.from(result.knowledgeDocuments, doc => doc.name), ['global.md']);
  assert.equal(await fs.readFile(original, 'utf8'), 'Original file');
  await assert.rejects(fs.stat(vectors), { code: 'ENOENT' });

  await h.run('clearTimeout(saveTimer); writeState();');
  const restored = await h.run('historyStore.load({ applicationAudio: false })');
  assert.equal(restored.materialProfiles.length, 0);
  assert.equal(restored.pendingKnowledgeRemovals.size, 0);
  assert.deepEqual(restored.sessions.map(chat => chat.materialProfileId), ['global', 'global']);
  assert.equal(restored.sessions[1].messages[0].text, 'Keep my chat');
  const reopened = new KnowledgeBase(path.join(dataDir, 'knowledge'));
  assert.equal(await reopened.load(), 0);
  assert.deepEqual(reopened.list().map(doc => doc.name), ['global.md']);
});

test('failed profile saves preserve materials and interrupted file cleanup can resume', async t => {
  const dataDir = await temporaryDirectory(t);
  let canWrite = true;
  const h = harness({
    dataDir,
    fileSystem: {
      writeFile: (...args) => {
        if (!canWrite) throw new Error('disk full');
        return fs.writeFile(...args);
      },
      rename: fs.rename, readFile: fs.readFile,
    },
  });
  const { createdMaterialProfileId: id } = await h.run("action('save-material-profile', {name:'Project'})");
  h.run(`const profileId = ${JSON.stringify(id)}; active().materialProfileId = profileId;`);
  await h.run("action('add-context-text', {profileId, text:'Keep on failure'})");
  await h.run("knowledgeBase.add('project.md', 'Project reference', profileId)");
  h.electron.dialog.showMessageBox = async () => ({ response: 1 });
  canWrite = false;
  await assert.rejects(h.run("action('delete-material-profile', profileId)"), /Could not delete the materials profile/);
  assert.equal(h.run('snapshot().materialProfileId'), id);
  assert.equal(h.run('snapshot().contextItems.length'), 1);
  assert.equal(h.run('snapshot().knowledgeDocuments.length'), 1);

  canWrite = true;
  h.run("knowledgeBase.remove = async () => { throw new Error('locked file'); };");
  const result = await h.run("action('delete-material-profile', profileId)");
  assert.equal(result.knowledgeDocuments.length, 0);
  assert.equal(h.run('knowledgeBase.list().length'), 1);
  assert.match(result.problem, /retry when you reopen/);
  const restarted = harness({ dataDir, fileSystem: { writeFile: fs.writeFile, rename: fs.rename, readFile: fs.readFile } });
  await restarted.run(`(async () => {
    ({ pendingKnowledgeRemovals } = await historyStore.load({ applicationAudio: false }));
    await knowledgeBase.load();
  })()`);
  assert.equal(restarted.run('pendingKnowledgeRemovals.size'), 1);
  assert.equal(await restarted.run('finishKnowledgeRemovals()'), true);
  assert.equal(restarted.run('knowledgeBase.list().length'), 0);
  await restarted.run('clearTimeout(saveTimer); writeState();');
});

test('semantic results are ranked inside the selected material profile', async t => {
  const directory = await temporaryDirectory(t);
  const library = new KnowledgeBase(directory);
  await library.add('general.md', 'Global reference.');
  await library.add('project.md', 'Project reference.', 'project');
  const index = new SemanticIndex({ documents: library.documents, directory, onChange() {} });
  t.after(() => index.close());
  index.embed = async () => {
    const vector = new Float32Array(DIMENSIONS);
    vector[0] = 1;
    return vector;
  };
  for (const { id, profileId } of library.list()) {
    const vector = new Float32Array(DIMENSIONS);
    vector[0] = profileId === 'project' ? 0.9 : 1;
    index.vectors.set(id, vector);
  }
  const matches = await retrieveKnowledge(library, index, 'Independent query', undefined, 'project');
  assert.deepEqual(matches.map(match => match.name), ['project.md']);
});
