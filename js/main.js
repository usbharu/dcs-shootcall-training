import { createScenario } from './scenario.js';
import { validateC2Communications, validateShotCall } from './validate.js';
import { SaPage } from './sa-page.js';
import { RadarPage } from './radar-page.js';
import { SpeechEngine } from './speech.js';
import { NetCue } from './net-cue.js';
import {
  formatAltitudeFull,
  formatBearing3,
  formatBullseyeDigits,
  formatCallsignForSpeech,
} from './format.js';

const SETTINGS_KEY = 'shootcall.settings.v2';
const defaultSettings = {
  difficulty: 'EASY',
  orientation: 'HDG_UP',
  tts: true,
  voiceURI: '',
  flightVoiceURI: '',
  rate: 0.9,
  otherFlight: true,
  netCue: true,
};

const ttsSupported =
  typeof globalThis.speechSynthesis !== 'undefined' &&
  typeof globalThis.SpeechSynthesisUtterance !== 'undefined';

function loadSettings() {
  let loaded = { ...defaultSettings };
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        loaded = { ...loaded, ...parsed };
      }
    }
  } catch {
    // Private mode / storage unavailable.
  }
  if (!['EASY', 'HARD'].includes(loaded.difficulty)) loaded.difficulty = 'EASY';
  if (!['HDG_UP', 'NORTH_UP'].includes(loaded.orientation)) loaded.orientation = 'HDG_UP';
  if (typeof loaded.tts !== 'boolean') loaded.tts = true;
  if (typeof loaded.voiceURI !== 'string') loaded.voiceURI = '';
  if (typeof loaded.flightVoiceURI !== 'string') loaded.flightVoiceURI = '';
  if (typeof loaded.otherFlight !== 'boolean') loaded.otherFlight = true;
  if (typeof loaded.netCue !== 'boolean') loaded.netCue = true;
  const rate = Number(loaded.rate);
  loaded.rate = Number.isFinite(rate) ? Math.min(2, Math.max(0.7, rate)) : 0.9;
  return loaded;
}

function saveSettings() {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage failures.
  }
}

function getElement(id) {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing element: #${id}`);
  return element;
}

const settings = loadSettings();
const params = new URLSearchParams(window.location.search);
const debugMode = params.get('debug') === '1';
const demoMode = params.get('demo') === '1' || params.get('demo') === 'answer';
const autostart = params.get('autostart') === '1' || demoMode;
const difficultyParam = params.get('difficulty');
if (['EASY', 'HARD'].includes(difficultyParam)) {
  settings.difficulty = difficultyParam;
}
if (!ttsSupported) {
  settings.tts = false;
}

const seedParam = Number(params.get('seed'));
const firstSeed =
  Number.isFinite(seedParam) && seedParam > 0 ? Math.floor(seedParam) >>> 0 : null;

const dom = {
  stripCallsign: getElement('strip-callsign'),
  stripHdg: getElement('strip-hdg'),
  stripAlt: getElement('strip-alt'),
  stripC2: getElement('strip-c2'),
  helpBtn: getElement('help-btn'),
  settingsBtn: getElement('settings-btn'),
  saCanvas: getElement('sa-canvas'),
  radarCanvas: getElement('radar-canvas'),
  radarExp: getElement('radar-exp'),
  saModeLabel: getElement('sa-mode-label'),
  c2State: getElement('c2-state'),
  c2StateText: getElement('c2-state-text'),
  tasking: getElement('tasking'),
  taskingTarget: getElement('tasking-target'),
  taskingAck: getElement('tasking-ack'),
  radioLog: getElement('radio-log'),
  radioEmpty: getElement('radio-empty'),
  replayC2: getElement('replay-c2'),
  ttsToggle: getElement('tts-toggle'),
  c2Validation: getElement('c2-validation'),
  c2ValidationText: getElement('c2-validation-text'),
  tdcStatus: getElement('tdc-status'),
  answerStage: getElement('answer-stage'),
  answerIdle: getElement('answer-idle'),
  answerContent: getElement('answer-content'),
  readingGuideBody: getElement('reading-guide-body'),
  revealBtn: getElement('reveal-btn'),
  revealLabel: getElement('reveal-label'),
  nextScenario: getElement('next-scenario'),
  startDialog: getElement('start-dialog'),
  startBtn: getElement('start-btn'),
  startSub: getElement('start-sub'),
  helpDialog: getElement('help-dialog'),
  helpClose: getElement('help-close'),
  settingsDialog: getElement('settings-dialog'),
  settingsClose: getElement('settings-close'),
  difficultyEasy: getElement('difficulty-easy'),
  difficultyHard: getElement('difficulty-hard'),
  orientationHdg: getElement('orientation-hdg'),
  orientationNorth: getElement('orientation-north'),
  otherFlightEnabled: getElement('other-flight-enabled'),
  ttsEnabled: getElement('tts-enabled'),
  netCueEnabled: getElement('net-cue-enabled'),
  voiceSelect: getElement('voice-select'),
  flightVoiceSelect: getElement('flight-voice-select'),
  speechRate: getElement('speech-rate'),
  speechRateLabel: getElement('speech-rate-label'),
  voiceTest: getElement('voice-test'),
  voiceHint: getElement('voice-hint'),
  toast: getElement('toast'),
  debugPanel: getElement('debug-panel'),
};

