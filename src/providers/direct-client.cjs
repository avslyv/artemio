const { EventEmitter } = require('node:events');
const { isIPv4 } = require('node:net');
const { StringDecoder } = require('node:string_decoder');
const { imageMimeType, imageBytes } = require('./image-attachment.cjs');
const { anthropicUsage, tokenCounts } = require('./token-usage.cjs');
const { UiError } = require('../shared/errors.cjs');
const { GEMINI_ROTATION_CHAIN, GeminiRateTracker, pickGeminiModel, estimateTokens } = require('./gemini-rotation.cjs');

const CONNECT_TIMEOUT = 12000;
const GENERATION_TIMEOUT = 15 * 60 * 1000;
const REQUEST_STREAM_USAGE = new Set(['openai', 'gemini', 'lmstudio', 'ollama']);

function answerUsage(provider, usage) {
  if (!usage) return;
  if (provider.protocol === 'anthropic') return anthropicUsage(usage);
  const details = usage.prompt_tokens_details;
  const counts = tokenCounts(usage.prompt_tokens, usage.completion_tokens, details?.cached_tokens, details?.cache_write_tokens)
    ?? (Number.isSafeInteger(usage.total_tokens) && usage.total_tokens > 0 ? { totalTokens: usage.total_tokens } : undefined);
  if (provider.id === 'openrouter' && Number.isFinite(usage.cost) && usage.cost >= 0) {
    return { ...counts, costUsd: usage.cost };
  }
  return counts;
}

function anthropicStreamUsage(event, previous) {
  // The initial output count is provisional. Later counters are cumulative and may omit unchanged inputs.
  if (event.type === 'message_start') return { ...event.message?.usage, output_tokens: undefined };
  if (event.type !== 'message_delta' || !event.usage) return previous;
  const usage = previous || {};
  for (const key of ['input_tokens', 'output_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens']) {
    if (event.usage[key] != null) usage[key] = event.usage[key];
  }
  return usage;
}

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
    throw new Error('Use HTTPS or choose Connect in settings to confirm local HTTP.');
  }
  return baseURL;
}

