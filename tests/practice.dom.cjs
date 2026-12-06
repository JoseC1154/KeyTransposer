// Optional DOM integration suite: install jsdom in a test environment or set NODE_PATH.
const vm = require('node:vm');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');
const base = join(__dirname, '..');
const calm = () => new Promise(resolve => setImmediate(resolve));
const slots = [
  { slot: 1, name: 'C major', midis: [60,64,67] },
  { slot: 4, name: 'G major', midis: [55,59,62] },
  { slot: 11, name: 'F major', midis: [53,57,60] }
];
async function setup(t, entries = slots, midiPrefs = {}) {
  const errors = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', e => errors.push(e));
  const dom = new JSDOM(readFileSync(join(base,'index.html'),'utf8'), {
    runScripts:'outside-only', pretendToBeVisual:true, url:'https://practice.invalid/', virtualConsole,
  });
  const w = dom.window, d = w.document;
  const bankChords = Array.from({length:12}, (_, i) => Array(i === 0 ? Math.max(12, ...entries.map(e=>e.slot)) : 12).fill(null));
  for (const {slot, name, midis} of entries) bankChords[0][slot-1] = {name, midis};
  bankChords[1][0] = {name:'Different bank', midis:[61,65,68]};
  w.localStorage.setItem('pct_state_v1', midiPrefs.storedBanks ?? JSON.stringify({currentScalePc:0, bankChords, recordedTakes:midiPrefs.recordedTakes,
    revealedSlots:Object.hasOwn(midiPrefs,"revealedSlots") ? midiPrefs.revealedSlots : bankChords.map(row=>row.length)}));
  if (midiPrefs.storedSetup || midiPrefs.recordedTakes) {
    w.localStorage.setItem('kt_practice_setup_v1', midiPrefs.storedSetup ?? JSON.stringify({recorded:Array(12).fill(false)}));
  }
  if (midiPrefs.panels) w.localStorage.setItem('kt_panels_v1',midiPrefs.panels);
  w.HTMLDialogElement.prototype.showModal = function(){ this.setAttribute('open',''); };
  w.HTMLDialogElement.prototype.close = function(){ this.removeAttribute('open'); };
  t.after(() => { w.close(); assert.deepEqual(errors, []); });
  let clock = 1000, frames = new Map(), frameId = 0, played = [], audioClock = 3;
  Object.defineProperty(w.performance,'now',{value:()=> clock});
  w.requestAnimationFrame = f => { frames.set(++frameId, f); return frameId; };
  w.cancelAnimationFrame = n => frames.delete(n);
  Object.defineProperty(w,'isSecureContext',{value:true});
  class Audio {
    state = 'running';
    get currentTime() { return audioClock; }
    createGain() { return {gain:{setValueAtTime(){},exponentialRampToValueAtTime(){},cancelScheduledValues(){}},connect(){},disconnect(){}}; }
    createOscillator() {
      return {frequency:{value:0},connect(){},disconnect(){},end:Infinity,
        start(at){this.at=at; played.push(this);},
        stop(at){this.end=at ?? 0;},
      };
    }
  }
  w.AudioContext = Audio;
  const port = { id:'yc', name:'YC Series Port 1', state:'connected', open(){}, close(){} };
  const usb = { inputs:new Map([['yc',port], ...(midiPrefs.otherPort ? [[midiPrefs.otherPort.id,midiPrefs.otherPort]] : [])]) };
  if (midiPrefs.lastInput) w.localStorage.setItem('kt_midi_last_input_v1',midiPrefs.lastInput);
  if (midiPrefs.permissions) w.navigator.permissions = { query:async descriptor => {
    assert.equal(descriptor.name,'midi');
    assert.equal(descriptor.sysex,false);
    return {state:midiPrefs.permissions};
  }};
  let asked = 0, pending = null;
  w.navigator.requestMIDIAccess = async options => { assert.equal(options.sysex,false); asked++; return pending || usb; };
  for (const path of ['utils','chordDetection','chordAlternates','main','practice','memory-editor']) vm.runInContext(readFileSync(join(base,'js',path+'.js'),'utf8'),dom.getInternalVMContext());
  await calm();
  const id = id => d.getElementById('kt'+id);
  const set = (key,value) => {id(key).value = value; id(key).dispatchEvent(new w.Event('change'));};
  const click = key => id(key).click();
  const piano = d.getElementById('piano');
  const tap = n => piano.querySelector('[data-midi="'+n+'"]').dispatchEvent(new w.Event('pointerup', {bubbles:true}));
  const at = time => { clock=time; const queued=[...frames.values()]; frames.clear(); queued.forEach(f=>f(time)); };
  const send = (status,note,velocity,time=clock) => port.onmidimessage({ data:[status,note,velocity], timeStamp:time });
  const midi = async () => { click('Midi'); click('Connect'); await calm(); id('MidiDialog').close(); };
  const round = async (beat='1') => { set('Tempo','120'); set('Target',beat); click('Start'); await calm(); };
  return {w,d,piano,tap,setAudio:time=>{audioClock=time;},usb,port,id,set,click,at,send,midi,round,played,asked:()=>asked,pending:p=>{pending=p;}};
}
test('Shows the demo in amber on beat 2; stopping clears scheduled sound and restores transposer', async t => {
  const x = await setup(t);
  assert.equal(x.asked(),0);
  x.click('Open'); x.set('Tempo','120'); x.set('Target','2'); x.click('Demo'); await calm();
  assert.match(x.id('Feedback').textContent,/Count in/);
  assert.equal(x.played.length,25);
  x.at(3140);
  assert.equal(x.piano.querySelectorAll('.kt-example').length,0);
  x.at(3645);
  assert.equal(x.d.querySelector('.kt-beats .example').textContent,'2');
  assert.equal(x.piano.querySelectorAll('.kt-example').length,3);
  x.at(5645);
  assert.deepEqual([...x.piano.querySelectorAll('.kt-example')].map(k=>Number(k.dataset.midi)).sort((a,b)=>a-b),slots[1].midis);
  x.at(7645);
  assert.deepEqual([...x.piano.querySelectorAll('.kt-example')].map(k=>Number(k.dataset.midi)).sort((a,b)=>a-b),slots[2].midis);
  x.click('Stop');
  assert.equal(x.played.every(o=>o.end===0),true);
  assert.equal(x.piano.querySelectorAll('.kt-example').length,0);
  x.click('Open');
  assert.equal(x.id('Practice').hidden,true);
  assert.equal(x.d.body.classList.contains('kt-practicing'),false);
});
test('MIDI input scores a chord, distinguishes release, and never changes the transposer selection', async t => {
  const x=await setup(t);
  x.click('Open'); await x.midi(); await x.round('1');
  assert.equal(x.asked(),1);
  x.at(3140);
  x.send(0x90,60,90,3140); x.send(0x90,64,90,3150); x.send(0x90,67,90,3160);
  assert.equal(x.piano.querySelectorAll('.kt-midi-held').length,3);
  x.send(0x90,60,0); x.send(0x80,64,0); x.send(0x80,67,0);
  assert.equal(x.id('Feedback').textContent,'On time');
  x.at(3180);
  assert.equal(x.d.querySelector('.kt-beats .played').textContent,'1');
  assert.equal(x.id('Results').children[0].getAttribute('aria-label'),'Slot 1: On time');
  x.at(7130);
  assert.match(x.id('Chord').textContent,/Slot 4 ·/);
  x.at(7140);
  assert.equal(x.id('Feedback').textContent,'Missed · Count in again');
  assert.match(x.id('Chord').textContent,/Slot 1 ·/);
  x.click('Open');
  assert.equal(x.w.KTTransposer.selection().notes.length,0);
});
test('Unplugging before release stops practice and clears held notes', async t => {
  const x=await setup(t);
  x.click('Open'); await x.midi(); await x.round('3');
  x.at(4140);
  x.send(0x90,60,80);
  x.port.state='disconnected'; x.usb.onstatechange();
  assert.match(x.id('Feedback').textContent,/MIDI input changed/);
  assert.equal(x.id('Stop').hidden,true);
  assert.equal(x.piano.querySelectorAll('.kt-midi-held').length,0);
});
test('MIDI remembers the exact connected port across page teardown, then forgets on Disconnect', async t => {
  const x=await setup(t,slots,{lastInput:'yc',permissions:'granted'});
  assert.equal(x.asked(),1);
  assert.equal(x.id('MidiStatus').textContent,'Connected: YC Series Port 1');
  x.w.dispatchEvent(new x.w.PageTransitionEvent('pagehide',{persisted:true}));
  assert.equal(x.port.onmidimessage,null);
  assert.equal(x.w.localStorage.getItem('kt_midi_last_input_v1'),'yc');
  x.w.dispatchEvent(new x.w.PageTransitionEvent('pageshow',{persisted:true}));
  await calm();
  assert.equal(x.asked(),2);
  assert.equal(typeof x.port.onmidimessage,'function');
  x.click('Disconnect');
  assert.equal(x.w.localStorage.getItem('kt_midi_last_input_v1'),null);
  x.w.dispatchEvent(new x.w.PageTransitionEvent('pageshow',{persisted:true}));
  await calm();
  assert.equal(x.asked(),2);
});

test('MIDI does not initiate a permission prompt at startup', async t => {
  const x=await setup(t,slots,{lastInput:'yc',permissions:'prompt'});
  assert.equal(x.asked(),0);
  assert.equal(x.id('Connect').disabled,false);
  await x.midi();
  assert.equal(x.asked(),1);
  assert.equal(x.w.localStorage.getItem('kt_midi_last_input_v1'),'yc');
});

test('MIDI waits for the saved port rather than taking another input', async t => {
  const x=await setup(t,slots,{lastInput:'saved',permissions:'granted'});
  assert.equal(x.asked(),1);
  assert.equal(x.port.onmidimessage,undefined);
  assert.equal(x.id('MidiStatus').textContent,'Input disconnected');
  const saved={id:'saved',name:'Saved MIDI device',state:'connected',open(){},close(){}};
  x.usb.inputs.set(saved.id,saved);
  x.usb.onstatechange();
  await calm();
  assert.equal(typeof saved.onmidimessage,'function');
  assert.equal(x.id('MidiStatus').textContent,'Connected: Saved MIDI device');
  assert.equal(x.w.localStorage.getItem('kt_midi_last_input_v1'),'saved');
});

test('MIDI remembers a port only after it opens successfully', async t => {
  const other={id:'broken',name:'Broken input',state:'connected',open(){return Promise.reject(new Error('Cannot open'));},close(){}};
  const x=await setup(t,slots,{otherPort:other});
  await x.midi();
  assert.equal(x.w.localStorage.getItem('kt_midi_last_input_v1'),'yc');
  x.set('Port','broken');
  await calm();
  assert.equal(x.w.localStorage.getItem('kt_midi_last_input_v1'),'yc');
  assert.equal(x.id('MidiStatus').textContent,'Could not open input. Reconnect to try again.');
});

test('Canceling a permission request ignores its late resolution', async t => {
  const x=await setup(t);
  let allow;
  x.pending(new Promise(r=>{allow=r;}));
  x.click('Midi'); x.click('Connect'); x.click('Disconnect'); allow(x.usb); await calm();
  assert.equal(x.id('MidiStatus').textContent,'Not connected');
  assert.equal(x.port.onmidimessage,undefined);
});
test('On-screen play from selected keys scores without a controller', async t => {
  const x=await setup(t);
  x.click('Open'); await x.round('4');
  for(const note of [60,64,67]) x.tap(note);
  x.at(4640); x.click('Play'); await calm();
  assert.equal(x.id('Feedback').textContent,'On time');
  assert.equal(x.asked(),0);
});

test('One existing keyboard is reused and practice leaves the transposer selection and chord bank intact', async t => {
  const x=await setup(t);
  x.tap(70);
  const saved = x.w.localStorage.getItem('pct_state_v1');
  const original = x.piano.querySelector('[data-midi="60"]');
  x.click('Open'); x.tap(60);
  assert.equal(x.d.querySelectorAll('#piano').length,1);
  assert.equal(x.piano.querySelector('[data-midi="60"]'),original);
  assert.equal(original.classList.contains('kt-pick'),true);
  assert.deepEqual([...x.w.KTTransposer.selection().notes],[70]);
  x.click('Open');
  assert.equal(original.classList.contains('kt-pick'),false);
  assert.equal(x.piano.querySelector('[data-midi="70"]').classList.contains('selected'),true);
  assert.equal(x.w.localStorage.getItem('pct_state_v1'), saved);
});
test('Sparse slots run in order, grade against their own chords, then finish after three', async t => {
  const x=await setup(t);
  x.click('Open'); await x.midi(); await x.round();
  assert.deepEqual([...x.id('Results').children].map(e => e.textContent),['1','4','11']);
  for (const [i, notes] of slots.map(x=>x.midis).entries()) {
    const at = 3140 + i * 2000;
    x.at(at);
    assert.match(x.id('Chord').textContent,new RegExp('Slot '+slots[i].slot+' ·'));
    for(const n of notes) x.send(0x90,n,90);
    for(const n of notes) x.send(0x80,n,0);
    assert.equal(x.id('Feedback').textContent,'On time');
  }
  x.at(9200);
  assert.equal(x.id('Feedback').textContent,'3 of 3 on time');
  assert.equal(x.id('Stop').hidden,true);
});
test('Empty current bank shows no demo or start rather than defaults or another bank', async t => {
  const x=await setup(t,[]);
  x.click('Open');
  assert.equal(x.id('Start').disabled,true);
  assert.equal(x.id('Demo').disabled,true);
  assert.equal(x.id('Chord').textContent,'No saved chords');
  x.click('Start');
  assert.equal(x.played.length,0);
});

