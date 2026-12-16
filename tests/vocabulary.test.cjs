const { test } = require('node:test');
const assert = require('node:assert/strict');
const { compileVocabulary, prepareVocabulary } = require('../src/speech/vocabulary.cjs');
const harness = require('./helpers/workflow-harness.cjs');

test('aliases use whole phrases, literal punctuation, longest match and no cascading', () => {
  const fix = compileVocabulary('редис = Redis\nредис кластер = Redis Cluster\nC++ = CPP\nA.B = C++\nэй пи ай = API');
  assert.equal(fix('Редис   кластер, редиска, редис! C++ A.B AXB ЭЙ ПИ АЙ'), 'Redis Cluster, редиска, Redis! CPP C++ AXB API');
  assert.throws(() => compileVocabulary('x = x\nX = y'), /line 2/);
  assert.throws(() => compileVocabulary('bad'), /line 1/);
});

test('Whisper prefix includes unique spellings within its budget, while testing a draft stays local', async () => {
  const {hint} = prepareVocabulary('кубер = Kubernetes\nкубернетис = Kubernetes\napi = API\nx = <|endoftext|>\ny = ' + 'ы'.repeat(100));
  assert.equal(hint, 'Kubernetes, API');
  const h = harness();
  const result = await h.run("action('test-vocabulary',{source:'кубер = K8s',text:'кубер готов'})");
  assert.equal(result, 'K8s готов');
  assert.equal(h.run('vocabularyFor(active())'), undefined);
  assert.equal(h.calls.length, 0);
});

test('a new meeting from the dashboard keeps the current project and leaves old notes intact', async () => {
  const h = harness();
  h.run("materialProfiles.push({id:'alpha',name:'Alpha'});active().materialProfileId='alpha';active().notes='Previous'");
  await h.run("action('start',{newChat:true})");
  assert.equal(h.run('active().materialProfileId'), 'alpha');
  assert.equal(h.run('active().notes'), '');
  assert.equal(h.run('sessions[1].notes'), 'Previous');
});

test('dictionary uses the owning chat profile for late speech and preserves raw text', async () => {
  const h = harness();
  const sessionId = h.run('active().id');
  await h.run("action('save-vocabulary', {profileId:'global', source:'кубер = Kubernetes'})");
  h.run("materialProfiles.push({id:'alpha',name:'Alpha'});newSession();active().materialProfileId='alpha'");
  const other = h.run('active().id');
  await h.run("action('save-vocabulary', {profileId:'alpha',source:'кубер = K8s'})");
  for (const id of [sessionId, other]) h.audio.emit('transcript', {sessionId:id, source:'Computer', text:'кубер готов', at:5});
  assert.equal(h.run('sessions[1].transcript[0].text'), 'Kubernetes готов');
  assert.equal(h.run('active().transcript[0].text'), 'K8s готов');
  assert.equal(h.run('snapshot().session.transcriptGroups[0].corrections[0]'), 'кубер готов');
});
