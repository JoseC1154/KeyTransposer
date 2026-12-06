// FILE: practice.js
(() => {
  "use strict";
  const NOTE_SPREAD = 420;
  const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
  const uniqueNotes = notes => [...new Set(notes.filter(n => Number.isInteger(n) && n >= 21 && n <= 108))].sort((a, b) => a - b);
  const nextPracticeOffset = (offset, step) => (offset + step) % 12 || 0;
  function transposePracticeNotes(notes, offset, range) {
    const shifted = notes.map(n => n + offset);
    if (!shifted.length) return shifted;
    const bounds = ({ min, max }) => [
      Math.ceil((min - shifted[0]) / 12), Math.floor((max - shifted.at(-1)) / 12),
    ];
    let [low, high] = bounds(range);
    if (low > high) [low, high] = bounds({ min: 21, max: 108 });
    if (low > high) {
      // Only an exceptionally wide voicing cannot fit as a block even on 88 keys.
      // Keep each pitch class playable rather than creating an impossible target.
      return uniqueNotes(shifted.map(n => n < 21 ? n + 12 : n > 108 ? n - 12 : n));
    }
    const octave = clamp(0, low, high) * 12;
    return shifted.map(n => n + octave);
  }
  function sameVoicing(a, b) {
    return a.length > 0 && a.length === b.length && a.every((note, i) => note === b[i]);
  }
  function canCompleteVoicing(notes, expected) {
    const actual = uniqueNotes([...notes]), target = uniqueNotes(expected);
    return actual.length > 0 && actual.length < target.length && actual.every(n => target.includes(n));
  }
  const METERS = {
    "2/4": { count: 2, split: 1, accents: [] },
    "3/4": { count: 3, split: 1, accents: [] },
    "4/4": { count: 4, split: 1, accents: [] },
    "5/4": { count: 5, split: 1, accents: [3] },
    "6/8": { count: 6, split: 3, accents: [3] },
    "7/8": { count: 7, split: 1, accents: [2, 4] },
  };
  const meterFor = name => Object.hasOwn(METERS, name) ? METERS[name] : METERS["4/4"];
  const RHYTHMS = [
    { id: "hits-12", label: "Hit 1 + 2", hits: [1, 2] },
    { id: "hits-34", label: "Hit 3 + 4", hits: [3, 4] },
    { id: "hits-13", label: "Hit 1 + 3", hits: [1, 3] },
    { id: "hits-24", label: "Hit 2 + 4", hits: [2, 4] },
    { id: "hits-1234", label: "Hit all 4", hits: [1, 2, 3, 4], max: 4 },
    { id: "hold-13", label: "Hold 1–3", hits: [1], through: 3 },
  ];
  const rhythmsFor = count => RHYTHMS.filter(r => Math.max(r.through || 0, ...r.hits) <= count && (!r.max || count <= r.max));
  function hitsFor(beat, count, bar, rhythm) {
    return rhythm?.hits || [beat === "rotate" ? bar % count + 1 : clamp(Number(beat) || 1, 1, count)];
  }
  const MAX_TAKE_BARS = 256;
  function capturePosition(plan, beatMode, stamp) {
    const raw = (stamp - plan.start) / plan.step - plan.count;
    const countIndex = Math.round(raw);
    // Don't capture count-in notes. Never pull a note from a different beat.
    if (countIndex < 0 || Math.abs(raw - countIndex) > .46) return null;
    const bar = Math.floor(countIndex / plan.count), beat = countIndex % plan.count + 1;
    if (bar >= MAX_TAKE_BARS || !hitsFor(beatMode, plan.count, bar, plan.rhythm).includes(beat)) return null;
    return { bar, beat, countIndex };
  }
  function makePlan(start, bpm, beat, bars = 8, meter = "4/4") {
    const { count, split, accents } = meterFor(meter);
    const step = 60000 / bpm / split;
    const tolerance = clamp(step * .16, 70, 140);
    const window = Math.min(step * .45, tolerance * 2.4, 280);
    const rhythm = rhythmsFor(count).find(r => r.id === beat);
    const targets = Array.from({ length: bars }, (_, i) => {
      const hits = hitsFor(beat, count, i, rhythm);
      const barStart = start + (i + 1) * count * step;
      return hits.map(hit => ({
        time: barStart + (hit - 1) * step, beat: hit, barIndex: i, result: null,
        releaseAt: rhythm?.through ? barStart + rhythm.through * step : null,
      }));
    }).flat();
    const end = start + (bars + 1) * count * step;
    targets.forEach((target, i) => { target.deadline = targets[i + 1]?.time ?? end; });
    return { start, step, count, bars, rhythm, accents, tolerance, window, targets, end };
  }
  function score(plan, notes, expected, first, last = first) {
    // Stay on the current chord until it passes, or the next chord's beat arrives.
    const target = plan.targets.find(t => !t.result);
    if (!target || first < target.time - plan.window || last >= target.deadline) return null;
    const delta = first - target.time;
    const result = !sameVoicing(uniqueNotes(notes), uniqueNotes(target.notes || expected)) || last - first > NOTE_SPREAD ? "wrong"
      : delta < -plan.tolerance ? "early" : delta > plan.tolerance ? "late" : "on";
    return { target, delta, result };
  }
  function midiMessage(data) {
    if (data?.length !== 3) return null;
    const [status, note, velocity] = data;
    const kind = status & 240;
    if (kind !== 128 && kind !== 144) return null;
    if (note > 127 || velocity > 127) return null;
    return { key: (status & 15) + ":" + note, note, down: kind === 144 && velocity > 0 };
  }
  if (typeof module === "object" && module.exports) {
    module.exports = { makePlan, score, uniqueNotes, midiMessage, NOTE_SPREAD, nextPracticeOffset, transposePracticeNotes, capturePosition };
    return;
  }

  const $ = id => document.getElementById("kt" + id);
  const practice = $("Practice"), dialog = $("MidiDialog");
  const beatStrip = practice.querySelector(".kt-beats");
  let beats = [...beatStrip.children];
  const api = window.KTTransposer;
  const statusText = { on: "On time", wrong: "Wrong chord", miss: "Missed" };
  let audio, audioNodes = new Set(), active = null, runId = 0, frame = 0, launchPending = false;
  let held = new Map(), attempt = null, flushTimer = 0;
  const pedalDown = new Set(), sustained = new Map(), heldAttacks = new Map(), wrongHeld = new Set();
  const sustainFadeMs = 2400;
  const liveVoices = new Map();
  const pianoSwitch = $("PianoSound");
  let pianoSound = false, soundRequest = 0;

  // Live MIDI sound is separate from the example and metronome transport.
  function startLiveVoice(id, note, velocity) {
    if (!pianoSound || audio?.state !== "running") return;
    releaseLiveVoice(id, .055);
    const when = audio.currentTime, gain = audio.createGain();
    const peak = Math.max(.0002, .115 * (velocity / 127) ** 1.35);
    const partials = [["triangle", 1, .7], ["sine", 2, .2], ["sine", 3, .1]];
    const nodes = [];
    for (const [type, multiplier, volume] of partials) {
      const hz = 440 * 2 ** ((note - 69) / 12) * multiplier;
      if (hz > 16000) continue;
      const osc = audio.createOscillator(), partial = audio.createGain();
      osc.type = type;
      osc.frequency.value = hz;
      partial.gain.setValueAtTime(volume, when);
      osc.connect(partial); partial.connect(gain);
      nodes.push({ osc, partial });
      osc.start(when);
    }
    gain.connect(audio.destination);
    gain.gain.setValueAtTime(.0001, when);
    gain.gain.exponentialRampToValueAtTime(peak, when + .008);
    gain.gain.exponentialRampToValueAtTime(Math.max(.0001, peak * .13), when + 3.5);
    const voice = { gain, nodes, when, peak, tail: null };
    liveVoices.set(id, voice);
    // Release is normally scheduled by the controller, not by the practice clock.
  }

  function releaseLiveVoice(id, seconds) {
    const voice = liveVoices.get(id);
    if (!voice) return;
    const time = audio.currentTime, { gain, when, peak, nodes, tail } = voice;
    const elapsed = Math.max(0, time - when);
    const value = tail
      ? tail.value * (.0001 / tail.value) ** clamp((time - tail.time) / tail.seconds, 0, 1)
      : elapsed < .008
        ? .0001 * (peak / .0001) ** (elapsed / .008)
        : peak * (Math.max(.0001, peak * .13) / peak) ** clamp((elapsed - .008) / 3.492, 0, 1);
    const level = Math.max(.0001, value);
    gain.gain.cancelScheduledValues(time);
    gain.gain.setValueAtTime(level, time);
    gain.gain.exponentialRampToValueAtTime(.0001, time + seconds);
    voice.tail = { time, value: level, seconds };
    for (const node of nodes) {
      node.osc.onended = () => {
        node.ended = true;
        node.osc.disconnect(); node.partial.disconnect();
        if (nodes.every(n => n.ended)) {
          gain.disconnect();
          if (liveVoices.get(id) === voice) liveVoices.delete(id);
        }
      };
      if (!node.ended) node.osc.stop(time + seconds + .015);
    }
  }

  function stopLiveVoices() {
    for (const id of liveVoices.keys()) releaseLiveVoice(id, .045);
    liveVoices.clear();
  }
  function clearSustain() {
    pedalDown.clear();
    sustained.clear();
  }
  function processPedal(data, clock) {
    if (data?.length !== 3 || (data[0] & 240) !== 176 || data[1] !== 64) return;
    if (document.hidden) return;
    const channel = data[0] & 15;
    if (data[2] >= 64) pedalDown.add(channel);
    else {
      pedalDown.delete(channel);
      if (active?.take) for (const [key, voice] of active.pedalVoices) if (voice.channel === channel) {
        voice.end = clock;
        active.pedalVoices.delete(key);
      }
      for (const [id, entry] of sustained) if (entry.channel === channel) {
        releaseLiveVoice(id, .10);
        sustained.delete(id);
      }
      paintKeys();
    }
  }
  let access = null, port = null, desired = "", failedPort = null, midiEpoch = 0, portEpoch = 0;
  const midiSize = $("Size"), midiSizePref = "kt_midi_keyboard_size_v1";
  const midiPortPref = "kt_midi_last_input_v1";
  try {
    const saved = localStorage.getItem(midiSizePref);
    if ([...midiSize.options].some(option => option.value === saved)) midiSize.value = saved;
  } catch {}
  function syncMidiLayout() {
    $("PianoSoundLabel").hidden = $("SizeLabel").hidden = !port;
    api.setMidiLayout(port ? Number(midiSize.value) : null);
  }
  const recordChords = $("RecordChords"), recordedTiming = $("RecordedTiming");
  let timingOn = false, timingBank = null;
  const setupKey = "kt_practice_setup_v1";
  let setup = {};
  try {
    const saved = JSON.parse(localStorage.getItem(setupKey));
    if (saved && typeof saved === "object" && !Array.isArray(saved)) setup = saved;
  } catch {}
  const timingByBank = Array.from({length: 12}, (_, bank) => typeof setup.recorded?.[bank] === "boolean"
    ? setup.recorded[bank] : null);
  function rememberSetup() {
    try {
      localStorage.setItem(setupKey, JSON.stringify({
        meter: $("Meter").value, target: $("Target").value, bpm: Number($("Tempo").value),
        measures: $("Measures").value, recorded: timingByBank, wait: waitEnabled(),
      }));
    } catch {}
  }
  let reverseOrder = false;
  let sequence = [], picked = new Set(), displayed = -1, glowBeat = -1, glowUntil = 0, glowSlot = -1, demoNotes = [], guideNotes = [], touchNotes = [], touchUntil = 0;
  let lastVisual = "", lastFeedback = "", waitTouchWrong = false;
  // A round has its own touch selection, separate from the loaded/editor chord.
  let roundMode = null;
  const lane = $("NoteLane");
  const panelKey = "kt_panels_v1";
  let panelPrefs = {};
  try {
    const value = JSON.parse(localStorage.getItem(panelKey));
    if (value && typeof value === "object" && !Array.isArray(value)) panelPrefs = value;
  } catch {}
  const waitSwitch = $("Wait");
  const waitEnabled = () => waitSwitch.getAttribute("aria-pressed") === "true";
  waitSwitch.setAttribute("aria-pressed", String(setup.wait === true));
  waitSwitch.addEventListener("click", () => {
    if (active || launchPending) return;
    waitSwitch.setAttribute("aria-pressed", String(!waitEnabled()));
    rememberSetup();
  });
  function updatePanels() {
    for (const name of ["Practice", "Transpose", "Memory"]) {
      const expanded = panelPrefs[name] !== false;
      $(name + "Body").hidden = !expanded;
      $(name + "Panel").setAttribute("aria-expanded", String(expanded));
      $(name + "Panel").closest(".kt-panel-head").parentElement.classList.toggle("kt-panel-collapsed", !expanded);
    }
    const stopping = !!roundMode || !!active || launchPending;
    $("CompactStop").hidden = !$("PracticeBody").hidden || !stopping;
  }
  for (const name of ["Practice", "Transpose", "Memory"]) {
    $(name + "Panel").addEventListener("click", () => {
      panelPrefs[name] = $(name + "Body").hidden;
      try { localStorage.setItem(panelKey, JSON.stringify(panelPrefs)); } catch {}
      updatePanels();
    });
  }
  $("CompactStop").addEventListener("click", stopTransport);
  updatePanels();

  const lanePlans = new WeakMap(), waitLanePlans = new WeakMap(), laneBars = new Map();
  const laneHorizon = 1800;
  function voicesForLane(plan, wait) {
    const cache = wait ? waitLanePlans : lanePlans;
    if (!cache.has(plan)) cache.set(plan, plan.targets.flatMap(target => exampleNotes(plan, target).map(voice =>
      wait ? {...voice, start:target.time} : voice)));
    return cache.get(plan);
  }
  function paintLane(session, now) {
    const bounds = lane.getBoundingClientRect();
    const piano = document.getElementById("piano");
    const height = bounds.height || 140;
    const visible = new Map();
    const incoming = session.following?.plan;
    for (const plan of incoming ? [session.plan, incoming] : [session.plan]) {
      for (const voice of voicesForLane(plan, session.wait)) {
        if (session.wait && (voice.target.result ||
          (voice.target === session.wait.target && session.wait.matched.has(voice.note)))) continue;
        if (voice.end <= now || voice.start >= now + laneHorizon) continue;
        const key = piano.querySelector(`[data-midi="${voice.note}"]`);
        if (!key) continue;
        const rect = key.getBoundingClientRect();
        const inset = Math.min(4, rect.width * .16);
        const left = rect.left - bounds.left + inset;
        const width = Math.max(2, rect.width - 2 * inset);
        if (bounds.width && (left + width < 0 || left >= bounds.width)) continue;
        const y = time => clamp(height * (1 - (time - now) / laneHorizon), 0, height);
        visible.set(voice, {left, width, top: y(voice.end), height: Math.max(2, y(voice.start) - y(voice.end))});
      }
    }
    for (const [voice, bar] of laneBars) if (!visible.has(voice)) {
      bar.remove();
      laneBars.delete(voice);
    }
    for (const [voice, rect] of visible) {
      let bar = laneBars.get(voice);
      if (!bar) {
        bar = document.createElement("span");
        bar.className = "kt-note-bar";
        bar.dataset.midi = String(voice.note);
        lane.append(bar);
        laneBars.set(voice, bar);
      }
      bar.classList.toggle("at-key", now >= voice.start);
      bar.style.cssText = `left:${rect.left}px;width:${rect.width}px;height:${rect.height}px;transform:translateY(${rect.top}px)`;
    }
  }
  function clearLane() {
    lane.hidden = true;
    lane.replaceChildren();
    laneBars.clear();
  }
  const playingPicks = () => roundMode ? active?.roundPicks : picked;
  function setRoundMode(mode) {
    roundMode = mode;
    document.body.classList.toggle("kt-running-round", !!mode);
    updatePanels();
  }
  const lockedControls = new Set();
  const open = () => !practice.hidden;
  const memoryGrid = document.getElementById("memoryGrid");
  const skippedBanks = new Map();
  const resonatingSlots = new Map();
  function syncSlotResonance() {
    if (!resonatingSlots.size) return;
    const live = new Set(heldAttacks.values());
    const tails = new Map([...sustained.values()].map(note => [note.attack, note.time]));
    for (const [slot, chord] of resonatingSlots) {
      const down = [...chord.attacks].some(attack => live.has(attack));
      const last = Math.max(-Infinity, ...[...chord.attacks].map(attack => tails.get(attack) ?? -Infinity));
      const state = open() && chord.bank === api.bank() ? down ? "held" : Number.isFinite(last) ? "sustain" : "" : "";
      const button = chord.button;
      if (!state) {
        if (button.dataset.ktResonance && glowSlot === slot) {
          glowSlot = -1;
          paintPlayingSlot(-1);
        }
        delete button.dataset.ktResonance;
        button.style.removeProperty("--kt-slot-decay-delay");
        resonatingSlots.delete(slot);
      } else if (button.dataset.ktResonance !== state || (state === "sustain" && last !== chord.last)) {
        button.dataset.ktResonance = state;
        chord.last = last;
        if (state === "sustain") button.style.setProperty("--kt-slot-decay-delay",
          `-${clamp(performance.now() - last, 0, sustainFadeMs)}ms`);
      }
    }
  }
  function clearSlotResonance() {
    for (const {button} of resonatingSlots.values()) {
      delete button.dataset.ktResonance;
      button.style.removeProperty("--kt-slot-decay-delay");
    }
    resonatingSlots.clear();
  }
  let drag = null, suppressClick = null, litSlot = null;
  function paintPlayingSlot(slot, kind) {
    const next = slot > 0 ? memoryGrid.querySelector('[data-slot="' + (slot - 1) + '"]') : null;
    if (litSlot === next && (!next || next.dataset.ktPlaying === kind)) return;
    if (litSlot) {
      delete litSlot.dataset.ktPlaying;
      litSlot.setAttribute("aria-label", "Memory slot " + (Number(litSlot.dataset.slot) + 1));
    }
    litSlot = next;
    if (!next) return;
    next.dataset.ktPlaying = kind;
    next.setAttribute("aria-label", "Memory slot " + slot + (kind === "example" ? ", playing example" : kind === "captured" ? ", chord captured" : ", played correctly"));
  }
  const canSkip = () => open() && !active && !launchPending && !memoryGrid.classList.contains("is-editing");
  const skipSet = () => skippedBanks.get(api.bank());
  const memoryButton = event => event.target.closest?.("button.memBtn[data-slot]");
  function paintSkipped(chords = api.chords()) {
    const skipped = skipSet();
    for (const button of memoryGrid.querySelectorAll(".memBtn")) {
      const index = Number(button.dataset.slot), slot = index + 1;
      const eligible = open() && !!chords[index];
      const off = eligible && (skipped?.has(slot) ?? false);
      button.classList.toggle("kt-skipped", off);
      button.setAttribute("aria-label", "Memory slot " + slot + (off ? ", skipped in practice" : ""));
      if (eligible) button.setAttribute("aria-keyshortcuts", "ArrowDown ArrowUp");
      else button.removeAttribute("aria-keyshortcuts");
    }
  }
  function setSkipped(button, off) {
    if (!canSkip() || !button.classList.contains("filled")) return;
    const slot = Number(button.dataset.slot) + 1;
    let bank = skipSet();
    if (off === !!bank?.has(slot)) return;
    if (off) {
      if (!bank) skippedBanks.set(api.bank(), bank = new Set());
      bank.add(slot);
    } else bank.delete(slot);
    refreshBank();
    if (sequence.length) feedback("Slot " + slot + (off ? " skipped" : " included"));
  }
  function endSlotDrag(event, canceled = false) {
    if (!drag || drag.id !== event.pointerId) return;
    const { button, y, bank, skipped, moved } = drag;
    drag = null;
    button.classList.remove("kt-slot-drag");
    button.style.removeProperty("--kt-slot-y");
    if (!moved || canceled) return;
    suppressClick = button;
    if (canSkip() && bank === api.bank()) {
      const dy = event.clientY - y;
      if (!skipped && dy >= 24) setSkipped(button, true);
      if (skipped && dy <= -24) setSkipped(button, false);
    }
  }
  memoryGrid.addEventListener("pointerdown", event => {
    const button = memoryButton(event);
    if (drag || event.isPrimary === false || event.button !== 0) return;
    suppressClick = null;
    if (!canSkip() || !button?.classList.contains("filled")) return;
    drag = { id: event.pointerId, button, y: event.clientY, x: event.clientX,
      bank: api.bank(), skipped: button.classList.contains("kt-skipped"), moved: false };
    button.setPointerCapture?.(event.pointerId);
  });
  memoryGrid.addEventListener("pointermove", event => {
    if (!drag || drag.id !== event.pointerId) return;
    const dy = event.clientY - drag.y, dx = event.clientX - drag.x;
    if (!drag.moved && Math.abs(dy) > 8 && Math.abs(dy) >= Math.abs(dx)) drag.moved = true;
    if (!drag.moved) return;
    drag.button.classList.add("kt-slot-drag");
    drag.button.style.setProperty("--kt-slot-y", (drag.skipped ? clamp(dy + 5, -20, 8) : clamp(dy, 0, 26)) + "px");
  });
  memoryGrid.addEventListener("pointerup", event => endSlotDrag(event));
  for (const name of ["pointercancel", "lostpointercapture"]) {
    memoryGrid.addEventListener(name, event => endSlotDrag(event, true));
  }
  memoryGrid.addEventListener("click", event => {
    if (!suppressClick || event.detail === 0) return;
    const button = suppressClick;
    suppressClick = null;
    if (memoryButton(event) === button) {
      event.preventDefault();
      event.stopPropagation();
    }
  }, true);
  memoryGrid.addEventListener("keydown", event => {
    const button = memoryButton(event);
    if (!canSkip() || !button?.classList.contains("filled") || !["ArrowDown", "ArrowUp"].includes(event.key)) return;
    event.preventDefault();
    setSkipped(button, event.key === "ArrowDown");
  });
  const hitMode = () => $("Target").value;
  const selectedRhythm = () => rhythmsFor(meterFor($("Meter").value).count).find(r => r.id === hitMode());
  const autoTransposeOn = () => $("AutoTranspose").getAttribute("aria-pressed") === "true";
  const heldNotes = () => [...new Set(held.values())];
  const midiHeld = n => heldNotes().includes(n);
  // Memory-slot audition is octave-flexible; guided practice uses the exact keys shown.
  const outsideChord = (n, chord, exact = false) => !!chord?.length
    && !(exact ? chord.includes(n) : chord.some(key => (n - key) % 12 === 0));
  window.KTPractice = {
    isHeld: midiHeld,
    isOpen: open,
    hideEditorSelection: () => !!roundMode || (open() && picked.size > 0),
    hideLiveHighlights: () => roundMode === "demo",
    notesForSlot() {
      if (!open()) return null;
      const heldPiano = uniqueNotes(heldNotes());
      return picked.size ? uniqueNotes([...picked]) : heldPiano.length ? heldPiano : null;
    },
    beforeSlot() {
      if (active || launchPending) stop("Stopped for chord memory");
    },
    slotLoaded(notes) {
      if (!open()) return;
      picked = new Set(uniqueNotes(notes));
      paintKeys();
    },
    pick(n) {
      if (!open()) return false;
      if (active?.wait) {
        const now = performance.now();
        const wrong = !pendingTarget()?.notes.includes(n);
        if (waitNote(n, now, "on-screen")) {
          waitTouchWrong = wrong;
          touchNotes = [n]; touchUntil = now + 340;
          paintKeys();
          setTimeout(paintKeys, 350);
          soundChord([n], audio.currentTime + .005, .25);
        }
        return true;
      }
      const selection = playingPicks();
      if (selection) {
        if (selection.has(n)) selection.delete(n); else selection.add(n);
        paintKeys();
      }
      return true;
    },
    paintKey(key, n, memoryNotes) {
      const isHeld = midiHeld(n);
      const isPick = open() && !!playingPicks()?.has(n);
      const isTouch = open() && performance.now() < touchUntil && touchNotes.includes(n);
      const guided = roundMode === "practice";
      const idle = !roundMode;
      const wrong = (guided && isHeld && [...wrongHeld].some(key => held.get(key) === n))
        || (guided && (isPick || isTouch) && (active?.wait && isTouch ? waitTouchWrong : outsideChord(n, guideNotes, true)))
        || (idle && (isHeld || isPick || isTouch) && outsideChord(n, memoryNotes, open()));
      let releasedAt = -Infinity, wrongTail = false;
      if (!isHeld) for (const tail of sustained.values()) if (tail.note === n && tail.time >= releasedAt) {
        releasedAt = tail.time;
        wrongTail = guided ? tail.wrong : idle && outsideChord(n, memoryNotes, open());
      }
      const elapsed = performance.now() - releasedAt;
      const showTail = roundMode !== "demo" && Number.isFinite(releasedAt);
      if (showTail && key.dataset.ktRelease !== String(releasedAt)) {
        key.style.setProperty("--kt-sustain-delay", `-${clamp(elapsed, 0, sustainFadeMs)}ms`);
        key.dataset.ktRelease = String(releasedAt);
      }
      if (!showTail) delete key.dataset.ktRelease;
      key.classList.toggle("kt-wrong", wrong);
      key.classList.toggle("kt-wrong-tail", showTail && wrongTail);
      key.classList.toggle("kt-midi-sustain", showTail);
      key.classList.toggle("kt-pick", isPick);
      key.classList.toggle("kt-example", open() && demoNotes.includes(n));
      key.classList.toggle("kt-guide", roundMode === "practice" && !!guideNotes?.includes(n));
      key.classList.toggle("kt-player", isTouch);
    },
  };

  // Opt-in, in-memory trace. No audio, device name, account data, or uploads.
  const traceLimit = 3000;
  const recordSwitch = $("TimingRecord"), downloadTrace = $("TimingDownload");
  let trace = null, recording = false;
  const relativeMs = value => value == null ? null : value - trace.origin;
  const practiceRunning = () => active && !active.demo && !active.listen && !active.take;
  const pendingTarget = () => active.plan.targets.find(t => !t.result);
  const validStamp = (stamp, now) => Number.isFinite(stamp) && stamp > 0 && Math.abs(stamp - now) < 1000;
  function traceEvent(type, fields, time = performance.now()) {
    if (!recording) return;
    if (trace.events.length === traceLimit) {
      trace.events.shift();
      trace.dropped++;
    }
    trace.events.push({ type, atMs: relativeMs(time), ...fields });
    if (downloadTrace.disabled) downloadTrace.disabled = false;
  }
  function traceCapture(type, session, fields = {}, time) {
    if (!recording) return;
    traceEvent(type, { phase: "recording", takeId: session.traceId, ...fields }, time);
  }
  function traceCaptureStart(session, reason) {
    if (!recording) return;
    const {plan, take} = session;
    traceCapture("recording-plan", session, {
      reason, bank: session.bank, bpm: Number($("Tempo").value), meter: take.meter, hitOn: take.hit,
      beatLengthMs: plan.step, countInStartMs: relativeMs(plan.start),
      firstBarMs: relativeMs(plan.start + plan.step * plan.count),
      metronomeStartAudioSec: session.audioStart, beatsPerBar: plan.count,
      captureWindowMs: plan.step * .46, maxRollMs: Math.min(200, plan.step * .43),
      emptySlots: [...session.empty],
    });
  }
  function targetTimes(target) {
    return target ? {
      slot: target.slot, ...(target.recordedBar == null ? {} : {bar: target.recordedBar + 1}), beat: target.beat, expectedMidi: [...target.notes],
      targetMs: relativeMs(target.time), opensMs: relativeMs(target.time - active.plan.window),
      deadlineMs: relativeMs(target.deadline),
      ...(target.releaseAt == null ? {} : { releaseMs: relativeMs(target.releaseAt) }),
    } : null;
  }
  function tracePlan(reason) {
    if (!recording || !practiceRunning()) return;
    const { plan, audioStart, bpm, beat, meter, loop, autoStep } = active;
    const output = audio.getOutputTimestamp?.();
    traceEvent("plan", {
      reason, bpm, hitOn: beat, meter, loop, autoStep, waitMode: !!active.wait, transposeSemitones: plan.offset, beatLengthMs: plan.step,
      onTimeToleranceMs: plan.tolerance, maxChordSpreadMs: NOTE_SPREAD,
      countInStartMs: relativeMs(plan.start),
      metronomeStartAudioSec: audioStart,
      audioOutputSample: output?.performanceTime > 0 ? {
        audioSec: output.contextTime, clockMs: relativeMs(output.performanceTime),
      } : null,
      baseLatencyMs: Number.isFinite(audio.baseLatency) ? audio.baseLatency * 1000 : null,
      outputLatencyMs: Number.isFinite(audio.outputLatency) ? audio.outputLatency * 1000 : null,
      targets: plan.targets.map(targetTimes),
    });
  }
  function traceDecision(target, outcome, reason, notes = [], first, last, source = null) {
    if (!recording) return;
    traceEvent("decision", {
      target: targetTimes(target), source, outcome, reason, playedMidi: uniqueNotes(notes),
      firstMs: relativeMs(first), lastMs: relativeMs(last),
      firstOffsetMs: target && first != null ? first - target.time : null,
      lastOffsetMs: target && last != null ? last - target.time : null,
      spreadMs: first != null && last != null ? last - first : null,
    });
  }
  recordSwitch.checked = false;
  // A mouse tap on Record is usually followed by the Practice shortcut.
  recordSwitch.addEventListener("click", event => {
    if (event.detail > 0) practice.focus({ preventScroll: true });
  });
  recordSwitch.addEventListener("change", () => {
    recording = recordSwitch.checked;
    if (recording) {
      trace = { origin: performance.now(), events: [], dropped: 0 };
      downloadTrace.disabled = true;
      if (active?.take) traceCaptureStart(active, "log enabled mid-take");
      else tracePlan("log enabled during practice");
    }
  });
  downloadTrace.addEventListener("click", () => {
    if (!trace?.events.length) return;
    const data = { format: "keytransposer-practice-timing-v1", droppedEvents: trace.dropped, events: trace.events };
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "keytransposer-timing.json";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  function feedback(message, kind = "") {
    if (lastFeedback === message && $("Feedback").dataset.kind === kind) return;
    lastFeedback = message;
    $("Feedback").textContent = message;
    $("Feedback").dataset.kind = kind;
  }
  function announceMidi(message) { $("MidiStatus").textContent = message; }
  function paintKeys() {
    api.refresh();
    syncSlotResonance();
    $("Play").disabled = !playingPicks()?.size || !sequence.length;
  }
  function syncHeld() {
    paintKeys();
    $("Capture").disabled = !heldNotes().some(n => n >= 21 && n <= 108);
  }

  function displaySlot(index) {
    if (index === displayed) return;
    displayed = index;
    const chords = active?.plan.chords || sequence;
    const current = chords[index], next = chords[index + 1];
    $("Chord").textContent = current ? "Slot " + current.slot + (current.name ? " · " + current.name : "") : "No saved chords";
    $("Next").textContent = next ? "Next: Slot " + next.slot + (next.name ? " · " + next.name : "") : current ? (index + 1) + " of " + chords.length : "";
  }
  function renderBeats(target, pulse = -1, demo = false, played = -1) {
    const state = [target, pulse, demo, played].join();
    if (state === lastVisual) return;
    lastVisual = state;
    beats.forEach((el, i) => {
      el.classList.toggle("target", i === target);
      el.classList.toggle("pulse", i === pulse);
      el.classList.toggle("example", demo && i === target);
      el.classList.toggle("played", i === played);
      el.setAttribute("aria-label", ($("Meter").value.endsWith("/8") ? "Count " : "Beat ") + (i + 1) + (i === target ? ", target" : ""));
    });
  }
  function renderResults(plan) {
    $("Results").replaceChildren(...(plan?.targets || []).map(t => {
      const el = document.createElement("span");
      el.className = t.result || "";
      el.textContent = ({on:"✓",early:"‹",late:"›",wrong:"×",miss:"·"})[t.result] || t.slot;
      const status = t.timing && t.timing !== "on" ? "Correct, " + t.timing : statusText[t.result] || "pending";
      el.setAttribute("aria-label", "Slot " + t.slot + ": " + status);
      return el;
    }));
  }
  function refreshMeter() {
    const value = $("Meter").value;
    const { count, split } = meterFor(value);
    const eighths = value.endsWith("/8");
    const mode = hitMode();
    const label = eighths ? "Count" : "Beat";
    $("Target").replaceChildren(...Array.from({length:count}, (_, i) => new Option(label + " " + (i + 1), String(i + 1))), new Option("Rotate 1–" + count, "rotate"));
    const choices = rhythmsFor(count);
    if (choices.length) {
      const group = document.createElement("optgroup");
      group.label = "Rhythm patterns";
      group.append(...choices.map(r => new Option(r.label, r.id)));
      $("Target").append(group);
    }
    $("Target").value = mode === "rotate" || choices.some(r => r.id === mode) ? mode : String(Math.min(Number(mode) || 1, count));
    $("TempoLabel").textContent = split === 3 ? "BPM (♩.)" : eighths ? "BPM (♪)" : "BPM";
    beats = Array.from({length:count}, (_, i) => {
      const el = document.createElement("span");
      el.textContent = i + 1;
      return el;
    });
    beatStrip.style.setProperty("--kt-count", count);
    beatStrip.setAttribute("aria-label", count + (eighths ? " counts per bar" : " beats per bar"));
    beatStrip.replaceChildren(...beats);
    lastVisual = "";
    refreshIdle();
  }
  function refreshIdle() {
    const rhythm = selectedRhythm();
    for (const [i, el] of beats.entries()) {
      el.classList.toggle("rhythm-hit", !!rhythm?.hits.includes(i + 1));
      el.classList.toggle("rhythm-hold", !!(rhythm?.through && i > 0 && i < rhythm.through));
    }
    renderBeats(rhythm ? rhythm.hits[0] - 1 : hitMode() === "rotate" ? 0 : Number(hitMode()) - 1);
  }
  function resetAttempt() {
    attempt = null;
    clearTimeout(flushTimer);
  }
  function stopSound() {
    for (const oscillator of audioNodes) {
      try { oscillator.stop(); oscillator.disconnect(); } catch {}
    }
    audioNodes.clear();
  }
  function lockExistingControls() {
    for (const button of document.querySelectorAll("#btnClear, #btnMenu, #ktTransposeBody button")) {
      if (!button.disabled) {
        button.disabled = true;
        lockedControls.add(button);
      }
    }
  }
  function stop(message = "", keepResonance = false) {
    if (!keepResonance) clearSlotResonance();
    runId++;
    launchPending = false;
    cancelAnimationFrame(frame);
    if (recording && practiceRunning()) traceEvent("stop", { reason: message || "practice closed" });
    if (active?.take && !active.finishing) traceCapture("recording-stop", active, {
      outcome: "discarded", reason: message || "transport closed", capturedChords: active.take.events.length,
    });
    const wasTransposing = !!active?.autoStep;
    recordChords.disabled = false;
    recordChords.setAttribute("aria-pressed", "false");
    recordChords.textContent = "Record chords";
    recordChords.title = "Record MIDI chords on the selected beats";
    recordedTiming.disabled = false;
    active = null;
    clearLane();
    api.previewMemorySlots?.();
    if (wasTransposing) { displayed = -1; displaySlot(0); }
    setRoundMode(null);
    wrongHeld.clear();
    for (const button of lockedControls) button.disabled = false;
    lockedControls.clear();
    stopSound();
    resetAttempt();
    demoNotes = []; guideNotes = []; touchNotes = []; touchUntil = 0;
    glowBeat = -1; glowUntil = 0; glowSlot = -1;
    paintPlayingSlot(-1);
    for (const id of ["Tempo", "Target", "Meter", "Measures"]) $(id).disabled = false;
    $("Demo").disabled = $("Start").disabled = !sequence.length;
    $("Stop").hidden = true;
    $("Click").disabled = false;
    waitSwitch.disabled = false;
    $("Loop").disabled = $("Reverse").disabled = $("AutoTranspose").disabled = $("TransposeStep").disabled = false;
    $("Click").setAttribute("aria-pressed", "false");
    $("Click").textContent = "Metronome";
    refreshIdle();
    syncHeld();
    if (message) feedback(message);
  }
  function closePractice() {
    stop();
    practice.hidden = true;
    $("Open").setAttribute("aria-expanded", "false");
    document.body.classList.remove("kt-practicing");
    paintSkipped();
    syncHeld();
    $("Open").focus({ preventScroll: true });
  }
  function selectedTake() {
    if (!timingOn) return null;
    const take = api.recordedTake();
    if (!take) return null;
    const events = take.events.filter(e => sequence.some(c => c.slot === e.slot));
    return events.length ? {...take, events} : null;
  }
  function measureBounds(take = selectedTake()) {
    return { min: Math.max(1, take ? take.events.at(-1).bar + 1 : sequence.length),
      natural: Math.max(1, take?.bars ?? sequence.length) };
  }
  function passMeasures(take, normalize = false) {
    const input = $("Measures"), {min, natural} = measureBounds(take);
    if (normalize) for (const option of input.options) {
      option.disabled = !!option.value && Number(option.value) < min;
    }
    const raw = input.value ? Number(input.value) : NaN;
    if (!Number.isFinite(raw)) return natural;
    const count = clamp(Math.round(raw), min, MAX_TAKE_BARS);
    if (normalize) input.value = count;
    return count;
  }
  function selectOption(control, value) {
    if ([...control.options].some(o => o.value === value)) control.value = value;
  }
  function applyTakeRhythm(take) {
    $("Meter").value = take.meter;
    refreshMeter();
    selectOption($("Target"), take.hit);
    refreshIdle();
  }
  function refreshTakeToggle() {
    const bank = api.bank(), take = api.recordedTake();
    if (timingBank !== bank) {
      timingBank = bank;
      timingOn = !!take && timingByBank[bank] !== false;
      if (timingOn) applyTakeRhythm(take);
    }
    if (!take) timingOn = false;
    recordedTiming.hidden = !take || !take.events.some(e => sequence.some(c => c.slot === e.slot));
    recordedTiming.setAttribute("aria-pressed", String(timingOn && !recordedTiming.hidden));
    passMeasures(selectedTake(), true);
  }
  function useRecordedTiming(take) {
    timingBank = api.bank();
    timingOn = !!take;
    // Choosing a different beat or meter only overrides an existing take in this bank.
    if (take || api.recordedTake()) timingByBank[timingBank] = timingOn;
    if (take) applyTakeRhythm(take);
    refreshTakeToggle();
    rememberSetup();
    if (take) feedback("Recorded timing · " + take.bars + (take.bars === 1 ? " bar" : " bars"));
  }
  function refreshBank() {
    if (!open() || active || launchPending) return;
    const chords = api.chords();
    const lastSlot = Math.max(1, api.visibleMemorySlots?.() ?? chords.length);
    $("Reverse").textContent = reverseOrder ? lastSlot + " → 1" : "1 → " + lastSlot;
    const skipped = skipSet();
    if (skipped) for (const slot of skipped) if (!chords[slot - 1]) skipped.delete(slot);
    paintSkipped(chords);
    syncSlotResonance();
    const next = chords.filter(c => c && !skipped?.has(c.slot))
      .map(c => ({ ...c, notes: uniqueNotes(c.notes) })).filter(c => c.notes.length);
    if (reverseOrder) next.reverse();
    if (JSON.stringify(next) === JSON.stringify(sequence) && displayed >= 0) {
      refreshTakeToggle();
      return;
    }
    sequence = next;
    refreshTakeToggle();
    displayed = -1;
    displaySlot(0);
    renderResults();
    $("Demo").disabled = $("Start").disabled = !sequence.length;
    feedback(sequence.length ? "Choose Example or Start" : skipped?.size ? "Drag a red slot up to include it." : "Save a chord in a memory slot first.");
    paintKeys();
  }
  window.KTPractice.bankChanged = refreshBank;
  function openPractice() {
    practice.hidden = false;
    $("Open").setAttribute("aria-expanded", "true");
    document.body.classList.add("kt-practicing");
    picked.clear();
    displayed = -1;
    refreshBank();
    refreshIdle();
  }
  async function unlockAudio() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) throw new Error("Audio unavailable");
    audio ||= new Audio();
    if (audio.state !== "running") await audio.resume();
    if (audio.state !== "running") throw new Error("Audio not running");
  }
  function tone(hz, when, duration, volume, type = "sine", sustain = false) {
    const osc = audio.createOscillator(), gain = audio.createGain();
    osc.type = type; osc.frequency.value = hz;
    gain.gain.setValueAtTime(.0001, when);
    gain.gain.exponentialRampToValueAtTime(volume, when + .009);
    if (sustain) gain.gain.setValueAtTime(volume, when + Math.max(.009, duration - .045));
    gain.gain.exponentialRampToValueAtTime(.0001, when + duration);
    osc.connect(gain); gain.connect(audio.destination);
    audioNodes.add(osc);
    osc.onended = () => { audioNodes.delete(osc); osc.disconnect(); gain.disconnect(); };
    osc.start(when); osc.stop(when + duration + .01);
  }
  function scheduleClick(plan, index, when) {
    const position = index % plan.count;
    const accent = plan.accents.includes(position);
    tone(position === 0 ? 1400 : accent ? 1150 : 900, when, .055,
      position === 0 ? .28 : accent ? .22 : .17, "triangle");
  }
  function playRetryCue(kind) {
    const when = audio.currentTime + .012;
    if (kind === "wrong") {
      // A low, descending double buzz contrasts with the high metronome click.
      tone(494, when, .13, .38, "triangle");
      tone(330, when + .16, .16, .38, "triangle");
    } else if (kind === "miss") {
      // Two equal pulses signal that the window ran out.
      tone(660, when, .095, .39, "triangle");
      tone(660, when + .17, .095, .39, "triangle");
    } else {
      return 0;
    }
    return .38; // Let the cue finish before the new count-in.
  }
  function clocks(lead = .14) {
    const audioStart = audio.currentTime + lead;
    const out = audio.getOutputTimestamp?.();
    const offset = out?.performanceTime > 0 ? out.performanceTime + (audioStart - out.contextTime) * 1000 - performance.now() : lead * 1000;
    const start = performance.now() + (offset > 0 && offset < (lead + .36) * 1000 ? offset : lead * 1000);
    return { audioStart, start };
  }
  let lastTap = null;
  let tapIntervals = [];
  function resetTempoTaps() {
    lastTap = null;
    tapIntervals = [];
  }
  function setTempo(value, save = true) {
    const bpm = clamp(Math.round(Number(value) || 72), 40, 160);
    const button = $("Tempo");
    button.value = bpm;
    button.textContent = "Tap · " + bpm;
    button.setAttribute("aria-label", "Tap tempo, " + bpm + " BPM");
    if (save) rememberSetup();
    return bpm;
  }
  function practiceTempo() {
    resetTempoTaps();
    return setTempo($("Tempo").value, false);
  }
  $("Tempo").addEventListener("click", () => {
    const now = performance.now();
    const gap = lastTap === null ? Infinity : now - lastTap;
    if (gap < 200) return; // Ignore bounce without shifting the actual beat.
    lastTap = now;
    if (gap > 2000) {
      tapIntervals = [];
      return;
    }
    tapIntervals.push(gap);
    if (tapIntervals.length > 5) tapIntervals.shift();
    const ordered = [...tapIntervals].sort((a, b) => a - b);
    const median = (ordered[Math.floor((ordered.length - 1) / 2)] + ordered[Math.floor(ordered.length / 2)]) / 2;
    setTempo(60000 / median);
  });
  $("Tempo").addEventListener("keydown", event => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    resetTempoTaps();
    setTempo(Number($("Tempo").value) + (event.key === "ArrowUp" ? 1 : -1));
  });
  async function listen() {
    if (active?.listen || $("Click").getAttribute("aria-pressed") === "true") {
      stop("Metronome stopped");
      return;
    }
    if (active || launchPending) return;
    const token = ++runId;
    launchPending = true;
    $("Demo").disabled = $("Start").disabled = true;
    $("Click").setAttribute("aria-pressed", "true");
    $("Click").textContent = "Stop click";
    updatePanels();
    recordChords.disabled = recordedTiming.disabled = true;
    $("Reverse").disabled = true;
    for (const id of ["Tempo", "Target", "Meter", "Measures"]) $(id).disabled = true;
    try {
      await unlockAudio();
      if (token !== runId || !open()) return;
      stopSound();
      const bpm = practiceTempo();
      const { audioStart, start } = clocks();
      const plan = makePlan(start, bpm, "1", 1, $("Meter").value);
      active = { listen:true, plan, audioStart, nextClick:0 };
      feedback("Metronome on");
      tick();
    } catch {
      if (token === runId) stop("Audio unavailable. Try Metronome again.");
    } finally {
      if (token === runId) launchPending = false;
    }
  }
  function tickClick(session, now, target = 0) {
    const {plan, audioStart} = session;
    const index = Math.floor((now - plan.start) / plan.step);
    renderBeats(target, index >= 0 ? index % plan.count : -1);
    // Queue ahead on the audio clock; never play a burst of missed clicks after a stalled frame.
    const elapsed = (audio.currentTime - audioStart) * 1000;
    session.nextClick = Math.max(session.nextClick, Math.ceil(elapsed / plan.step));
    const horizon = elapsed + 230;
    while (session.nextClick * plan.step < horizon) {
      const n = session.nextClick++;
      scheduleClick(plan, n, audioStart + n * plan.step / 1000);
    }
  }
  function flushCapturedChord(session) {
    const batch = session.batch;
    session.batch = null;
    if (!batch || session.take.events.length >= session.empty.length) return;
    const {bar, beat, notes} = batch;
    const slot = session.empty[session.take.events.length];
    api.previewMemorySlots?.(slot);
    session.take.events.push({slot, bar, beat, notes: uniqueNotes([...notes]), first: batch.first, voices: [...batch.voices.values()]});
    if (recording) traceCapture("chord-captured", session, {
      slot, bar: bar + 1, beat, midi: uniqueNotes([...notes]),
      targetMs: relativeMs(session.plan.start + (session.plan.count + batch.countIndex) * session.plan.step),
      firstInputMs: relativeMs(batch.first),
      notes: [...batch.voices.values()].map(v => ({midi:v.note, inputMs:relativeMs(v.start)})),
    });
    session.lastPosition = batch.countIndex;
    session.glowUntil = performance.now() + 420;
    paintPlayingSlot(slot, "captured");
    feedback(session.take.events.length === session.empty.length
      ? "Slots full · press Stop to save"
      : "Captured Slot " + slot + " · Bar " + (bar + 1), "on");
  }
  function collectChord(session, msg, clock, attack) {
    const {note, key} = msg;
    const addVoice = batch => {
      if (batch.voices.has(note)) return "duplicate pitch in chord";
      const voice = {note, start: clock, end: null, channel: Number(key.split(":")[0])};
      batch.notes.add(note);
      batch.voices.set(note, voice);
      session.keyVoices.set(attack, voice);
      return "collected";
    };
    if (note < 21 || note > 108) return "outside piano range";
    if (session.take.events.length >= session.empty.length) return "no slots available";
    const pos = capturePosition(session.plan, session.take.hit, clock);
    if (session.batch && clock >= session.batch.first && clock <= session.batch.until
      && (!pos || pos.countIndex <= session.batch.countIndex)) {
      return addVoice(session.batch);
    }
    if (!pos) {
      const pulse = (clock - session.plan.start) / session.plan.step - session.plan.count;
      if (Math.round(pulse) < 0) return "count-in";
      if (Math.round(pulse) >= MAX_TAKE_BARS * session.plan.count) return "take limit reached";
      return Math.abs(pulse - Math.round(pulse)) > .46 ? "outside capture window" : "not a selected hit beat";
    }
    if (pos.countIndex <= (session.batch?.countIndex ?? session.lastPosition)) return "beat already captured";
    flushCapturedChord(session);
    if (session.take.events.length >= session.empty.length) return "no slots available";
    session.batch = {...pos, first: clock, until: clock + Math.min(200, session.plan.step * .43), notes: new Set(), voices: new Map()};
    return addVoice(session.batch);
  }
  function tickRecording(session, now) {
    const {plan, take} = session;
    const index = Math.floor((now - plan.start) / plan.step);
    const bar = Math.floor(index / plan.count) - 1;
    const pulse = index < 0 ? -1 : index % plan.count;
    const hits = hitsFor(take.hit, plan.count, Math.max(0, bar), plan.rhythm);
    const next = hits.find(beat => beat - 1 >= pulse) ?? hits[0];
    for (const [i, el] of beats.entries()) el.classList.toggle("rhythm-hit", hits.includes(i + 1));
    tickClick(session, now, next - 1);
    if (bar >= 0 && !session.go) { session.go = true; feedback("Recording · Stop to save"); }
    if (session.batch && now >= session.batch.until + 24) flushCapturedChord(session);
    if (now >= session.glowUntil) paintPlayingSlot(-1);
    if (bar >= MAX_TAKE_BARS && !session.atLimit) {
      session.atLimit = true;
      feedback("Take limit reached · Stop to save");
    }
  }
  function stopTransport() {
    const session = active;
    if (!session?.take) return stop("Stopped");
    flushCapturedChord(session);
    const {take, plan, bank} = session;
    const last = take.events.at(-1), stoppedAt = performance.now();
    const bars = Math.min(MAX_TAKE_BARS, Math.max((last?.bar ?? 0) + 1,
      Math.floor((stoppedAt - plan.start) / (plan.count * plan.step))));
    session.finishing = true;
    stop();
    if (!last) {
      traceCapture("recording-stop", session, {outcome: "empty", bars}, stoppedAt);
      return feedback("No chords captured");
    }
    const events = take.events.map(({first, voices, ...event}) => ({...event, voices: voices.map(v => [
      v.note,
      Math.round(Math.max(0, (v.start - first) / plan.step) * 10000) / 10000,
      Math.round(clamp(((v.end ?? stoppedAt) - v.start) / plan.step, .02, bars * plan.count) * 10000) / 10000,
    ])}));
    const saved = api.saveRecordedTake(bank, {...take, bars, events});
    traceCapture("recording-stop", session, {
      outcome: saved ? "saved" : "save failed", bars, capturedChords: events.length,
      savedSlots: saved ? events.map(({slot, bar, beat, notes, voices}) => ({
        slot, bar: bar + 1, beat, midi: notes, voices: voices.map(([midi, delayBeats, durationBeats]) =>
          ({midi, delayBeats, durationBeats})),
      })) : [],
    }, stoppedAt);
    if (!saved) return feedback("Could not save · existing slots unchanged");
    useRecordedTiming(api.recordedTake());
    feedback(take.events.length + (take.events.length === 1 ? " chord" : " chords") + " saved · " + bars + (bars === 1 ? " bar" : " bars"), "on");
  }
  async function toggleRecording() {
    if (roundMode === "record") { stopTransport(); return; }
    if (!open() || active || launchPending) return;
    if (!port) { feedback("Connect MIDI to record chords"); return; }
    const chords = api.chords();
    const empty = chords.flatMap((chord, i) => chord ? [] : [i + 1]);
    for (let slot = chords.length + 1; slot <= api.maxMemorySlots; slot++) empty.push(slot);
    if (!empty.length) { feedback("Bank is full · use another bank or clear a slot"); return; }
    const token = ++runId, bank = api.bank();
    launchPending = true;
    setRoundMode("record");
    lockExistingControls();
    for (const button of document.querySelectorAll("#bankSelector button, #memoryGrid button, .slot-tools button")) {
      if (!button.disabled) { button.disabled = true; lockedControls.add(button); }
    }
    for (const id of ["Demo", "Start", "Click", "Tempo", "Target", "Meter", "Measures", "Loop", "Reverse", "AutoTranspose", "TransposeStep", "RecordedTiming"]) $(id).disabled = true;
    recordChords.setAttribute("aria-pressed", "true");
    recordChords.textContent = "Stop recording";
    recordChords.title = "Stop and save the captured chords";
    paintKeys();
    try {
      await unlockAudio();
      if (token !== runId || !open() || bank !== api.bank()) return;
      const meter = $("Meter").value, hit = hitMode(), bpm = practiceTempo();
      const { audioStart, start } = clocks();
      const plan = makePlan(start, bpm, hit, 1, meter);
      active = { take: {meter, hit, events: []}, plan, audioStart, nextClick: 0, empty, bank, batch: null, lastPosition: -1, glowUntil: 0, keyVoices: new Map(), pedalVoices: new Map() };
      active.traceId = token;
      traceCaptureStart(active, "start");
      renderResults();
      feedback("Count in · 1 bar");
      tick();
    } catch {
      if (token === runId) stop("Audio unavailable. Try Record chords again.");
    } finally {
      if (token === runId) launchPending = false;
    }
  }
  function soundChord(notes, when, length, sustain = false) {
    for (const n of notes) tone(440 * 2 ** ((n - 69) / 12), when, length, .21 / notes.length, "triangle", sustain);
  }
  function exampleNotes(plan, target) {
    if (target.voices?.length) return target.voices.flatMap(([note, delay, length]) => {
      const start = target.time + delay * plan.step;
      const end = Math.min(plan.end, start + Math.max(35, length * plan.step));
      return end - start >= 12 ? [{note, start, end, held:true, target}] : [];
    });
    const end = target.releaseAt ?? target.time + Math.min(460, plan.step * .72);
    return target.notes.map(note => ({note, start: target.time, end, held: target.releaseAt != null, target}));
  }
  function updatePracticeGuide(plan) {
    const next = plan.targets.findIndex(t => !t.result);
    const notes = next < 0 ? null : plan.targets[next].notes;
    if (guideNotes !== notes) {
      active.roundPicks.clear();
      touchNotes = []; touchUntil = 0;
      guideNotes = notes;
      paintKeys();
    }
    displaySlot((plan.targets[next] || plan.targets.at(-1)).barIndex);
    return next;
  }
  function result(data, attacks) {
    const { target, result, delta } = data;
    if (result === "wrong") {
      startRound(false, statusText.wrong, "wrong");
      return true;
    }
    resetAttempt();
    target.result = "on";
    target.timing = result;
    const label = result === "on" ? statusText.on
      : "Correct · " + Math.round(Math.abs(delta)) + " ms " + result;
    glowBeat = target.beat - 1;
    glowSlot = target.slot;
    paintPlayingSlot(glowSlot, "played");
    if (attacks?.size && litSlot) {
      resonatingSlots.set(glowSlot, { button: litSlot, attacks, bank: api.bank(), last: null });
      syncSlotResonance();
    }
    glowUntil = Math.max(performance.now(), target.time) + 340;
    feedback(label, "on");
    if (active.loop && !active.wait && !active.plan.waitForEnd && active.plan.targets.every(t => t.result)) advancePass(active);
    renderResults(active.plan);
    const next = updatePracticeGuide(active.plan);
    const index = Math.floor((performance.now() - (active.wait?.offset ?? 0) - active.plan.start) / active.plan.step);
    const pulse = index < 0 ? -1 : index % active.plan.count;
    renderBeats(next < 0 ? -1 : active.plan.targets[next].beat - 1, pulse, false, glowBeat);
    return false;
  }
  function finishHold(clock) {
    const hold = active?.holding;
    if (!hold || clock < hold.until) return false;
    active.holding = null;
    traceDecision(hold.scored.target, hold.scored.result, "held through target counts",
      hold.notes, hold.first, hold.last, "midi");
    result(hold.scored, hold.attacks);
    return true;
  }
  function failHold(target, notes, first, last, message = "Released too soon") {
    traceDecision(target, "wrong", message.toLowerCase(), notes, first, last, "midi");
    startRound(false, message, "wrong");
    return true;
  }
  function submit(notes, first, last, attacks, source = "midi") {
    if (!practiceRunning()) return;
    if (selectedRhythm()?.through && source !== "midi") {
      feedback("Use MIDI to hold the chord");
      return;
    }
    const scored = score(active.plan, notes, [], first, last);
    if (scored) {
      if (scored.result !== "wrong" && scored.target.releaseAt != null) {
        const until = scored.target.releaseAt - active.plan.tolerance / 2;
        if (first > scored.target.time + active.plan.window) {
          return failHold(scored.target, notes, first, last, "Start the hold on 1");
        }
        const stillHeld = new Set(heldAttacks.values());
        if (last >= until || ![...attacks].every(attack => stillHeld.has(attack))) {
          return failHold(scored.target, notes, first, last);
        }
        active.holding = { scored, notes, first, last, attacks, until };
        feedback("Hold through " + active.plan.rhythm.through);
        finishHold(performance.now());
        return false;
      }
      if (recording) traceDecision(scored.target, scored.result,
        scored.result !== "wrong" ? "matched"
          : !sameVoicing(uniqueNotes(notes), scored.target.notes) ? "notes or voicing differ" : "notes spread too far apart",
        notes, first, last, source);
      return result(scored, attacks);
    }
    const target = pendingTarget();
    const expired = target && last >= target.deadline;
    if (recording) traceDecision(target, expired ? "miss" : "ignored",
      !target ? "no pending chord" : expired ? "chord reached cutoff" : "started before window",
      notes, first, last, source);
    if (expired) {
      startRound(false, statusText.miss, "miss");
      return true;
    }
    if (target && first >= active.plan.start + (active.plan.count - .5) * active.plan.step
      && !active.plan.targets.some(t => t.result && Math.abs(first - t.time) < active.plan.step * .5)) {
      feedback("Aim for the outlined beat");
    }
  }
  function flushAttempt() {
    if (!attempt) return;
    const batch = attempt;
    attempt = null;
    clearTimeout(flushTimer);
    return submit([...batch.notes], batch.first, batch.last, batch.attacks);
  }
  function processNote(msg, clock, velocity, receivedAt, stamp) {
    const traceNote = recording && practiceRunning();
    const logNote = reason => {
      if (!traceNote) return;
      const target = pendingTarget();
      traceEvent(msg.down ? "note-on" : "note-off", {
        midi: msg.note, channel: Number(msg.key.split(":")[0]) + 1, velocity, reason,
        inputMs: relativeMs(clock), receivedMs: relativeMs(receivedAt),
        timestampSource: validStamp(stamp, receivedAt) ? "MIDI event" : "handler clock",
        receiveDelayMs: receivedAt - clock, slot: target?.slot ?? null,
        targetMs: relativeMs(target?.time), offsetMs: target ? clock - target.time : null,
      }, receivedAt);
    };
    if (!msg.down) {
      logNote(held.has(msg.key) ? "released" : "not held");
      const channel = Number(msg.key.split(":")[0]);
      const wasHeld = held.has(msg.key);
      if (wasHeld && pedalDown.has(channel)) {
        sustained.set(msg.key, { note: msg.note, channel, time: performance.now(), attack: heldAttacks.get(msg.key), wrong: wrongHeld.has(msg.key) });
        releaseLiveVoice(msg.key, sustainFadeMs / 1000);
      } else if (wasHeld) releaseLiveVoice(msg.key, .13);
      const releasedAttack = heldAttacks.get(msg.key);
      if (active?.take) {
        const voice = active.keyVoices.get(releasedAttack);
        if (voice) {
          if (recording) traceCapture("recording-release", active, {midi: voice.note, channel: channel + 1,
            keyReleaseMs: relativeMs(clock), pedalHeld: pedalDown.has(channel)});
          active.keyVoices.delete(releasedAttack);
          if (pedalDown.has(channel)) active.pedalVoices.set(msg.key, voice);
          else voice.end = clock;
        }
      }
      const incompleteHold = active?.holding;
      finishHold(clock);
      held.delete(msg.key);
      wrongHeld.delete(msg.key);
      heldAttacks.delete(msg.key);
      if (incompleteHold && active.holding === incompleteHold && incompleteHold.attacks.has(releasedAttack)) {
        failHold(incompleteHold.scored.target, incompleteHold.notes, incompleteHold.first, incompleteHold.last);
      }
      if (attempt?.down.delete(releasedAttack) && !attempt.down.size) {
        // Only releases from this chord matter. Older held notes and pedal tails are separate.
        const target = active?.plan.targets.find(t => !t.result);
        const canRoll = attempt && target && clock < target.deadline
          && clock - attempt.first < NOTE_SPREAD && canCompleteVoicing(attempt.notes, target.notes);
        if (!canRoll) flushAttempt();
      }
      syncHeld();
      return;
    }
    if (held.has(msg.key) || document.hidden) {
      logNote(document.hidden ? "tab hidden" : "duplicate note-on");
      return;
    }
    sustained.delete(msg.key);
    held.set(msg.key, msg.note);
    if (practiceRunning() && outsideChord(msg.note, pendingTarget()?.notes, true)) wrongHeld.add(msg.key);
    const attack = Symbol();
    heldAttacks.set(msg.key, attack);
    startLiveVoice(msg.key, msg.note, velocity);
    syncHeld();
    if (active?.take) {
      const prior = active.pedalVoices.get(msg.key);
      if (prior) { prior.end = clock; active.pedalVoices.delete(msg.key); }
      const reason = collectChord(active, msg, clock, attack);
      if (recording) {
        const pos = capturePosition(active.plan, active.take.hit, clock);
        traceCapture("recording-note-decision", active, {midi:msg.note, inputMs:relativeMs(clock), reason,
          candidate: pos ? {bar:pos.bar + 1, beat:pos.beat,
            offsetMs:clock - (active.plan.start + (active.plan.count + pos.countIndex) * active.plan.step)} : null,
          collectedFor: reason === "collected" ? {bar:active.batch.bar + 1, beat:active.batch.beat} : null,
        });
      }
      return;
    }
    if (!practiceRunning()) return;
    if (active.wait) {
      logNote("wait mode");
      waitNote(msg.note, clock, "midi", attack);
      return;
    }
    finishHold(clock);
    if (active.holding) {
      logNote("holding chord");
      return;
    }
    const target = pendingTarget();
    if (attempt && (clock - attempt.first > NOTE_SPREAD
      || (active.plan.rhythm?.hits.length > 1 && target && clock >= target.deadline && attempt.last < target.deadline))
      && flushAttempt()) {
      logNote("previous attempt restarted practice");
      return;
    }
    if (!attempt) {
      // A chord is built from fresh key presses, never from the whole held keyboard.
      attempt = { first: clock, last: clock, notes: new Set(), attacks: new Set(), down: new Set() };
      const collection = active.plan.rhythm?.hits.length > 1
        ? Math.min(NOTE_SPREAD + 12, active.plan.step * .70) : NOTE_SPREAD + 12;
      flushTimer = setTimeout(flushAttempt, collection);
    }
    logNote("collected");
    attempt.last = Math.max(clock, attempt.last);
    attempt.notes.add(msg.note);
    attempt.attacks.add(attack);
    attempt.down.add(attack);
    // Let the short window finish so an unintended extra note cannot be ignored.
  }
  function revealWaitChord(notes) {
    const scroll = document.getElementById("pianoScroll");
    const viewport = scroll.getBoundingClientRect();
    const keys = notes.map(n => scroll.querySelector(`[data-midi="${n}"]`)?.getBoundingClientRect()).filter(Boolean);
    if (!viewport.width || !keys.length) return;
    const left = Math.min(...keys.map(k => k.left));
    const right = Math.max(...keys.map(k => k.right));
    // Don't jump between widely spread notes. The user can still scroll while paused.
    if (right - left > viewport.width - 12) return;
    const shift = left < viewport.left + 6 ? left - viewport.left - 6
      : right > viewport.right - 6 ? right - viewport.right + 6 : 0;
    if (shift) scroll.scrollTo({left: scroll.scrollLeft + shift, behavior:"instant"});
  }
  function freezeWait(session, target, now) {
    const wait = session.wait;
    if (!target || now - wait.offset < target.time) return null;
    if (wait.target !== target) {
      wait.target = target;
      wait.matched.clear();
      wait.attacks.clear();
      revealWaitChord(target.notes);
      feedback("Play the highlighted notes", "on");
      traceEvent("wait-pause", {slot:target.slot, beat:target.beat, expectedMidi:target.notes}, now);
    }
    return target;
  }
  function waitNote(note, clock, source, attack) {
    const session = active, wait = session.wait;
    const target = freezeWait(session, pendingTarget(), clock);
    if (!target) return false;
    if (!target.notes.includes(note)) {
      feedback("Wrong key · try the highlighted notes", "wrong");
      traceEvent("wait-note", {slot:target.slot, midi:note, source, outcome:"wrong"}, clock);
      return true;
    }
    if (wait.matched.has(note)) return true;
    const bar = [...laneBars].find(([v]) => v.target === target && v.note === note)?.[1];
    if (bar && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      const fading = bar.cloneNode();
      delete fading.dataset.midi;
      fading.classList.add("kt-note-matched");
      fading.addEventListener("animationend", () => fading.remove(), {once:true});
      lane.append(fading);
      setTimeout(() => fading.remove(), 260);
    }
    wait.matched.add(note);
    if (attack) wait.attacks.add(attack);
    traceEvent("wait-note", {slot:target.slot, midi:note, source, outcome:"matched"}, clock);
    if (target.notes.every(n => wait.matched.has(n))) {
      const resume = Math.max(clock, performance.now());
      wait.offset = Math.max(wait.offset, resume - target.time);
      traceEvent("wait-resume", {slot:target.slot, pauseOffsetMs:wait.offset}, resume);
      wait.target = null;
      result({target, result:"on", delta:0}, wait.attacks);
      feedback("Chord complete", "on");
    } else {
      feedback((target.notes.length - wait.matched.size) + " more to play", "on");
    }
    paintLane(session, wait.target?.time ?? Math.max(target.time, clock - wait.offset));
    return true;
  }
  function scheduleWaitClicks(session, target, now) {
    const {plan, audioStart, wait} = session;
    const last = target ? Math.round((target.time - plan.start) / plan.step) : (plan.bars + 1) * plan.count - 1;
    while (wait.click <= last) {
      const when = audioStart + (wait.click * plan.step + wait.offset) / 1000;
      if (when > audio.currentTime + .12 && plan.start + wait.click * plan.step + wait.offset > now + 120) break;
      if (when >= audio.currentTime) scheduleClick(plan, wait.click, when);
      wait.click++;
    }
  }
  function tick() {
    if (!active) return;
    const wall = performance.now();
    let now = wall;
    if (active.take) {
      tickRecording(active, now);
      frame = requestAnimationFrame(tick);
      return;
    }
    if (active.listen) {
      tickClick(active, now);
      frame = requestAnimationFrame(tick);
      return;
    }
    if (active.wait) {
      const target = pendingTarget();
      const parked = freezeWait(active, target, wall);
      now = parked ? parked.time : wall - active.wait.offset;
      scheduleWaitClicks(active, target, wall);
    }
    if (finishHold(now)) {
      frame = requestAnimationFrame(tick);
      return;
    }
    if (active.loop && now >= active.plan.end &&
      (active.demo || ((active.wait || active.plan.waitForEnd) && active.plan.targets.every(t => t.result)))) {
      advancePass(active);
      if (active.wait) scheduleWaitClicks(active, pendingTarget(), wall);
    }
    paintLane(active, now);
    const { plan, demo } = active;
    const index = Math.floor((now - plan.start) / plan.step);
    const bar = Math.floor(index / plan.count) - 1;
    const previewBar = clamp(bar, 0, plan.bars - 1);
    const hitsPerBar = plan.rhythm?.hits.length ?? 1;
    const demoStart = previewBar * hitsPerBar;
    const demoTargets = plan.waitForEnd ? plan.targets.filter(t => (t.recordedBar ?? t.barIndex) === previewBar)
      : plan.targets.slice(demoStart, demoStart + hitsPerBar);
    const state = demo ? (demoTargets.findLast(t => t.time <= now) || demoTargets[0])
      : plan.targets[updatePracticeGuide(plan)] || null;
    if (demo) {
      if (state) displaySlot(state.barIndex);
      else if (displayed !== -2) {
        displayed = -2;
        $("Chord").textContent = "Rest";
        $("Next").textContent = "";
      }
    }
    if (!demo && !active.wait && state && now >= state.deadline) {
      if (plan.rhythm?.hits.length > 1 && attempt && attempt.last < state.deadline) {
        const restarted = flushAttempt();
        if (restarted) return;
        if (state.result) { frame = requestAnimationFrame(tick); return; }
      }
      // Give an in-window attack time to finish grading, but never accept a note past the cutoff.
      if (!attempt || attempt.first >= state.deadline || now > attempt.first + NOTE_SPREAD + 18) {
        if (recording) traceDecision(state, "miss", attempt ? "cutoff with ungraded notes" : "cutoff without a graded chord",
          attempt ? [...attempt.notes] : [], attempt?.first, attempt?.last, attempt ? "midi" : null);
        startRound(false, statusText.miss, "miss");
        return;
      }
    }
    const pulse = index >= 0 && index < (plan.bars + 1) * plan.count ? index % plan.count : -1;
    if (index >= plan.count && !active.go) {
      active.go = true;
      if (demo || (!active.wait?.target && lastFeedback.includes("Count in"))) feedback(demo ? "Example playing" : "Your turn");
    }
    const sounding = demo && bar >= 0 && bar < plan.bars
      ? active.example.filter(n => now >= n.start && now < n.end) : [];
    const audibleTarget = sounding.at(-1)?.target;
    const showingDemo = !!audibleTarget;
    const highlighted = demo ? uniqueNotes(sounding.map(n => n.note)) : [];
    if (demoNotes.length !== highlighted.length || demoNotes.some((n,i) => n !== highlighted[i])) {
      demoNotes = highlighted;
      paintKeys();
    }
    const lit = wall < glowUntil;
    paintPlayingSlot(demo ? audibleTarget?.slot ?? -1 : lit ? glowSlot : -1, demo ? "example" : "played");
    renderBeats((audibleTarget ?? state) ? (audibleTarget ?? state).beat - 1 : -1, pulse, showingDemo, lit ? glowBeat : -1);
    if (now >= plan.end && (demo || !state)) {
      const good = plan.targets.filter(t => t.result === "on").length;
      const label = plan.targets.every(t => t.timing === "on") ? " on time" : " correct";
      stop(demo ? "Ready to try?" : good + " of " + plan.targets.length + label, !demo);
      return;
    }
    frame = requestAnimationFrame(tick);
  }
  function buildPass(start, bpm, beat, meter, loop, autoStep, offset) {
    const take = selectedTake();
    const bars = passMeasures(take);
    const plan = makePlan(start, bpm, beat, bars, meter);
    plan.waitForEnd = !!take || bars > sequence.length;
    plan.offset = offset;
    const range = autoStep ? api.displayRange() : null;
    plan.chords = range ? sequence.map(chord => {
      const notes = transposePracticeNotes(chord.notes, offset, range);
      return { ...chord, notes, name: offset ? api.nameFor(notes) || "" : chord.name };
    }) : sequence;
    if (take) {
      const ordered = take.events.map(e => plan.chords.find(c => c.slot === e.slot));
      const playedEvents = reverseOrder ? take.events.slice().reverse() : take.events;
      if (reverseOrder) ordered.reverse();
      plan.targets = take.events.map((event, i) => {
        const barStart = start + (event.bar + 1) * plan.count * plan.step;
        const chord = ordered[i], played = playedEvents[i];
        const original = played.notes.split(",").map(Number);
        // Move recorded MIDI note lengths and rolls with their notes, including when reversed.
        const voices = played.voices?.flatMap(([note, delay, length]) => {
          const expected = n => Number.isInteger(n) && (n - note - offset) % 12 === 0;
          const indexed = chord.notes[original.indexOf(note)];
          const shifted = expected(indexed) ? indexed : chord.notes.find(expected);
          return shifted == null ? [] : [[shifted, delay, length]];
        });
        return {...chord, barIndex: plan.chords.indexOf(chord), recordedBar: event.bar,
          beat: event.beat, time: barStart + (event.beat - 1) * plan.step, result: null, voices,
          releaseAt: plan.rhythm?.through ? barStart + plan.rhythm.through * plan.step : null};
      });
      // A recorded rest isn't extra time to play the preceding chord.
      plan.targets.forEach((t, i) => {
        const hits = hitsFor(beat, plan.count, t.recordedBar, plan.rhythm);
        const later = hits.find(hit => hit > t.beat);
        const gap = later ? later - t.beat
          : plan.count - t.beat + hitsFor(beat, plan.count, t.recordedBar + 1, plan.rhythm)[0];
        t.deadline = Math.min(t.time + gap * plan.step, plan.targets[i + 1]?.time ?? plan.end);
      });
    } else {
      plan.targets = plan.targets.filter(t => t.barIndex < plan.chords.length);
      plan.targets.forEach(t => Object.assign(t, plan.chords[t.barIndex]));
    }
    if (loop) {
      const firstBeatOffset = (plan.targets[0].beat - 1) * plan.step;
      if (plan.waitForEnd) return plan; // Keep the metronome running through trailing rests.
      plan.targets.at(-1).deadline = plan.end + firstBeatOffset;
    }
    return plan;
  }
  function queuePassClicks(plan, audioStart, first = 0) {
    const total = (plan.bars + 1) * plan.count;
    for (let i = first; i < total; i++) {
      const when = audioStart + i * plan.step / 1000;
      if (when >= audio.currentTime) scheduleClick(plan, i, when);
    }
  }
  function queueExample(plan, audioStart) {
    const notes = plan.targets.flatMap(t => exampleNotes(plan, t));
    for (const voice of notes) {
      const when = audioStart + (voice.start - plan.start) / 1000;
      if (when < audio.currentTime) continue; // Never bunch missed notes after a stalled frame.
      tone(440 * 2 ** ((voice.note - 69) / 12), when, (voice.end - voice.start) / 1000,
        .21 / voice.target.notes.length, "triangle", voice.held);
    }
    return notes;
  }
  function queueFollowingPass(session) {
    const {plan, audioStart, bpm, beat, meter, autoStep} = session;
    const duration = plan.bars * plan.count * plan.step;
    const next = buildPass(plan.start + duration, bpm, beat, meter, true, autoStep, nextPracticeOffset(plan.offset, autoStep));
    const nextAudio = audioStart + duration / 1000;
    if (!session.wait) queuePassClicks(next, nextAudio, next.count); // No extra count-in between successful passes.
    session.following = {plan:next, audioStart:nextAudio};
    if (session.demo) session.following.example = queueExample(next, nextAudio);
  }
  function advancePass(session) {
    Object.assign(session, session.following);
    if (session.wait) session.wait.click = session.plan.count;
    session.go = true;
    if (!session.demo && (session.wait || session.plan.waitForEnd)) renderResults(session.plan);
    displayed = -1;
    const offset = session.plan.offset;
    const amount = Math.abs(offset);
    if (session.autoStep) feedback(offset
      ? "New key · " + (offset > 0 ? "+" : "−") + amount + (amount === 1 ? " half step" : " half steps")
      : "Back to the starting key");
    tracePlan(session.autoStep ? "auto transpose" : "loop");
    queueFollowingPass(session);
  }
  function startRound(demo, reason = "", kind = "") {
    clearSlotResonance();
    cancelAnimationFrame(frame);
    resetAttempt();
    stopSound();
    glowBeat = -1; glowUntil = 0; glowSlot = -1;
    paintPlayingSlot(-1);
    guideNotes = []; demoNotes = []; touchNotes = []; touchUntil = 0;
    const cueLead = playRetryCue(kind);
    const { audioStart, start } = clocks(cueLead || undefined);
    const bpm = practiceTempo(), beat = hitMode(), meter = $("Meter").value;
    passMeasures(selectedTake(), true);
    const autoStep = autoTransposeOn() ? clamp(Number($("TransposeStep").value) || 1, -6, 6) : 0;
    const offset = kind && autoStep ? active?.plan.offset ?? 0 : 0;
    const loop = autoStep !== 0 || $("Loop").getAttribute("aria-pressed") === "true";
    const plan = buildPass(start, bpm, beat, meter, loop, autoStep, offset);
    active = { demo, loop, autoStep, plan, audioStart, bpm, beat, meter, go: false, roundPicks: demo ? null : new Set() };
    if (!demo && waitEnabled()) active.wait = {offset:0, target:null, matched:new Set(), attacks:new Set(), click:0};
    displayed = -1;
    tracePlan(kind ? "retry: " + kind : "start");
    renderResults(demo ? null : plan);
    if (!active.wait) queuePassClicks(plan, audioStart);
    if (demo) active.example = queueExample(plan, audioStart);
    if (loop) queueFollowingPass(active);
    feedback(reason ? reason + " · Count in again" : "Count in · 1 bar", kind);
    tick();
  }
  async function launch(demo) {
    refreshBank();
    if (active || launchPending || !sequence.length) return;
    if (!demo && !waitEnabled() && selectedRhythm()?.through && !port) {
      feedback("Connect MIDI to practice a hold");
      return;
    }
    const token = ++runId;
    launchPending = true;
    setRoundMode(demo ? "demo" : "practice");
    lane.hidden = false;
    waitSwitch.disabled = true;
    $("Loop").disabled = $("Reverse").disabled = $("AutoTranspose").disabled = $("TransposeStep").disabled = true;
    paintKeys();
    lockExistingControls();
    $("Click").disabled = recordChords.disabled = recordedTiming.disabled = true;
    $("Demo").disabled = $("Start").disabled = true;
    $("Stop").hidden = false;
    try {
      await unlockAudio();
      if (token !== runId || !open()) return;
      for (const id of ["Tempo", "Target", "Meter", "Measures"]) $(id).disabled = true;
      startRound(demo);
    } catch {
      if (token === runId) stop("Audio unavailable. Tap Start to try again.");
    } finally {
      if (token === runId) launchPending = false;
    }
  }

  function detach() {
    portEpoch++;
    if (port) {
      port.onmidimessage = null;
      try { Promise.resolve(port.close()).catch(() => {}); } catch {}
    }
    port = null;
    stopLiveVoices();
    held.clear(); heldAttacks.clear(); wrongHeld.clear(); clearSustain(); resetAttempt(); syncHeld();
  }
  function refreshPorts() {
    if (!access) return;
    const ports = [...access.inputs.values()].filter(p => p.state === "connected");
    if (failedPort && !ports.includes(failedPort)) failedPort = null;
    if (!desired) desired = (ports.find(p => /YC.*(?:Port\s*1\b|MIDI\s*1\b)/i.test(p.name || "")) || ports[0])?.id || "";
    const next = ports.find(p => p.id === desired);
    $("Port").replaceChildren(...ports.map(p => new Option(p.name || "MIDI input", p.id)));
    if (!next && desired) $("Port").prepend(new Option("Disconnected", desired));
    $("Port").value = desired;
    $("PortLabel").hidden = !ports.length;
    if (next === port && port && next !== failedPort) return;
    const previous = port;
    detach();
    if (previous && active && !active.demo && !active.listen) stop("MIDI input changed");
    if (!next || next === failedPort) {
      syncMidiLayout();
      announceMidi(next ? "Could not open input. Reconnect to try again." : desired ? "Input disconnected" : "No MIDI keyboard found");
      return;
    }
    port = next;
    syncMidiLayout();
    const epoch = midiEpoch, binding = portEpoch;
    const stillCurrent = () => epoch === midiEpoch && binding === portEpoch && port === next;
    next.onmidimessage = event => {
      if (!stillCurrent() || next.state !== "connected") return;
      const msg = midiMessage(event.data);
      const now = performance.now(), stamp = event.timeStamp;
      const clock = validStamp(stamp, now) ? stamp : now;
      if (msg) {
        if (recording && active?.take) traceCapture(msg.down ? "note-on" : "note-off", active, {
          midi: msg.note, channel: Number(msg.key.split(":")[0]) + 1, velocity: event.data[2],
          inputMs: relativeMs(clock), receivedMs: relativeMs(now), receiveDelayMs: now - clock,
          timestampSource: validStamp(stamp, now) ? "MIDI event" : "handler clock",
          ...(msg.down && (document.hidden || held.has(msg.key))
            ? {reason: document.hidden ? "tab hidden" : "duplicate note-on"} : {}),
        }, now);
        processNote(msg, clock, event.data[2], now, stamp);
      }
      else {
        if (recording && practiceRunning() && event.data?.length === 3
          && (event.data[0] & 240) === 176 && event.data[1] === 64) {
          traceEvent("sustain", { channel: (event.data[0] & 15) + 1, down: event.data[2] >= 64,
            inputMs: relativeMs(clock), receivedMs: relativeMs(now) }, now);
        }
        if (recording && active?.take && event.data?.length === 3
          && (event.data[0] & 240) === 176 && event.data[1] === 64) {
          const channel = event.data[0] & 15, down = event.data[2] >= 64;
          traceCapture("sustain", active, {channel:channel + 1, down, value:event.data[2],
            inputMs:relativeMs(clock), receivedMs:relativeMs(now),
            sustainedMidi:[...active.pedalVoices.values()].filter(v => v.channel === channel).map(v => v.note),
          }, now);
        }
        processPedal(event.data, clock);
      }
    };
    announceMidi("Opening: " + (next.name || "MIDI keyboard"));
    Promise.resolve().then(async () => {
      if (!stillCurrent()) return;
      await next.open();
      if (!stillCurrent() || next.state !== "connected") return;
      try { localStorage.setItem(midiPortPref, next.id); } catch {}
      announceMidi("Connected: " + (next.name || "MIDI keyboard"));
    }).catch(() => {
      if (!stillCurrent()) return;
      failedPort = next;
      refreshPorts();
    });
  }
  function disconnect(forget = false) {
    if (forget) {
      try { localStorage.removeItem(midiPortPref); } catch {}
    }
    midiEpoch++;
    if (access) access.onstatechange = null;
    access = null; desired = ""; failedPort = null;
    pianoSound = pianoSwitch.checked = false;
    soundRequest++;
    if (active && !active.demo && !active.listen) stop("MIDI disconnected");
    detach();
    syncMidiLayout();
    $("PortLabel").hidden = $("Disconnect").hidden = true;
    $("Connect").disabled = false;
    announceMidi("Not connected");
  }
  async function connect(lastInput = "") {
    if (access || $("Connect").disabled) return;
    if (!window.isSecureContext || !navigator.requestMIDIAccess) {
      announceMidi("Web MIDI unavailable here. Try Chrome or Edge over HTTPS.");
      return;
    }
    const epoch = ++midiEpoch;
    desired = lastInput;
    $("Connect").disabled = true; $("Disconnect").hidden = false;
    announceMidi(lastInput ? "Reconnecting MIDI…" : "Waiting for MIDI permission…");
    try {
      const result = await navigator.requestMIDIAccess({ sysex: false });
      if (epoch !== midiEpoch) return;
      access = result;
      access.onstatechange = () => { if (epoch === midiEpoch) refreshPorts(); };
      refreshPorts();
    } catch (e) {
      if (epoch !== midiEpoch) return;
      disconnect();
      announceMidi(e?.name === "NotAllowedError" || e?.name === "SecurityError" ? "MIDI permission denied" : "Could not connect MIDI");
    }
  }
  async function restoreMidi() {
    if (access || $("Connect").disabled || !window.isSecureContext || !navigator.requestMIDIAccess) return;
    const epoch = midiEpoch;
    let lastInput, permission;
    try {
      lastInput = localStorage.getItem(midiPortPref);
      if (!lastInput) return;
      permission = await navigator.permissions?.query({ name: "midi", sysex: false });
    } catch { return; } // Unsupported permission query or storage: keep manual Connect available.
    if (epoch === midiEpoch && permission?.state === "granted") await connect(lastInput);
  }
  $("Open").addEventListener("click", () => open() ? closePractice() : openPractice());
  $("Midi").addEventListener("click", () => {
    if (active || launchPending) stop("Stopped");
    dialog.showModal();
  });
  dismissOnBackdrop(dialog, () => dialog.close());
  $("Connect").addEventListener("click", () => connect());
  $("Disconnect").addEventListener("click", () => disconnect(true));
  $("Port").addEventListener("change", () => { desired = $("Port").value; failedPort = null; refreshPorts(); });
  pianoSwitch.addEventListener("change", async () => {
    const request = ++soundRequest;
    if (!pianoSwitch.checked) {
      pianoSound = false;
      stopLiveVoices();
      return;
    }
    try {
      await unlockAudio();
      if (request === soundRequest && port) pianoSound = true;
    } catch {
      if (request !== soundRequest) return;
      pianoSwitch.checked = false;
      announceMidi("Piano sound unavailable. Try turning it on again.");
    }
  });
  midiSize.addEventListener("change", () => {
    if (!port || !midiSize.value) return;
    try { localStorage.setItem(midiSizePref, midiSize.value); } catch {}
    syncMidiLayout();
  });
  $("Capture").addEventListener("click", () => {
    const notes = uniqueNotes(heldNotes());
    if (!notes.length) return;
    if (open()) window.KTPractice.slotLoaded(notes);
    else api.capture(notes);
  });
  $("Click").addEventListener("click", listen);
  $("AutoTranspose").addEventListener("click", () => {
    if (active || launchPending) return;
    $("AutoTranspose").setAttribute("aria-pressed", String(!autoTransposeOn()));
  });
  $("Loop").addEventListener("click", () => {
    const button = $("Loop");
    button.setAttribute("aria-pressed", button.getAttribute("aria-pressed") === "true" ? "false" : "true");
  });
  $("Reverse").addEventListener("click", () => {
    if (active || launchPending) return;
    reverseOrder = !reverseOrder;
    $("Reverse").setAttribute("aria-pressed", String(reverseOrder));
    refreshBank();
  });
  $("Demo").addEventListener("click", () => launch(true));
  $("Start").addEventListener("click", () => launch(false));
  $("Stop").addEventListener("click", stopTransport);
  recordChords.addEventListener("click", toggleRecording);
  recordedTiming.addEventListener("click", () => {
    if (active || launchPending) return;
    if (timingOn) { useRecordedTiming(null); feedback("Using memory slot order"); }
    else useRecordedTiming(api.recordedTake());
  });
  document.addEventListener("keydown", event => {
    if (!(event.code === "Space" || event.key === " ") || !open() || event.defaultPrevented
      || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (document.querySelector("dialog[open], .modal:not([hidden])")) return;
    const target = event.target;
    if (target?.isContentEditable || target?.closest?.("input:not([type='checkbox']):not([type='radio']), textarea, select, [role='textbox']")) return;
    // Keep native Space activation for keyboard-focused controls other than the transport.
    if (target?.closest?.("button:focus-visible:not(#ktStart):not(#ktStop):not(#ktOpen):not(#ktRecordChords[aria-pressed='true']), summary:focus-visible, input:focus-visible, [role='button']:focus-visible")) return;
    const running = ["practice", "demo", "record"].includes(roundMode) && (active || launchPending);
    if (!running && (active || launchPending || $("Start").disabled)) return;
    event.preventDefault();
    if (event.repeat) return;
    if (running) stopTransport();
    else launch(false);
  });
  $("Measures").append(...Array.from({length: MAX_TAKE_BARS}, (_, i) => new Option(String(i + 1), String(i + 1))));
  $("Measures").addEventListener("change", () => {
    const requested = $("Measures").value ? Number($("Measures").value) : NaN;
    const count = passMeasures(selectedTake(), true);
    if (Number.isFinite(requested) && requested < count) feedback("At least " + count + " measures to keep every chord");
    rememberSetup();
  });
  $("Meter").addEventListener("change", () => { useRecordedTiming(null); resetTempoTaps(); refreshMeter(); renderResults(); rememberSetup(); });
  $("Target").addEventListener("change", () => { useRecordedTiming(null); refreshIdle(); renderResults(); });
  $("Play").addEventListener("click", async event => {
    const notes = uniqueNotes([...(playingPicks() || [])]);
    if (!notes.length) return;
    const now = performance.now(), token = runId, session = active, stamp = event.timeStamp;
    if (submit(notes, validStamp(stamp, now) ? stamp : now, now, undefined, "on-screen")) return;
    touchNotes = notes; touchUntil = now + 340;
    paintKeys();
    setTimeout(() => paintKeys(), 350);
    try {
      await unlockAudio();
      if (open() && token === runId && session === active) soundChord(notes, audio.currentTime + .005, .30);
    } catch {}
  });
  selectOption($("Meter"), setup.meter);
  refreshMeter();
  selectOption($("Target"), setup.target);
  selectOption($("Measures"), setup.measures);
  if (Number.isFinite(setup.bpm)) setTempo(setup.bpm, false);
  refreshIdle();
  announceMidi("Not connected");
  restoreMidi();
  window.addEventListener("pagehide", () => { stop(); disconnect(); });
  window.addEventListener("pageshow", event => { if (event.persisted) restoreMidi(); });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) return;
    if (active || launchPending) stop("Paused when you left the tab");
    else stopSound();
    stopLiveVoices();
    held.clear(); heldAttacks.clear(); wrongHeld.clear(); clearSustain(); resetAttempt(); syncHeld();
  });
})();