test('Practice is a toggle in the existing deck; layout, key references and horizontal scroll are preserved', async t => {
  const x=await setup(t);
  const scroll = x.d.getElementById('pianoScroll');
  scroll.scrollLeft = 210;
  const key = x.piano.querySelector('[data-midi="60"]');
  const native = x.d.getElementById('btnUp');
  x.click('Open');
  assert.equal(x.id('Practice').parentElement.id, 'commandDeck');
  assert.equal(x.id('Open').getAttribute('aria-expanded'),'true');
  assert.equal(x.piano.querySelector('[data-midi="60"]'), key);
  assert.equal(scroll.scrollLeft,210);
  assert.equal(native.disabled,false);
  await x.round();
  assert.equal(native.disabled,true);
  x.click('Open');
  assert.equal(native.disabled,false);
  assert.equal(x.id('Open').getAttribute('aria-expanded'),'false');
  assert.equal(scroll.scrollLeft,210);
  assert.equal(x.played.every(o=>o.end===0),true);
});
test('Switching banks with the tray open updates the next round', async t => {
  const x=await setup(t);
  x.click('Open');
  x.d.getElementById('btnBankNext').click();
  assert.match(x.id('Chord').textContent,/Different bank/);
  await x.round();
  assert.deepEqual([...x.id('Results').children].map(el=>el.textContent),['1']);
});
test('Practice is first in the deck immediately below the original piano; changing meter updates target counts', async t => {
  const x=await setup(t);
  x.click('Open');
  const deck=x.d.getElementById('commandDeck');
  assert.equal(deck.previousElementSibling.className,'pianoContainer');
  assert.equal(deck.firstElementChild,x.id('Practice'));
  x.set('Meter','6/8'); x.set('Target','6');
  assert.equal(x.id('Practice').querySelectorAll('.kt-beats span').length,6);
  assert.equal(x.id('TempoLabel').textContent,'BPM (♩.)');
  x.set('Meter','3/4');
  assert.equal(x.id('Target').value,'3');
  assert.equal(x.id('Practice').querySelectorAll('.kt-beats span').length,3);
  await x.round('3');
  assert.equal(x.played.length,12);
  x.at(3640);
  assert.equal(x.d.querySelector('.kt-beats .pulse').textContent,'3');
});
test('First chord can be selected and saved from an empty Practice bank, with cancel and retry', async t => {
  const x=await setup(t,[]);
  x.click('Open');
  for(const n of [60,64,67]) x.tap(n);
  const slot=x.d.querySelector('#memoryGrid button[data-slot="2"]');
  const prompt=x.d.getElementById('promptModal');
  slot.click();
  assert.equal(prompt.hidden,false);
  prompt.querySelector('button[data-close]').click();
  await calm();
  assert.equal(prompt.hidden,true);
  assert.equal(x.id('Start').disabled,true);
  slot.click();
  x.d.getElementById('promptInput').value='Saved from Practice';
  x.d.getElementById('promptOk').click();
  await calm();
  assert.equal(prompt.hidden,true);
  assert.equal(x.id('Start').disabled,false);
  assert.match(x.id('Chord').textContent,/Slot 3 · Saved from Practice/);
  assert.deepEqual(JSON.parse(x.w.localStorage.getItem('pct_state_v1')).bankChords[0][2].midis,[60,64,67]);
});
test('An empty memory slot stays enabled during a round and can save a held MIDI chord', async t => {
  const x=await setup(t);
  x.click('Open'); await x.midi(); await x.round();
  const slot=x.d.querySelector('#memoryGrid button[data-slot="7"]');
  assert.equal(slot.disabled,false);
  for(const n of [62,65,69]) x.send(0x90,n,90);
  slot.click();
  assert.equal(x.id('Stop').hidden,true);
  assert.equal(x.played.every(o=>o.end===0),true);
  x.d.getElementById('promptOk').click();
  await calm();
  assert.deepEqual(JSON.parse(x.w.localStorage.getItem('pct_state_v1')).bankChords[0][7].midis,[62,65,69]);
  for(const n of [62,65,69]) x.send(0x80,n,0);
  await x.round();
  assert.deepEqual([...x.id('Results').children].map(e=>e.textContent),['1','4','8','11']);
});

const editHarness = x => {
  const $ = id => x.d.getElementById(id);
  const button = name => x.d.querySelector('[data-slot-action="' + name + '"]');
  return { $, button, act: name => button(name).click(), toggle: () => $('slotEdit').click(),
    slot: n => x.d.querySelector('#memoryGrid [data-slot="' + (n-1) + '"]').click(),
    submit: () => $('slotEditorConfirm').dispatchEvent(new x.w.Event('submit',{bubbles:true,cancelable:true})),
    saved: (n, bank = 0) => JSON.parse(x.w.localStorage.getItem('pct_state_v1')).bankChords[bank][n-1] };
};
test('Edit is opt-in and Save stores selected notes; Rename leaves their voicing intact', async t => {
  const x=await setup(t), e=editHarness(x);
  e.slot(1);
  assert.equal(e.$('slotEditor').open,false);
  e.toggle();
  for (const note of [60,64,67]) { if (!x.w.KTTransposer.selection().notes.includes(note)) x.tap(note); }
  e.slot(2); e.act('save');
  assert.deepEqual(e.saved(2),{name:x.w.KTChordMemory.nameFor([60,64,67]),midis:[60,64,67]});
  assert.equal(e.$('slotEditor').open,false);
  assert.equal(e.$('slotEditorConfirm').hidden,true);
  e.slot(2); e.act('rename');
  e.$('slotEditorName').value='Renamed'; e.submit();
  assert.deepEqual(e.saved(2),{name:'Renamed',midis:[60,64,67]});
  e.toggle(); e.slot(2);
  assert.equal(e.$('slotEditor').open,false);
});
test('Replacing a chord in one click updates an automatic name but preserves a custom name', async t => {
  const x=await setup(t,[]), e=editHarness(x);
  e.toggle();
  const initial=[60,64,67], transposed=[61,65,68];
  for(const note of initial) x.tap(note);
  for(const slot of [1,2]) {e.slot(slot); e.act('save');}
  e.slot(2); e.act('rename'); e.$('slotEditorName').value='Intro'; e.submit();
  e.$('btnUp').click();
  for(const slot of [1,2]) {
    e.slot(slot); e.act('save');
    assert.equal(e.$('slotEditor').open,false);
    assert.deepEqual(e.saved(slot).midis,transposed);
  }
  assert.equal(e.saved(1).name,x.w.KTChordMemory.nameFor(transposed));
  assert.equal(e.saved(2).name,'Intro');
});
test('Save is disabled without selected notes and a storage error leaves the slot unchanged', async t => {
  const x=await setup(t), e=editHarness(x);
  e.toggle(); e.slot(1);
  assert.equal(e.button('save').disabled,true);
  e.$('slotEditorClose').click();
  x.tap(62); e.slot(1);
  const before=e.saved(1);
  const fn=x.w.Storage.prototype.setItem;
  x.w.Storage.prototype.setItem=()=>{throw new Error('Quota');};
  try {e.act('save');} finally {x.w.Storage.prototype.setItem=fn;}
  assert.equal(e.$('slotEditor').open,true);
  assert.equal(e.$('slotEditorConfirm').hidden,true);
  assert.match(e.$('slotEditorMessage').textContent,/No slots were changed/);
  assert.deepEqual(e.saved(1),before);
});
test('Copy can paste to an empty slot in another bank without changing the original', async t => {
  const x=await setup(t), e=editHarness(x);
  e.toggle(); e.slot(1); e.act('copy');
  e.$('btnBankNext').click();
  e.slot(2); e.act('paste');
  assert.deepEqual(e.saved(2,1),e.saved(1));
});
test('Cut preserves the source on cancel, and clears only after confirmed replacement', async t => {
  const x=await setup(t), e=editHarness(x);
  e.toggle(); e.slot(1); e.act('cut');
  assert.equal(e.saved(1).name,'C major');
  e.slot(1);
  assert.equal(e.button('paste').disabled,true);
  e.$('slotEditorClose').click();
  e.slot(4); e.act('paste');
  assert.equal(e.saved(1).name,'C major');
  e.$('slotEditorBack').click();
  e.$('slotEditorClose').click();
  assert.equal(e.saved(4).name,'G major');
  e.slot(4); e.act('paste'); e.submit();
  assert.equal(e.saved(1),null);
  assert.deepEqual(e.saved(4),{name:'C major',midis:[60,64,67]});
  e.slot(5); assert.equal(e.button('paste').disabled,true);
});
test('Failed cut-paste does not clear the source or fill the destination', async t => {
  const x=await setup(t), e=editHarness(x);
  e.toggle(); e.slot(1); e.act('cut'); e.slot(5);
  const original = x.w.Storage.prototype.setItem;
  x.w.Storage.prototype.setItem = () => { throw new Error('Quota'); };
  e.act('paste');
  x.w.Storage.prototype.setItem = original;
  assert.match(e.$('slotEditorMessage').textContent,/No slots were changed/);
  assert.equal(e.saved(1).name,'C major');
  assert.equal(e.saved(5),null);
  e.act('paste');
  assert.equal(e.saved(1),null);
  assert.equal(e.saved(5).name,'C major');
});
test('Practice selections can be saved in Edit; Clear requires confirmation', async t => {
  const x=await setup(t,[]), e=editHarness(x);
  x.click('Open'); e.toggle();
  for (const note of [62,65,69]) x.tap(note);
  e.slot(1); e.act('save');
  assert.deepEqual(e.saved(1).midis,[62,65,69]);
  assert.equal(x.id('Start').disabled,false);
  e.slot(1); e.act('clear');
  assert.ok(e.saved(1));
  e.submit();
  assert.equal(e.saved(1),null);
  assert.equal(x.id('Start').disabled,true);
});

