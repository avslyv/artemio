const { dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const { randomUUID } = require('node:crypto');
const { textMessage } = require('../shared/i18n.js');
const { errorNotice } = require('../shared/errors.cjs');
const { KnowledgeBase, GLOBAL_MATERIAL_PROFILE } = require('../knowledge/library.cjs');

const { compileVocabulary, prepareVocabulary } = require('../speech/vocabulary.cjs');
const { SemanticIndex } = require('../knowledge/semantic-index.cjs');

function createMaterials(environment, parts) {
  const { dataDir } = environment;
  const answersState = parts.answers.state;
  const lifecycleState = parts.lifecycle.state;
  const presentationState = parts.presentation.state;
  const materialsState = parts.materials.state;
  const sessionsState = parts.sessions.state;
  const settingsState = parts.settings.state;

  Object.assign(materialsState, {
    semanticIndex: undefined,
    contextItems: [],
    materialProfiles: [],
    deletingMaterialProfile: false,
    importingKnowledgeProfileId: undefined,
    pendingKnowledgeRemovals: new Set(),
  });

  const knowledgeBase = new KnowledgeBase(path.join(dataDir, 'knowledge'));
  const knowledgeRemovalError = 'Could not remove some knowledge base files. Artёmio will retry when you reopen it.';

  const materialProfileExists = id => id === GLOBAL_MATERIAL_PROFILE || materialsState.materialProfiles.some(profile => profile.id === id);

  const materialProfileOf = item => item.profileId ?? GLOBAL_MATERIAL_PROFILE;

  const contextForProfile = id => materialsState.contextItems.filter(item => materialProfileOf(item) === id);

  const enabledContext = (session = parts.sessions.active()) => contextForProfile(activeMaterialProfileId(session)).filter(item => item.enabled);

  const answerContext = (session = parts.sessions.active()) => settingsState.preferences.systemContext ? enabledContext(session) : [];

  function activeMaterialProfileId(session = parts.sessions.active()) {
    const id = session?.materialProfileId;
    return materialProfileExists(id) ? id : GLOBAL_MATERIAL_PROFILE;
  }

  function requireMaterialProfile(id = activeMaterialProfileId()) {
    if (!materialProfileExists(id)) throw new Error('Materials profile not found.');
    return id;
  }

  let compiled;
  function vocabularyFor(session) {
    if (!session) return;
    const id = activeMaterialProfileId(session);
    const source = id === GLOBAL_MATERIAL_PROFILE ? settingsState.preferences.globalVocabulary
      : materialsState.materialProfiles.find(profile => profile.id === id)?.vocabulary;
    if (!source) return;
    if (compiled?.source !== source) {
      try { compiled = { source, ...prepareVocabulary(source) }; }
      catch { return; } // A malformed imported dictionary must never stop audio capture.
    }
    return compiled;
  }

  function correctSpeech(session, text) {
    return vocabularyFor(session)?.apply(text) ?? text;
  }

  function displayMaterialProfiles() {
    return [{ id: GLOBAL_MATERIAL_PROFILE, name: parts.presentation.ui('Global'), builtIn: true }, ...materialsState.materialProfiles];
  }

  const contextChars = items => items.reduce((n,c)=>n+c.text.length,0);

  async function importKnowledgeDocuments(profileId) {
    if (materialsState.importingKnowledgeProfileId) return;
    materialsState.importingKnowledgeProfileId = profileId;
    parts.presentation.update();
    try {
      const { canceled, filePaths } = await parts.windows.chooseFiles('Choose documents to import');
      if (canceled) return;
      const failures = [];
      for (const file of filePaths) {
        try {
          const { name, text } = await parts.attachments.extractDocument(file, true);
          await knowledgeBase.add(name, text, profileId);
        } catch (error) {
          failures.push(textMessage('Could not import “{name}”. {reason}', {
            name: path.basename(file), reason: errorNotice(error, 'Could not read the file. Check that it is readable and try again.'),
          }));
        }
      }
      if (failures.length) parts.presentation.report(failures);
    } finally {
      materialsState.importingKnowledgeProfileId = undefined;
      materialsState.semanticIndex?.refresh();
      parts.presentation.update();
    }
  }

  async function removeKnowledgeDocument(id) {
    await knowledgeBase.remove(id);
    await materialsState.semanticIndex?.remove(id);
  }

  async function finishKnowledgeRemovals() {
    const previousCount = materialsState.pendingKnowledgeRemovals.size;
    for (const id of materialsState.pendingKnowledgeRemovals) {
      try {
        await removeKnowledgeDocument(id);
        materialsState.pendingKnowledgeRemovals.delete(id);
      } catch {
        // Keep unsuccessful removals in history so startup can retry them.
      }
    }
    if (materialsState.pendingKnowledgeRemovals.size !== previousCount) parts.persistence.save();
    return materialsState.pendingKnowledgeRemovals.size === 0;
  }

  async function deleteMaterialProfile(id) {
    if (id === GLOBAL_MATERIAL_PROFILE) throw new Error('The Global profile cannot be deleted.');
    const profile = materialsState.materialProfiles.find(item => item.id === id);
    if (!profile) throw new Error('Materials profile not found.');
    const checkProfileInUse = () => {
      if ((answersState.busy || answersState.requesting) && activeMaterialProfileId() === id) {
        throw new Error('Wait for the answer before deleting this materials profile.');
      }
      if (materialsState.importingKnowledgeProfileId === id) throw new Error('Wait for the import before deleting this materials profile.');
    };
    checkProfileInUse();
    const { response } = await dialog.showMessageBox(parts.windows.dialogParent(), {
      type: 'warning',
      message: parts.presentation.ui('Delete the profile “{name}”?', { name: profile.name }),
      detail: parts.presentation.ui('This removes the profile’s context and knowledge base documents from Artёmio. Original files stay on your device. Chats using this profile will switch to Global.'),
      buttons: [parts.presentation.ui('Cancel'), parts.presentation.ui('Delete')], defaultId: 0, cancelId: 0,
    });
    if (response !== 1 || lifecycleState.quitting) return false;
    checkProfileInUse();

    const profileIndex = materialsState.materialProfiles.indexOf(profile);
    const profileContext = contextForProfile(id);
    const profileSessions = sessionsState.sessions.filter(session => session.materialProfileId === id);
    const documentIds = knowledgeBase.list().filter(document => document.profileId === id).map(document => document.id);
    materialsState.materialProfiles.splice(profileIndex, 1);
    materialsState.contextItems = materialsState.contextItems.filter(item => materialProfileOf(item) !== id);
    for (const session of profileSessions) session.materialProfileId = GLOBAL_MATERIAL_PROFILE;
    for (const documentId of documentIds) materialsState.pendingKnowledgeRemovals.add(documentId);

    // Commit the profile removal before deleting the separate knowledge files.
    if (!await parts.persistence.writeState()) {
      materialsState.materialProfiles.splice(profileIndex, 0, profile);
      materialsState.contextItems.push(...profileContext);
      for (const session of profileSessions) session.materialProfileId = id;
      for (const documentId of documentIds) materialsState.pendingKnowledgeRemovals.delete(documentId);
      parts.persistence.save();
      throw new Error('Could not delete the materials profile.');
    }
    if (!await finishKnowledgeRemovals()) parts.presentation.report(knowledgeRemovalError);
    parts.presentation.update();
    return true;
  }

  function textFields(text) {
    return { text, chars: text.length, updatedAt: Date.now() };
  }

  function pastedText(value, emptyMessage) {
    const content = value.trim();
    if (!content) throw new Error(emptyMessage);
    if (content.length > 100_000) {
      throw new Error('Use a shorter excerpt of up to 100,000 characters.');
    }
    return content;
  }

  function publishContext() {
    parts.persistence.save();
    parts.presentation.update();
  }

  async function reloadFile(item) {
    try {
      const modified = (await fs.stat(item.path)).mtimeMs;
      item.missing = false;
      if (item.mtimeMs === modified) return;
      const { text } = await parts.attachments.extractDocument(item.path);
      Object.assign(item, textFields(text), { mtimeMs: modified });
    } catch (error) {
      // Keep the usable copy and its old timestamp so a later reload can retry.
      if (error.code === 'ENOENT') {
        item.missing = true;
        return;
      }
      const detail = errorNotice(error, 'Could not read the file. Check that it is readable and try again.');
      parts.presentation.report(textMessage('Could not reload “{name}”. {detail}', { name: item.name, detail }));
    }
  }

  async function refreshContext() {
    for (const entry of materialsState.contextItems) {
      if (entry.kind === 'file') await reloadFile(entry);
    }
    publishContext();
  }

  function editContext(change) {
    const item = materialsState.contextItems.find(entry => entry.id === change?.id);
    if (!item) throw new Error('Context item not found.');
    const { name, text, enabled } = change;
    const title = typeof name === 'string' && name.trim();
    if (title) item.name = title.slice(0, 80);
    if (item.kind === 'text' && typeof text === 'string') {
      const body = pastedText(text, 'The text cannot be empty. Remove the item if you no longer need it.');
      Object.assign(item, textFields(body));
    }
    if (typeof enabled === 'boolean') item.enabled = enabled;
  }

  function contextSummary() {
    if (parts.settings.currentMode().id === 'plain') return parts.presentation.ui('Plain mode uses no instructions or context');
    if (!settingsState.preferences.systemContext) return parts.presentation.ui('System context off');
    const names = enabledContext().map(c => c.name);
    return names.length ? parts.presentation.ui('Context: {names}',{names:names.join(', ')}).slice(0,80) : parts.presentation.ui('No context selected');
  }

  const actions = {
    'test-vocabulary': ({ source, text }) => {
      if (typeof text !== 'string' || text.length > 500) return '';
      return compileVocabulary(source)(text);
    },
    'save-vocabulary': async ({ profileId, source }) => {
      requireMaterialProfile(profileId);
      compileVocabulary(source);
      const global = profileId === GLOBAL_MATERIAL_PROFILE;
      const owner = global ? settingsState.preferences : materialsState.materialProfiles.find(item => item.id === profileId);
      const key = global ? 'globalVocabulary' : 'vocabulary';
      const previous = owner[key];
      owner[key] = source.trim();
      if (!await parts.persistence.writeState()) {
        owner[key] = previous;
        parts.persistence.save();
        throw new Error('Could not save the dictionary.');
      }
      parts.presentation.update();
      return parts.presentation.snapshot();
    },
    'material-profile': async (payload) => {
      if (answersState.busy || answersState.requesting) throw new Error('Wait for the answer before switching materials profiles.');
      const session = parts.sessions.active();
      if (parts.settings.currentMode().id === 'plain') throw new Error('Available in chats that use an Artёmio mode.');
      session.materialProfileId = requireMaterialProfile(payload);
      parts.persistence.save(); parts.presentation.update(); return parts.presentation.snapshot();
    },
    'save-material-profile': async (payload) => {
      const name = String(payload?.name ?? '').trim().slice(0, 80);
      if (!name) throw new Error('Enter a profile name.');
      if (payload?.id) {
        const profile = materialsState.materialProfiles.find(item => item.id === payload.id);
        if (!profile) throw new Error('Materials profile not found.');
        profile.name = name;
        parts.persistence.save(); parts.presentation.update();
        return parts.presentation.snapshot();
      }
      const profile = { id: randomUUID(), name };
      materialsState.materialProfiles.push(profile);
      if (!await parts.persistence.writeState()) {
        materialsState.materialProfiles = materialsState.materialProfiles.filter(item => item !== profile);
        throw new Error('Could not save the materials profile.');
      }
      parts.presentation.update();
      return { ...parts.presentation.snapshot(), createdMaterialProfileId: profile.id };
    },
    'delete-material-profile': async (payload) => {
      if (materialsState.deletingMaterialProfile) return null;
      materialsState.deletingMaterialProfile = true;
      try { return await deleteMaterialProfile(payload) ? parts.presentation.snapshot() : null; }
      finally { materialsState.deletingMaterialProfile = false; }
    },
    'add-context-files': async (payload) => {
      const profileId = requireMaterialProfile(payload);
      const { canceled, filePaths } = await parts.windows.chooseFiles('Choose context files');
      if (canceled) return parts.presentation.snapshot();
      const failures = [];
      for (const file of filePaths) {
        requireMaterialProfile(profileId);
        try {
          const { name, text, mtimeMs } = await parts.attachments.extractDocument(file);
          requireMaterialProfile(profileId);
          materialsState.contextItems.push({id:randomUUID(),kind:'file',profileId,name,path:file,text,chars:text.length,mtimeMs,updatedAt:Date.now(),enabled:true});
          parts.persistence.save();
          parts.presentation.update();
        } catch (error) {
          failures.push(textMessage('Could not import “{name}”. {reason}', {
            name: path.basename(file), reason: errorNotice(error, 'Could not read the file. Check that it is readable and try again.'),
          }));
        }
      }
      if (failures.length) parts.presentation.report(failures);
      return parts.presentation.snapshot();
    },
    'add-context-text': async payload => {
      const profileId = requireMaterialProfile(payload?.profileId);
      const content = pastedText(String(payload?.text || ''), 'Paste some text first.');
      const title = String(payload?.name || '').trim().slice(0, 80);
      const name = title || parts.presentation.ui('Untitled text');
      materialsState.contextItems.push({
        id: randomUUID(), kind: 'text', profileId, name, ...textFields(content), enabled: true,
      });
      publishContext();
      return parts.presentation.snapshot();
    },
    'update-context': async payload => {
      editContext(payload);
      publishContext();
      return parts.presentation.snapshot();
    },
    'context-text': async (payload) => { return materialsState.contextItems.find(c=>c.id===payload)?.text || ''; },
    'reload-context': async () => { await refreshContext(); return parts.presentation.snapshot(); },
    'untick-all-context': async (payload) => { for(const item of contextForProfile(requireMaterialProfile(payload))) item.enabled=false; parts.persistence.save();parts.presentation.update();return parts.presentation.snapshot(); },
    'remove-context': async (payload) => { materialsState.contextItems=materialsState.contextItems.filter(c=>c.id!==payload);parts.persistence.save();parts.presentation.update();return parts.presentation.snapshot(); },
    'add-knowledge-files': async (payload) => { await importKnowledgeDocuments(requireMaterialProfile(payload)); return parts.presentation.snapshot(); },
    'retry-knowledge-index': async () => { materialsState.semanticIndex?.refresh(); return parts.presentation.snapshot(); },
    'remove-knowledge-document': async (payload) => {
      if (knowledgeBase.documents.has(payload)) {
        await removeKnowledgeDocument(payload);
        parts.presentation.update();
      }
      return parts.presentation.snapshot();
    },
  };

  async function loadMaterials() {
    try {
      if (await knowledgeBase.load()) presentationState.problem ||= 'Some knowledge base documents could not be loaded.';
    } catch {
      presentationState.problem ||= 'Could not open the knowledge base.';
    }
    materialsState.semanticIndex = new SemanticIndex({
      documents: knowledgeBase.documents, directory: path.join(dataDir, 'knowledge', 'semantic'), onChange: parts.presentation.update,
    });
    if (!await finishKnowledgeRemovals()) presentationState.problem ||= knowledgeRemovalError;
    materialsState.semanticIndex.refresh();
  }

  function closeMaterials() {
    materialsState.semanticIndex?.close();
  }

  return {
    loadMaterials, closeMaterials, correctSpeech, vocabularyFor,
    enabledContext, contextChars, finishKnowledgeRemovals, refreshContext, knowledgeBase,
    displayMaterialProfiles, activeMaterialProfileId, materialProfileOf, materialProfileExists, answerContext,
    contextSummary, knowledgeRemovalError, actions,
  };
}

module.exports = { createMaterials };
