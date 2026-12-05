const { test } = require('node:test');
const assert = require('node:assert/strict');
const { makePlan, score, uniqueNotes, midiMessage } = require('../js/practice.js');
const triad = [60,64,67];
test('One 4/4 count-in precedes beat 1, and beat 1 repeats once a bar', () => {
  const p = makePlan(500, 120, '1');
  assert.equal(p.targets[0].time, 2500);
  assert.equal(p.targets[1].time, 4500);
  assert.equal(p.targets.length, 8);
});
for(let beat=2;beat<=4;beat++) test('Selected beat ' + beat + ' stays in the correct bar', () => {
  const p = makePlan(500, 120, String(beat));
  assert.equal(p.targets[0].time, 2500 + (beat-1)*500);
  assert.equal(p.targets[1].time, 4500 + (beat-1)*500);
});
test('Rotate gives each beat a bar, including a one-beat gap from 4 back to 1', () => {
  const p = makePlan(0,120,'rotate');
  assert.deepEqual(p.targets.map(t=>t.beat), [1,2,3,4,1,2,3,4]);
  assert.equal(p.targets[4].time-p.targets[3].time, 500);
});
test('Beat tolerance distinguishes on time, early and late', () => {
  const p = makePlan(0, 120, '1'), t = p.targets[0].time;
  assert.equal(score(p,triad,triad,t-80,t+10).result,'on');
  assert.equal(score(p,triad,triad,t+80,t+85).result,'on');
  assert.equal(score(p,triad,triad,t-81,t).result,'early');
  assert.equal(score(p,triad,triad,t+81,t+85).result,'late');
});
test('Count-in does not count; a correct chord is accepted late until the next target beat', () => {
  const p = makePlan(0, 120, '1');
  for (const offset of [0,1000,1500,4000,4500]) assert.equal(score(p,triad,triad,offset),null);
  for (const offset of [2500,3000,3500,3999]) assert.equal(score(p,triad,triad,offset).result,'late');
  assert.equal(score(p,triad,triad,3900,4000),null);
});
test('Ignore accidental repeat after a graded bar', () => {
  const p = makePlan(0,120,'1');
  const first = score(p,triad,triad,2000);
  first.target.result=first.result;
  assert.equal(score(p,triad,triad,2020),null);
  assert.equal(score(p,triad,triad,4000).result,'on');
});
test('Uniform octave shifts count, but altered voicings, extra notes and excessive spread do not', () => {
  const p = makePlan(0,120,'1');
  for(const notes of [[60,64],[60,64,67,72],[60,67,76],[61,65,68]]) assert.equal(score(p,notes,triad,2000).result,'wrong');
  for(const notes of [[48,52,55],[72,76,79],[84,88,91]]) assert.equal(score(p,notes,triad,2000).result,'on');
  assert.equal(score(p,[67,60,64],triad,2000,2420).result,'on');
  assert.equal(score(p,triad,triad,2000,2421).result,'wrong');
});
test('MIDI decodes channels, note-off and zero velocity; ignores CC', () => {
  assert.deepEqual(midiMessage([0x94,60,72]),{key:'4:60',note:60,down:true});
  assert.deepEqual(midiMessage([0x94,60,0]),{key:'4:60',note:60,down:false});
  assert.equal(midiMessage([0x84,60,70]).down,false);
  assert.equal(midiMessage([0xb0,64,127]),null);
  assert.equal(midiMessage([0x90,128,9]),null);
});
test('Only valid piano notes retained and normalized', () => {
  assert.deepEqual(uniqueNotes([108,60,60,0,109,64.5,21]),[21,60,108]);
});
test('3/4 count-in and targets use three quarter notes per bar', () => {
  const p = makePlan(0, 120, '3', 2, '3/4');
  assert.equal(p.count, 3);
  assert.deepEqual(p.targets.map(t=>t.time), [2500,4000]);
});
test('6/8 uses six eighth-note counts at a dotted-quarter BPM and accents 1 and 4', () => {
  const p = makePlan(0, 60, '4', 2, '6/8');
  assert.equal(p.count, 6);
  assert.equal(p.step, 1000/3);
  assert.deepEqual(p.accents, [3]);
  assert.deepEqual(p.targets.map(t=>Math.round(t.time)), [3000,5000]);
});
test('Rotate respects the selected meter and fixed targets clamp to a smaller bar', () => {
  const p = makePlan(0, 120, 'rotate', 5, '3/4');
  assert.deepEqual(p.targets.map(t=>t.beat), [1,2,3,1,2]);
  assert.equal(makePlan(0, 120, '7', 1, '2/4').targets[0].beat,2);
});