test('Standalone click works in an empty bank, accents the meter, and cancels scheduled audio', async t => {
  const x=await setup(t,[]);
  x.click('Open'); x.set('Meter','3/4'); x.set('Tempo','120');
  assert.equal(x.id('Start').disabled,true);
  x.click('Click'); await calm();
  assert.equal(x.id('Click').getAttribute('aria-pressed'),'true');
  assert.equal(x.id('Click').textContent,'Stop click');
  assert.equal(x.played.length,1);
  assert.equal(x.played[0].frequency.value,1400);
  for(const [time,at] of [[3.5,1500],[4,2000],[4.5,2500]]) {
    x.setAudio(time); x.at(at);
  }
  assert.deepEqual(x.played.map(n=>n.frequency.value),[1400,900,900,1400]);
  x.at(2641);
  assert.equal(x.d.querySelector('.kt-beats .pulse').textContent,'1');
  assert.equal(x.id('Results').children.length,0);
  x.click('Click');
  assert.equal(x.played.every(o=>o.end===0),true);
  assert.equal(x.id('Click').textContent,'Metronome');
  assert.equal(x.id('Meter').disabled,false);
});
test('Listening does not burst after a delayed frame and closing Practice stops it', async t => {
  const x=await setup(t);
  x.click('Open'); x.set('Tempo','120'); x.click('Click'); await calm();
  x.setAudio(8.08); x.at(6080);
  const last=x.played.at(-1);
  assert.equal(x.played.length,2);
  assert.ok(last.at>=8.08);
  x.click('Open');
  assert.equal(x.played.every(o=>o.end===0),true);
  assert.equal(x.id('Practice').hidden,true);
  x.click('Open'); await x.round();
  assert.equal(x.id('Click').disabled,true);
});
test('Load notes, edit a saved voicing and replace it without leaving Edit mode', async t => {
  const x=await setup(t), e=editHarness(x);
  x.click('Open');
  e.toggle(); e.slot(1); e.act('load');
  assert.equal(e.$('slotEditor').open,false);
  assert.equal(e.$('slotEdit').getAttribute('aria-pressed'),'true');
  assert.equal(e.$('memoryGrid').classList.contains('is-editing'),true);
  const picked = () => [...x.piano.querySelectorAll('.kt-pick')].map(el=>Number(el.dataset.midi)).sort((a,b)=>a-b);
  assert.deepEqual(picked(),[60,64,67]);
  x.tap(64); x.tap(63);
  e.slot(1); assert.equal(e.button('save').textContent,'Save over slot'); e.act('save');
  assert.equal(e.$('slotEditor').open,false);
  assert.deepEqual(e.saved(1).midis,[60,63,67]);
  e.$('btnClear').click();
  assert.deepEqual(picked(),[]);
  e.toggle();
  assert.equal(e.$('memoryGrid').classList.contains('is-editing'),false);
});
test('Save, transpose up, save again and reload: both slots stay in the same bank', async t => {
  const x=await setup(t,[]), e=editHarness(x);
  for (const note of [60,64,67]) x.tap(note);
  e.toggle(); e.slot(1); e.act('save');
  const before=x.w.localStorage.getItem('pct_state_v1');
  e.$('btnUp').click();
  assert.equal(x.w.localStorage.getItem('pct_state_v1'),before);
  assert.equal(e.$('btnBankCurrent').textContent,'C');
  assert.deepEqual([...x.w.KTTransposer.selection().notes],[61,65,68]);
  e.slot(2); e.act('save');
  assert.deepEqual(e.saved(1).midis,[60,64,67]);
  assert.deepEqual(e.saved(2).midis,[61,65,68]);
  assert.equal(e.saved(1,1).name,'Different bank');
  e.slot(2);
  assert.match(e.$('slotEditorCurrent').textContent,/C#4 · F4 · G#4/);
  e.$('slotEditorClose').click();
  e.toggle();
  e.slot(1);
  assert.deepEqual([...x.w.KTTransposer.selection().notes],[60,64,67]);
  e.slot(2);
  assert.deepEqual([...x.w.KTTransposer.selection().notes],[61,65,68]);
});
test('Transpose changes the actual Practice selection and save uses the shifted notes', async t => {
  const x=await setup(t,[]), e=editHarness(x);
  x.click('Open');
  for (const note of [60,64,67]) x.tap(note);
  e.toggle(); e.slot(1); e.act('save');
  e.$('btnUp').click();
  const keys = [...x.piano.querySelectorAll('.kt-pick')].map(el=>Number(el.dataset.midi)).sort((a,b)=>a-b);
  assert.deepEqual(keys,[61,65,68]);
  e.slot(2); e.act('save');
  assert.deepEqual(e.saved(1).midis,[60,64,67]);
  assert.deepEqual(e.saved(2).midis,[61,65,68]);
  e.toggle();
  e.slot(2);
  assert.deepEqual([...x.w.KTTransposer.selection().notes],[61,65,68]);
});

test('MIDI keyboard sizes resize the same piano without changing stored chords or octaves', async t => {
  const x = await setup(t);
  const bank = x.w.localStorage.getItem('pct_state_v1');
  function range(first, last) {
    assert.deepEqual([...x.piano.querySelectorAll('.key')].map(k => Number(k.dataset.midi)).sort((a,b)=>a-b),
      Array.from({length:last-first+1}, (_,i)=>first+i));
  }
  assert.equal(x.id('SizeLabel').hidden,true);
  range(21,108);
  await x.midi();
  assert.equal(x.id('SizeLabel').hidden,false);
  for (const [size, first, last] of [[25,48,72],[32,41,72],[37,48,84],[49,36,84],[73,28,100],[76,28,103],[88,21,108],[61,36,96]]) {
    x.set('Size',String(size));
    range(first,last);
  }
  assert.match(x.piano.getAttribute('aria-label'),/61 keys/);
  x.send(0x90,36,90); x.send(0x90,96,90);
  assert.deepEqual([...x.piano.querySelectorAll('.kt-midi-held')].map(k=>Number(k.dataset.midi)),[36,96]);
  x.click('Disconnect');
  range(21,108);
  assert.equal(x.id('SizeLabel').hidden,true);
  await x.midi();
  range(36,96);
  assert.equal(x.w.localStorage.getItem('kt_midi_keyboard_size_v1'),'61');
  assert.equal(x.w.localStorage.getItem('pct_state_v1'),bank);
});
test('Sustain fades released keys without adding them to capture, and pedal-off clears the tail', async t => {
  const x=await setup(t);
  await x.midi();
  const key=n=>x.piano.querySelector('[data-midi="'+n+'"]');
  x.send(0xb0,64,127);
  x.send(0x90,61,92);
  assert.equal(key(61).classList.contains('kt-midi-held'),true);
  assert.equal(key(61).classList.contains('kt-midi-sustain'),false);
  x.send(0x90,61,0);
  assert.equal(key(61).classList.contains('kt-midi-held'),false);
  assert.equal(key(61).classList.contains('kt-midi-sustain'),true);
  assert.equal(x.id('Capture').disabled,true);
  x.at(1300);
  x.w.dispatchEvent(new x.w.Event('resize'));
  assert.equal(key(61).style.getPropertyValue('--kt-sustain-delay'),'-300ms');
  x.at(6500);
  x.w.dispatchEvent(new x.w.Event('resize'));
  assert.equal(key(61).classList.contains('kt-midi-sustain'),true);
  assert.equal(key(61).style.getPropertyValue('--kt-sustain-delay'),'-2400ms');

  x.send(0x91,63,92); x.send(0x81,63,64);
  assert.equal(key(63).classList.contains('kt-midi-sustain'),false);
  x.send(0xb1,64,0);
  assert.equal(key(61).classList.contains('kt-midi-sustain'),true);
  x.send(0xb0,64,0);
  assert.equal(key(61).classList.contains('kt-midi-sustain'),false);
  x.send(0xb0,64,127); x.send(0x90,61,90); x.send(0x80,61,64);
  x.send(0x90,61,90);
  assert.equal(key(61).classList.contains('kt-midi-sustain'),false);
  assert.equal(key(61).classList.contains('kt-midi-held'),true);
  x.send(0x80,61,64);
  x.click('Disconnect');
  assert.equal(key(61).classList.contains('kt-midi-sustain'),false);
});
test('Sustained previous chord does not prevent matching the next attack', async t => {
  const x=await setup(t);
  x.click('Open'); await x.midi(); await x.round();
  x.send(0xb0,64,127);
  for (const [time, {midis}] of [[3140,slots[0]],[5140,slots[1]]]) {
    x.at(time);
    for (const n of midis) x.send(0x90,n,90);
    for (const n of midis) x.send(0x80,n,60);
  }
  assert.equal(x.id('Results').children[0].getAttribute('aria-label'),'Slot 1: On time');
  assert.equal(x.id('Results').children[1].getAttribute('aria-label'),'Slot 4: On time');
});

test('Optional live piano is silent by default, releases with pedal, and disconnect cuts sound', async t => {
  const x=await setup(t);
  await x.midi();
  x.send(0x90,60,94); x.send(0x80,60,64);
  assert.equal(x.played.length,0);
  x.click('Midi');
  x.click('PianoSound'); await calm();
  // Can listen immediately while the settings are open.
  x.send(0xb0,64,127); x.send(0x90,60,94);
  assert.equal(x.played.length,3);
  assert.ok(Math.abs(x.played[0].frequency.value - 261.626) < .01);
  assert.equal(x.played[0].end,Infinity);
  x.send(0x80,60,64);
  assert.ok(Math.abs(x.played[0].end-5.415) < .001);
  assert.equal(x.piano.querySelectorAll('.kt-midi-sustain').length,1);
  x.setAudio(4); x.send(0xb0,64,0);
  assert.ok(Math.abs(x.played[0].end-4.115) < .001);
  assert.equal(x.piano.querySelectorAll('.kt-midi-sustain').length,0);
  x.send(0x90,61,80);
  x.click('Disconnect');
  assert.equal(x.id('PianoSound').checked,false);
  assert.ok(x.played.slice(3).every(o=>o.end<4.1));
});

test('Example hides a loaded chord and MIDI highlights during count-in, playback and between chords', async t => {
  const x=await setup(t);
  await x.midi();
  x.d.querySelector('#memoryGrid [data-slot="3"]').click();
  x.click('Open');
  const saved=x.w.localStorage.getItem('pct_state_v1');
  const notes=sel=>[...x.piano.querySelectorAll(sel)].map(k=>Number(k.dataset.midi)).sort((a,b)=>a-b);
  assert.deepEqual(notes('.selected'),slots[1].midis);
  x.send(0x90,69,90);
  x.set('Tempo','120'); x.click('Demo');
  assert.deepEqual(notes('.selected,.kt-pick,.kt-midi-held'),[]);
  await calm();
  x.at(3140);
  assert.deepEqual(notes('.kt-example'),slots[0].midis);
  assert.deepEqual(notes('.selected,.kt-pick,.kt-midi-held'),[]);
  x.at(4000);
  assert.deepEqual(notes('.kt-example,.selected,.kt-pick'),[]);
  x.at(5140);
  assert.deepEqual(notes('.kt-example'),slots[1].midis);
  x.at(9500);
  assert.deepEqual(notes('.selected'),slots[1].midis);
  assert.deepEqual(notes('.kt-midi-held'),[69]);
  assert.equal(x.w.localStorage.getItem('pct_state_v1'),saved);
});
test('Start ignores the loaded chord, allows fresh touch notes, and restores the selection on Stop', async t => {
  const x=await setup(t);
  x.click('Open');
  x.d.querySelector('#memoryGrid [data-slot="3"]').click();
  const notes=sel=>[...x.piano.querySelectorAll(sel)].map(k=>Number(k.dataset.midi)).sort((a,b)=>a-b);
  assert.deepEqual(notes('.kt-pick'),slots[1].midis);
  await x.round();
  assert.equal(x.id('Play').disabled,true);
  assert.deepEqual(notes('.kt-pick,.selected'),[]);
  for (const note of slots[0].midis) x.tap(note);
  assert.deepEqual(notes('.kt-pick'),slots[0].midis);
  x.at(3140); x.click('Play'); await calm();
  assert.equal(x.id('Feedback').textContent,'On time');
  x.click('Stop');
  assert.deepEqual(notes('.kt-pick'),slots[1].midis);
});

test('Practice shows the target, keeps pedal tails distinct, and restarts on a wrong later chord', async t => {
  const x=await setup(t);
  x.click('Open'); await x.midi(); await x.round();
  const notes=sel=>[...x.piano.querySelectorAll(sel)].map(k=>Number(k.dataset.midi)).sort((a,b)=>a-b);
  assert.deepEqual(notes('.kt-guide'),slots[0].midis);
  x.at(3140); x.send(0xb0,64,127);
  for (const n of slots[0].midis) x.send(0x90,n,90);
  assert.deepEqual(notes('.kt-midi-held'),slots[0].midis);
  for (const n of slots[0].midis) x.send(0x80,n,64);
  assert.deepEqual(notes('.kt-midi-sustain'),slots[0].midis);
  x.at(5140);
  assert.deepEqual(notes('.kt-guide'),slots[1].midis);
  assert.deepEqual(notes('.kt-midi-sustain'),slots[0].midis);
  x.send(0x90,73,90); x.send(0x80,73,64);
  assert.equal(x.id('Feedback').textContent,'Wrong chord · Count in again');
  assert.deepEqual(notes('.kt-guide'),slots[0].midis);
  assert.match(x.id('Chord').textContent,/Slot 1 ·/);
  assert.equal(x.id('Results').children[0].getAttribute('aria-label'),'Slot 1: pending');
  x.send(0xb0,64,0);
  assert.deepEqual(notes('.kt-midi-sustain'),[]);
  x.at(7520); // Retry cue lead (380 ms), then the normal count-in.
  for (const n of slots[0].midis) x.send(0x90,n,90);
  for (const n of slots[0].midis) x.send(0x80,n,64);
  assert.equal(x.id('Feedback').textContent,'On time');
});
test('A correct chord with loose timing still advances; wrong notes still restart', async t => {
  const x=await setup(t);
  x.click('Open'); await x.midi(); await x.round();
  x.at(3040);
  for (const n of slots[0].midis) x.send(0x90,n,90);
  for (const n of slots[0].midis) x.send(0x80,n,64);
  assert.equal(x.id('Feedback').textContent,'Correct · 100 ms early');
  assert.match(x.id('Chord').textContent,/Slot 4 ·/);
  x.at(6980);
  slots[1].midis.forEach((n,i)=>x.send(0x90,n,90,6980+i*65));
  x.at(7110);
  for (const n of slots[1].midis) x.send(0x80,n,64);
  assert.equal(x.id('Feedback').textContent,'Correct · 1840 ms late');
  assert.match(x.id('Chord').textContent,/Slot 11 ·/);
  x.at(7200);
  x.send(0x90,73,90); x.send(0x80,73,64);
  assert.equal(x.id('Feedback').textContent,'Wrong chord · Count in again');
  assert.match(x.id('Chord').textContent,/Slot 1 ·/);
});

function dragMemory(x, element, dy, end = 'pointerup') {
  const fire = (type, y) => {
    const event = new x.w.MouseEvent(type,{bubbles:true,button:0,clientX:20,clientY:y,detail:1});
    Object.defineProperty(event,'pointerId',{value:42});
    element.dispatchEvent(event);
  };
  fire('pointerdown',60);
  fire('pointermove',60+dy);
  assert.equal(element.classList.contains('kt-slot-drag'),true);
  assert.match(element.style.getPropertyValue('--kt-slot-y'),/px$/);
  fire(end,60+dy);
  assert.equal(element.classList.contains('kt-slot-drag'),false);
  if (end==='pointerup') element.dispatchEvent(new x.w.MouseEvent('click',{bubbles:true,detail:1}));
}
test('Downward drag marks a filled slot skipped without loading it or changing memory; upward drag restores its place', async t => {
  const x=await setup(t);
  const btn=x.d.querySelector('#memoryGrid [data-slot="3"]');
  const contents=x.w.localStorage.getItem('pct_state_v1');
  x.click('Open');
  dragMemory(x,btn,13);
  assert.equal(btn.classList.contains('kt-skipped'),false);
  assert.equal(x.w.KTTransposer.selection().notes.length,0);
  dragMemory(x,btn,40,'pointercancel');
  assert.equal(btn.classList.contains('kt-skipped'),false);
  dragMemory(x,btn,40);
  assert.equal(btn.classList.contains('kt-skipped'),true);
  assert.match(btn.getAttribute('aria-label'),/skipped/);
  assert.equal(x.w.KTTransposer.selection().notes.length,0);
  x.set('Tempo','120'); x.click('Demo'); await calm();
  x.at(5140);
  assert.match(x.id('Chord').textContent,/Slot 11 ·/);
  x.click('Stop');
  await x.round();
  assert.deepEqual([...x.id('Results').children].map(el=>el.textContent),['1','11']);
  x.click('Stop');
  dragMemory(x,btn,-40);
  assert.equal(btn.classList.contains('kt-skipped'),false);
  await x.round();
  assert.deepEqual([...x.id('Results').children].map(el=>el.textContent),['1','4','11']);
  assert.equal(x.w.localStorage.getItem('pct_state_v1'),contents);
});
test('Practice exclusions are scoped by bank and all skipped disables run buttons until restored', async t => {
  const x=await setup(t);
  const key=(slot,name)=>x.d.querySelector('#memoryGrid [data-slot="'+(slot-1)+'"]').dispatchEvent(
    new x.w.KeyboardEvent('keydown',{key:name,bubbles:true,cancelable:true}));
  x.click('Open');
  for (const {slot} of slots) key(slot,'ArrowDown');
  assert.equal(x.id('Start').disabled,true);
  assert.equal(x.id('Demo').disabled,true);
  assert.equal(x.d.querySelectorAll('#memoryGrid .kt-skipped').length,3);
  x.d.getElementById('btnBankNext').click();
  assert.equal(x.d.querySelectorAll('#memoryGrid .kt-skipped').length,0);
  assert.equal(x.id('Start').disabled,false);
  x.d.getElementById('btnBankPrev').click();
  assert.equal(x.d.querySelectorAll('#memoryGrid .kt-skipped').length,3);
  key(4,'ArrowUp');
  assert.equal(x.id('Start').disabled,false);
  x.click('Open');
  assert.equal(x.d.querySelectorAll('#memoryGrid .kt-skipped').length,0);
  x.click('Open');
  assert.equal(x.d.querySelectorAll('#memoryGrid .kt-skipped').length,2);
});

test('Tap Tempo uses steady taps, ignores bounce, and resets after a pause', async t => {
  const x=await setup(t);
  x.click('Open');
  const tempo=x.id('Tempo');
  for (const time of [1000,1500,1540,2000,2500]) {
    x.at(time); x.click('Tempo');
  }
  assert.equal(tempo.value,'120');
  assert.equal(tempo.textContent,'Tap · 120');
  x.at(5090); x.click('Tempo');
  assert.equal(tempo.value,'120');
  x.at(5757); x.click('Tempo');
  assert.equal(tempo.value,'90');
  tempo.dispatchEvent(new x.w.KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true,cancelable:true}));
  assert.equal(tempo.value,'89');
});
test('Practice uses the tapped tempo rather than default BPM', async t => {
  const x=await setup(t);
  x.click('Open'); await x.midi();
  for (const time of [1000,1500,2000]) {
    x.at(time); x.click('Tempo');
  }
  x.click('Start'); await calm();
  assert.equal(x.id('Tempo').disabled,true);
  x.at(4140);
  for (const n of slots[0].midis) x.send(0x90,n,90);
  for (const n of slots[0].midis) x.send(0x80,n,64);
  assert.equal(x.id('Feedback').textContent,'On time');
  x.click('Stop');
  assert.equal(x.id('Tempo').disabled,false);
});

