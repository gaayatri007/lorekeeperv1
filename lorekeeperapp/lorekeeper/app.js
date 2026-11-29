(() => {
  'use strict';

  const STORAGE = 'lorekeeper-v1';
  const THEME_STORAGE = 'lorekeeper-theme';
  const STARTER = {
    worlds: [{
      id: 'noir-rain-arc', name: 'Noir Rain Arc', characters: [
        { name: 'Lauren', traits: ['pensive golden eyes', 'detective'] },
        { name: 'Kieran', traits: ['double agent', 'shadow'] }
      ]
    }],
    scenes: []
  };
  const COMMON_STARTERS = new Set(['Okay', 'Yaar', 'So', 'The', 'And', 'But', 'Then', 'When', 'I', 'We', 'He', 'She', 'It', 'There', 'This', 'That', 'Well', 'Now', 'Yes', 'No']);
  const $ = (selector) => document.querySelector(selector);
  const ui = {
    theme: $('#theme-toggle'), sync: $('#sync-button'), protocolBanner: $('#protocol-banner'),
    interim: $('#interim-transcript'), title: $('#scene-title'),
    transcript: $('#transcript'), status: $('#record-status'), mood: $('#mood-badge'), record: $('#record-button'),
    done: $('#done-button'), hint: $('#recorder-hint'), wave: $('#waveform'), simulate: $('#simulate-button'),
    autoMood: $('#auto-mood'), ambience: $('#ambience-select'), enhance: $('#enhance-toggle'),
    play: $('#play-button'), export: $('#export-button'), share: $('#share-button'),
    command: $('#command-toggle'), drawer: $('#lore-drawer'), scrim: $('#drawer-scrim'),
    loreOpen: $('#lore-open'), loreClose: $('#lore-close'), world: $('#world-select'),
    addWorld: $('#add-world'), form: $('#character-form'), name: $('#character-name'),
    traits: $('#character-traits'), loreList: $('#lore-list'), scraps: $('#suggestions'),
    toast: $('#toast'), date: $('#date-label')
  };

  let data;
  try {
    data = JSON.parse(localStorage.getItem(STORAGE) || 'null') || structuredClone(STARTER);
  } catch (error) {
    console.warn('Lore Keeper could not read saved data; starting with a fresh book.', error);
    data = structuredClone(STARTER);
  }
  function setCommandEnabled(enabled, userInitiated = false) {
    commandEnabled = enabled;
    ui.command.classList.toggle('on', commandEnabled);
    ui.command.setAttribute('aria-pressed', String(commandEnabled));
    ui.command.innerHTML = `<span class="command-dot"></span> Voice commands ${commandEnabled ? 'on' : 'off'}`;
    if (commandEnabled && !isRecording) {
      if (['not-allowed', 'network'].includes(lastError) && !userInitiated) {
        ui.hint.textContent = `Speech recognition error: ${lastError}`;
      } else startRecognition();
    }
    else if (!commandEnabled && !isRecording && recognitionActive) {
      try { recognition.stop(); }
      catch (error) { console.warn('Speech recognition could not stop cleanly.', error); }
    }
  }
  data.worlds ||= structuredClone(STARTER.worlds);
  data.scenes ||= [];
  let activeWorldId = data.worlds[0]?.id;
  let mediaRecorder = null;
  let persistentStream = null;
  let persistentStreamRequest = null;
  let persistentStreamError = null;
  const audioSegments = [];
  let recognition = null;
  let recognitionActive = false;
  let recognitionStarting = false;
  let recognitionRestartTimer = null;
  let lastError = null;
  let commandEnabled = false;
  let isRecording = false;
  let recordingAttempt = 0;
  let recorderStartAttempt = 0;
  let lastSpeechAt = 0;
  let silenceTimer = null;
  let cursorTimer = null;
  let toastTimer = null;
  let audioContext = null;
  let analyserNode = null;
  let analyserSource = null;
  let analyserData = null;
  let waveformFrame = 0;
  let playbackSources = [];
  let ambienceNodes = [];
  let currentMood = 'waiting for a story';

  function saveData() {
    try { localStorage.setItem(STORAGE, JSON.stringify(data)); }
    catch (error) { notify('Could not save: browser storage is full or unavailable.'); console.error(error); }
  }
  function notify(message) {
    ui.toast.textContent = message;
    ui.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => ui.toast.classList.remove('show'), 2600);
  }
  function currentWorld() { return data.worlds.find((world) => world.id === activeWorldId) || data.worlds[0]; }
  function allCharacters() { return data.worlds.flatMap((world) => world.characters.map((character) => ({ ...character, worldId: world.id }))); }
  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  }
  function text() { return ui.transcript.innerText.trim(); }
  function updateScene() {
    const transcript = text();
    const title = ui.title.value.trim();
    const existing = data.scenes.find((scene) => scene.id === data.activeSceneId);
    let scene;
    if (transcript || title) {
      if (existing) { existing.title = title; existing.transcript = transcript; scene = existing; }
      else {
        scene = { id: crypto.randomUUID?.() || String(Date.now()), title, transcript };
        data.scenes.unshift(scene); data.activeSceneId = scene.id;
      }
      scene.characterLinks = allCharacters().flatMap((character) => {
        const matchedTraits = character.traits.filter((trait) => trait.length > 2 && transcript.toLowerCase().includes(trait.toLowerCase()));
        return matchedTraits.length ? [{ name: character.name, worldId: character.worldId, traits: matchedTraits }] : [];
      });
    }
    saveData();
  }
  function renderLore() {
    ui.world.innerHTML = data.worlds.map((world) => `<option value="${escapeHtml(world.id)}">${escapeHtml(world.name)}</option>`).join('');
    if (activeWorldId && data.worlds.some((world) => world.id === activeWorldId)) ui.world.value = activeWorldId;
    const world = currentWorld();
    if (!world) { ui.loreList.innerHTML = '<p class="traits">Create a world to begin your Lore Book.</p>'; return; }
    ui.loreList.innerHTML = world.characters.map((character, index) => `
      <article class="lore-card" data-index="${index}">
        <div class="lore-card-head"><h3>${escapeHtml(character.name)}</h3>
          <div class="lore-actions"><button data-action="edit" aria-label="Edit ${escapeHtml(character.name)}">Edit</button><button data-action="delete" aria-label="Delete ${escapeHtml(character.name)}">Delete</button></div>
        </div><p class="traits">${character.traits.map(escapeHtml).join(' · ') || 'No traits yet'}</p>
      </article>`).join('') || '<p class="traits">No characters yet. Add one above, or tell a story.</p>';
  }
  function openDrawer(open) {
    ui.drawer.classList.toggle('open', open);
    ui.drawer.setAttribute('aria-hidden', String(!open));
    ui.drawer.inert = !open;
    ui.scrim.classList.toggle('show', open);
    if (open) renderLore();
  }
  function addCharacter(name, traits = [], world = currentWorld()) {
    if (!world || !name.trim()) return;
    let character = world.characters.find((item) => item.name.toLowerCase() === name.trim().toLowerCase());
    if (!character) {
      character = { name: name.trim(), traits: [] };
      world.characters.push(character);
    }
    traits.filter(Boolean).forEach((trait) => {
      const clean = trait.trim().replace(/[.,!?]+$/, '');
      if (clean && !character.traits.some((item) => item.toLowerCase() === clean.toLowerCase())) character.traits.push(clean);
    });
    saveData();
  }
  function titleCase(value) { return value.trim().replace(/\s+/g, ' ').replace(/\b\p{L}/gu, (char) => char.toUpperCase()); }

  function extractLore(content) {
    if (!content.trim()) return;
    const world = currentWorld();
    if (!world) return;
    const knownNames = allCharacters().map((character) => character.name);
    const detectedNames = new Set();
    const namePattern = /\b[A-Z][a-z]+(?:[-'][A-Z]?[a-z]+)*(?:\s+[A-Z][a-z]+)*/g;
    for (const match of content.matchAll(namePattern)) {
      const candidate = match[0].trim();
      if (!COMMON_STARTERS.has(candidate.split(/\s+/)[0]) && !knownNames.some((name) => name.toLowerCase() === candidate.toLowerCase())) detectedNames.add(candidate);
    }
    const traitPatterns = [
      /\bwith\s+(?:a|an|the)?\s*([^,.!?;\n]{2,55})/gi,
      /\b(?:the|a|an)\s+([a-z][a-z -]{2,36})/gi,
      /\bwearing\s+(?:a|an|the)?\s*([^,.!?;\n]{2,45})/gi
    ];
    const traits = new Map();
    for (const pattern of traitPatterns) {
      for (const match of content.matchAll(pattern)) {
        const trait = match[1].trim().split(/\b(?:and|but|while|who|with|as|for|to|is|was|were|has|had)\b/i)[0].trim().replace(/^(?:my|his|her|their|our|its)\s+/i, '').replace(/\s+/g, ' ');
        if (trait.length >= 3 && trait.length < 48 && !/^(?:moment|story|time|way|place|thing|one|other|same)$/i.test(trait) && ![...traits.keys()].some((saved) => saved.toLowerCase() === trait.toLowerCase())) {
          traits.set(trait, match.index + match[0].indexOf(match[1]));
        }
      }
    }
    const mentionedNames = new Set([...knownNames.filter((name) => new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(content)), ...detectedNames]);
    detectedNames.forEach((name) => addCharacter(name, [], world));
    const nameLocations = [...mentionedNames].flatMap((name) => {
      const index = content.toLowerCase().indexOf(name.toLowerCase());
      return index < 0 ? [] : [{ name, index }];
    });
    for (const [trait, traitIndex] of traits) {
      const nearest = nameLocations.reduce((best, item) =>
        !best || Math.abs(item.index - traitIndex) < Math.abs(best.index - traitIndex) ? item : best, null);
      if (!nearest || Math.abs(nearest.index - traitIndex) > 220) continue;
      const owners = allCharacters().filter((character) => character.name.toLowerCase() === nearest.name.toLowerCase());
      const alreadyAssigned = allCharacters().some((character) => character.traits.some((saved) => saved.toLowerCase() === trait.toLowerCase()));
      if (!alreadyAssigned) owners.forEach((character) => {
        const ownerWorld = data.worlds.find((item) => item.id === character.worldId);
        const owner = ownerWorld?.characters.find((item) => item.name.toLowerCase() === nearest.name.toLowerCase());
        if (owner) owner.traits.push(trait);
      });
    }
    const known = allCharacters();
    // Match any saved trait even when its character's name is omitted.
    known.forEach((character) => {
      character.traits.forEach((trait) => {
        if (trait.length > 2 && content.toLowerCase().includes(trait.toLowerCase())) {
          const ownerWorld = data.worlds.find((item) => item.id === character.worldId);
          const owner = ownerWorld?.characters.find((item) => item.name.toLowerCase() === character.name.toLowerCase());
          if (owner && !owner.traits.includes(trait)) owner.traits.push(trait);
        }
      });
    });
    detectNameSuggestions(content);
    saveData();
    if (ui.drawer.classList.contains('open')) renderLore();
  }
  function levenshtein(a, b) {
    const row = Array.from({ length: b.length + 1 }, (_, index) => index);
    for (let i = 1; i <= a.length; i++) {
      let previous = row[0]; row[0] = i;
      for (let j = 1; j <= b.length; j++) {
        const old = row[j];
        row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
        previous = old;
      }
    }
    return row[b.length];
  }
  function skeleton(word) { return word.toLowerCase().replace(/[^a-z]/g, '').replace(/[aeiou]/g, ''); }
  function detectNameSuggestions(content) {
    ui.scraps.replaceChildren();
    const known = allCharacters();
    const words = content.match(/\b[A-Za-z]{3,}\b/g) || [];
    const found = new Set();
    for (const word of words) {
      if (known.some((character) => character.name.toLowerCase() === word.toLowerCase())) continue;
      const candidate = known.find((character) => {
        const name = character.name.toLowerCase();
        return Math.abs(name.length - word.length) <= 2 && (levenshtein(name, word.toLowerCase()) <= 2 || (skeleton(name).length > 2 && skeleton(name) === skeleton(word)));
      });
      if (candidate && !found.has(candidate.name)) {
        found.add(candidate.name);
        const scrap = document.createElement('button');
        scrap.className = 'scrap';
        scrap.dataset.wrong = word;
        scrap.dataset.right = candidate.name;
        scrap.textContent = `Did you mean ${candidate.name}?`;
        scrap.title = 'Click to apply correction';
        scrap.addEventListener('click', () => applyCorrection(word, candidate.name));
        ui.scraps.append(scrap);
      }
    }
  }
  function applyCorrection(wrong, right) {
    const source = ui.transcript.innerText;
    ui.transcript.innerText = source.replace(new RegExp(`\\b${wrong.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi'), right);
    ui.scraps.replaceChildren();
    data.worlds.forEach((world) => {
      const old = world.characters.find((character) => character.name.toLowerCase() === wrong.toLowerCase());
      const existing = world.characters.find((character) => character.name.toLowerCase() === right.toLowerCase());
      if (old && existing && old !== existing) {
        old.traits.forEach((trait) => { if (!existing.traits.includes(trait)) existing.traits.push(trait); });
        world.characters.splice(world.characters.indexOf(old), 1);
      } else if (old) old.name = right;
      world.characters.forEach((character) => {
        const traitIndex = character.traits.findIndex((trait) => trait.toLowerCase() === wrong.toLowerCase());
        if (traitIndex >= 0) {
          if (character.traits.some((trait) => trait.toLowerCase() === right.toLowerCase())) character.traits.splice(traitIndex, 1);
          else character.traits[traitIndex] = right;
        }
      });
    });
    updateScene();
    if (ui.drawer.classList.contains('open')) renderLore();
    notify(`Updated ${wrong} to ${right}.`);
  }
  function rememberFromCommand(phrase) {
    const match = phrase.match(/^remember\s+(.+?)\s+has\s+(.+)$/i);
    if (!match) return false;
    const traits = match[2].split(/\s*,\s*|\s+and\s+/i).map((trait) => trait.replace(/^(?:a|an|the)\s+/i, ''));
    addCharacter(titleCase(match[1]), traits);
    renderLore();
    notify(`Remembered ${titleCase(match[1])}.`);
    return true;
  }

  function analyzeMood(content) {
    const lower = content.toLowerCase();
    const patterns = [
      { words: /\b(rain|pouring|glare|storm|noir|tense|thunder)\b/, mood: 'Tense / Noir', ambience: 'rain' },
      { words: /\b(night|stars|quiet|lonely|wind|moon|midnight)\b/, mood: 'Melancholic / Nocturnal', ambience: 'wind' },
      { words: /\b(warm|laugh|hearth|tavern|cozy|fireplace|home)\b/, mood: 'Cozy / Warm', ambience: 'fire' },
      { words: /\b(run|heartbeat|chase|urgent|panic|pursuit)\b/, mood: 'Suspenseful', ambience: 'drone' }
    ];
    const detected = patterns.find((item) => item.words.test(lower));
    currentMood = detected?.mood || (content.trim() ? 'Reflective / Unclassified' : 'waiting for a story');
    ui.mood.textContent = `✧ Mood: ${currentMood}`;
    if (detected && ui.autoMood.checked) ui.ambience.value = detected.ambience;
  }

  function getAudioContext() {
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return null;
    audioContext ||= new Context();
    if (audioContext.state === 'suspended') audioContext.resume();
    return audioContext;
  }
  function chime(double = false) {
    const context = getAudioContext();
    if (!context) return;
    [0, ...(double ? [0.2] : [])].forEach((delay) => {
      const osc = context.createOscillator(), gain = context.createGain();
      osc.type = 'sine'; osc.frequency.setValueAtTime(660, context.currentTime + delay);
      osc.frequency.exponentialRampToValueAtTime(880, context.currentTime + delay + .18);
      gain.gain.setValueAtTime(.0001, context.currentTime + delay);
      gain.gain.exponentialRampToValueAtTime(.08, context.currentTime + delay + .025);
      gain.gain.exponentialRampToValueAtTime(.0001, context.currentTime + delay + .32);
      osc.connect(gain).connect(context.destination); osc.start(context.currentTime + delay); osc.stop(context.currentTime + delay + .34);
    });
  }
  function rustle() {
    const context = getAudioContext();
    if (!context) return;
    const buffer = context.createBuffer(1, Math.floor(context.sampleRate * .22), context.sampleRate);
    const channel = buffer.getChannelData(0);
    for (let i = 0; i < channel.length; i++) channel[i] = (Math.random() * 2 - 1) * (1 - i / channel.length);
    const source = context.createBufferSource(), filter = context.createBiquadFilter(), gain = context.createGain();
    source.buffer = buffer; filter.type = 'highpass'; filter.frequency.value = 1400; gain.gain.value = .055;
    source.connect(filter).connect(gain).connect(context.destination); source.start();
  }
  function hasLiveMicTrack(stream) {
    return stream?.getAudioTracks().some((track) => track.readyState === 'live') || false;
  }
  function ensurePersistentStream() {
    if (hasLiveMicTrack(persistentStream)) return Promise.resolve(persistentStream);
    if (persistentStream) {
      persistentStream.getTracks().forEach((track) => track.stop());
      persistentStream = null;
    }
    if (persistentStreamRequest) return persistentStreamRequest;
    if (persistentStreamError) return Promise.reject(persistentStreamError);
    if (!navigator.mediaDevices?.getUserMedia) {
      persistentStreamError = new Error('Microphone capture is unavailable in this browser.');
      return Promise.reject(persistentStreamError);
    }
    persistentStreamRequest = navigator.mediaDevices.getUserMedia({ audio: true }).then(
      (stream) => { persistentStream = stream; persistentStreamRequest = null; return stream; },
      (error) => { persistentStreamRequest = null; persistentStreamError = error; throw error; }
    );
    return persistentStreamRequest;
  }
  function releasePersistentStream() {
    if (persistentStream) persistentStream.getTracks().forEach((track) => track.stop());
    persistentStream = null;
    persistentStreamRequest = null;
  }
  function initializeRecognition() {
    const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Speech) return null;
    const instance = new Speech();
    instance.lang = 'en-US';
    instance.continuous = true;
    instance.interimResults = true;
    instance.maxAlternatives = 3;
    instance.onstart = () => {
      recognitionActive = true;
      recognitionStarting = false;
      lastError = null;
      if (isRecording) {
        ui.hint.textContent = 'Listening—speak now...';
        startMediaRecorderForAttempt(recordingAttempt);
      } else if (commandEnabled) {
        ui.hint.textContent = 'Voice commands listening.';
      }
    };
    instance.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const phrase = result[0].transcript.trim();
        if (!phrase) continue;
        lastSpeechAt = Date.now();
        if (result.isFinal) {
          if (commandEnabled && !isRecording) handleCommand(phrase);
          else if (isRecording || !commandEnabled) appendTranscript(phrase);
        } else if (isRecording) {
          interim += `${interim ? ' ' : ''}${phrase}`;
        }
      }
      ui.interim.textContent = isRecording ? interim : '';
    };
    instance.onerror = (event) => {
      lastError = event.error || 'unknown';
      ui.hint.textContent = `Speech recognition error: ${lastError}`;
      if (isRecording) startMediaRecorderForAttempt(recordingAttempt);
    };
    instance.onend = () => {
      recognitionActive = false;
      recognitionStarting = false;
      if (isRecording && lastError !== 'not-allowed' && lastError !== 'network') {
        clearTimeout(recognitionRestartTimer);
        recognitionRestartTimer = setTimeout(() => {
          if (!isRecording || lastError === 'not-allowed' || lastError === 'network') return;
          recognitionStarting = true;
          try { instance.start(); }
          catch (error) {
            recognitionStarting = false;
            lastError = error.name === 'NotAllowedError' ? 'not-allowed' : error.message || error.name;
            ui.hint.textContent = `Speech recognition error: ${lastError}`;
            if (isRecording) startMediaRecorderForAttempt(recordingAttempt);
          }
        }, 250);
      } else if (commandEnabled && !isRecording) {
        ui.hint.textContent = 'Voice commands paused. Tap the command control to resume.';
      }
    };
    return instance;
  }
  function startRecognition() {
    if (!recognition) {
      ui.hint.textContent = 'Speech recognition unavailable. Dictate here with Wispr Flow or use the sample note.';
      return false;
    }
    if (recognitionActive || recognitionStarting) return true;
    recognitionStarting = true;
    try { recognition.start(); return true; }
    catch (error) {
      recognitionStarting = false;
      lastError = error.name === 'NotAllowedError' ? 'not-allowed' : error.message || error.name;
      ui.hint.textContent = `Speech recognition error: ${lastError}`;
      return false;
    }
  }
  function startWaveformAnalysis(stream) {
    const context = getAudioContext();
    if (!context) return;
    analyserNode = context.createAnalyser();
    analyserNode.fftSize = 2048;
    analyserData = new Uint8Array(analyserNode.fftSize);
    analyserSource = context.createMediaStreamSource(stream);
    analyserSource.connect(analyserNode);
    animateWaveform();
  }
  function startMediaRecorderForAttempt(attempt) {
    if (!isRecording || attempt !== recordingAttempt || recorderStartAttempt === attempt || mediaRecorder?.state === 'recording') return;
    recorderStartAttempt = attempt;
    ensurePersistentStream().then((stream) => {
      if (!isRecording || attempt !== recordingAttempt) return;
      const recorder = new MediaRecorder(stream);
      mediaRecorder = recorder;
      const chunks = [];
      recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
      recorder.onstart = () => {
        if (!isRecording || attempt !== recordingAttempt) return;
        startWaveformAnalysis(stream);
        if (recognition && lastError === null) ui.hint.textContent = 'Listening—speak now...';
        clearInterval(silenceTimer);
        silenceTimer = setInterval(() => {
          if (Date.now() - lastSpeechAt >= 4000) {
            chime(true);
            stopRecording(true);
          }
        }, 500);
      };
      recorder.onerror = (event) => {
        const error = event.error || new Error('MediaRecorder encountered an audio capture error.');
        ui.hint.textContent = `Audio recording error: ${error.message || error.name}`;
        failRecording(error, attempt);
      };
      recorder.onstop = () => {
        const segment = chunks.length ? new Blob(chunks, { type: recorder.mimeType || 'audio/webm' }) : null;
        if (segment) audioSegments.push(segment);
        ui.play.disabled = !audioSegments.length;
        ui.export.disabled = !audioSegments.length;
        if (segment) updateScene();
      };
      try { recorder.start(); }
      catch (error) { failRecording(error, attempt); }
    }).catch((error) => failRecording(error, attempt));
  }
  function failRecording(error, attempt) {
    if (!isRecording || attempt !== recordingAttempt) return;
    isRecording = false;
    recordingAttempt++;
    clearInterval(silenceTimer);
    clearTimeout(recognitionRestartTimer);
    stopWaveformAnalysis();
    if (mediaRecorder?.state === 'recording') mediaRecorder.stop();
    ui.record.classList.remove('recording');
    ui.record.setAttribute('aria-label', 'Record lore');
    ui.done.hidden = true;
    ui.status.classList.remove('listening');
    ui.status.lastChild.textContent = ' READY WHEN YOU ARE';
    ui.wave.classList.remove('active');
    ui.interim.textContent = '';
    ui.command.disabled = false;
    const message = error.name === 'NotAllowedError'
      ? 'Microphone permission blocked. Allow access and reload to retry, or use Wispr Flow or the sample note.'
      : `Audio recording error: ${error.message || error.name}`;
    ui.hint.textContent = message;
    setCommandEnabled(false);
    notify(message);
  }
  function animateWaveform() {
    if (!isRecording || !analyserNode || !analyserData) return;
    analyserNode.getByteTimeDomainData(analyserData);
    let energy = 0;
    for (const sample of analyserData) {
      const amplitude = (sample - 128) / 128;
      energy += amplitude * amplitude;
    }
    const rms = Math.sqrt(energy / analyserData.length);
    if (rms > 0.022) lastSpeechAt = Date.now();
    const bars = ui.wave.children;
    for (let index = 0; index < bars.length; index++) {
      const sampleIndex = Math.floor(index * analyserData.length / bars.length);
      const amplitude = Math.abs((analyserData[sampleIndex] - 128) / 128);
      const height = Math.min(28, 3 + amplitude * 72 + rms * 34);
      bars[index].style.height = `${height}px`;
    }
    waveformFrame = requestAnimationFrame(animateWaveform);
  }
  function stopWaveformAnalysis() {
    cancelAnimationFrame(waveformFrame);
    if (analyserSource) analyserSource.disconnect();
    if (analyserNode) analyserNode.disconnect();
    analyserSource = null;
    analyserNode = null;
    analyserData = null;
    for (const bar of ui.wave.children) bar.style.height = '';
  }
  function appendTranscript(line) {
    if (!line) return;
    const before = text();
    ui.transcript.innerText = before ? `${before} ${line}` : line;
    ui.transcript.scrollTop = ui.transcript.scrollHeight;
    analyzeMood(text());
    extractLore(line);
    updateScene();
  }
  function startRecording() {
    if (isRecording) return;
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      notify('Microphone recording is not supported here. Try the sample voice note.');
      return;
    }
    const attempt = ++recordingAttempt;
    isRecording = true;
    lastError = null;
    lastSpeechAt = Date.now();
    ui.record.classList.add('recording');
    ui.record.setAttribute('aria-label', 'Recording lore');
    ui.done.hidden = false;
    ui.status.classList.add('listening');
    ui.status.lastChild.textContent = ' LISTENING…';
    ui.hint.textContent = 'Connecting to your voice...';
    ui.interim.textContent = '';
    ui.wave.classList.add('active');
    ui.command.disabled = true;
    chime();
    try {
      void ensurePersistentStream().catch((error) => failRecording(error, attempt));
    } catch (error) {
      failRecording(error, attempt);
    }
    if (recognitionActive) startMediaRecorderForAttempt(attempt);
    else if (!recognition || !startRecognition()) startMediaRecorderForAttempt(attempt);
  }
  function stopRecording(auto = false) {
    if (!isRecording) return;
    isRecording = false; recordingAttempt++; clearInterval(silenceTimer);
    clearTimeout(recognitionRestartTimer);
    stopWaveformAnalysis();
    if (mediaRecorder?.state === 'recording') mediaRecorder.stop();
    ui.record.classList.remove('recording');
    ui.record.setAttribute('aria-label', 'Record lore');
    ui.done.hidden = true;
    ui.status.classList.remove('listening');
    ui.status.lastChild.textContent = ' READY WHEN YOU ARE';
    ui.interim.textContent = '';
    ui.wave.classList.remove('active');
    ui.command.disabled = false;
    ui.hint.textContent = auto ? 'A little quiet. Your note is safe.' : 'Your thought is on the page.';
    rustle();
    if (!auto) notify('Recording saved to this page.');
    setCommandEnabled(true);
  }
  function handleCommand(raw) {
    const command = raw.trim().toLowerCase().replace(/[.!?]+$/, '');
    if (!command) return;
    if (rememberFromCommand(command)) return;
    let match = command.match(/^(?:title this|save as)\s+(.+)$/);
    if (match) {
      ui.title.value = titleCase(match[1]); updateScene(); rustle(); notify(`Saved as “${ui.title.value}”.`); return;
    }
    match = command.match(/^change\s+(.+?)\s+to\s+(.+)$/);
    if (match) { applyCorrection(match[1], match[2]); return; }
    if (command.includes('accept suggestion')) {
      const first = ui.scraps.querySelector('.scrap');
      if (first) applyCorrection(first.dataset.wrong, first.dataset.right);
      return;
    }
    match = command.match(/^switch ambience to\s+(rain|wind|fire|drone|none)$/);
    if (match) { ui.ambience.value = match[1]; notify(`Ambience: ${match[1]}.`); return; }
    if (/^(play|play it|play back)$/.test(command)) { playAudio(); return; }
    if (/^(export|download|export audio)$/.test(command)) { exportMixedAudio(); return; }
    if (/^keep going$/.test(command)) { startRecording(); return; }
    match = command.match(/^(?:who is|who's)\s+(.+?)(?:\s+about)?$/) || command.match(/^remind me about\s+(.+)$/);
    if (match) { recall(match[1]); return; }
  }
  function recall(query) {
    const clean = query.replace(/[?.!]+$/, '').trim();
    const match = allCharacters().find((character) => character.name.toLowerCase() === clean.toLowerCase() || character.traits.some((trait) => trait.toLowerCase() === clean.toLowerCase()) || character.name.toLowerCase().includes(clean.toLowerCase()));
    let response = match
      ? `${match.name}${match.traits.length ? ` is ${match.traits.join(', ')}` : ' has no saved traits yet'}.`
      : 'I could not find that in your Lore Book yet.';
    if (match && /who is|who's/i.test(query) && match.traits.length) response = `${match.name} is associated with ${match.traits.join(' and ')}.`;
    notify(response);
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(response); utterance.rate = .88; utterance.pitch = .96; window.speechSynthesis.speak(utterance);
    }
  }

  function clearAmbience() { ambienceNodes.forEach((node) => { try { node.stop?.(); node.disconnect(); } catch {} }); ambienceNodes = []; }
  function createNoiseBuffer(context, seconds = 2) {
    const buffer = context.createBuffer(1, Math.floor(context.sampleRate * seconds), context.sampleRate);
    const channel = buffer.getChannelData(0);
    for (let i = 0; i < channel.length; i++) channel[i] = Math.random() * 2 - 1;
    return buffer;
  }
  function connectAmbience(context, destination, type, volume = .1) {
    if (!type || type === 'none') return [];
    const nodes = [], master = context.createGain(); master.gain.value = volume; master.connect(destination); nodes.push(master);
    if (type === 'drone') {
      [55, 82.4].forEach((frequency, index) => {
        const oscillator = context.createOscillator(), gain = context.createGain();
        oscillator.type = 'sine'; oscillator.frequency.value = frequency; gain.gain.value = index ? .32 : .55;
        oscillator.connect(gain).connect(master); oscillator.start(); nodes.push(oscillator, gain);
      });
      const pulse = context.createOscillator(), pulseGain = context.createGain();
      pulse.frequency.value = 1.2; pulseGain.gain.value = .12; pulse.connect(pulseGain).connect(master.gain); pulse.start(); nodes.push(pulse, pulseGain);
    } else {
      const source = context.createBufferSource(), filter = context.createBiquadFilter();
      source.buffer = createNoiseBuffer(context); source.loop = true; filter.type = type === 'wind' ? 'lowpass' : type === 'fire' ? 'bandpass' : 'lowpass';
      filter.frequency.value = type === 'rain' ? 1000 : type === 'wind' ? 260 : 520;
      source.connect(filter).connect(master); source.start(); nodes.push(source, filter);
      if (type === 'fire') {
        const crackle = context.createOscillator(), crackleGain = context.createGain();
        crackle.type = 'triangle'; crackle.frequency.value = 27; crackleGain.gain.value = .16;
        crackle.connect(crackleGain).connect(master.gain); crackle.start(); nodes.push(crackle, crackleGain);
      } else if (type === 'rain') {
        const rumble = context.createOscillator(), rumbleFilter = context.createBiquadFilter(), rumbleGain = context.createGain();
        const swell = context.createOscillator(), swellGain = context.createGain();
        rumble.type = 'sawtooth'; rumble.frequency.value = 47;
        rumbleFilter.type = 'lowpass'; rumbleFilter.frequency.value = 115;
        rumbleGain.gain.value = .035; swell.frequency.value = .12; swellGain.gain.value = .025;
        swell.connect(swellGain).connect(rumbleGain.gain);
        rumble.connect(rumbleFilter).connect(rumbleGain).connect(master);
        rumble.start(); swell.start(); nodes.push(rumble, rumbleFilter, rumbleGain, swell, swellGain);
      } else if (type === 'wind') {
        const cricket = context.createOscillator(), chirpGain = context.createGain();
        const pulse = context.createOscillator(), pulseGain = context.createGain();
        cricket.type = 'sine'; cricket.frequency.value = 3900;
        chirpGain.gain.value = .03; pulse.frequency.value = 4.7; pulseGain.gain.value = .03;
        pulse.connect(pulseGain).connect(chirpGain.gain);
        cricket.connect(chirpGain).connect(master);
        cricket.start(); pulse.start(); nodes.push(cricket, chirpGain, pulse, pulseGain);
      }
    }
    return nodes;
  }
  async function playAudio() {
    if (!audioSegments.length) { notify('Record a voice note before playback.'); return; }
    stopPlayback();
    const context = getAudioContext();
    if (!context) { notify('Web Audio is not available in this browser.'); return; }
    try {
      const buffers = await Promise.all(audioSegments.map(async (segment) => context.decodeAudioData(await segment.arrayBuffer())));
      let input = context.destination;
      if (ui.enhance.checked) {
        const highpass = context.createBiquadFilter(), presence = context.createBiquadFilter(), compressor = context.createDynamicsCompressor();
        highpass.type = 'highpass'; highpass.frequency.value = 85;
        presence.type = 'peaking'; presence.frequency.value = 3000; presence.gain.value = 2.2;
        compressor.threshold.value = -20; compressor.ratio.value = 2.2; compressor.attack.value = .005; compressor.release.value = .18;
        highpass.connect(presence).connect(compressor).connect(context.destination);
        input = highpass;
      }
      const ambienceDestination = context.createGain();
      ambienceDestination.connect(context.destination);
      ambienceNodes = connectAmbience(context, ambienceDestination, ui.ambience.value, .07);
      const startAt = context.currentTime + .05;
      let nextAt = startAt, ended = 0;
      buffers.forEach((buffer) => {
        const source = context.createBufferSource(); source.buffer = buffer; source.connect(input);
        playbackSources.push(source);
        source.onended = () => {
          ended++;
          if (ended === buffers.length) { clearAmbience(); playbackSources = []; }
        };
        source.start(nextAt); nextAt += buffer.duration;
      });
    } catch (error) {
      console.error('Could not play recorded audio.', error);
      notify('This recording format could not be played here.');
    }
  }
  function stopPlayback() {
    playbackSources.forEach((source) => { try { source.stop(); } catch {} source.disconnect(); });
    playbackSources = [];
    clearAmbience();
  }
  function wavBlob(audioBuffer) {
    const channels = audioBuffer.numberOfChannels, sampleRate = audioBuffer.sampleRate, frames = audioBuffer.length;
    const bytes = 44 + frames * channels * 2;
    const buffer = new ArrayBuffer(bytes), view = new DataView(buffer);
    const write = (offset, value) => [...value].forEach((char, index) => view.setUint8(offset + index, char.charCodeAt(0)));
    write(0, 'RIFF'); view.setUint32(4, bytes - 8, true); write(8, 'WAVE'); write(12, 'fmt ');
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, channels, true);
    view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * channels * 2, true);
    view.setUint16(32, channels * 2, true); view.setUint16(34, 16, true); write(36, 'data'); view.setUint32(40, bytes - 44, true);
    const channelData = Array.from({ length: channels }, (_, index) => audioBuffer.getChannelData(index));
    let offset = 44;
    for (let i = 0; i < frames; i++) for (let channel = 0; channel < channels; channel++) {
      const sample = Math.max(-1, Math.min(1, channelData[channel][i]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true); offset += 2;
    }
    return new Blob([buffer], { type: 'audio/wav' });
  }
  async function exportMixedAudio() {
    if (!audioSegments.length) { notify('Record a voice note before exporting.'); return; }
    const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (!Offline) { notify('Offline audio export is not supported in this browser.'); return; }
    ui.export.disabled = true; ui.export.textContent = 'Rendering…';
    try {
      const Context = window.AudioContext || window.webkitAudioContext;
      const decoder = new Context();
      const decoded = await Promise.all(audioSegments.map(async (segment) => decoder.decodeAudioData(await segment.arrayBuffer())));
      const sampleRate = decoded[0].sampleRate;
      const frames = decoded.reduce((total, buffer) => total + Math.ceil(buffer.duration * sampleRate), 0);
      const channels = Math.max(...decoded.map((buffer) => buffer.numberOfChannels));
      const offline = new Offline(channels, frames, sampleRate);
      let input = offline.destination;
      if (ui.enhance.checked) {
        const highpass = offline.createBiquadFilter(), presence = offline.createBiquadFilter(), compressor = offline.createDynamicsCompressor();
        highpass.type = 'highpass'; highpass.frequency.value = 85;
        presence.type = 'peaking'; presence.frequency.value = 3000; presence.gain.value = 2.2;
        compressor.threshold.value = -20; compressor.ratio.value = 2.2;
        highpass.connect(presence).connect(compressor).connect(offline.destination);
        input = highpass;
      }
      connectAmbience(offline, offline.destination, ui.ambience.value, .07);
      let offset = 0;
      decoded.forEach((buffer) => {
        const source = offline.createBufferSource(); source.buffer = buffer; source.connect(input); source.start(offset);
        offset += buffer.duration;
      });
      const rendered = await offline.startRendering();
      const wav = wavBlob(rendered), url = URL.createObjectURL(wav), anchor = document.createElement('a');
      anchor.href = url; anchor.download = `${(ui.title.value.trim() || 'lore-keeper-scene').replace(/[^\w-]+/g, '-')}.wav`;
      anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      await decoder.close();
      notify('Your mixed WAV is ready.');
    } catch (error) {
      console.error('Audio export failed.', error); notify('Could not export this recording.');
    } finally { ui.export.disabled = !audioSegments.length; ui.export.textContent = '↓ Export mixed audio (.wav)'; }
  }

  const activeScene = data.scenes.find((scene) => scene.id === data.activeSceneId);
  if (activeScene) {
    ui.title.value = activeScene.title || '';
    ui.transcript.innerText = activeScene.transcript || '';
  }
  ui.date.textContent = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(new Date());
  let savedTheme = 'light';
  try { savedTheme = localStorage.getItem(THEME_STORAGE) === 'dark' ? 'dark' : 'light'; }
  catch (error) { console.warn('Lore Keeper could not read the saved theme.', error); }
  document.documentElement.dataset.theme = savedTheme;
  ui.theme.textContent = savedTheme === 'dark' ? '☀' : '☾';
  ui.theme.setAttribute('aria-label', savedTheme === 'dark' ? 'Switch to torn paper theme' : 'Switch to dark chalkboard theme');
  recognition = initializeRecognition();
  if (window.location.protocol === 'file:') ui.protocolBanner.hidden = false;
  window.addEventListener('pagehide', releasePersistentStream);
  $('#protocol-banner-close').addEventListener('click', () => { ui.protocolBanner.hidden = true; });
  ui.theme.addEventListener('click', () => {
    const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = theme;
    ui.theme.textContent = theme === 'dark' ? '☀' : '☾';
    ui.theme.setAttribute('aria-label', theme === 'dark' ? 'Switch to torn paper theme' : 'Switch to dark chalkboard theme');
    try { localStorage.setItem(THEME_STORAGE, theme); }
    catch (error) { console.warn('Lore Keeper could not save the selected theme.', error); }
  });
  ui.sync.addEventListener('click', () => notify('Demo sync is a local-only preview. No account or network is connected.'));
  ui.record.addEventListener('click', () => isRecording ? stopRecording() : startRecording());
  ui.done.addEventListener('click', () => stopRecording());
  ui.simulate.addEventListener('click', () => {
    if (isRecording) return;
    const sample = 'Okay, so Lauren is standing in the pouring rain, watching the double agent with her pensive golden eyes. The detective is wearing a silver compass.';
    appendTranscript(sample);
    audioSegments.length = 0; ui.play.disabled = true; ui.export.disabled = true;
    ui.hint.textContent = 'Sample note added. Try a real recording any time.';
    rustle(); updateScene(); setCommandEnabled(true, true);
    notify('Sample voice note added to your notebook.');
  });
  ui.command.addEventListener('click', () => {
    setCommandEnabled(!commandEnabled, true);
    if (commandEnabled) notify('Voice commands are listening.');
  });
  ui.transcript.addEventListener('input', () => {
    const content = text(); analyzeMood(content); extractLore(content); updateScene();
  });
  ui.title.addEventListener('input', updateScene);
  ui.autoMood.addEventListener('change', () => { if (ui.autoMood.checked) analyzeMood(text()); });
  ui.play.addEventListener('click', playAudio);
  ui.export.addEventListener('click', exportMixedAudio);
  ui.share.addEventListener('click', async () => {
    const snippet = `${ui.title.value.trim() || 'Untitled scene'} — ${text().slice(0, 190)}${text().length > 190 ? '…' : ''}\nMood: ${currentMood} · Made with Lore Keeper`;
    try { await navigator.clipboard.writeText(snippet); notify('Share snippet copied.'); }
    catch { notify(snippet); }
  });
  ui.loreOpen.addEventListener('click', () => openDrawer(true));
  ui.loreClose.addEventListener('click', () => openDrawer(false));
  ui.scrim.addEventListener('click', () => openDrawer(false));
  ui.world.addEventListener('change', () => { activeWorldId = ui.world.value; renderLore(); });
  ui.addWorld.addEventListener('click', () => {
    const name = prompt('Name your new world:');
    if (!name?.trim()) return;
    const world = { id: crypto.randomUUID?.() || String(Date.now()), name: name.trim(), characters: [] };
    data.worlds.push(world); activeWorldId = world.id; saveData(); renderLore();
  });
  ui.form.addEventListener('submit', (event) => {
    event.preventDefault();
    addCharacter(ui.name.value, ui.traits.value.split(','));
    ui.name.value = ''; ui.traits.value = ''; renderLore(); notify('Character saved to your Lore Book.');
  });
  ui.loreList.addEventListener('click', (event) => {
    const action = event.target.closest('button')?.dataset.action;
    if (!action) return;
    const card = event.target.closest('.lore-card'), character = currentWorld()?.characters[Number(card?.dataset.index)];
    if (!character) return;
    if (action === 'delete') {
      if (confirm(`Remove ${character.name} from this world?`)) { currentWorld().characters.splice(Number(card.dataset.index), 1); saveData(); renderLore(); }
    } else {
      const name = prompt('Character name', character.name);
      if (name === null) return;
      const traits = prompt('Traits, separated by commas', character.traits.join(', '));
      if (traits === null) return;
      character.name = name.trim() || character.name;
      character.traits = traits.split(',').map((trait) => trait.trim()).filter(Boolean);
      saveData(); renderLore();
    }
  });
  ui.transcript.addEventListener('keydown', (event) => {
    if (event.key === 'Backspace' || event.key === 'Delete') {
      ui.transcript.classList.add('eraser'); clearTimeout(cursorTimer);
      cursorTimer = setTimeout(() => ui.transcript.classList.remove('eraser'), 150);
    } else if (event.key.length === 1) {
      ui.transcript.classList.remove('eraser'); clearTimeout(cursorTimer);
    }
  });
  document.addEventListener('keydown', (event) => {
    if (event.code === 'Space' && !event.repeat && !event.target.matches('input, textarea, select, [contenteditable="true"]')) {
      event.preventDefault(); isRecording ? stopRecording() : startRecording();
    }
    if (event.key === 'Escape') {
      if (isRecording) stopRecording();
      if (ui.drawer.classList.contains('open')) openDrawer(false);
    }
  });

  renderLore();
  analyzeMood(text());
  saveData();
})();