test('Cutoffs use the next assigned beat in Rotate and the end of the final bar', () => {
  const p = makePlan(0, 120, 'rotate', 2, '4/4');
  assert.deepEqual(p.targets.map(t=>t.deadline), [4500,6000]);
  assert.equal(score(p,triad,triad,4499).result,'late');
  assert.equal(score(p,triad,triad,4500),null);
  p.targets[0].result='on';
  assert.equal(score(p,triad,triad,5999).result,'late');
  assert.equal(score(p,triad,triad,6000),null);
});

test('Practice grace at 72 BPM accepts earlier starts and slower rolls, but not after the cutoff', () => {
  const p = makePlan(0,72,'1',2), {time:t, deadline} = p.targets[0];
  assert.equal(p.window,280);
  assert.ok(p.tolerance > 130 && p.tolerance < 140);
  assert.equal(score(p,triad,triad,t-280,t+130).result,'early');
  assert.equal(score(p,triad,triad,t-281,t+130),null);
  assert.equal(score(p,triad,triad,t+125).result,'on');
  assert.equal(score(p,triad,triad,t+408).result,'late');
  assert.equal(score(p,triad,triad,deadline-10,deadline),null);
  assert.equal(score(p,[60,64,68],triad,t-250,t+150).result,'wrong');
});

test('Rhythm pairs repeat the same bar index and finish at the next requested hit', () => {
  const p=makePlan(0,120,'hits-12',2,'4/4');
  assert.deepEqual(p.targets.map(t=>[t.barIndex,t.beat,t.time,t.deadline]),
    [[0,1,2000,2500],[0,2,2500,4000],[1,1,4000,4500],[1,2,4500,6000]]);
  assert.deepEqual(makePlan(0,120,'hits-34',1).targets.map(t=>t.time),[3000,3500]);
  assert.deepEqual(makePlan(0,120,'hits-34',1,'3/4').targets.map(t=>t.beat),[1]);
  assert.equal(makePlan(0,120,'hold-13',1).targets[0].releaseAt,3500);
});

test('Auto transpose cycles through pitch classes and octave-fits whole voicings', () => {
  const { nextPracticeOffset, transposePracticeNotes } = require('../js/practice.js');
  const chord = [60,64,67];
  assert.deepEqual([1,2,3,4,5,6].map(step => nextPracticeOffset(0,step)), [1,2,3,4,5,6]);
  assert.equal(nextPracticeOffset(10, 2), 0);
  assert.equal(nextPracticeOffset(11, 4), 3);
  assert.equal(nextPracticeOffset(-10, -2), 0);
  assert.equal(nextPracticeOffset(-11, -4), -3);
  assert.deepEqual(transposePracticeNotes(chord, -2, {min:48,max:72}), [58,62,65]);
  assert.ok(transposePracticeNotes([21,108], 1, {min:48,max:72}).every(n => n >= 21 && n <= 108));
  assert.deepEqual(transposePracticeNotes(chord, 2, {min:48,max:72}), [62,66,69]);
  assert.deepEqual(transposePracticeNotes(chord, 6, {min:48,max:72}), [54,58,61]);
  assert.deepEqual(transposePracticeNotes([21,108], 0, {min:48,max:72}), [21,108]);
  assert.deepEqual(chord, [60,64,67]);
});