test('Playing the shown keys advances the guide immediately without changing the scheduled beat', async t => {
  const x=await setup(t);
  x.click('Open'); await x.midi(); await x.round('rotate');
  x.at(3140);
  const guide=()=>[...x.piano.querySelectorAll('.kt-guide')].map(k=>Number(k.dataset.midi)).sort((a,b)=>a-b);
  assert.deepEqual(guide(),slots[0].midis);
  x.send(0xb0,64,127);
  for (const n of slots[0].midis) x.send(0x90,n,90);
  for (const n of slots[0].midis) x.send(0x80,n,64);
  assert.equal(x.id('Feedback').textContent,'On time');
  assert.deepEqual(guide(),slots[1].midis);
  assert.match(x.id('Chord').textContent,/Slot 4 ·/);
  assert.equal(x.d.querySelector('.kt-beats .target').textContent,'2');
  assert.equal(x.d.querySelectorAll('.kt-midi-sustain').length,3);
  x.at(5640);
  for (const n of slots[1].midis) x.send(0x90,n,90);
  for (const n of slots[1].midis) x.send(0x80,n,64);
  assert.equal(x.id('Results').children[1].getAttribute('aria-label'),'Slot 4: On time');
  assert.deepEqual(guide(),slots[2].midis);
});
test('Native dialogs dismiss on a backdrop click, not an internal click or drag out', async t => {
  const x=await setup(t);
  const fire=(dlg, type, pos)=>dlg.dispatchEvent(new x.w.MouseEvent(type,{
    button:0,clientX:pos,clientY:pos,bubbles:true,cancelable:true
  }));
  const saved=x.w.localStorage.getItem('pct_state_v1');
  x.click('Midi');
  const midi=x.id('MidiDialog');
  x.d.getElementById('slotEdit').click();
  const btn=x.d.querySelector('#memoryGrid button[data-slot="0"]');
  for (const [dialog,reopen] of [[midi,()=>x.click('Midi')],[x.d.getElementById('slotEditor'),()=>btn.click()]]) {
    if (!dialog.open) reopen();
    dialog.getBoundingClientRect=()=>({top:50,right:200,bottom:200,left:50});
    for (const [start,end] of [[75,75],[75,20],[20,75]]) {
      fire(dialog,'pointerdown',start); fire(dialog,'click',end);
      assert.equal(dialog.open,true);
    }
    fire(dialog,'pointerdown',20); fire(dialog,'click',20);
    assert.equal(dialog.open,false);
    reopen();
    assert.equal(dialog.open,true);
    fire(dialog,'pointerdown',20); fire(dialog,'click',20);
    assert.equal(dialog.open,false);
  }
  assert.equal(x.w.localStorage.getItem('pct_state_v1'),saved);
});
test('Lightbox backdrops close, and clicking outside chord naming cancels that save', async t => {
  const x=await setup(t,[]);
  for (const id of ['menuModal','memoryModal','alternatesModal','helpModal']) {
    const el=x.d.getElementById(id);
    el.hidden=false;
    el.querySelector('.modalCard').click();
    assert.equal(el.hidden,false);
    el.querySelector('.modalOverlay').click();
    assert.equal(el.hidden,true);
  }
  x.click('Open');
  for (const n of [60,64,67]) x.tap(n);
  x.d.querySelector('#memoryGrid button[data-slot="2"]').click();
  const prompt=x.d.getElementById('promptModal');
  assert.equal(prompt.hidden,false);
  prompt.querySelector('.modalOverlay').click();
  await calm();
  assert.equal(prompt.hidden,true);
  assert.equal(JSON.parse(x.w.localStorage.getItem('pct_state_v1')).bankChords[0][2],null);
});

test('A descending roll on the shown keys scores even when each key is released before the next', async t => {
  const x=await setup(t);
  x.click('Open'); await x.midi(); await x.round();
  for (const [i,n] of [67,64,60].entries()) {
    x.at(3140+i*200); x.send(0x90,n,90); x.send(0x80,n,64);
    if (i<2) assert.match(x.id('Chord').textContent,/Slot 1 ·/);
  }
  assert.equal(x.id('Feedback').textContent,'On time');
  assert.match(x.id('Chord').textContent,/Slot 4 ·/);
});
test('Rolling the right voicing past the next beat does not pass', async t => {
  const x=await setup(t);
  x.click('Open'); await x.midi(); await x.round();
  for (const [i,n] of slots[0].midis.entries()) {
    x.at(4950+i*100); x.send(0x90,n,90); x.send(0x80,n,64);
  }
  assert.equal(x.id('Feedback').textContent,'Missed · Count in again');
  assert.equal(x.id('Results').children[0].getAttribute('aria-label'),'Slot 1: pending');
});

test('Memory slots pulse with Example and the graded chord, not the previewed next chord', async t => {
  const x=await setup(t);
  const lit=()=>[...x.d.querySelectorAll('#memoryGrid [data-kt-playing]')].map(el=>[el.dataset.slot,el.dataset.ktPlaying]);
  x.click('Open'); x.set('Tempo','120'); x.click('Demo'); await calm();
  assert.deepEqual(lit(),[]);
  x.at(3140); assert.deepEqual(lit(),[['0','example']]);
  x.at(3501); assert.deepEqual(lit(),[]);
  x.at(5140); assert.deepEqual(lit(),[['3','example']]);
  x.click('Stop'); assert.deepEqual(lit(),[]);
  await x.midi(); await x.round();
  x.at(7280);
  for (const n of slots[0].midis) x.send(0x90,n,90);
  for (const n of slots[0].midis) x.send(0x80,n,64);
  assert.match(x.id('Chord').textContent,/Slot 4 ·/);
  assert.deepEqual(lit(),[['0','played']]);
  x.at(7621);
  assert.deepEqual(lit(),[]);
  x.at(9280);
  for (const n of slots[1].midis) x.send(0x90,n,90);
  for (const n of slots[1].midis) x.send(0x80,n,64);
  assert.deepEqual(lit(),[['3','played']]);
  x.click('Stop'); assert.deepEqual(lit(),[]);
});

test('Memory-slot resonance follows held keys and overlapping pedal tails', async t => {
  const x=await setup(t);
  const state = slot => x.d.querySelector('#memoryGrid [data-slot="'+(slot-1)+'"]').dataset.ktResonance;
  x.click('Open'); await x.midi(); await x.round();
  x.at(3140); x.send(0xb0,64,127);
  for (const n of slots[0].midis) x.send(0x90,n,90);
  await new Promise(resolve=>setTimeout(resolve,460));
  assert.equal(state(1),'held');
  x.at(3730);
  assert.equal(state(1),'held');
  for (const n of slots[0].midis) x.send(0x80,n,64);
  assert.equal(state(1),'sustain');
  x.at(5140);
  for (const n of slots[1].midis) x.send(0x90,n,90);
  for (const n of slots[1].midis) x.send(0x80,n,64);
  assert.equal(state(4),'sustain');
  x.at(6000);
  x.send(0xb0,64,0);
  assert.equal(state(1),undefined);
  assert.equal(state(4),undefined);
});
test('The final slot remains sustained after natural completion until pedal-up', async t => {
  const x=await setup(t,[slots[0]]);
  const btn=x.d.querySelector('#memoryGrid [data-slot="0"]');
  x.click('Open'); await x.midi(); await x.round();
  x.at(3140); x.send(0xb0,64,127);
  for (const n of slots[0].midis) x.send(0x90,n,90);
  for (const n of slots[0].midis) x.send(0x80,n,64);
  x.at(6900);
  assert.equal(x.id('Stop').hidden,true);
  assert.equal(btn.dataset.ktResonance,'sustain');
  x.send(0xb0,64,0);
  assert.equal(btn.dataset.ktResonance,undefined);
});

test('Loop repeats only included slots with uninterrupted, non-duplicated clicks until Stop', async t => {
  const x=await setup(t);
  x.click('Open'); await x.midi();
  const skip=x.d.querySelector('#memoryGrid [data-slot="3"]');
  skip.dispatchEvent(new x.w.KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}));
  x.click('Loop');
  await x.round();
  assert.equal(x.id('Loop').getAttribute('aria-pressed'),'true');
  assert.equal(x.id('Loop').disabled,true);
  for (const [time, entry] of [[3140,slots[0]], [5140,slots[2]], [7140,slots[0]], [9140,slots[2]], [11140,slots[0]]]) {
    x.at(time);
    assert.match(x.id('Chord').textContent,new RegExp('Slot '+entry.slot+' ·'));
    for (const n of entry.midis) x.send(0x90,n,90);
    for (const n of entry.midis) x.send(0x80,n,64);
    assert.equal(x.id('Feedback').textContent,'On time');
  }
  const clicks=x.played.map(o=>Math.round(o.at*1000));
  assert.equal(clicks.length,36);
  assert.ok(clicks.slice(1).every((time,i)=>time-clicks[i]===500));
  x.click('Stop');
  assert.equal(x.id('Loop').disabled,false);
  assert.equal(x.id('Stop').hidden,true);
  assert.ok(x.played.every(o=>o.end===0));
});
test('Loop repeats Example and still restarts a failed Practice pass with count-in', async t => {
  const x=await setup(t,[slots[0]]);
  x.click('Open'); x.click('Loop'); x.set('Tempo','120');
  x.click('Demo'); await calm();
  assert.equal(x.played.length,18);
  x.at(5200);
  assert.equal(x.id('Stop').hidden,false);
  assert.equal(x.piano.querySelectorAll('.kt-example').length,3);
  x.click('Stop');
  await x.midi(); await x.round();
  x.at(7340);
  x.send(0x90,61,80); x.send(0x80,61,64);
  assert.equal(x.id('Feedback').textContent,'Wrong chord · Count in again');
  assert.equal(x.id('Loop').getAttribute('aria-pressed'),'true');
  x.click('Stop');
});

