window.createArtemioWave = function createAssistantWave({ $ }) {
  const canvas = $('assistant-wave');
  const welcome = $('welcome-art');
  const composer = $('ask-form');
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce), (forced-colors: active)');
  const dark = window.matchMedia?.('(prefers-color-scheme: dark)');
  let phase, sessionId, finishTimer, resting, large, listening;
  let frame, lastDraw, paint;
  let clock = 0, flow = 0, peak = 0, volume = 0;

  function replyPhase({ busy, requesting, voiceActive, session, live }) {
    if (live) return live.phase === 'starting' ? 'thinking' : undefined;
    const streaming = item => item.role === 'assistant' && item.state === 'working' && /\S/.test(item.text || '');
    if (voiceActive || (busy && (session.messages.some(streaming) || session.transcriptReplies?.some(streaming)))) {
      return 'answering';
    }
    if (busy || requesting) return 'thinking';
  }

  function render(snapshot) {
    if (!snapshot.session) return;
    const { session } = snapshot;
    const changed = sessionId !== session.id;
    const active = snapshot.listening || snapshot.live?.phase === 'connected';
    const startedListening = active && !listening;
    sessionId = session.id;
    listening = active;
    if (changed || !listening) peak = volume = 0;

    large = !snapshot.compact && !$('chat').hidden && !session.messages.length;
    const host = large ? welcome : composer;
    if (canvas.parentElement !== host) {
      host.append(canvas);
      lastDraw = undefined;
    }
    resting = listening ? 'listening' : large ? 'idle' : 'off';
    const reply = replyPhase(snapshot);
    const ended = phase === 'thinking' || phase === 'answering' || (phase === 'listening' && !listening);
    if (changed || reply || startedListening || still?.matches || document.hidden) {
      clearTimeout(finishTimer);
      finishTimer = undefined;
    } else if (ended && !finishTimer) {
      // Keep the last frame moving through the fade, then resume any live recording.
      finishTimer = setTimeout(() => {
        finishTimer = undefined;
        setPhase(resting);
      }, 720);
    }
    setPhase(reply || (finishTimer ? 'finished' : resting));
  }

  function setPhase(next) {
    if (canvas.dataset.phase !== next) {
      if (next === 'answering') flow = 0;
      if (next !== 'finished') phase = next;
      canvas.dataset.phase = next;
      canvas.hidden = next === 'off';
    }
    schedule();
  }

  function onLevel({ value }) {
    if (!listening || !Number.isFinite(value) || document.hidden || still?.matches) return;
    // Keep both sources' peaks between frames. A silent channel must not mask speech.
    peak = Math.max(peak, Math.sqrt(Math.min(1, Math.max(0, value - 0.02) * 2.4)));
  }

  function schedule() {
    if (document.hidden || canvas.hidden || still?.matches) {
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      frame = lastDraw = undefined;
      peak = volume = 0;
      return;
    }
    if (frame === undefined) frame = window.requestAnimationFrame?.(tick);
  }

  function tick(now) {
    frame = undefined;
    const interval = phase === 'idle' ? 1000 / 20 : 1000 / 30;
    if (lastDraw === undefined || now - lastDraw >= interval - 1) {
      const dt = lastDraw === undefined ? 0 : Math.min(0.1, (now - lastDraw) / 1000);
      lastDraw = now;
      volume += (peak - volume) * (1 - Math.exp(-dt * (peak > volume ? 18 : 6)));
      peak *= Math.exp(-dt * 5);
      const speed = phase === 'thinking' ? 2.5 : phase === 'listening' ? 0.55 + volume * 2 : 0.8;
      clock += dt * speed;
      if (phase === 'answering') flow += dt * 0.62;
      if (!paint) paint = createPainter(canvas) || fallback;
      paint(large, clock, flow, volume, phase, dark?.matches);
    }
    schedule();
  }

  function fallback() {
    const strength = phase === 'listening' ? 0.5 + volume : 0.9 + 0.14 * Math.sin(clock * 2);
    const x = phase === 'answering' ? (flow % 1 - 0.5) * 80 : 0;
    canvas.style.transform = 'translateX(' + x + '%) scale(' + (phase === 'answering' ? .4 : 1) + ', ' + strength + ')';
  }

  function resetPainter() {
    paint = undefined;
    canvas.classList.remove('painted');
    canvas.style.removeProperty('transform');
    schedule();
  }

  canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    paint = fallback;
    canvas.classList.remove('painted');
  });
  canvas.addEventListener('webglcontextrestored', resetPainter);
  document.addEventListener('visibilitychange', schedule);
  still?.addEventListener('change', schedule);
  return { render, onLevel };

  function createPainter(surface) {
    const gl = surface.getContext('webgl', {
      alpha: true, premultipliedAlpha: false, antialias: false,
      depth: false, stencil: false, powerPreference: 'low-power',
    });
    if (!gl) return;
    const vertex = `
      attribute vec2 position;
      void main() { gl_Position = vec4(position, 0., 1.); }
    `;
    // Adapted from the standalone Wave Motion field. The short ribbon uses
    // analytic crests so that its silhouette stays sharp at small sizes.
    const fragment = `
      precision highp float;
      uniform vec2 size;
      uniform float time, travel, amplitude;
      uniform bool large, listening, thinking, answering, dark;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }
      float noise(vec2 p) {
        vec2 cell = floor(p);
        vec2 f = fract(p);
        vec2 s = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(cell), hash(cell + vec2(1., 0.)), s.x),
                   mix(hash(cell + vec2(0., 1.)), hash(cell + 1.), s.x), s.y);
      }
      float field(vec2 p) {
        return noise(p) * .62 + noise(p * 2.07 + 7.3) * .26 + noise(p * 4.13 + 19.1) * .12;
      }
      float folds(vec2 uv, float t, float energy) {
        vec2 p = (uv - .5) * vec2(1.5, 1.55 - energy * .56);
        p += (vec2(field(p * 1.3 + vec2(t * .2, -t * .3)),
                   field(p * 1.4 + vec2(8. - t * .25, t * .2))) - .5) * .7;
        float density = 0.;
        for (int i = 0; i < 3; i++) {
          float layer = float(i);
          float angle = t * (.12 + layer * .04) + layer * 2.1;
          vec2 offset = vec2(cos(angle), sin(angle * .83)) * .32;
          vec2 q = p * (1.05 + layer * .24) + offset;
          float radius = .26 + field(q * 1.6 + vec2(layer * 8.7, t * .22)) * .64;
          float edge = length(q * vec2(.85, 1.1)) - radius;
          float halo = exp(-abs(edge) * 8.);
          float ridge = exp(-abs(edge) * 54.);
          density = mix(density, .44 + .42 * halo, (1. - smoothstep(-.22, .25, edge)) * .65);
          density += (dark ? .48 : -.43) * ridge;
        }
        float mask = 1. - smoothstep(.12, .5, length(uv - .5));
        return max(.0, density) * mask * (.77 + .4 * energy);
      }
      float ribbon(vec2 uv, float t, float energy) {
        float envelope = pow(max(0., sin(uv.x * 3.14159)), 1.6);
        float x = uv.x * 16. - t * 1.8;
        float y = uv.y - .46;
        float a = (.025 + energy * .39) * envelope;
        float d1 = abs(y - a * sin(x) * cos(uv.x * 6. + t));
        float d2 = abs(y - a * .72 * sin(x * 1.45 + 1.3));
        float lines = exp(-d1 * 15.) + .65 * exp(-d2 * 20.);
        float glow = exp(-abs(y) * 5.);
        return envelope * (lines + .45 * glow) * (.44 + .62 * energy);
      }
      void main() {
        vec2 uv = gl_FragCoord.xy / size;
        float breathe = .5 - .5 * cos(time * 1.3);
        float beam = exp(-pow(abs(uv.x - (fract(travel) * 1.6 - .3)) * 6., 2.));
        float energy = thinking ? .45 + .41 * breathe : answering ? .35 + .62 * beam : .1 + .21 * breathe;
        if (listening) energy = .04 + .96 * amplitude;
        else energy = max(energy, amplitude);
        float mixAt = .5 + .43 * sin(uv.x * 4. - 2. + sin(time) * .65);
        vec3 tint = mix(vec3(.32,.54,1.), vec3(.68,.39,.99), mixAt);
        if (dark) tint = mix(tint, vec3(.78,.76,1.), .27);
        if (answering) tint = mix(tint, vec3(.18,.84,1.), beam);
        float alpha = large ? folds(uv, (23. + time) * .29, energy) : ribbon(uv, answering ? travel * 14. : time, energy);
        gl_FragColor = vec4(tint, clamp(alpha, 0., 1.));
      }
    `;
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      return;
    }
    gl.useProgram(program);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, 'position');
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    const uniforms = Object.fromEntries(['size', 'time', 'travel', 'amplitude', 'large', 'listening', 'thinking', 'answering', 'dark']
      .map(name => [name, gl.getUniformLocation(program, name)]));
    surface.classList.add('painted');
    let previousSize;
    return (hero, time, travel, amplitude, mode, isDark) => {
      if (previousSize !== hero) {
        previousSize = hero;
        surface.width = hero ? 848 : 1104;
        surface.height = hero ? 222 : 28;
        gl.viewport(0, 0, surface.width, surface.height);
        gl.uniform2f(uniforms.size, surface.width, surface.height);
      }
      gl.uniform1f(uniforms.time, time);
      gl.uniform1f(uniforms.travel, travel);
      gl.uniform1f(uniforms.amplitude, amplitude);
      gl.uniform1i(uniforms.large, hero);
      gl.uniform1i(uniforms.listening, mode === 'listening');
      gl.uniform1i(uniforms.thinking, mode === 'thinking');
      gl.uniform1i(uniforms.answering, mode === 'answering');
      gl.uniform1i(uniforms.dark, isDark);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
  }
};