const state = {
  scenario: null,
  selectedGroupId: null,
  selectedTargetId: null,
  c2TargetReceived: false,
  sortReceived: false,
  radarExpanded: false,
  answerVisible: false,
  speaking: false,
  validation: null,
  generationError: null,
  scenarioNumber: 0,
  started: false,
  debug: debugMode,
  demo: demoMode,
  firstSeed,
  radioEmptyEl: dom.radioEmpty,
  c2RunToken: 0,
};

let speech = null;
let toastTimer = null;
const netCue = new NetCue();

const saPage = new SaPage(dom.saCanvas, {
  onSelectTarget: (groupId, targetId) => selectTarget(groupId, targetId),
  onHoverGroup: () => {},
  onStepTarget: (direction) => stepTarget(direction),
});

const radarPage = new RadarPage(dom.radarCanvas, {
  onSelectTarget: (groupId, targetId) => selectTarget(groupId, targetId),
  onHoverGroup: () => {},
  onStepTarget: (direction) => stepTarget(direction),
});

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => {
    const entities = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    };
    return entities[character];
  });
}

function delay(ms) {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

function isDialogOpen() {
  return document.querySelector('dialog[open]') !== null;
}

function showToast(message, isError = false) {
  dom.toast.textContent = message;
  dom.toast.classList.toggle('is-error', isError);
  dom.toast.classList.add('is-visible');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(
    () => dom.toast.classList.remove('is-visible'),
    isError ? 4200 : 2300,
  );
}

function syncTtsUi() {
  const available = Boolean(speech?.supported);
  dom.ttsEnabled.checked = settings.tts && available;
  dom.ttsEnabled.disabled = !available;
  dom.ttsToggle.disabled = !available;
  dom.ttsToggle.textContent = !available ? '音声利用不可' : settings.tts ? '音声オン' : '音声オフ';
  dom.ttsToggle.setAttribute('aria-pressed', String(settings.tts && available));
  dom.netCueEnabled.checked = settings.netCue;
  dom.voiceSelect.disabled = !available;
  dom.flightVoiceSelect.disabled = !available;
  dom.speechRate.disabled = !available;
  dom.speechRate.value = String(settings.rate);
  dom.speechRateLabel.value = Number(settings.rate).toFixed(2);
  dom.voiceHint.textContent = !available
    ? 'このブラウザはTTS非対応です。C2コールは文字のみで表示します。'
    : speech.englishVoices().length
      ? 'TAC NETのHORNETはFlight voice、C2/別フライトはC2 voice、イントラはFlight voice。左右はクリック音で示します。'
      : '英語音声が見つかりません。ブラウザ既定の音声で読み上げます。';
}

function populateVoices(voices) {
  const fill = (select, selectedUri) => {
    select.replaceChildren();
    if (!voices.length) {
      const option = document.createElement('option');
      option.value = '';
      option.textContent = 'No English voice found';
      option.disabled = true;
      select.append(option);
      return null;
    }
    for (const voice of voices) {
      const option = document.createElement('option');
      option.value = voice.voiceURI;
      option.textContent = `${voice.name} (${voice.lang})`;
      select.append(option);
    }
    const selected =
      voices.find((voice) => voice.voiceURI === selectedUri) ?? voices[0];
    select.value = selected.voiceURI;
    return selected.voiceURI;
  };

  const c2Uri = fill(dom.voiceSelect, settings.voiceURI);
  settings.voiceURI = c2Uri;
  let flightUri = settings.flightVoiceURI;
  if (!voices.some((voice) => voice.voiceURI === flightUri)) {
    flightUri = voices.find((voice) => voice.voiceURI !== c2Uri)?.voiceURI ?? c2Uri;
  }
  settings.flightVoiceURI = fill(dom.flightVoiceSelect, flightUri);
  if (voices.length) saveSettings();
}

speech = new SpeechEngine(settings, { onVoicesChanged: populateVoices });

function syncSettingsUi() {
  dom.difficultyEasy.checked = settings.difficulty === 'EASY';
  dom.difficultyHard.checked = settings.difficulty === 'HARD';
  dom.orientationHdg.checked = settings.orientation === 'HDG_UP';
  dom.orientationNorth.checked = settings.orientation === 'NORTH_UP';
  dom.otherFlightEnabled.checked = settings.otherFlight;
  dom.saModeLabel.textContent = settings.orientation === 'HDG_UP' ? 'Heading up' : 'North up';
  syncTtsUi();
}

function setTtsEnabled(enabled) {
  if (enabled && !speech.supported) {
    showToast('このブラウザはTTSに対応していません', true);
    syncTtsUi();
    return;
  }
  settings.tts = enabled;
  saveSettings();
  syncTtsUi();
  if (enabled) netCue.unlock();
  if (!enabled) {
    speech.cancel();
    state.speaking = false;
    renderChrome();
  }
}

const RADIO_BADGES = {
  picture: 'Picture',
  target: 'Target',
  'picture-request': 'Picture request',
  targeted: 'Targeted',
  'flight-update': 'Flight',
  sort: 'Sort',
  sorted: 'Sorted',
};

function appendRadioMessage(message, index) {
  if (state.radioEmptyEl?.isConnected) {
    state.radioEmptyEl.remove();
    state.radioEmptyEl = null;
  }
  const classes = ['radio-msg'];
  if (message.kind === 'target') classes.push('is-target');
  if (
    message.kind === 'picture-request' ||
    message.kind === 'targeted' ||
    message.kind === 'flight-update' ||
    message.kind === 'sort' ||
    message.kind === 'sorted'
  ) {
    classes.push('is-flight');
  }
  const article = document.createElement('article');
  article.className = classes.join(' ');
  article.dataset.index = String(index);

  const meta = document.createElement('div');
  meta.className = 'radio-meta';
  const speaker = document.createElement('span');
  speaker.className = 'speaker';
  speaker.textContent = message.speakerLabel ?? message.speaker;
  const badge = document.createElement('span');
  badge.className = 'tx-badge';
  badge.textContent = RADIO_BADGES[message.kind] ?? message.kind;
  meta.append(speaker, badge);

  const paragraph = document.createElement('p');
  paragraph.textContent = message.text;
  article.append(meta, paragraph);
  dom.radioLog.append(article);
  dom.radioLog.scrollTop = dom.radioLog.scrollHeight;
  return article;
}

function clearRadioLog(text = 'C2 PICTURE 受信待ち') {
  dom.radioLog.replaceChildren();
  const paragraph = document.createElement('p');
  paragraph.className = 'radio-empty';
  paragraph.textContent = text;
  dom.radioLog.append(paragraph);
  state.radioEmptyEl = paragraph;
}

function scrollRadioTo(element) {
  if (!element) return;
  dom.radioLog.scrollTop = dom.radioLog.scrollHeight;
}

async function playC2Sequence({ replay = false } = {}) {
  const scenario = state.scenario;
  if (!scenario) return;
  const token = ++state.c2RunToken;
  speech.cancel();
  dom.radioLog
    .querySelectorAll('.radio-msg.is-tx')
    .forEach((node) => node.classList.remove('is-tx'));
  const messages = scenario.radioSequence;
  let nodes = [];

  if (replay) {
    nodes = [...dom.radioLog.querySelectorAll('.radio-msg')];
    if (nodes.length !== messages.length) {
      clearRadioLog();
      nodes = messages.map((message, index) => appendRadioMessage(message, index));
    }
  } else if (dom.radioLog.querySelectorAll('.radio-msg').length) {
    clearRadioLog();
  }

  for (let index = 0; index < messages.length; index += 1) {
    if (token !== state.c2RunToken) return;
    const message = messages[index];
    let node = nodes[index];
    if (!node) {
      node = appendRadioMessage(message, index);
      nodes[index] = node;
    }
    node.classList.add('is-tx');
    state.speaking = true;
    renderChrome();
    scrollRadioTo(node);

    if (settings.tts && speech.supported) {
      const minimumDelay = message.kind === 'picture' ? 1200 : 500;
      const net = message.net ?? 'c2';
      const voiceNet = message.voice ?? net;
      if (settings.netCue) await netCue.play(net);
      await Promise.all([
        speech.speak(message.speak, {}, voiceNet),
        delay(minimumDelay),
      ]);
    } else {
      const textDelay =
        message.kind === 'picture'
          ? Math.min(5200, 1400 + message.text.length * 14)
          : 900;
      await delay(textDelay);
    }

    if (token !== state.c2RunToken) return;
    node.classList.remove('is-tx');
    state.speaking = false;

    if (message.kind === 'target' && !state.c2TargetReceived) {
      state.c2TargetReceived = true;
      if (!state.scenario.sort) state.sortReceived = true;
      renderChrome();
    }
    if (message.id === 'player-sort' && !state.sortReceived) {
      state.sortReceived = true;
      renderChrome();
    }

    renderChrome();
    await delay(220);
  }

  if (token === state.c2RunToken) {
    state.speaking = false;
    renderChrome();
    if (state.demo && state.c2TargetReceived && state.sortReceived) {
      const targetId = state.scenario?.c2TargetGroupId;
      window.setTimeout(() => {
        if (token !== state.c2RunToken) return;
        if (targetId) selectGroup(targetId);
        showAnswer();
      }, 300);
    }
  }
}

function startNewScenario({ first = false } = {}) {
  state.c2RunToken += 1;
  speech.cancel();
  state.speaking = false;
  hideAnswer();

  let scenario = null;
  try {
    const seed = first ? state.firstSeed ?? undefined : undefined;
    if (first) state.firstSeed = null;
    scenario = createScenario({
      seed,
      difficulty: settings.difficulty,
      otherFlightEnabled: settings.otherFlight,
    });
    const postCheck = validateC2Communications(scenario);
    if (!postCheck.ok) {
      throw new Error(
        `TAC C2 post-generation validation failed: ${postCheck.errors.join('; ')}`,
      );
    }
    scenario.validation = postCheck;
    state.scenario = scenario;
    state.scenarioNumber += 1;
    state.selectedGroupId = null;
    state.selectedTargetId = null;
    state.c2TargetReceived = false;
    state.sortReceived = !scenario.sort;
    state.radarExpanded = false;
    state.validation = postCheck;
    state.generationError = null;
    state.speaking = false;
  } catch (error) {
    console.error('[TAC C2] scenario generation failed', error);
    state.scenario = null;
    state.selectedGroupId = null;
    state.selectedTargetId = null;
    state.c2TargetReceived = false;
    state.sortReceived = false;
    state.radarExpanded = false;
    state.validation = {
      ok: false,
      errors: [error?.message ?? String(error)],
      warnings: [],
      summary: null,
    };
    state.generationError = error?.message ?? String(error);
    state.speaking = false;
    clearRadioLog('C2コール検証を通過するシナリオを生成できませんでした。');
    renderChrome();
    showToast('シナリオ生成 / C2検証に失敗しました', true);
    return;
  }

  clearRadioLog();
  renderChrome();
  console.info('[TAC C2] post-generation validation OK', {
    seed: scenario.seed,
    difficulty: scenario.difficulty,
    formation: scenario.formation.kind,
    target: scenario.c2TargetName,
    groups: scenario.groups.map((group) => ({
      name: group.name,
      be: formatBullseyeDigits(group.be.bearing, group.be.range),
      altitude: group.alt,
      track: group.trackName,
    })),
    messages: scenario.c2Messages.length,
    radioMessages: scenario.radioSequence.length,
  });
  updateDebugPanel();
  playC2Sequence();
}

function stepTarget(direction) {
  if (!state.scenario) return;
  const targets = state.scenario.groups
    .flatMap((group) =>
      (group.contactTargets ?? []).map((target) => ({ group, target })),
    )
    .sort(
      (a, b) =>
        a.group.rangeFromOwn - b.group.rangeFromOwn ||
        a.target.index - b.target.index,
    );
  if (!targets.length) return;
  const currentIndex = targets.findIndex(
    (entry) => entry.target.id === state.selectedTargetId,
  );
  const nextIndex =
    currentIndex < 0
      ? 0
      : (currentIndex + direction + targets.length) % targets.length;
  const entry = targets[nextIndex];
  selectTarget(entry.group.id, entry.target.id);
}

function selectTarget(groupId, targetId) {
  if (!state.scenario) return;
  if (groupId === null) {
    if (state.selectedGroupId === null && state.selectedTargetId === null) return;
    state.selectedGroupId = null;
    state.selectedTargetId = null;
    state.radarExpanded = false;
    if (state.answerVisible) hideAnswer();
    renderChrome();
    return;
  }
  const group = state.scenario.groups.find((item) => item.id === groupId);
  if (!group) return;
  const target =
    group.contactTargets?.find((item) => item.id === targetId) ??
    group.contactTargets?.[0];
  if (!target) return;
  if (
    state.selectedGroupId === groupId &&
    state.selectedTargetId === target.id
  ) {
    return;
  }
  state.selectedGroupId = groupId;
  state.selectedTargetId = target.id;
  if (state.answerVisible) hideAnswer();
  renderChrome();
}

function selectGroup(groupId) {
  if (!state.scenario) return;
  if (groupId === null) {
    selectTarget(null, null);
    return;
  }
  const group = state.scenario.groups.find((item) => item.id === groupId);
  if (!group) return;
  const sort = state.scenario.sort;
  const target =
    sort && sort.targetGroupId === groupId
      ? group.contactTargets?.find((item) => item.side === sort.playerSide) ??
        group.contactTargets?.[0]
      : group.contactTargets?.[0];
  selectTarget(groupId, target?.id ?? null);
}

function renderIdleState() {
  if (state.answerVisible) return;
  dom.answerContent.hidden = true;
  dom.answerContent.innerHTML = '';
  dom.answerIdle.hidden = false;
  dom.answerStage.classList.remove('is-active');

  let title = '答えボタンで模範解答を表示します。';
  let detail = 'SAページで目標をTDCしてから、ボタンを押してください。';
  let statusClass = '';
  if (state.generationError && !state.scenario) {
    title = 'シナリオを生成できませんでした。';
    detail = '下の「次のシナリオ」で再試行してください。';
    statusClass = 'is-error';
  } else if (!state.scenario) {
    title = 'Startでシナリオを開始します。';
    detail = 'C2のPICTUREに合わせて目標を選択してください。';
  } else if (!state.c2TargetReceived) {
    title = 'C2のTARGET指示を受信中です。';
    detail = 'PICTUREの内容を確認してください。';
  } else if (state.scenario.sort && !state.sortReceived) {
    title = 'SORT指示を受信中です。';
    detail = 'フライトリーードのSORTを待ってください。';
  } else if (!state.selectedGroupId) {
    title = 'SAページで目標をTDCしてください。';
    detail = 'HAFUをクリックまたはタップ、矢印キーでも選択できます。';
  } else {
    title = '答えボタンで模範解答を表示します。';
    detail = 'C2 targetと照合しながら発音してください。';
  }

  dom.answerIdle.innerHTML = `
    <p class="answer-status ${statusClass}">${escapeHtml(title)}</p>
    <p class="answer-idle">${escapeHtml(detail)}</p>
    <dl class="answer-grid answer-grid--empty" aria-hidden="true">
      <div><dt>Callsign</dt><dd></dd></div>
      <div><dt>Weapon</dt><dd></dd></div>
      <div><dt>Group</dt><dd></dd></div>
      <div><dt>Bullseye</dt><dd></dd></div>
      <div><dt>Altitude</dt><dd></dd></div>
      <div><dt>Declaration</dt><dd></dd></div>
    </dl>
  `;
}

function readingGuideHtml(scenario, selected, targetId = null) {
  const report = validateShotCall(scenario, selected.id, targetId);
  if (!report.ok) return null;
  const answer = report.answer;
  const reading = `${formatCallsignForSpeech(scenario.callsign)}. BULLSEYE ${answer.beDigits}, “${answer.beVoice}”. ${answer.altWords}, “${answer.altWords.toLowerCase()}”.`;
  const bePattern = /(BULLSEYE )([0-9]-[0-9]-[0-9]\/[0-9]+)/;
  const combinedHtml = escapeHtml(answer.combinedText).replace(
    bePattern,
    '$1<span class="nowrap">$2</span>',
  );
  return { reading, combinedHtml };
}

function renderReadingGuide() {
  if (!dom.readingGuideBody) return;
  const scenario = state.scenario;
  const selected = scenario?.groups.find((group) => group.id === state.selectedGroupId);
  const guide =
    scenario && selected
      ? readingGuideHtml(scenario, selected, state.selectedTargetId)
      : null;
  dom.readingGuideBody.innerHTML = guide
    ? `
    <p class="answer-read">読み: ${escapeHtml(guide.reading)}</p>
    <p class="answer-alt"><strong>結合形（AFTTP Ch.V §5d）</strong><br />${guide.combinedHtml}</p>
  `
    : selected
      ? '<p class="answer-read">読み方を生成できませんでした。目標を選び直してください。</p>'
      : `<p class="answer-read"><abbr title="Situational Awareness">SA</abbr>ページで目標を<abbr title="Throttle Designator Controller">TDC</abbr>すると、読み方と結合形を表示します。</p>`;
}

function renderAnswer(
  scenario,
  selected,
  selectedTarget,
  answer,
  groupMatches,
  sortSideMatches,
) {
  const target = scenario.groups.find((group) => group.id === scenario.c2TargetGroupId);
  const targetName = target?.name ?? '---';
  const matches = groupMatches && sortSideMatches;
  const statusClass = matches ? 'is-match' : 'is-miss';
  let matchText = 'C2 target と不一致';
  if (groupMatches && sortSideMatches) {
    matchText = scenario.sort
      ? 'C2 target / L&S target と一致'
      : 'C2 target と一致';
  } else if (groupMatches && !sortSideMatches) {
    matchText = 'C2 target と一致、SORT側が不一致';
  }
  const bePattern = /(BULLSEYE )([0-9]-[0-9]-[0-9]\/[0-9]+)/;
  const answerHtml = escapeHtml(answer.text).replace(
    bePattern,
    '$1<span class="nowrap">$2</span>',
  );
  const sortAck = scenario.sort?.targetGroupId === selected.id ? scenario.sortAck : null;

  dom.answerIdle.hidden = true;
  dom.answerContent.hidden = false;
  dom.answerContent.innerHTML = `
    <p class="answer-status ${statusClass}">${escapeHtml(matchText)}</p>
    ${sortAck ? `<p class="answer-sort"><span class="label">Sort</span> ${escapeHtml(sortAck.text)}</p>` : ''}
    <p class="answer-call">${answerHtml}</p>
    <div class="answer-match">
      <div>
        <div class="answer-match-row">
          <span class="label">C2 target</span>
          <span class="value">${escapeHtml(targetName)}</span>
        </div>
        <div class="answer-match-row">
          <span class="label">TDC</span>
          <span class="value">${escapeHtml(selected.name)}</span>
        </div>
        ${
          scenario.sort
            ? `<div class="answer-match-row">
          <span class="label">SORT</span>
          <span class="value">Expected ${escapeHtml(scenario.sort.playerSide)} / L&S ${escapeHtml(selectedTarget?.side ?? '---')}</span>
        </div>`
            : ''
        }
      </div>
      <span class="match-flag ${statusClass}">${matches ? 'Match' : 'Different'}</span>
    </div>
    <dl class="answer-grid">
      <div><dt>Callsign</dt><dd>${escapeHtml(scenario.callsign)}</dd></div>
      <div><dt>Weapon</dt><dd>FOX 3</dd></div>
      <div><dt>Group</dt><dd>${escapeHtml(selected.name)}</dd></div>
      <div><dt>Bullseye</dt><dd>${escapeHtml(answer.beDigits)}</dd></div>
      <div><dt>Altitude</dt><dd>${escapeHtml(answer.altWords)} / ${escapeHtml(formatAltitudeFull(selected.alt))} ft</dd></div>
      <div><dt>Declaration</dt><dd>HOSTILE</dd></div>
    </dl>
  `;
  dom.answerStage.classList.add('is-active');
}

function setAnswerButtonState(visible) {
  dom.revealBtn.classList.toggle('is-revealed', visible);
  dom.revealBtn.setAttribute('aria-pressed', visible ? 'true' : 'false');
  dom.revealLabel.textContent = visible ? '答えを隠す' : '答えを表示';
}

function showAnswer() {
  if (state.answerVisible) return;
  if (!state.scenario) {
    showToast(
      state.generationError
        ? 'シナリオを生成できませんでした。次のシナリオで再試行してください。'
        : 'シナリオがまだありません。Startを押してください。',
      true,
    );
    return;
  }
  if (!state.c2TargetReceived) {
    showToast('C2のTARGET指示を受信してから確認してください。', true);
    return;
  }
  if (state.scenario.sort && !state.sortReceived) {
    showToast('フライトリーードのSORT指示を待ってください。', true);
    return;
  }
  if (!state.selectedGroupId) {
    showToast('先にSAページで目標をTDCしてください。', true);
    return;
  }
  const selected = state.scenario.groups.find(
    (group) => group.id === state.selectedGroupId,
  );
  if (!selected) return;

  const report = validateShotCall(
    state.scenario,
    selected.id,
    state.selectedTargetId,
  );
  if (!report.ok) {
    console.error('[SHOT CALL VALIDATION] failed', report.errors);
    dom.answerIdle.hidden = true;
    dom.answerContent.hidden = false;
    dom.answerContent.innerHTML = `
      <p class="answer-status is-error">Validation error</p>
      <p class="answer-call">ショットコールを検証できませんでした。</p>
      <dl class="answer-grid">
        <div><dt>Error</dt><dd>${escapeHtml(report.errors.join(', '))}</dd></div>
      </dl>
    `;
    dom.answerStage.classList.add('is-active');
    state.answerVisible = true;
    setAnswerButtonState(true);
    renderChrome();
    showToast('ショットコールの検証に失敗しました', true);
    return;
  }

  state.answerVisible = true;
  const selectedTarget =
    selected.contactTargets?.find(
      (target) => target.id === state.selectedTargetId,
    ) ?? selected.contactTargets?.[0] ?? null;
  const groupMatches = selected.id === state.scenario.c2TargetGroupId;
  const sortSideMatches =
    !state.scenario.sort ||
    selectedTarget?.side === state.scenario.sort.playerSide;
  const matches = groupMatches && sortSideMatches;
  renderAnswer(
    state.scenario,
    selected,
    selectedTarget,
    report.answer,
    groupMatches,
    sortSideMatches,
  );
  setAnswerButtonState(true);
  console.info('[SHOT CALL VALIDATION] OK', {
    group: selected.name,
    target: selectedTarget?.id ?? null,
    be: report.answer.beDigits,
    altitude: selected.alt,
    c2Target: state.scenario.c2TargetName,
    groupMatches,
    sortSideMatches,
    matches,
  });
  renderChrome();
}

function hideAnswer() {
  state.answerVisible = false;
  setAnswerButtonState(false);
  dom.answerStage.classList.remove('is-active');
  dom.answerContent.hidden = true;
  dom.answerContent.innerHTML = '';
  dom.answerIdle.hidden = false;
  renderIdleState();
  renderChrome();
}

function toggleAnswer() {
  if (state.answerVisible) {
    hideAnswer();
  } else {
    showAnswer();
  }
}

function renderChrome() {
  const scenario = state.scenario;
  const selected = scenario?.groups.find(
    (group) => group.id === state.selectedGroupId,
  );

  dom.stripCallsign.textContent = scenario?.callsign ?? 'HORNET 1-2';
  dom.stripHdg.textContent = scenario ? formatBearing3(scenario.ownship.heading) : '---';
  dom.stripAlt.textContent = scenario ? formatAltitudeFull(scenario.ownship.alt) : '25,000';
  dom.stripC2.textContent = scenario?.controller ?? 'GAMBLER';
  dom.saModeLabel.textContent = settings.orientation === 'HDG_UP' ? 'Heading up' : 'North up';

  dom.c2State.classList.remove('is-live', 'is-tx');
  if (state.speaking) {
    dom.c2State.classList.add('is-tx');
    dom.c2StateText.textContent = 'Transmitting';
  } else if (scenario) {
    dom.c2State.classList.add('is-live');
    dom.c2StateText.textContent = 'Linked';
  } else {
    dom.c2StateText.textContent = 'Standby';
  }

  if (!scenario) {
    dom.taskingTarget.textContent = 'Waiting for C2';
    dom.taskingAck.textContent = 'Acknowledgment: none';
  } else if (!state.c2TargetReceived) {
    dom.taskingTarget.textContent = state.speaking ? 'C2 transmitting' : 'Waiting for target';
    dom.taskingAck.textContent = 'Acknowledgment: none';
  } else {
    const targetName = scenario.c2TargetName;
    dom.taskingTarget.textContent = `Target: ${targetName}`;
    dom.taskingAck.textContent = `Acknowledgment: TARGETED ${targetName}`;
  }

  dom.tdcStatus.classList.toggle('has-target', Boolean(selected));
  dom.tdcStatus.textContent = selected ? 'TDC: target' : 'TDC: none';

  const validation = state.validation;
  if (validation) {
    const ok = validation.ok;
    dom.c2Validation.className = `validation ${ok ? 'ok' : 'fail'}`;
    dom.c2ValidationText.textContent = ok
      ? `Comms checked, ${scenario?.groups.length ?? 0} groups`
      : 'Comms check failed';
    dom.c2Validation.title = ok
      ? `TAC C2 post-generation validation OK${
          validation.summary
            ? `, seed ${validation.summary.seed}, ${validation.summary.difficulty}, target ${validation.summary.target}`
            : ''
        }`
      : validation.errors.join('\n');
  } else {
    dom.c2Validation.className = 'validation pending';
    dom.c2ValidationText.textContent = 'Comms check pending';
    dom.c2Validation.title = 'シナリオ生成後にTAC C2コールを自動検証します';
  }

  const highlight = state.answerVisible
    ? {
        active: true,
        selectedGroupId: state.selectedGroupId,
        c2TargetGroupId: scenario?.c2TargetGroupId ?? null,
      }
    : null;

  saPage.setState({
    scenario,
    selectedGroupId: state.selectedGroupId,
    selectedTargetId: state.selectedTargetId,
    orientation: settings.orientation,
    highlight,
  });
  radarPage.setState({
    scenario,
    selectedGroupId: state.selectedGroupId,
    selectedTargetId: state.selectedTargetId,
    highlight,
    expanded: state.radarExpanded,
  });
  const canExpand = Boolean(scenario && state.selectedGroupId);
  dom.radarExp.disabled = !canExpand;
  dom.radarExp.setAttribute('aria-pressed', state.radarExpanded ? 'true' : 'false');

  renderReadingGuide();
  if (!state.answerVisible) renderIdleState();
  if (state.debug) updateDebugPanel();
}

function updateDebugPanel() {
  if (!state.debug) {
    dom.debugPanel.hidden = true;
    return;
  }
  dom.debugPanel.hidden = false;

  if (!state.scenario) {
    dom.debugPanel.innerHTML = `
      <div class="debug-head"><span>TAC C2 debug</span><button type="button" id="debug-close">Close</button></div>
      <div>No scenario</div>
    `;
  } else {
    const scenario = state.scenario;
    const fresh = validateC2Communications(scenario);
    const selectedAnswer = state.selectedGroupId
      ? scenario.contactAnswers?.[state.selectedTargetId] ??
        scenario.answers?.[state.selectedGroupId]
      : null;
    const groupRows = scenario.groups
      .map(
        (group) => `
        <tr>
          <td>${escapeHtml(group.name)}</td>
          <td>${escapeHtml(formatBullseyeDigits(group.be.bearing, group.be.range))}</td>
          <td>${escapeHtml(String(group.alt / 1000))}K</td>
          <td>${escapeHtml(group.trackName)}</td>
          <td>${escapeHtml(group.rangeFromOwn.toFixed(0))}</td>
        </tr>`,
      )
      .join('');
    const messageRows = scenario.radioSequence
      .map(
        (message) => `
        <div><span class="debug-warn">${escapeHtml(RADIO_BADGES[message.kind] ?? message.kind)}</span> ${escapeHtml(message.text)}</div>
        <div class="debug-speak">Speak: ${escapeHtml(message.speak)}</div>`,
      )
      .join('');
    const errorList = fresh.errors.length
      ? `<ul>${fresh.errors.map((error) => `<li class="debug-fail">${escapeHtml(error)}</li>`).join('')}</ul>`
      : '<div class="debug-ok">No errors</div>';
    const warningList = fresh.warnings.length
      ? `<ul>${fresh.warnings.map((error) => `<li class="debug-warn">${escapeHtml(error)}</li>`).join('')}</ul>`
      : '';

    dom.debugPanel.innerHTML = `
      <div class="debug-head"><span>TAC C2 debug</span><button type="button" id="debug-close">Close</button></div>
      <div>Seed ${scenario.seed}, ${escapeHtml(scenario.difficulty)}, ${escapeHtml(scenario.formation.kind)}, target ${escapeHtml(scenario.c2TargetName)}</div>
      <div>Post-check <span class="${fresh.ok ? 'debug-ok' : 'debug-fail'}">${fresh.ok ? 'OK' : 'FAIL'}</span>, selected ${escapeHtml(
        state.selectedGroupId ? scenario.groups.find((group) => group.id === state.selectedGroupId)?.name ?? '---' : 'none',
      )}</div>
      ${errorList}
      ${warningList}
      <table class="debug-table">
        <thead><tr><th>Group</th><th>B/E</th><th>Alt</th><th>Track</th><th>Range</th></tr></thead>
        <tbody>${groupRows}</tbody>
      </table>
      <div>${messageRows}</div>
      <div class="debug-answer">${escapeHtml(selectedAnswer?.text ?? scenario.targetAnswer.text)}</div>
    `;
  }

  dom.debugPanel.querySelector('#debug-close')?.addEventListener('click', () => {
    state.debug = false;
    dom.debugPanel.hidden = true;
  });
}

function startTrainer() {
  if (state.started) return;
  state.started = true;
  if (dom.startDialog.open) dom.startDialog.close();
  speech.refreshVoices();
  netCue.unlock();
  startNewScenario({ first: true });
}

function openHelp() {
  if (!dom.helpDialog.open) dom.helpDialog.showModal();
}

function openSettings() {
  syncSettingsUi();
  if (!dom.settingsDialog.open) dom.settingsDialog.showModal();
}

function startNextScenario() {
  startNewScenario();
}

/* ------------------------------------------------------------------ */
/* Events                                                              */
/* ------------------------------------------------------------------ */

dom.startBtn.addEventListener('click', startTrainer);
dom.helpBtn.addEventListener('click', openHelp);
dom.settingsBtn.addEventListener('click', openSettings);
dom.helpClose.addEventListener('click', () => dom.helpDialog.close());
dom.settingsClose.addEventListener('click', () => dom.settingsDialog.close());
function toggleRadarExp() {
  if (!state.scenario) return;
  if (!state.selectedGroupId) {
    showToast('先にSAページで目標をTDCしてください。', true);
    return;
  }
  state.radarExpanded = !state.radarExpanded;
  renderChrome();
}

dom.nextScenario.addEventListener('click', startNextScenario);
dom.radarExp.addEventListener('click', toggleRadarExp);
dom.replayC2.addEventListener('click', () => {
  if (!state.scenario) {
    showToast('シナリオがありません', true);
    return;
  }
  playC2Sequence({ replay: true });
});
dom.ttsToggle.addEventListener('click', () => setTtsEnabled(!settings.tts));

dom.startDialog.addEventListener('cancel', (event) => {
  event.preventDefault();
});

for (const dialog of [dom.helpDialog, dom.settingsDialog]) {
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
}

dom.difficultyEasy.addEventListener('change', () => {
  if (!dom.difficultyEasy.checked) return;
  settings.difficulty = 'EASY';
  saveSettings();
});

dom.difficultyHard.addEventListener('change', () => {
  if (!dom.difficultyHard.checked) return;
  settings.difficulty = 'HARD';
  saveSettings();
});

dom.orientationHdg.addEventListener('change', () => {
  if (!dom.orientationHdg.checked) return;
  settings.orientation = 'HDG_UP';
  saveSettings();
  renderChrome();
});

dom.orientationNorth.addEventListener('change', () => {
  if (!dom.orientationNorth.checked) return;
  settings.orientation = 'NORTH_UP';
  saveSettings();
  renderChrome();
});

dom.otherFlightEnabled.addEventListener('change', () => {
  settings.otherFlight = dom.otherFlightEnabled.checked;
  saveSettings();
});

dom.ttsEnabled.addEventListener('change', () => {
  setTtsEnabled(dom.ttsEnabled.checked);
});

dom.netCueEnabled.addEventListener('change', () => {
  settings.netCue = dom.netCueEnabled.checked;
  saveSettings();
  if (settings.netCue) netCue.unlock();
});

dom.voiceSelect.addEventListener('change', () => {
  settings.voiceURI = dom.voiceSelect.value;
  saveSettings();
});

dom.flightVoiceSelect.addEventListener('change', () => {
  settings.flightVoiceURI = dom.flightVoiceSelect.value;
  saveSettings();
});

dom.speechRate.addEventListener('input', () => {
  settings.rate = Number(dom.speechRate.value);
  dom.speechRateLabel.value = settings.rate.toFixed(2);
  saveSettings();
});

dom.voiceTest.addEventListener('click', async () => {
  if (!speech.supported) {
    showToast('このブラウザはTTSに対応していません', true);
    return;
  }
  state.c2RunToken += 1;
  state.speaking = false;
  dom.radioLog
    .querySelectorAll('.radio-msg.is-tx')
    .forEach((node) => node.classList.remove('is-tx'));
  netCue.unlock();
  if (settings.netCue) await netCue.play('c2');
  await speech.speak('GAMBLER, radio check.', {}, 'c2');
  if (settings.netCue) await netCue.play('c2');
  await speech.speak('HORNET one one, GAMBLER, radio check.', {}, 'flight');
  if (settings.netCue) await netCue.play('flight');
  await speech.speak('HORNET one two, radio check.', {}, 'flight');
  renderChrome();
});

/* Answer toggle: pointer and native button activation */

dom.revealBtn.addEventListener('click', toggleAnswer);

dom.revealBtn.addEventListener('contextmenu', (event) => {
  event.preventDefault();
});

/* Global keyboard shortcuts */

document.addEventListener('keydown', (event) => {
  if (event.code === 'Space') {
    if (isDialogOpen()) return;
    const tag = document.activeElement?.tagName;
    if (['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON'].includes(tag)) return;
    if (event.repeat) return;
    event.preventDefault();
    toggleAnswer();
    return;
  }

  if (event.key === 'e' || event.key === 'E') {
    if (isDialogOpen()) return;
    const tag = document.activeElement?.tagName;
    if (['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON'].includes(tag)) return;
    if (event.repeat) return;
    event.preventDefault();
    toggleRadarExp();
    return;
  }

  if (event.key === 'n' || event.key === 'N') {
    if (isDialogOpen()) return;
    const tag = document.activeElement?.tagName;
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(tag)) return;
    event.preventDefault();
    startNextScenario();
    return;
  }

  if (event.key === 'Escape' && !isDialogOpen() && state.answerVisible) {
    hideAnswer();
  }
});