test('Transpose slots previews then shifts only filled slots in the chosen bank, not the working chord', async t => {
  const x=await setup(t);
  const id=n=>x.d.getElementById(n);
  const data=()=>JSON.parse(x.w.localStorage.getItem('pct_state_v1'));
  x.tap(65);
  const before=data();
  id('transposeSlotsUp').click();
  assert.match(id('transposeSlotsTitle').textContent,/C bank/);
  assert.match(id('transposeSlotsPreview').children[0].textContent,/C4 · E4 · G4 → C#4 · F4 · G#4/);
  assert.deepEqual(data(),before);
  id('transposeSlotsClose').click();
  assert.equal(x.d.activeElement,id('transposeSlotsUp'));
  id('transposeSlotsDown').click();
  assert.equal(id('transposeSlotsShift').value,'−1 semitone');
  assert.match(id('transposeSlotsPreview').children[0].textContent,/C4 · E4 · G4 → B3 · D#4 · F#4/);
  id('transposeSlotsClose').click();
  assert.equal(x.d.activeElement,id('transposeSlotsDown'));
  assert.deepEqual(data(),before);
  id('slotEdit').click();
  assert.equal(id('slotEdit').textContent,'Done');
  id('transposeSlotsUp').click();
  id('transposeSlotsForm').dispatchEvent(new x.w.Event('submit',{bubbles:true,cancelable:true}));
  const after=data();
  assert.equal(id('transposeSlotsModal').open,false);
  for (const entry of slots) assert.deepEqual(after.bankChords[0][entry.slot-1].midis,entry.midis.map(n=>n+1));
  assert.equal(after.bankChords[0][1],null);
  assert.equal(after.currentScalePc,before.currentScalePc);
  assert.deepEqual(after.bankChords.slice(1),before.bankChords.slice(1));
  assert.deepEqual([...x.w.KTTransposer.selection().notes],[65]);
  assert.equal(id('slotEdit').textContent,'Done');
});
test('Transpose slots blocks out-of-range shifts and leaves memory untouched on save failure', async t => {
  const x=await setup(t,[{slot:1,name:'High notes',midis:[101,105,108]}]);
  const id=n=>x.d.getElementById(n);
  const saved=x.w.localStorage.getItem('pct_state_v1');
  const submit=()=>id('transposeSlotsForm').dispatchEvent(new x.w.Event('submit',{bubbles:true,cancelable:true}));
  id('transposeSlotsUp').click();
  assert.equal(id('transposeSlotsApply').disabled,true);
  submit();
  assert.equal(x.w.localStorage.getItem('pct_state_v1'),saved);
  id('transposePreviewDown').click();
  assert.equal(id('transposeSlotsShift').value,'0 semitones');
  assert.equal(id('transposeSlotsApply').disabled,true);
  id('transposePreviewDown').click();
  assert.equal(id('transposeSlotsShift').value,'−1 semitone');
  assert.equal(id('transposeSlotsApply').disabled,false);
  const original=x.w.Storage.prototype.setItem;
  x.w.Storage.prototype.setItem=()=>{throw new Error('No storage');};
  try { submit(); } finally { x.w.Storage.prototype.setItem=original; }
  assert.equal(id('transposeSlotsModal').open,true);
  assert.match(id('transposeSlotsStatus').textContent,/No slots changed/);
  assert.equal(x.w.localStorage.getItem('pct_state_v1'),saved);
  submit();
  assert.deepEqual(JSON.parse(x.w.localStorage.getItem('pct_state_v1')).bankChords[0][0].midis,[100,104,107]);
});

test('Wrong chord plays two descending tones before the retry click; Stop cancels both', async t => {
  const x = await setup(t);
  x.click('Open');
  await x.midi();
  await x.round();
  x.at(3140);
  const before = x.played.length;
  x.send(0x90,61,90);
  x.send(0x80,61,0);
  assert.equal(x.id('Feedback').textContent,'Wrong chord · Count in again');
  const [high, low, downbeat] = x.played.slice(before);
  assert.deepEqual([high, low, downbeat].map(o => o.frequency.value), [494,330,1400]);
  assert.ok(high.at < low.at && low.at < low.end && low.end < downbeat.at);
  assert.ok(x.played.slice(0,before).every(o => o.end === 0));
  x.click('Stop');
  assert.ok(x.played.every(o => o.end === 0));
});

test('An expired chord plays two equal tones once, then counts in from the first slot', async t => {
  const x = await setup(t);
  x.click('Open');
  await x.round();
  const before = x.played.length;
  x.at(5139);
  assert.equal(x.played.length,before);
  x.at(5140);
  assert.equal(x.id('Feedback').textContent,'Missed · Count in again');
  assert.match(x.id('Chord').textContent,/Slot 1 ·/);
  const [first, second, downbeat] = x.played.slice(before);
  assert.deepEqual([first, second, downbeat].map(o => o.frequency.value), [660,660,1400]);
  assert.ok(first.end < second.at && second.end < downbeat.at);
  x.at(5200);
  assert.equal(x.played.filter(o => o.frequency.value === 660).length,2);
});

async function readTimingDownload(x) {
  let blob, filename;
  x.w.URL.createObjectURL = value => { blob = value; return 'blob:timing-test'; };
  x.w.URL.revokeObjectURL = () => {};
  x.w.HTMLAnchorElement.prototype.click = function () { filename = this.download; };
  x.click('TimingDownload');
  assert.equal(filename,'keytransposer-timing.json');
  const reader = new x.w.FileReader();
  return await new Promise((resolve,reject) => {
    reader.onload = () => resolve(JSON.parse(reader.result));
    reader.onerror = reject;
    reader.readAsText(blob);
  });
}

test('Timing log is opt-in and compares actual MIDI attacks and grading with the target', async t => {
  const x = await setup(t);
  x.click('Open');
  await x.midi();
  await x.round();
  x.at(3140);
  x.send(0x90,61,90);
  x.send(0x80,61,0);
  assert.equal(x.id('TimingDownload').disabled,true);
  x.click('Stop');

  x.click('TimingRecord');
  await x.round();
  x.at(5280);
  x.send(0x90,60,90,5270);
  x.send(0x90,64,90,5274);
  x.send(0x90,68,90,5278);
  x.send(0x80,60,0);
  x.send(0x80,64,0);
  x.send(0x80,68,0);
  assert.equal(x.id('Feedback').textContent,'Wrong chord · Count in again');
  x.click('Stop');
  const trace = await readTimingDownload(x);
  assert.equal(trace.format,'keytransposer-practice-timing-v1');
  assert.equal(trace.droppedEvents,0);
  const [start,retry] = trace.events.filter(e=>e.type==='plan');
  assert.equal(start.bpm,120);
  assert.equal(start.meter,'4/4');
  assert.deepEqual(start.targets[0],{slot:1,beat:1,expectedMidi:[60,64,67],targetMs:2140,opensMs:1948,deadlineMs:4140});
  assert.equal(retry.reason,'retry: wrong');
  const attacks = trace.events.filter(e=>e.type==='note-on');
  assert.deepEqual(attacks.map(e=>[e.midi,e.offsetMs,e.receiveDelayMs,e.reason]),[
    [60,-10,10,'collected'],[64,-6,6,'collected'],[68,-2,2,'collected'],
  ]);
  const [decision] = trace.events.filter(e=>e.type==='decision');
  assert.deepEqual(decision.playedMidi,[60,64,68]);
  assert.equal(decision.outcome,'wrong');
  assert.equal(decision.reason,'notes or voicing differ');
  assert.equal(decision.spreadMs,8);
  assert.equal(trace.events.at(-1).type,'stop');
});

test('Timing log distinguishes early ignored notes, a timeout and an on-screen match', async t => {
  const x = await setup(t);
  x.click('Open');
  x.click('TimingRecord');
  await x.midi();
  await x.round();
  x.at(2900);
  for (const n of [60,64,67]) x.send(0x90,n,90);
  for (const n of [60,64,67]) x.send(0x80,n,0);
  x.at(5140);
  assert.equal(x.id('Feedback').textContent,'Missed · Count in again');
  x.at(7520);
  for (const n of [60,64,67]) x.tap(n);
  x.click('Play');
  await calm();
  assert.equal(x.id('Feedback').textContent,'On time');
  x.click('Stop');
  x.click('TimingRecord');
  const trace = await readTimingDownload(x);
  const [ignored, timeout, matched] = trace.events.filter(e=>e.type==='decision');
  assert.equal(ignored.reason,'started before window');
  assert.equal(ignored.firstOffsetMs,-240);
  assert.equal(timeout.outcome,'miss');
  assert.equal(timeout.firstOffsetMs,null);
  assert.equal(matched.outcome,'on');
  assert.equal(matched.source,'on-screen');
  assert.deepEqual(matched.playedMidi,[60,64,67]);
  x.click('TimingRecord');
  assert.equal(x.id('TimingDownload').disabled,true);
});

test('Space starts and stops Practice, including count-in, without repeating or triggering elsewhere', async t => {
  const x = await setup(t);
  const space = (target = x.d.body, options = {}) => {
    const event = new x.w.KeyboardEvent('keydown', { code:'Space', key:' ', bubbles:true, cancelable:true, ...options });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  };
  assert.equal(space(),false);
  x.click('Open');
  const field = x.d.querySelector('#promptInput') || x.id('TimingRecord');
  assert.equal(space(field),false);
  x.id('MidiDialog').showModal();
  assert.equal(space(),false);
  x.id('MidiDialog').close();
  const custom = x.d.querySelector('#menuModal');
  custom.hidden = false;
  assert.equal(space(),false);
  custom.hidden = true;
  assert.equal(space(x.d.body,{ctrlKey:true}),false);
  assert.equal(space(x.id('Open')),true);
  await calm();
  assert.match(x.id('Feedback').textContent,/Count in/);
  assert.equal(space(x.d.body,{repeat:true}),true);
  assert.equal(x.id('Stop').hidden,false);
  x.id('Stop').focus();
  assert.equal(space(x.id('Stop')),true);
  assert.equal(x.id('Feedback').textContent,'Stopped');
  assert.equal(x.id('Stop').hidden,true);
});

test('Fresh chord notes score even while a previous chord key still overlaps', async t => {
  const x = await setup(t);
  x.click('Open'); await x.midi(); await x.round();
  x.at(3140);
  for (const n of slots[0].midis) x.send(0x90,n,90);
  for (const n of [60,67]) x.send(0x80,n,0);
  // Keep E4 physically held into the next bar. Flush the earlier batch as the
  // first new note arrives, the same way a delayed browser timer is handled.
  x.at(5139);
  for (const n of slots[1].midis) x.send(0x90,n,90);
  for (const n of slots[1].midis) x.send(0x80,n,0);
  assert.equal(x.id('Feedback').textContent,'On time');
  assert.deepEqual([...x.id('Results').children].slice(0,2).map(el=>el.getAttribute('aria-label')),
    ['Slot 1: On time','Slot 4: On time']);
  assert.equal(x.piano.querySelector('[data-midi="64"]').classList.contains('kt-midi-held'),true);
});

test('A shared held note is not counted again until released and re-struck', async t => {
  const x = await setup(t,[slots[0], {slot:4, name:'C minor', midis:[60,63,67]}]);
  x.click('Open'); await x.midi(); await x.round();
  x.at(3140);
  for (const n of slots[0].midis) x.send(0x90,n,90);
  for (const n of [64,67]) x.send(0x80,n,0);
  x.at(5139);
  x.send(0x90,60,90); // Duplicate note-on for the still-held C4.
  for (const n of [63,67]) x.send(0x90,n,90);
  for (const n of [63,67]) x.send(0x80,n,0);
  assert.equal(x.id('Results').children[1].getAttribute('aria-label'),'Slot 4: pending');
  x.send(0x80,60,0);
  x.at(5190);
  x.send(0x90,60,90); x.send(0x80,60,0);
  assert.equal(x.id('Results').children[1].getAttribute('aria-label'),'Slot 4: On time');
});

test('Reverse plays filled unskipped slots high to low in Practice, Loop and Example without changing memory', async t => {
  const x = await setup(t,[...slots,{slot:12,name:'D major',midis:[62,66,69]}]);
  const saved=x.w.localStorage.getItem('pct_state_v1');
  x.click('Open');
  const slot4=x.d.querySelector('#memoryGrid button[data-slot="3"]');
  slot4.dispatchEvent(new x.w.KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}));
  x.click('Reverse');
  assert.equal(x.id('Reverse').textContent,'12 → 1');
  assert.equal(x.id('Reverse').getAttribute('aria-pressed'),'true');
  assert.match(x.id('Chord').textContent,/Slot 12 ·/);
  x.set('Tempo','120'); x.click('Demo'); await calm();
  assert.equal(x.id('Reverse').disabled,true);
  for (const [time,slot] of [[3140,12],[5140,11],[7140,1]]) {
    x.at(time);
    assert.equal(x.d.querySelector('#memoryGrid [data-kt-playing="example"]').dataset.slot,String(slot-1));
  }
  x.click('Stop');
  await x.midi();
  x.click('Loop');
  await x.round();
  assert.deepEqual([...x.id('Results').children].map(e=>e.textContent),['12','11','1']);
  for (const [time,notes] of [[9280,[62,66,69]],[11280,slots[2].midis],[13280,slots[0].midis],[15280,[62,66,69]]]) {
    x.at(time);
    for (const n of notes) x.send(0x90,n,90);
    for (const n of notes) x.send(0x80,n,0);
    assert.equal(x.id('Feedback').textContent,'On time');
  }
  x.click('Stop');
  assert.equal(x.id('Reverse').disabled,false);
  x.click('Reverse');
  assert.equal(x.id('Reverse').textContent,'1 → 12');
  assert.match(x.id('Chord').textContent,/Slot 1 ·/);
  assert.match(x.id('Next').textContent,/Slot 11 ·/);
  assert.equal(x.w.localStorage.getItem('pct_state_v1'),saved);
});

test('Hit 1 + 2 needs two fresh strikes of each chord before advancing to the next slot', async t => {
  const x=await setup(t);
  x.click('Open'); await x.midi(); await x.round('hits-12');
  assert.deepEqual([...x.d.querySelectorAll('.kt-beats .rhythm-hit')].map(el=>el.textContent),['1','2']);
  const hit = (time, notes) => {
    x.at(time);
    for (const n of notes) x.send(0x90,n,90);
    for (const n of notes) x.send(0x80,n,0);
  };
  hit(3140,slots[0].midis);
  assert.match(x.id('Chord').textContent,/Slot 1 ·/);
  hit(3640,slots[0].midis);
  assert.match(x.id('Chord').textContent,/Slot 4 ·/);
  hit(5140,slots[1].midis);
  const labels=[...x.id('Results').children].slice(0,4).map(el=>el.getAttribute('aria-label'));
  assert.deepEqual(labels,['Slot 1: On time','Slot 1: On time','Slot 4: On time','Slot 4: pending']);
});

test('Hold 1–3 plays through beat 3 and requires a physically held MIDI chord in Practice', async t => {
  const x=await setup(t,[slots[0]]);
  x.click('Open'); x.set('Target','hold-13'); x.set('Tempo','120');
  x.click('Start'); await calm();
  assert.equal(x.id('Feedback').textContent,'Connect MIDI to practice a hold');
  x.click('Demo'); await calm();
  x.at(4520);
  assert.equal(x.piano.querySelectorAll('.kt-example').length,3);
  x.at(4641);
  assert.equal(x.piano.querySelectorAll('.kt-example').length,0);
  x.click('Stop'); await x.midi(); await x.round('hold-13');
  x.at(6781);
  for (const n of slots[0].midis) x.send(0x90,n,90);
  // Simulate the hold reaching its release marker before a browser frame.
  await new Promise(resolve=>setTimeout(resolve,465));
  assert.match(x.id('Feedback').textContent,/Hold through 3/);
  x.at(8281);
  assert.equal(x.id('Feedback').textContent,'On time');
  for (const n of slots[0].midis) x.send(0x80,n,0);
  x.click('Stop');
  await x.round('hold-13'); x.at(10421);
  for (const n of slots[0].midis) x.send(0x90,n,90);
  for (const n of slots[0].midis) x.send(0x80,n,0);
  assert.equal(x.id('Feedback').textContent,'Released too soon · Count in again');
});