function apiError(status, body) {
  if (!status && Number.isInteger(body?.error?.code)) status = body.error.code;
  if (!status && /^\d+$/.test(String(body?.error?.code ?? ''))) status = Number(body.error.code);
  const message = String(body?.error?.message || '');
  // Geo-blocks (e.g. Gemini's FAILED_PRECONDITION) must be recognised before
  // the auth branch: a 403 geo-block is not a bad key.
  if (/location is not supported|user location is not supported/i.test(message)) {
    return new UiError('The API is not available from this network location. Connect a VPN in a supported country and reconnect.');
  }
  if (status === 401 || status === 403 || body?.error?.code === 'invalid_api_key'
    || /authentication_error|permission_error|invalid.*(api )?key|unauthori[sz]ed/i.test(body?.error?.type || '') || /invalid.*(api )?key|unauthori[sz]ed/i.test(message)) {
    return new UiError('The server rejected the API key. Check the key and its permissions.');
  }
  if (status === 429 || body?.error?.type === 'rate_limit_error') {
    const error = new UiError('The API limit was reached. Check your quota or try again later.');
    error.status = 429;
    return error;
  }
  if (/context[_ ](?:window|length)|prompt is too long|maximum context/i.test(message)) {
    return new UiError('Context window exceeded.');
  }
  if (/image|vision|multimodal/i.test(message) && (!status || status < 500)) {
    return new UiError('The server rejected an image. Choose a model that accepts images or remove the image and try again.');
  }
  if (status === 404 || body?.error?.code === 'model_not_found') {
    return new UiError('The model or API route was not found. Check the address and model ID.');
  }
  // Keep the server's own wording instead of hiding it behind a generic
  // fallback: the HTTP status and the verbatim server message are what a
  // user (or a bug report) needs to tell a bad key, a blocked region and
  // a broken endpoint apart.
  if (status) {
    // Keep the verbatim server text off the persisted answer error: it can
    // echo request fragments. Callers that show a transient banner (the
    // connection flow) read error.serverMessage; history keeps the
    // generic, translatable notice.
    const error = new UiError('The API could not complete the request. Check the connection and try again.');
    error.status = status;
    error.serverMessage = message.trim().slice(0, 200) || undefined;
    return error;
  }
  return new UiError('The API could not complete the request. Check the connection and try again.');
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
    const bytes = await imageBytes(file).catch(() => { throw new Error('Could not read an attached image.'); });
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
    if (provider.id === 'gemini') this.geminiRotation = new GeminiRateTracker();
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
    // Local HTTP servers (LM Studio, Ollama, custom) must not go through a
    // system proxy: it would see the Bearer key in cleartext. The net.fetch
    // wiring in providers/index.cjs is only for remote (HTTPS) endpoints.
    const localHTTP = this.fetcher?.__electronNet && connection.baseURL.startsWith('http://') && parseBaseURL(connection.baseURL).localHTTP;
    const fetcher = localHTTP ? fetch : this.fetcher;
    try {
      return await fetcher(`${connection.baseURL}${route}`, {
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

  // Gemini only: try the requested model first, then fall through the
  // rotation chain while a model is rate-limited or over its local
  // RPM/TPM/RPD budget. Retries happen only before the first delta, so a
  // partially streamed answer is never restarted on another model.
  async generate(request, signal, onDelta, onUsage) {
    if (this.provider.id !== 'gemini' || !this.geminiRotation || !this.connection || !request.model) {
      return this.generateOnce(request, signal, onDelta, onUsage);
    }
    const estimated = estimateTokens(request.text)
      + (request.history || []).reduce((sum, message) => sum + estimateTokens(message.text), 0)
      + estimateTokens(request.instructions) + estimateTokens(request.baseInstructions);
    const attempted = new Set();
    for (let attempt = 0; attempt < GEMINI_ROTATION_CHAIN.length; attempt++) {
      const model = pickGeminiModel({
        chain: GEMINI_ROTATION_CHAIN, tracker: this.geminiRotation,
        preferred: request.model, available: this.models, estimatedTokens: estimated,
      });
      if (!model || attempted.has(model)) break;
      attempted.add(model);
      if (model !== request.model) {
        this.emit('diagnostic', `Gemini ${request.model} is rate-limited; using ${model}.`);
      }
      let emitted = false;
      try {
        return await this.generateOnce({ ...request, model }, signal,
          onDelta && (delta => { emitted = true; onDelta(delta); }),
          value => {
            this.geminiRotation.record(model, (value?.prompt_tokens || 0) + (value?.completion_tokens || 0) || estimated);
            onUsage?.(value);
          });
      } catch (error) {
        if (emitted || error.status !== 429) throw error;
        this.geminiRotation.markRateLimited(model);
      }
    }
    throw new UiError('The API limit was reached. Check your quota or try again later.');
  }

  async generateOnce({ text, instructions, baseInstructions, images, history = [], model, maxTokens, speculative }, signal, onDelta, onUsage) {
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
    // OpenRouter includes usage by default. Custom endpoints may reject stream_options.
    if (onUsage && body.stream && REQUEST_STREAM_USAGE.has(this.provider.id)) body.stream_options = { include_usage: true };
    if (speculative && this.provider.id === 'ollama') body.reasoning_effort = 'none';
    if (this.anthropic) {
      if (system) body.system = system;
      body.max_tokens = maxTokens || 4096;
    } else if (maxTokens) {
      body[this.provider.id === 'openai' ? 'max_completion_tokens' : 'max_tokens'] = maxTokens;
    }
    const response = await this.request(connection, this.anthropic ? '/messages' : '/chat/completions', { body, signal });
    if (!response.ok) throw apiError(response.status, await this.json(response, signal));
    // Aborting fetch cannot discard data that is already buffered.
    if (!onDelta || !response.headers.get('content-type')?.includes('text/event-stream')) {
      const result = await this.json(response, signal);
      signal.throwIfAborted();
      if (result?.error) throw apiError(undefined, result);
      const output = this.anthropic ? result?.content?.filter(part => part.type === 'text').map(part => part.text).join('')
        : result?.choices?.[0]?.message?.content;
      if (typeof output !== 'string' || !output.trim()) throw new Error('The model returned no text.');
      onDelta?.(output);
      onUsage?.(result.usage);
      return output;
    }
    let receivedText = false;
    let finished = false;
    let usage;
    for await (const data of streamEvents(response.body)) {
      signal.throwIfAborted();
      if (data === '[DONE]') { finished = true; break; }
      let event;
      try { event = JSON.parse(data); }
      catch { throw new Error('The server returned an invalid API response. Check the API address.'); }
      if (event.error || event.type === 'error') throw apiError(undefined, event);
      if (onUsage) usage = this.anthropic ? anthropicStreamUsage(event, usage) : event.usage ?? usage;
      const choice = event.choices?.[0];
      const delta = this.anthropic ? event.delta?.text || event.content_block?.text : choice?.delta?.content;
      if (typeof delta === 'string' && delta) { receivedText = true; onDelta(delta); }
      if (event.type === 'message_stop' || choice?.finish_reason) finished = true;
    }
    if (!finished) throw new Error('The connection ended before the answer finished. Try again.');
    if (!receivedText) throw new Error('The model returned no text.');
    onUsage?.(usage);
  }

  async generateText(request) {
    const timeout = AbortSignal.timeout(GENERATION_TIMEOUT);
    const signal = request.signal ? AbortSignal.any([request.signal, timeout]) : timeout;
    const maxTokens = request.maxOutput ? Math.min(4096, request.maxOutput) : undefined;
    let output = '';
    const onDelta = request.onDelta && (delta => {
      output = (output + delta).slice(0, request.maxOutput);
      request.onDelta(delta);
    });
    const result = await this.generate({ ...request, maxTokens }, signal, onDelta);
    signal.throwIfAborted();
    return (result ?? output).slice(0, request.maxOutput);
  }

  refineKnowledgeQuery(request) { return this.generateText({ ...request, maxOutput: 2001 }); }

  async ask(request) {
    if (this.turn) throw new Error('Stop the current answer before sending.');
    const turn = new AbortController();
    this.turn = turn;
    const timeout = AbortSignal.timeout(GENERATION_TIMEOUT);
    const signal = AbortSignal.any([turn.signal, timeout]);
    let usage;
    try {
      await this.generate(request, signal, delta => this.emit('delta', delta), value => {
        usage = answerUsage(this.provider, value);
      });
    } catch (error) {
      if (!turn.signal.aborted) {
        if (timeout.aborted) throw new Error('The model took too long to answer. Try again.');
        if (error instanceof TypeError) throw new Error('The connection ended before the answer finished. Try again.');
        throw error;
      }
    } finally { this.turn = null; }
    // The listener may have stopped the turn on the last delta, after the response body closed.
    const interrupted = turn.signal.aborted;
    this.emit('completed', { status: interrupted ? 'interrupted' : 'completed', ...(!interrupted && usage && { usage }) });
    return { interrupted };
  }

  async interrupt() { this.turn?.abort(); }

  disconnect() {
    this.turn?.abort();
    this.connection = null;
  }
}

module.exports = { DirectClient, parseBaseURL, normalizeBaseURL, apiError };