window.addEventListener('beforeunload', () => {
  speech.cancel();
});

const resizeObserver = new ResizeObserver(() => {
  saPage.requestRender();
  radarPage.requestRender();
});
resizeObserver.observe(dom.saCanvas);
resizeObserver.observe(dom.radarCanvas);
window.addEventListener('resize', () => {
  saPage.requestRender();
  radarPage.requestRender();
});

/* ------------------------------------------------------------------ */
/* Boot                                                                */
/* ------------------------------------------------------------------ */

syncSettingsUi();
dom.startSub.textContent = !ttsSupported
  ? '音声なしでシナリオを開始'
  : settings.tts
    ? '音声を有効にしてシナリオを開始'
    : '音声オフ、文字のみで開始';
saPage.setState({ scenario: null });
radarPage.setState({ scenario: null });
renderChrome();
if (state.debug) updateDebugPanel();

if (autostart) {
  startTrainer();
} else {
  dom.startDialog.showModal();
}

window.__shootcall = {
  getState: () => state,
  getScenario: () => state.scenario,
  selectGroup,
  selectTarget,
  showAnswer,
  hideAnswer,
  nextScenario: startNextScenario,
  validate: () => (state.scenario ? validateC2Communications(state.scenario) : null),
  radar: () => ({
    tdc: radarPage.getTdcBullseye(),
    ls: radarPage.getLsBullseye(),
  }),
  sa: () => ({
    tdc: saPage.tdcBullseye(),
    freeTdc: { ...saPage.freeTdc },
    selected: saPage.state.selectedGroupId,
  }),
  netCue: () => netCue.log.slice(-10),
};