test('Auto Transpose shifts the active progression only after a pass and retries in the same key', async t => {
  const x=await setup(t);
  const saved=x.w.localStorage.getItem('pct_state_v1');
  x.click('Open'); await x.midi();
  x.set('TransposeStep','2');
  x.click('AutoTranspose');
  assert.equal(x.id('AutoTranspose').getAttribute('aria-pressed'),'true');
  const slot4=x.d.querySelector('#memoryGrid button[data-slot="3"]');
  slot4.dispatchEvent(new x.w.KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}));
  x.click('Reverse');
  x.click('TimingRecord');
  await x.round();
  assert.equal(x.id('AutoTranspose').disabled,true);
  assert.equal(x.id('TransposeStep').disabled,true);
  assert.match(x.id('Chord').textContent,/Slot 11/);
  const hit = (time, notes) => {
    x.at(time);
    for (const n of notes) x.send(0x90,n,90);
    for (const n of notes) x.send(0x80,n,0);
  };
  hit(3140,slots[2].midis);
  assert.doesNotMatch(x.id('Feedback').textContent,/New key/);
  hit(5140,slots[0].midis);
  assert.match(x.id('Feedback').textContent,/New key · \+2 half steps/);
  assert.match(x.id('Chord').textContent,/Slot 11/);
  hit(7140,slots[2].midis); // Original key no longer matches.
  assert.match(x.id('Feedback').textContent,/Wrong chord · Count in again/);
  const trace = await readTimingDownload(x);
  const plans = trace.events.filter(e=>e.type==='plan');
  assert.deepEqual(plans.map(e=>e.transposeSemitones),[0,2,2]);
  assert.deepEqual(plans[1].targets.map(e=>e.slot),[11,1]);
  assert.deepEqual(plans[1].targets.map(e=>e.expectedMidi),[[55,59,62],[62,66,69]]);
  x.click('Stop');
  assert.equal(x.id('TransposeStep').disabled,false);
  assert.match(x.id('Chord').textContent,/F major/);
  assert.equal(x.w.localStorage.getItem('pct_state_v1'),saved);
});

test('Auto Transpose can step down and return to the starting key', async t => {
  const x=await setup(t,[slots[0]]);
  x.click('Open'); await x.midi();
  x.set('TransposeStep','-6'); x.click('AutoTranspose');
  await x.round();
  const hit = (time, notes) => {
    x.at(time);
    for (const n of notes) x.send(0x90,n,90);
    for (const n of notes) x.send(0x80,n,0);
  };
  hit(3140,[60,64,67]);
  assert.match(x.id('Feedback').textContent,/New key · −6 half steps/);
  hit(5140,[54,58,61]);
  assert.equal(x.id('Feedback').textContent,'Back to the starting key');
});

function stored(x) {
  return JSON.parse(x.w.localStorage.getItem('pct_state_v1'));
}
function strike(x, notes, time) {
  x.at(time);
  notes.forEach((n,i) => x.send(0x90,n,90,time+i*12));
  notes.forEach(n => x.send(0x80,n,0,time+60));
}
test('Records only enabled beats, groups rolled notes, skips occupied slots and saves gaps', async t => {
  const x=await setup(t);
  x.click('Open'); await x.midi(); x.set('Tempo','120'); x.set('Target','hits-12');
  x.click('RecordChords'); await calm();
  strike(x,[60,64,67],1140); // count-in
  strike(x,[60,64,67],3060); // early, but still in beat 1 window
  strike(x,[62,65,69],3640); // beat 2
  strike(x,[61,65,68],4140); // beat 3, ignored
  x.at(5500); // rest through bar 2
  strike(x,[55,59,62],7140); // bar 3, beat 1
  x.at(7600);
  assert.match(x.id('Feedback').textContent,/Captured Slot 5/);
  assert.deepEqual(stored(x).bankChords[0][1],null); // not committed mid-take
  x.click('RecordChords');
  const state=stored(x);
  assert.deepEqual(state.bankChords[0][0],{name:slots[0].name,midis:slots[0].midis});
  assert.deepEqual(state.bankChords[0][1].midis,[60,64,67]);
  assert.deepEqual(state.bankChords[0][2].midis,[62,65,69]);
  assert.deepEqual(state.bankChords[0][4].midis,[55,59,62]);
  assert.deepEqual(state.recordedTakes[0].events.map(e=>[e.slot,e.bar,e.beat]),[[2,0,1],[3,0,2],[5,2,1]]);
  assert.equal(state.recordedTakes[0].bars,3);
  assert.equal(x.id('RecordedTiming').getAttribute('aria-pressed'),'true');
  x.click('Demo'); await calm();
  // The new count-in starts at 7740, first musical downbeat at 9740.
  x.at(9745); assert.match(x.id('Chord').textContent,/Slot 2/);
  x.at(10245); assert.match(x.id('Chord').textContent,/Slot 3/);
  x.at(11745); assert.equal(x.piano.querySelectorAll('.kt-example').length,0);
  x.at(13745); assert.match(x.id('Chord').textContent,/Slot 5/);
});
test('Hold 1–3 records only beat 1, and the click keeps going past the original twelve slots', async t => {
  const x=await setup(t,Array.from({length:11},(_,i)=>({slot:i+1,name:'Old',midis:[60,64,67]})));
  x.click('Open'); await x.midi(); x.set('Tempo','120'); x.set('Target','hold-13');
  x.click('RecordChords'); await calm();
  strike(x,[62,65,69],3640); // not beat 1
  strike(x,[61,65,68],5140);
  x.setAudio(7.2); x.at(5250);
  x.setAudio(7.5); x.at(5530);
  assert.match(x.id('Feedback').textContent,/Captured Slot 12/);
  const n=x.played.length;
  x.setAudio(7.95); x.at(5990);
  assert.ok(x.played.length>n);
  strike(x,[63,67,70],7140);
  x.click('RecordChords');
  assert.deepEqual(stored(x).bankChords[0][11].midis,[61,65,68]);
  assert.deepEqual(stored(x).recordedTakes[0].events.map(e=>[e.slot,e.bar,e.beat]),[[12,1,1],[13,2,1]]);
});
test('No MIDI or no captured chords leaves chord memory untouched', async t => {
  const x=await setup(t,[]);
  x.click('Open'); x.click('RecordChords');
  assert.match(x.id('Feedback').textContent,/Connect MIDI/);
  await x.midi(); x.set('Tempo','120'); x.click('RecordChords'); await calm();
  x.at(3190); x.click('RecordChords');
  assert.match(x.id('Feedback').textContent,/No chords captured/);
  assert.deepEqual(stored(x).recordedTakes,{});
  assert.equal(stored(x).bankChords[0].filter(Boolean).length,0);
});
test('A saved take survives reload and Practice accepts only its recorded positions and preserves the rests in Loop', async t => {
  const x=await setup(t,slots,{recordedTakes:{0:{meter:'4/4',hit:'hits-12',bars:3,events:[
    {slot:1,bar:0,beat:2,notes:'60,64,67'},
    {slot:4,bar:2,beat:1,notes:'55,59,62'}
  ]}}});
  x.click('Open'); assert.equal(x.id('RecordedTiming').hidden,false);
  await x.midi(); x.set('Tempo','120');
  x.click('RecordedTiming'); x.click('Loop'); x.click('Start'); await calm();
  strike(x,[60,64,67],3640);
  x.at(4020);
  assert.match(x.id('Results').children[0].getAttribute('aria-label'),/On time/);
  x.at(5500);
  assert.match(x.id('Chord').textContent,/Slot 4/);
  strike(x,[55,59,62],7140);
  x.at(7520);
  assert.match(x.id('Results').children[1].getAttribute('aria-label'),/On time/);
  x.at(9145);
  assert.match(x.id('Chord').textContent,/Slot 1/);
});
test('A recording storage failure cannot leave partial writes or overwrite existing memory', async t => {
  const x=await setup(t);
  x.click('Open'); await x.midi();
  x.set('Tempo','120'); x.click('RecordChords'); await calm();
  strike(x,[60,64,67],3140); x.at(3500);
  const before=stored(x);
  x.w.Storage.prototype.setItem=()=>{throw new Error('full');};
  x.click('RecordChords');
  assert.match(x.id('Feedback').textContent,/Could not save/);
  assert.deepEqual(stored(x),before);
  assert.equal(x.w.KTTransposer.chords()[1],null);
});

test('Clear All waits for confirmation, clears only the shown bank and removes its recorded timing', async t => {
  const x=await setup(t,slots,{recordedTakes:{0:{meter:'4/4',hit:'1',bars:2,events:[
    {slot:1,bar:1,beat:1,notes:'60,64,67'}
  ]}}});
  const $=id=>x.d.getElementById(id);
  x.click('Open');
  $('clearChordBank').click();
  assert.equal($('clearChordBankModal').open,true);
  assert.equal(x.d.activeElement,$('clearChordBankCancel'));
  assert.match($('clearChordBankTitle').textContent,/Clear C bank/);
  assert.match($('clearChordBankMessage').textContent,/3 saved chords/);
  $('clearChordBankCancel').click();
  assert.equal(stored(x).bankChords[0].filter(Boolean).length,3);
  $('clearChordBank').click();
  $('clearChordBankForm').dispatchEvent(new x.w.Event('submit',{cancelable:true}));
  assert.equal($('clearChordBankModal').open,false);
  assert.equal(stored(x).bankChords[0].filter(Boolean).length,0);
  assert.equal(stored(x).bankChords[1][0].name,'Different bank');
  assert.equal(x.id('RecordedTiming').hidden,true);
  assert.equal($('clearChordBank').disabled,true);
  assert.equal($('memoryGrid').querySelectorAll('.filled').length,0);
});
test('Clear All preserves every chord if writing fails', async t => {
  const x=await setup(t);
  const $=id=>x.d.getElementById(id);
  $('clearChordBank').click();
  const before=stored(x);
  x.w.Storage.prototype.setItem=()=>{throw new Error('full');};
  $('clearChordBankForm').dispatchEvent(new x.w.Event('submit',{cancelable:true}));
  assert.equal($('clearChordBankModal').open,true);
  assert.match($('clearChordBankError').textContent,/No slots/);
  assert.deepEqual(stored(x),before);
  assert.equal($('memoryGrid').querySelectorAll('.filled').length,3);
});
test('Clear All refuses to erase a bank that changed while the confirmation was open', async t => {
  const x=await setup(t);
  const $=id=>x.d.getElementById(id);
  $('clearChordBank').click();
  assert.equal(x.w.KTChordMemory.commit([{bank:0,slot:1,value:{name:'Added',midis:[62,65,69]}}]),true);
  $('clearChordBankForm').dispatchEvent(new x.w.Event('submit',{cancelable:true}));
  assert.match($('clearChordBankError').textContent,/bank changed/);
  assert.equal(stored(x).bankChords[0].filter(Boolean).length,4);
});

const spacedTake = {0:{meter:'4/4',hit:'1',bars:7,events:[
  {slot:1,bar:0,beat:1,notes:'60,64,67'},
  {slot:4,bar:2,beat:1,notes:'55,59,62'},
  {slot:11,bar:6,beat:1,notes:'53,57,60'}
]}};
test('Eight measures keeps recorded chords on 1, 3 and 7 and loops after measure 8', async t => {
  const x=await setup(t,slots,{recordedTakes:spacedTake});
  x.click('Open'); await x.midi(); x.set('Tempo','120'); x.click('RecordedTiming');
  x.set('Measures','8'); x.click('Loop'); x.click('Start'); await calm();
  assert.equal(x.id('Measures').disabled,true);
  strike(x,[60,64,67],3140);
  x.at(5350); assert.match(x.id('Chord').textContent,/Slot 4/);
  strike(x,[55,59,62],7140);
  x.at(11150); assert.match(x.id('Chord').textContent,/Slot 11/);
  strike(x,[53,57,60],15140);
  x.at(18150);
  assert.equal([...x.id('Results').children].filter(e=>e.classList.contains('on')).length,3);
  x.at(19141);
  assert.match(x.id('Chord').textContent,/Slot 1/);
  assert.equal([...x.id('Results').children].filter(e=>e.classList.contains('on')).length,0);
  x.click('Stop'); assert.equal(x.id('Measures').disabled,false);
  assert.deepEqual(stored(x).recordedTakes,spacedTake);
});
test('A shorter measure choice is limited by the last recorded chord', async t => {
  const x=await setup(t,slots,{recordedTakes:spacedTake});
  x.click('Open'); x.click('RecordedTiming'); x.set('Tempo','120'); x.set('Measures','4');
  assert.equal(x.id('Measures').value,'7');
  assert.match(x.id('Feedback').textContent,/keep every chord/);
  x.click('Demo'); await calm();
  x.at(5150); assert.equal(x.id('Chord').textContent,'Rest');
  x.at(15145);
  assert.match(x.id('Chord').textContent,/Slot 11/);
  assert.equal(x.piano.querySelectorAll('.kt-example').length,3);
});
test('Measures adds rests after regular memory slots without repeating or rewriting them', async t => {
  const x=await setup(t);
  x.click('Open'); x.set('Tempo','120'); x.set('Measures','5'); x.click('Demo'); await calm();
  x.at(7150); assert.match(x.id('Chord').textContent,/Slot 11/);
  x.at(9150); assert.equal(x.id('Chord').textContent,'Rest');
  x.at(11150); assert.equal(x.id('Chord').textContent,'Rest');
  x.at(13145); assert.equal(x.id('Stop').hidden,true);
  assert.equal(stored(x).bankChords[0].filter(Boolean).length,3);
});

test('Measures is grouped with Meter, Hit on and BPM, not transport', async t => {
  const x=await setup(t);
  const setupRow=x.id('Measures').closest('.kt-setup');
  assert.ok(setupRow);
  assert.deepEqual([...setupRow.querySelectorAll('input, select, button')].map(el=>el.id),
    ['ktMeter','ktTarget','ktTempo','ktMeasures']);
  assert.equal(x.id('Measures').closest('.kt-transport'),null);
});

