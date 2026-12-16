const { EventEmitter } = require('node:events');
const { readFile } = require('node:fs/promises');
const { isIPv4 } = require('node:net');
const { StringDecoder } = require('node:string_decoder');
const { imageMimeType } = require('./image-attachment.cjs');

const CONNECT_TIMEOUT = 12000;
const GENERATION_TIMEOUT = 15 * 60 * 1000;

function privateAddress(host) {
  // URL.hostname canonicalizes IPv4 and encloses IPv6 literals in brackets.
  if (!isIPv4(host)) return /^\[f[cd][0-9a-f]{2}:/.test(host);
  const [first, second] = host.split('.').map(Number);
  return first === 10 || (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168);
}

function parseBaseURL(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error('Enter a valid HTTP or HTTPS API address.'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.href.includes('?') || url.href.includes('#')) {
    throw new Error('Enter an API address without credentials, query parameters or a fragment.');
  }
  // Match the parsed host, including canonical IPv4/IPv6 literals. Never trust a DNS suffix.
  const host = url.hostname;
  const loopback = host === 'localhost' || host === '[::1]' || (isIPv4(host) && host.startsWith('127.'));
  const localHTTP = url.protocol === 'http:' && !loopback;
  if (localHTTP && !privateAddress(host)) {
    throw new Error('External API servers require HTTPS. For local HTTP, enter a private IP address.');
  }
  return { baseURL: url.href.replace(/\/+$/, ''), localHTTP };
}

function normalizeBaseURL(value, approvedHTTP) {
  const { baseURL, localHTTP } = parseBaseURL(value);
  if (localHTTP && approvedHTTP !== baseURL) {
    throw new Error('Use HTTPS or choose Save and connect in settings to confirm local HTTP.');
  }
  return baseURL;
}

function apiError(status, body) {
  if (!status && Number.isInteger(body?.error?.code)) status = body.error.code;
  if (status === 401 || status === 403 || /authentication_error|permission_error/.test(body?.error?.type || '')) {
    return new Error('The server rejected the API key. Check the key and its permissions.');
  }
  if (status === 429 || body?.error?.type === 'rate_limit_error') {
    return new Error('The API limit was reached. Check your quota or try again later.');
  }
  const message = String(body?.error?.message || '');
  if (/context[_ ](?:window|length)|prompt is too long|maximum context/i.test(message)) {
    return new Error('Context window exceeded.');
  }
  if (/image|vision|multimodal/i.test(message) && (!status || status < 500)) {
    return new Error('The server rejected an image. Choose a model that accepts images or remove the image and try again.');
  }
  if (status === 404 || body?.error?.code === 'model_not_found') {
    return new Error('The model or API route was not found. Check the address and model ID.');
  }
  return new Error('The API could not complete the request. Check the connection and try again.');
}

function modelDetails(entry) {
  const imageInput = entry.capabilities?.image_input?.supported;
  const modalities = entry.architecture?.input_modalities ?? entry.input_modalities
    ?? (typeof imageInput === 'boolean' ? imageInput ? ['text', 'image'] : ['text'] : undefined);
  const window = entry.context_length ?? entry.context_window ?? entry.max_input_tokens;
  return {
    model: entry.id,
    displayName: entry.display_name || entry.name || entry.id,
    ...(Array.isArray(modalities) ? { inputModalities: modalities } : {}),
    ...(Number.isSafeInteger(window) && window > 0 ? { window } : {}),
  };
}

function nativeConnection(connection) {
  if (!connection.baseURL.endsWith('/v1')) return null;
  return { ...connection, baseURL: connection.baseURL.slice(0, -3) };
}

async function messageContent({ text = '', images = [] }, anthropic) {
  if (!images.length && !anthropic) return text;
  const content = text ? [{ type: 'text', text }] : [];
  for (const file of images) {
    const bytes = await readFile(file).catch(() => { throw new Error('Could not read an attached image.'); });
    const media_type = imageMimeType(bytes);
    if (!media_type) throw new Error('Select an image in PNG or JPEG format.');
    const data = bytes.toString('base64');
    content.push(anthropic
      ? { type: 'image', source: { type: 'base64', media_type, data } }
      : { type: 'image_url', image_url: { url: `data:${media_type};base64,${data}` } });
  }
  return content;
}

async function* streamEvents(body) {
  const decoder = new StringDecoder('utf8');
  let buffer = '';
  let data = [];
  for await (const chunk of body) {
    buffer += decoder.write(chunk);
    let newline;
    while ((newline = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, newline).replace(/\r$/, '');
      buffer = buffer.slice(newline + 1);
      if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
      if (!line && data.length) {
        yield data.join('\n');
        data = [];
      }
    }
  }
  buffer += decoder.end();
  if (buffer.startsWith('data:')) data.push(buffer.slice(5).trim());
  if (data.length) yield data.join('\n');
}

class DirectClient extends EventEmitter {
  constructor(provider, fetcher = fetch) {
    super();
    this.provider = provider;
    this.fetcher = fetcher;
    this.anthropic = provider.protocol === 'anthropic';
  }

  async connect({ baseURL, apiKey, manualModel, approvedHTTP }) {
    this.disconnect();
    if (!baseURL) throw new Error('Enter the API address in connection settings.');
    if (this.provider.requiresKey && !apiKey) throw new Error('Enter an API key in connection settings.');
    const headers = { 'content-type': 'application/json' };
    if (apiKey) {
      if (this.anthropic) headers['x-api-key'] = apiKey;
      else headers.authorization = `Bearer ${apiKey}`;
    }
    if (this.anthropic) headers['anthropic-version'] = '2023-06-01';
    const connection = { baseURL: normalizeBaseURL(baseURL, approvedHTTP), headers };
    const signal = AbortSignal.timeout(CONNECT_TIMEOUT);
    const response = await this.request(connection, '/models', { signal });
    let models = [];
    if (response.ok) {
      const body = await this.json(response, signal);
      const data = Array.isArray(body?.data) ? body.data : [];
      models = data.filter(entry => typeof entry?.id === 'string' && entry.id && entry.lifecycle !== 'retired').map(modelDetails);
      if (this.provider.id === 'openai') {
        models = models.filter(entry => !/^(?:text-embedding|whisper|tts|dall-e|gpt-image|omni-moderation)|(?:audio|realtime|transcribe)/.test(entry.model));
      }
    } else if (manualModel && this.provider.editableURL && [403, 404, 405, 501].includes(response.status)) {
      await response.body?.cancel();
    } else {
      throw apiError(response.status, await this.json(response, signal));
    }
    if (this.provider.id === 'lmstudio') {
      const { models: installed } = await this.nativeMetadata(connection, '/api/v1/models') || {};
      if (Array.isArray(installed)) {
        const catalog = new Map(installed.filter(entry => typeof entry?.key === 'string').flatMap(entry => [
          [entry.key, { entry }],
          ...(Array.isArray(entry.loaded_instances) ? entry.loaded_instances : []).map(instance => [instance?.id, { entry, window: instance?.config?.context_length }]),
        ]));
        models = models.flatMap(model => {
          const record = catalog.get(model.model);
          if (!record) return [model];
          const { entry, window } = record;
          if (entry.type && entry.type !== 'llm') return [];
          const vision = entry.capabilities?.vision;
          return [{ ...model, displayName: entry.display_name || model.displayName, window: window || model.window,
            inputModalities: typeof vision === 'boolean' ? vision ? ['text', 'image'] : ['text'] : model.inputModalities }];
        });
      }
    }
    if (manualModel && !models.some(entry => entry.model === manualModel)) {
      models.unshift({ model: manualModel, displayName: manualModel });
    }
    if (!models.length) throw new Error('No models are available. Load a model on the server or enter a model ID.');
    this.connection = connection;
    this.models = models;
    return { models, auth: apiKey ? 'apiKey' : 'local' };
  }

  async request(connection, route, { signal, body } = {}) {
    try {
      return await this.fetcher(`${connection.baseURL}${route}`, {
        headers: connection.headers, redirect: 'error', signal,
        ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new Error('Could not reach the API server. Check the address and whether the server is running.');
    }
  }

  async json(response, signal) {
    try { return await response.json(); }
    catch (error) {
      if (signal?.aborted) throw error;
      if (!response.ok) return null;
      throw new Error('The server returned an invalid API response. Check the API address.');
    }
  }

  async nativeMetadata(connection, route, body, requestSignal) {
    const native = nativeConnection(connection);
    if (!native) return null;
    const timeout = AbortSignal.timeout(2000);
    const signal = requestSignal ? AbortSignal.any([requestSignal, timeout]) : timeout;
    try {
      const response = await this.request(native, route, { body, signal });
      if (response.ok) return await this.json(response, signal);
      await response.body?.cancel();
    } catch { requestSignal?.throwIfAborted(); }
    return null;
  }

  contextBudget({ model }) { return { window: this.models?.find(entry => entry.model === model)?.window }; }

  async generate({ text, instructions, baseInstructions, images, history = [], model, maxTokens }, signal, onDelta) {
    const connection = this.connection;
    if (!connection) throw new Error('Connect to the API server first.');
    if (!model) throw new Error('Choose a model before sending.');
    const selected = this.models?.find(entry => entry.model === model);
    let inputModalities = selected?.inputModalities;
    if (this.provider.id === 'ollama' && !inputModalities && (images?.length || history.some(message => message.images?.length))) {
      const details = await this.nativeMetadata(connection, '/api/show', { model }, signal);
      if (Array.isArray(details?.capabilities)) inputModalities = details.capabilities.includes('vision') ? ['text', 'image'] : ['text'];
    }
    const textOnly = inputModalities && !inputModalities.includes('image');
    if (textOnly && images?.length) throw new Error('Choose a model that accepts images or send the question without the image.');
    const messages = [];
    const system = [baseInstructions, instructions].filter(Boolean).join('\n\n');
    if (!this.anthropic && system) messages.push({ role: 'system', content: system });
    for (const message of [...history, { role: 'user', text, images }]) {
      if (!message.text && (textOnly || !message.images?.length)) continue;
      const content = await messageContent(textOnly ? { text: message.text } : message, this.anthropic);
      messages.push({ role: message.role, content });
    }
    const body = { model, messages, stream: Boolean(onDelta) };
    if (this.anthropic) {
      if (system) body.system = system;
      body.max_tokens = maxTokens || 4096;
    } else if (maxTokens) {
      body[this.provider.id === 'openai' ? 'max_completion_tokens' : 'max_tokens'] = maxTokens;
    }
    const response = await this.request(connection, this.anthropic ? '/messages' : '/chat/completions', { body, signal });
    if (!response.ok) throw apiError(response.status, await this.json(response, signal));
    if (!onDelta || !response.headers.get('content-type')?.includes('text/event-stream')) {
      const result = await this.json(response, signal);
      if (result?.error) throw apiError(undefined, result);
      const output = this.anthropic ? result?.content?.filter(part => part.type === 'text').map(part => part.text).join('')
        : result?.choices?.[0]?.message?.content;
      if (typeof output !== 'string' || !output.trim()) throw new Error('The model returned no text.');
      onDelta?.(output);
      return output;
    }
    let receivedText = false;
    let finished = false;
    for await (const data of streamEvents(response.body)) {
      if (data === '[DONE]') { finished = true; break; }
      let event;
      try { event = JSON.parse(data); }
      catch { throw new Error('The server returned an invalid API response. Check the API address.'); }
      if (event.error || event.type === 'error') throw apiError(undefined, event);
      const choice = event.choices?.[0];
      const delta = this.anthropic ? event.delta?.text || event.content_block?.text : choice?.delta?.content;
      if (typeof delta === 'string' && delta) { receivedText = true; onDelta(delta); }
      if (event.type === 'message_stop' || choice?.finish_reason) finished = true;
    }
    if (!finished) throw new Error('The connection ended before the answer finished. Try again.');
    if (!receivedText) throw new Error('The model returned no text.');
  }

  async generateText(request) {
    const timeout = AbortSignal.timeout(GENERATION_TIMEOUT);
    const signal = request.signal ? AbortSignal.any([request.signal, timeout]) : timeout;
    const maxTokens = request.maxOutput ? Math.min(4096, request.maxOutput) : undefined;
    return (await this.generate({ ...request, maxTokens }, signal)).slice(0, request.maxOutput);
  }

  refineKnowledgeQuery(request) { return this.generateText({ ...request, maxOutput: 2001 }); }

  async ask(request) {
    if (this.turn) throw new Error('Stop the current answer before sending.');
    const turn = new AbortController();
    this.turn = turn;
    const timeout = AbortSignal.timeout(GENERATION_TIMEOUT);
    const signal = AbortSignal.any([turn.signal, timeout]);
    let interrupted = false;
    try {
      await this.generate(request, signal, delta => this.emit('delta', delta));
    } catch (error) {
      if (!turn.signal.aborted) {
        if (timeout.aborted) throw new Error('The model took too long to answer. Try again.');
        if (error instanceof TypeError) throw new Error('The connection ended before the answer finished. Try again.');
        throw error;
      }
      interrupted = true;
    } finally { this.turn = null; }
    this.emit('completed', { status: interrupted ? 'interrupted' : 'completed' });
    return { interrupted };
  }

  async interrupt() { this.turn?.abort(); }

  disconnect() {
    this.turn?.abort();
    this.connection = null;
  }
}

module.exports = { DirectClient, parseBaseURL, normalizeBaseURL };