test('Recorded Example follows individual releases and pedal-up across a measure boundary', async t => {
  const x=await setup(t,[]);
  x.click('Open'); await x.midi(); x.set('Tempo','120');
  x.click('RecordChords'); await calm();
  x.at(3140); x.send(0x90,60,90,3140); x.send(0x90,64,90,3150); x.send(0x90,67,90,3160);
  x.at(3220); x.send(0x80,60,0);
  x.at(3270); x.send(0xb0,64,127);
  x.at(3320); x.send(0x80,64,0); x.send(0x80,67,0);
  x.at(5600); x.send(0xb0,64,0);
  x.at(5900); x.click('RecordChords');
  assert.deepEqual(stored(x).recordedTakes[0].events[0].voices,[[60,0,.16],[64,.02,4.9],[67,.04,4.88]]);
  const before=x.played.length;
  x.click('Demo'); await calm();
  const voices=x.played.slice(before).filter(n=>n.frequency.value<400);
  assert.equal(voices.length,3);
  assert.ok(Math.abs((voices[0].end-voices[0].at)-.09)<.001);
  assert.ok(Math.abs((voices[1].end-voices[1].at)-2.46)<.001);
  assert.ok(Math.abs(voices[1].end-voices[2].end)<.001);
  const keys=()=>[...x.piano.querySelectorAll('.kt-example')].map(k=>Number(k.dataset.midi)).sort((a,b)=>a-b);
  x.at(8070); assert.deepEqual(keys(),[60,64,67]);
  x.at(8150); assert.deepEqual(keys(),[64,67]);
  x.at(10200); assert.deepEqual(keys(),[64,67]);
  x.at(10505); assert.deepEqual(keys(),[]);
});
test('Measures uses the same select control as Meter and Hit on, with Auto and valid lengths', async t => {
  const x=await setup(t);
  x.click('Open');
  assert.equal(x.id('Measures').tagName,x.id('Meter').tagName);
  assert.equal(x.id('Measures').className,x.id('Target').className);
  assert.equal(x.id('Measures').options[0].textContent,'Auto');
  assert.equal(x.id('Measures').options[2].disabled,true);
  assert.equal(x.id('Measures').options[3].disabled,false);
});

test('Recording in a full bank adds slots 13 and 14 without changing the original twelve', async t => {
  const entries=Array.from({length:12},(_,i)=>({slot:i+1,name:'Old '+(i+1),midis:[60,64,67]}));
  const x=await setup(t,entries);
  const before=stored(x).bankChords[0];
  x.click('Open'); await x.midi(); x.set('Tempo','120'); x.set('Target','hits-12');
  x.click('RecordChords'); await calm();
  assert.equal(x.d.getElementById('addMemorySlot').disabled,true);
  strike(x,[62,65,69],3140); x.at(3500);
  strike(x,[64,67,71],3640); x.at(3970);
  assert.ok(x.d.querySelector('#memoryGrid [data-slot="13"]'));
  assert.equal(stored(x).bankChords[0].length,12);
  x.click('RecordChords');
  const after=stored(x);
  assert.deepEqual(after.bankChords[0].slice(0,12),before);
  assert.deepEqual(after.bankChords[0].slice(12).map(e=>e.midis),[[62,65,69],[64,67,71]]);
  assert.deepEqual(after.recordedTakes[0].events.map(e=>e.slot),[13,14]);
  assert.equal(x.id('Reverse').textContent,'1 → 14');
  assert.equal(x.d.getElementById('addMemorySlot').disabled,false);
  x.click('Demo'); await calm();
  x.at(6115);
  assert.match(x.id('Chord').textContent,/Slot 13/);
});
test('+ Slot expands only the current bank and expanded slots work in Edit and Clear All', async t => {
  const x=await setup(t);
  const $=id=>x.d.getElementById(id);
  $('addMemorySlot').click();
  assert.equal(stored(x).bankChords[0].length,13);
  assert.equal(stored(x).bankChords[1].length,12);
  assert.equal($('memoryGrid').querySelectorAll('.memBtn').length,13);
  x.w.KTTransposer.capture([62,65,69]);
  $('slotEdit').click();
  $('memoryGrid').querySelector('[data-slot="12"]').click();
  assert.match($('slotEditorTitle').textContent,/Slot 13/);
  $('slotEditor').querySelector('[data-slot-action="save"]').click();
  assert.deepEqual(stored(x).bankChords[0][12].midis,[62,65,69]);
  $('clearChordBank').click();
  assert.match($('clearChordBankMessage').textContent,/4 saved chords/);
  $('clearChordBankForm').dispatchEvent(new x.w.Event('submit',{cancelable:true}));
  assert.deepEqual(stored(x).bankChords[0],Array(13).fill(null));
  assert.equal(stored(x).bankChords[1][0].name,'Different bank');
});
test('Expanded slots and their recorded timing load from storage', async t => {
  const x=await setup(t,[{slot:13,name:'New chord',midis:[60,64,67]}],{recordedTakes:{
    0:{meter:'4/4',hit:'1',bars:1,events:[{slot:13,bar:0,beat:1,notes:'60,64,67'}]}
  }});
  x.click('Open'); assert.equal(x.id('RecordedTiming').hidden,false);
  assert.equal(x.d.querySelector('#memoryGrid [data-slot="12"]').classList.contains('filled'),true);
  x.d.getElementById('btnBankNext').click();
  assert.equal(x.d.querySelectorAll('#memoryGrid .memBtn').length,12);
  x.d.getElementById('btnBankPrev').click();
  assert.equal(x.d.querySelectorAll('#memoryGrid .memBtn').length,13);
});
test('Canceling a recording discards provisional slots and leaves saved chords untouched', async t => {
  const entries=Array.from({length:12},(_,i)=>({slot:i+1,name:'Old '+(i+1),midis:[60,64,67]}));
  const x=await setup(t,entries);
  x.click('Open'); await x.midi(); x.set('Tempo','120');
  x.click('RecordChords'); await calm(); strike(x,[62,65,69],3140); x.at(3500);
  assert.equal(x.d.querySelectorAll('#memoryGrid .memBtn').length,13);
  x.click('Open'); // leave without pressing Stop recording
  assert.equal(x.d.querySelectorAll('#memoryGrid .memBtn').length,12);
  assert.equal(stored(x).bankChords[0].length,12);
});

test('A loaded memory chord marks only out-of-chord live notes red, including a pedal tail', async t => {
  const x=await setup(t);
  const key=n=>x.piano.querySelector('[data-midi="'+n+'"]');
  await x.midi();
  x.send(0x90,63,90);
  assert.equal(key(63).classList.contains('kt-wrong'),false);
  x.d.querySelector('#memoryGrid [data-slot="0"]').click(); // C, E, G
  assert.equal(key(63).classList.contains('kt-wrong'),true);
  x.send(0x90,60,90); x.send(0x90,72,90);
  assert.equal(key(60).classList.contains('kt-wrong'),false);
  assert.equal(key(72).classList.contains('kt-wrong'),false);
  x.send(0xb0,64,127); x.send(0x80,63,0);
  assert.equal(key(63).classList.contains('kt-wrong'),false);
  assert.equal(key(63).classList.contains('kt-wrong-tail'),true);
  x.send(0xb0,64,0);
  assert.equal(key(63).classList.contains('kt-wrong-tail'),false);
});
test('Practice marks wrong MIDI and touch notes against the guide, not the previously selected slot', async t => {
  const x=await setup(t);
  const key=n=>x.piano.querySelector('[data-midi="'+n+'"]');
  x.d.querySelector('#memoryGrid [data-slot="3"]').click(); // G, B, D
  x.click('Open'); await x.midi(); await x.round('1'); // Starts on C, E, G
  x.at(3140);
  x.tap(63); assert.equal(key(63).classList.contains('kt-wrong'),true);
  x.tap(63); assert.equal(key(63).classList.contains('kt-wrong'),false);
  x.send(0x90,59,90); assert.equal(key(59).classList.contains('kt-wrong'),true);
  x.send(0x90,60,90); assert.equal(key(60).classList.contains('kt-wrong'),false);
  x.click('Stop');
  assert.equal(key(59).classList.contains('kt-wrong'),false); // Back to loaded G chord.
});
test('A correct held note does not turn red when Practice advances to a different chord', async t => {
  const x=await setup(t);
  const key=n=>x.piano.querySelector('[data-midi="'+n+'"]');
  x.click('Open'); await x.midi(); await x.round('1');
  x.at(3140);
  x.send(0x90,60,90); x.send(0x90,64,90); x.send(0x90,67,90);
  await new Promise(resolve=>setTimeout(resolve,460));
  assert.match(x.id('Chord').textContent,/Slot 4/);
  assert.equal(key(60).classList.contains('kt-wrong'),false);
  x.at(5140);
  x.send(0x90,72,90);
  assert.equal(key(72).classList.contains('kt-wrong'),true);
});

test('An unused bank shows just + and each click reveals exactly one numbered tile', async t => {
  const x=await setup(t,[],{revealedSlots:null});
  const grid=x.d.getElementById('memoryGrid'), add=x.d.getElementById('addMemorySlot');
  const tiles=()=>[...grid.children].map(el=>el.textContent.trim());
  assert.deepEqual(tiles(),['+']);
  assert.match(add.getAttribute('aria-label'),/memory slot/);
  add.click(); assert.deepEqual(tiles(),['1','+']);
  add.click(); assert.deepEqual(tiles(),['1','2','+']);
  assert.equal(stored(x).revealedSlots[0],2);
  assert.equal(stored(x).bankChords[0].length,12);
  x.d.getElementById('btnBankNext').click();
  x.d.getElementById('btnBankPrev').click();
  assert.deepEqual(tiles(),['1','2','+']);
});

test('Recording in an unused bank reveals captured slots without exposing placeholders', async t => {
  const x=await setup(t,[],{revealedSlots:null});
  const grid=x.d.getElementById('memoryGrid');
  const tiles=()=>[...grid.children].map(el=>el.textContent.trim());
  x.click('Open'); await x.midi(); x.set('Tempo','120'); x.set('Target','hits-12');
  x.click('RecordChords'); await calm();
  strike(x,[60,64,67],3140); x.at(3510);
  assert.deepEqual(tiles(),['1','+']);
  strike(x,[62,65,69],3640); x.at(3990);
  x.click('RecordChords');
  assert.deepEqual(tiles(),['1','2','+']);
  assert.equal(stored(x).bankChords[0].filter(Boolean).length,2);
  x.d.getElementById('clearChordBank').click();
  x.d.getElementById('clearChordBankForm').dispatchEvent(new x.w.Event('submit',{cancelable:true}));
  assert.deepEqual(tiles(),['+']);
});

test('Chord Memory and Practice have useful hover hints without visible help text', async t => {
  const x=await setup(t,[],{revealedSlots:null});
  const $=id=>x.d.getElementById(id);
  assert.equal($('addMemorySlot').textContent.trim(),'+');
  assert.equal($('addMemorySlot').title,'Add slot 1');
  $('addMemorySlot').click();
  assert.equal($('addMemorySlot').title,'Add slot 2');
  const slot=$('memoryGrid').querySelector('[data-slot="0"]');
  assert.match(slot.title,/Empty.*save here/);
  $('slotEdit').click();
  assert.match(slot.title,/Open slot actions/);
  assert.match($('slotEdit').title,/Finish editing/);
  for (const button of x.id('Practice').querySelectorAll('button, select')) assert.ok(button.title,button.id);
  assert.match(x.id('Target').title,/record chords/);
  assert.match($('clearChordBank').title,/confirming/);
});

test('Practice marks an octave-up chord red and does not advance the guide', async t => {
  const x=await setup(t);
  x.click('Open'); await x.midi(); await x.round('1'); x.at(3140);
  const keys=cls=>[...x.piano.querySelectorAll('.'+cls)].map(k=>Number(k.dataset.midi)).sort((a,b)=>a-b);
  for (const n of [72,76,79]) x.send(0x90,n,90);
  assert.deepEqual(keys('kt-wrong'),[72,76,79]);
  assert.deepEqual(keys('kt-guide'),[60,64,67]);
  for (const n of [72,76,79]) x.send(0x80,n,64);
  assert.match(x.id('Feedback').textContent,/Wrong chord/);
  assert.match(x.id('Chord').textContent,/Slot 1/);
  assert.deepEqual(keys('kt-guide'),[60,64,67]);
});

test('Example loops with no second count-in and Stop cancels queued passes', async t => {
  const x=await setup(t,[slots[0]]);
  x.click('Open'); x.set('Tempo','120'); x.click('Loop'); x.click('Demo'); await calm();
  const pitches=()=>x.played.filter(o=>o.frequency.value<500);
  const clicks=()=>x.played.filter(o=>o.frequency.value>=900).map(o=>Math.round(o.at*1000));
  assert.deepEqual(pitches().filter((_,i)=>i%3===0).map(n=>Math.round(n.at*1000)),[5140,7140]);
  x.at(5141);
  assert.deepEqual(pitches().filter((_,i)=>i%3===0).map(n=>Math.round(n.at*1000)),[5140,7140,9140]);
  assert.ok(clicks().slice(1).every((v,i)=>v-clicks()[i]===500));
  assert.equal(x.id('Stop').hidden,false);
  x.d.body.dispatchEvent(new x.w.KeyboardEvent('keydown',{key:' ',code:'Space',bubbles:true,cancelable:true}));
  assert.equal(x.id('Stop').hidden,true);
  assert.ok(x.played.every(o=>o.end===0));
});

test('Example with Loop and Auto Transpose steps through new keys and keeps recorded rests and note lengths', async t => {
  const recordedTakes={0:{meter:'4/4',hit:'1',bars:2,events:[
    {slot:1,bar:0,beat:1,notes:'60,64,67',voices:[[60,0,3.4],[64,.02,3.38],[67,.04,3.36]]}
  ]}};
  const x=await setup(t,[slots[0]],{recordedTakes});
  const saved=stored(x);
  x.click('Open'); x.set('Tempo','120'); x.click('RecordedTiming');
  x.click('Loop'); x.click('AutoTranspose'); x.set('TransposeStep','-2');
  x.click('Demo'); await calm();
  const n=o=>Math.round(69+12*Math.log2(o.frequency.value/440));
  const pitched=()=>x.played.filter(o=>o.frequency.value<500);
  assert.deepEqual(pitched().map(n),[60,64,67,58,62,65]);
  x.at(5500); assert.equal(x.piano.querySelectorAll('.kt-example').length,0);
  x.at(7180);
  assert.match(x.id('Feedback').textContent,/New key/);
  assert.deepEqual([...x.piano.querySelectorAll('.kt-example')].map(k=>Number(k.dataset.midi)).sort((a,b)=>a-b),[58,62,65]);
  assert.deepEqual(pitched().map(n),[60,64,67,58,62,65,56,60,63]);
  assert.ok(Math.abs(pitched()[3].at-pitched()[0].at-4)<.001);
  assert.ok(Math.abs((pitched()[3].end-pitched()[3].at)-1.71)<.001);
  assert.deepEqual(stored(x),saved);
  x.click('Stop');
});

test('Practice checks the exact keys of a loaded slot before Start; normal memory play remains flexible', async t => {
  const x=await setup(t); await x.midi();
  const key=n=>x.piano.querySelector('[data-midi="'+n+'"]');
  const slot=x.d.querySelector('#memoryGrid [data-slot="0"]');
  slot.click();
  x.send(0x90,72,90); assert.equal(key(72).classList.contains('kt-wrong'),false);
  x.click('Open'); slot.click();
  assert.equal(x.id('Stop').hidden,true);
  assert.equal(key(72).classList.contains('kt-wrong'),true);
  x.send(0x90,60,90); assert.equal(key(60).classList.contains('kt-wrong'),false);
  x.tap(76); assert.equal(key(76).classList.contains('kt-wrong'),true);
  x.click('Open');
  assert.equal(key(72).classList.contains('kt-wrong'),false);
});

test('A cold reload restores recorded note positions, pedal lengths, Hold and tempo', async t => {
  const x=await setup(t,[]);
  x.click('Open'); await x.midi(); x.set('Tempo','120'); x.set('Target','hold-13');
  x.click('RecordChords'); await calm();
  x.at(3140); x.send(0xb0,64,127);
  for(const n of [60,64,67]) x.send(0x90,n,90);
  x.at(3310); for(const n of [60,64,67]) x.send(0x80,n,0);
  x.at(4850); x.send(0xb0,64,0); x.at(4990); x.click('RecordChords');
  const storedBanks=x.w.localStorage.getItem('pct_state_v1');
  const storedSetup=x.w.localStorage.getItem('kt_practice_setup_v1');
  const y=await setup(t,[],{storedBanks,storedSetup});
  y.click('Open');
  assert.equal(y.id('RecordedTiming').getAttribute('aria-pressed'),'true');
  assert.equal(y.id('Target').value,'hold-13');
  assert.equal(y.id('Tempo').value,'120');
  y.click('Demo'); await calm();
  const pitches=y.played.filter(o=>o.frequency.value<400);
  assert.deepEqual(pitches.map(o=>Math.round(69+12*Math.log2(o.frequency.value/440))),[60,64,67]);
  assert.ok(pitches.every(o=>Math.abs((o.end-o.at)-1.72)<.001));
  assert.deepEqual(stored(y).recordedTakes,JSON.parse(storedBanks).recordedTakes);
});

test('A saved take from an earlier build is used on reload unless explicitly turned off', async t => {
  const x=await setup(t);
  const banks=stored(x);
  banks.recordedTakes={0:{meter:'4/4',hit:'hold-13',bars:1,events:[{slot:1,bar:0,beat:1,notes:'60,64,67'}]}};
  const storedBanks=JSON.stringify(banks);
  const y=await setup(t,[],{storedBanks});
  y.click('Open');
  assert.equal(y.id('RecordedTiming').getAttribute('aria-pressed'),'true');
  y.click('RecordedTiming');
  y.set('Target','3'); y.set('Measures','7');
  const z=await setup(t,[],{storedBanks,storedSetup:y.w.localStorage.getItem('kt_practice_setup_v1')});
  z.click('Open');
  assert.equal(z.id('RecordedTiming').getAttribute('aria-pressed'),'false');
  assert.equal(z.id('Target').value,'3');
  assert.equal(z.id('Measures').value,'7');
});

test('Timing download includes recording before Practice, with raw MIDI, ignored notes and saved sustain lengths', async t => {
  const x=await setup(t,[]);
  x.click('Open'); await x.midi(); x.set('Tempo','120'); x.set('Target','hold-13');
  x.click('TimingRecord');
  x.click('RecordChords'); await calm();
  x.at(1650); x.send(0x90,55,80); x.send(0x80,55,0);
  x.at(3140); x.send(0xb0,64,127);
  for (const n of [60,64,67]) x.send(0x90,n,90);
  x.at(3310); for (const n of [60,64,67]) x.send(0x80,n,0);
  x.at(3640); x.send(0x90,72,75); x.send(0x80,72,0);
  x.at(4850); x.send(0xb0,64,0); x.at(4990); x.click('RecordChords');
  const {events}=await readTimingDownload(x);
  assert.ok(events.every(e=>e.phase==='recording' && e.takeId===events[0].takeId));
  assert.equal(events[0].type,'recording-plan');
  assert.equal(events[0].hitOn,'hold-13');
  assert.equal(events[0].bpm,120);
  assert.equal(events.filter(e=>e.type==='note-on').length,5);
  assert.equal(events.filter(e=>e.type==='note-off').length,5);
  assert.ok(events.find(e=>e.type==='recording-note-decision'&&e.midi===55&&e.reason==='count-in'));
  assert.ok(events.find(e=>e.type==='recording-note-decision'&&e.midi===72&&e.reason==='not a selected hit beat'));
  assert.deepEqual(events.find(e=>e.type==='chord-captured').midi,[60,64,67]);
  assert.ok(events.filter(e=>e.type==='recording-release').every(e=>e.pedalHeld));
  assert.deepEqual(events.find(e=>e.type==='sustain'&&!e.down).sustainedMidi,[60,64,67]);
  const end=events.at(-1);
  assert.equal(end.outcome,'saved');
  assert.deepEqual(end.savedSlots.map(({slot,bar,beat,midi})=>({slot,bar,beat,midi})),[{slot:1,bar:1,beat:1,midi:[60,64,67]}]);
  assert.ok(end.savedSlots[0].voices.every(v=>v.durationBeats===3.42));

  await x.round();
  const combined=await readTimingDownload(x);
  assert.ok(combined.events.some(e=>e.type==='recording-stop'));
  assert.ok(combined.events.some(e=>e.type==='plan'));
});

test('Record chords does not log MIDI or a take unless Timing log is enabled', async t => {
  const x=await setup(t,[]);
  x.click('Open'); await x.midi(); x.set('Tempo','120');
  x.click('RecordChords'); await calm();
  strike(x,[60,64,67],3140);
  x.at(3600); x.click('RecordChords');
  assert.equal(x.id('TimingDownload').disabled,true);
  assert.match(x.id('Feedback').textContent,/1 chord saved/);
});

test('Falling notes use the same piano on Example and Start and track the exact key positions', async t => {
  const x = await setup(t, [slots[0]]);
  x.click('Open');
  const lane=x.id('NoteLane');
  lane.getBoundingClientRect=()=>({left:8,width:300,height:144});
  for (const midi of [60,64,67]) x.piano.querySelector('[data-midi="'+midi+'"]').getBoundingClientRect=
    ()=>({left:8+(midi-60)*16,width:16});
  assert.equal(lane.hidden,true);
  assert.equal(x.id('PianoPanel'),null);
  x.set('Tempo','120'); x.click('Demo'); await calm();
  assert.equal(lane.hidden,false); assert.equal(x.piano.closest('[hidden]'),null);
  x.at(2900);
  const bars=[...lane.children];
  assert.deepEqual(bars.map(e=>Number(e.dataset.midi)),[60,64,67]);
  assert.equal(parseFloat(bars[1].style.left)-parseFloat(bars[0].style.left),64);
  assert.equal(lane.querySelectorAll('.at-key').length,0);
  x.at(3140);
  assert.equal(lane.querySelectorAll('.at-key').length,3);
  x.click('PracticePanel'); assert.equal(x.id('PracticeBody').hidden,true);
  assert.equal(x.id('CompactStop').hidden,false);
  x.click('CompactStop'); assert.equal(lane.hidden,true);
  assert.equal(lane.childElementCount,0);
  assert.equal(x.piano.closest('[hidden]'),null);
  x.click('PracticePanel'); await x.round();
  assert.equal(lane.hidden,false);
  x.at(5100);
  assert.equal(lane.childElementCount,3);
  assert.equal(x.d.querySelectorAll('#piano').length,1);
});

test('Falling bar lengths reflect recorded releases and keep the lane open at a loop boundary', async t => {
  const x = await setup(t,[],{});
  x.click('Open'); await x.midi(); x.set('Tempo','120');
  x.click('RecordChords'); await calm();
  x.at(3140); x.send(0x90,60,90); x.send(0x90,64,90);
  x.at(3270); x.send(0x80,60,0);
  x.at(3750); x.send(0x80,64,0);
  x.at(3810); x.click('RecordChords');
  x.click('Loop'); x.click('Demo'); await calm();
  const lane=x.id('NoteLane');
  x.at(5780);
  const [short,long]=[...lane.children];
  assert.equal(short.dataset.midi,'60'); assert.equal(long.dataset.midi,'64');
  assert.ok(parseFloat(long.style.height)>parseFloat(short.style.height)*2);
  x.at(7951);
  assert.equal(lane.hidden,false);
  x.click('Stop');
  assert.equal(lane.hidden,true);
});

test('Each panel restores its own visibility without changing saved chord slots', async t => {
  const x=await setup(t);
  assert.equal(x.id('TransposeBody').hidden,false);
  assert.equal(x.id('MemoryBody').hidden,false);
  assert.equal(x.id('PracticeBody').hidden,false);
  const banks=x.w.localStorage.getItem('pct_state_v1');
  x.click('TransposePanel'); x.click('PracticePanel');
  assert.equal(x.id('TransposePanel').getAttribute('aria-expanded'),'false');
  const y=await setup(t,slots,{panels:x.w.localStorage.getItem('kt_panels_v1'),storedBanks:banks});
  assert.equal(y.id('TransposeBody').hidden,true);
  assert.equal(y.id('PracticeBody').hidden,true);
  assert.equal(y.id('MemoryBody').hidden,false);
  assert.equal(y.piano.closest('[hidden]'),null);
  assert.deepEqual(stored(y),JSON.parse(banks));
});

test('Wait Mode pauses indefinitely, ignores a wrong octave, and resumes after a rolled MIDI chord', async t => {
  const x=await setup(t);
  x.click('Open'); await x.midi(); x.click('Wait'); await x.round();
  x.at(3140);
  const lane=x.id('NoteLane');
  const positions=()=>Array.from(lane.querySelectorAll('[data-midi]'),e=>[+e.dataset.midi,e.style.transform]);
  const parked=positions();
  assert.deepEqual(parked.map(([n])=>n),[60,64,67]);
  const count=x.played.length;
  x.at(10140);
  assert.deepEqual(positions(),parked);
  assert.equal(x.played.length,count);
  x.send(0x90,72,90); x.send(0x80,72,0);
  assert.match(x.id('Feedback').textContent,/Wrong key/);
  assert.deepEqual(positions(),parked);
  x.send(0x90,60,90); x.send(0x80,60,0);
  assert.deepEqual(positions().map(([n])=>n),[64,67]);
  x.at(12140); x.send(0x90,64,90); x.send(0x80,64,0);
  x.at(13140); x.send(0x90,67,90); x.send(0x80,67,0);
  assert.match(x.id('Feedback').textContent,/Chord complete/);
  assert.equal(x.id('Results').children[0].textContent,'✓');
  x.at(13540);
  assert.ok(x.played.length>count,'click resumes on the shifted beat');
  x.at(15140);
  assert.deepEqual(positions().map(([n])=>n),[55,59,62]);
  x.click('Stop');
  assert.equal(lane.hidden,true);
});

test('Wait Mode is saved locally; Example never waits, and on-screen keys work in Practice', async t => {
  const x=await setup(t,[slots[0]]);
  x.click('Open'); x.click('Wait');
  const y=await setup(t,[slots[0]],{storedSetup:x.w.localStorage.getItem('kt_practice_setup_v1')});
  y.click('Open');
  assert.equal(y.id('Wait').getAttribute('aria-pressed'),'true');
  y.set('Tempo','120'); y.click('Demo'); await calm();
  y.at(6000); assert.equal(y.id('NoteLane').hidden,true);
  await y.round(); y.at(8140);
  y.tap(72); assert.match(y.id('Feedback').textContent,/Wrong key/);
  assert.equal(y.piano.querySelector('[data-midi="72"]').classList.contains('kt-wrong'),true);
  for(const n of [60,64,67]) y.tap(n);
  assert.equal(y.id('Results').children[0].textContent,'✓');
  y.at(10150); assert.equal(y.id('NoteLane').hidden,true);
});

test('Wait Mode loops into the next transposed chord on the same timeline', async t => {
  const x=await setup(t,[slots[0]]);
  x.click('Open'); await x.midi(); x.click('Wait');
  x.click('AutoTranspose'); x.set('TransposeStep','1');
  await x.round();
  x.at(3140);
  x.at(4140); for(const midi of slots[0].midis) x.send(0x90,midi,90);
  for(const midi of slots[0].midis) x.send(0x80,midi,0);
  x.at(6140); assert.equal(x.id('NoteLane').hidden,false);
  x.at(6170);
  assert.deepEqual([...x.id('NoteLane').querySelectorAll('[data-midi]')].map(el=>+el.dataset.midi),[61,65,68]);
  x.at(14000);
  assert.deepEqual([...x.id('NoteLane').querySelectorAll('[data-midi]')].map(el=>+el.dataset.midi),[61,65,68]);
  assert.deepEqual(stored(x).bankChords[0][0].midis,[60,64,67]);
});
