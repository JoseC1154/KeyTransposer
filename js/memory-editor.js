(() => {
  "use strict";
  const api = window.KTChordMemory;
  const $ = id => document.getElementById(id);
  const edit = $("slotEdit"), dialog = $("slotEditor"), actions = dialog.querySelector(".slot-editor-actions");
  const form = $("slotEditorConfirm"), name = $("slotEditorName"), message = $("slotEditorMessage");
  const buttons = Object.fromEntries([...actions.querySelectorAll("button")].map(b => [b.dataset.slotAction, b]));
  let enabled = false, current = null, clipboard = null, pending = null, invoker = null;
  const validNotes = notes => [...new Set(notes.filter(n => Number.isInteger(n) && n >= 21 && n <= 108))].sort((a,b)=>a-b);
  const label = loc => api.bankName(loc.bank) + " · Slot " + (loc.slot + 1);
  const get = loc => api.get(loc.bank, loc.slot);
  const sameSlot = (a, b) => a.bank === b.bank && a.slot === b.slot;
  const say = text => { message.textContent = text; };
  const recommendTarget = () => clipboard
    ? (clipboard.kind === "cut" ? "Cut " : "Copied ") + label(clipboard.location) + ". Choose a slot to paste."
    : "";
  function resetForm() {
    pending = null;
    form.hidden = true;
    actions.hidden = false;
  }
  function close(status) {
    if (typeof status === "string") $("slotActionStatus").textContent = status;
    dialog.close();
    resetForm();
    current = null;
    if (invoker?.isConnected) invoker.focus({preventScroll:true});
  }
  function update() {
    const chord = get(current);
    $("slotEditorTitle").textContent = label(current);
    $("slotEditorCurrent").textContent = chord ? (chord.name || "Unnamed chord") + " · " + api.noteNames(chord.midis) : "Empty";
    for (const key of ["load", "rename", "copy", "cut", "clear"]) buttons[key].disabled = !chord;
    buttons.save.disabled = !current.notes.length;
    buttons.save.textContent = chord ? "Save over slot" : "Save";
    buttons.paste.disabled = !clipboard || (clipboard.kind === "cut" && sameSlot(clipboard.location, current));
    say(clipboard ? recommendTarget() : "");
  }
  function begin(kind, value, prompt, actionLabel) {
    pending = { kind, value, existing: get(current) };
    actions.hidden = true;
    form.hidden = false;
    const naming = kind === "rename";
    $("slotEditorNameLabel").hidden = !naming;
    name.disabled = !naming;
    name.value = naming ? value.name : "";
    $("slotEditorSubmit").textContent = actionLabel;
    say(prompt);
    if (naming) { name.focus(); name.select(); } else $("slotEditorSubmit").focus();
  }
  function apply(changes, status, after) {
    if (!api.commit(changes)) {
      say("Couldn’t save to this browser. No slots were changed.");
      return;
    }
    after?.();
    close(status);
  }
  function paste() {
    if (!clipboard) return;
    const { kind, location, value, source } = clipboard;
    const changes = [{...current, value }];
    if (kind === "cut") {
      if (sameSlot(location, current)) return;
      if (get(location) !== source) {
        clipboard = null;
        $("slotActionStatus").textContent = "";
        resetForm(); update();
        say("The source changed. Cut it again before moving it.");
        return;
      }
      changes.push({...location, value: null});
    }
    apply(changes, (kind === "cut" ? "Moved to " : "Pasted into ") + label(current),
      kind === "cut" ? () => { clipboard = null; } : undefined);
  }
  edit.addEventListener("click", () => {
    enabled = !enabled;
    edit.setAttribute("aria-pressed", String(enabled));
    edit.textContent = enabled ? "Done" : "Edit";
    edit.title = enabled ? "Finish editing memory slots" : "Turn on editing, then choose a memory slot";
    const grid = $("memoryGrid");
    grid.classList.toggle("is-editing", enabled);
    for (const button of grid.querySelectorAll("button[data-slot]")) {
      if (enabled) button.setAttribute("aria-haspopup", "dialog");
      else button.removeAttribute("aria-haspopup");
    }
    if (!enabled) clipboard = null;
    api.refreshMemoryHints?.();
    $("slotActionStatus").textContent = enabled ? "Choose a slot." : "";
  });
  $("slotEditorClose").addEventListener("click", () => close());
  $("slotEditorBack").addEventListener("click", () => { resetForm(); update(); actions.querySelector("button:enabled")?.focus(); });
  dialog.addEventListener("cancel", e => { e.preventDefault(); close(); });
  dismissOnBackdrop(dialog, close);
  actions.addEventListener("click", e => {
    const button = e.target.closest("[data-slot-action]");
    if (!button || button.disabled || !current) return;
    const {slotAction: kind} = button.dataset;
    const stored = get(current);
    if (kind === "load") {
      if (api.load(current.bank, current.slot)) close("Loaded " + label(current) + ". Edit the notes, then save.");
      else say("Could not load this slot.");
    } else if (kind === "copy" || kind === "cut") {
      clipboard = {
        kind, location: {bank:current.bank, slot:current.slot},
        source: stored, value: {midis:stored.midis.slice(), name:stored.name},
      };
      close(recommendTarget());
    } else if (kind === "save") {
      if (!current.notes.length) return;
      const customName = stored?.name && stored.name !== api.nameFor(stored.midis) ? stored.name : "";
      const value = {midis:current.notes, name:customName || api.nameFor(current.notes)};
      apply([{...current, value}], "Saved " + label(current));
    } else if (kind === "rename") {
      begin(kind,{midis:stored.midis.slice(),name:stored.name},"", "Save name");
    } else if (kind === "clear") {
      begin(kind,null,"Clear this saved chord?", "Clear slot");
    } else if (kind === "paste") {
      if (stored) begin(kind,null,"Replace the chord in this slot?", "Replace");
      else paste();
    }
  });
  form.addEventListener("submit", e => {
    e.preventDefault();
    if (!current || !pending) return;
    const { kind, value, existing } = pending;
    if (get(current) !== existing) { resetForm(); update(); say("This slot changed. Choose the action again."); return; }
    if (kind === "paste") { paste(); return; }
    const saved = kind === "clear" ? null : {...value, name: name.value.trim() || value.name};
    apply([{...current, value:saved}], (kind === "clear" ? "Cleared " : "Renamed ") + label(current));
  });
  const transpose = $("transposeSlotsModal");
  const previewDown = $("transposePreviewDown"), previewUp = $("transposePreviewUp");
  let shiftInvoker = null, shiftAmount = 0;
  const transposeApply = $("transposeSlotsApply");
  let shiftSource = null;
  const bankSlots = bank => Array.from({length:api.slotCount(bank)}, (_, slot) => api.get(bank, slot));

  function closeTranspose() {
    shiftSource = null;
    transpose.close();
    shiftInvoker?.focus({preventScroll:true});
    shiftInvoker = null;
  }
  dismissOnBackdrop(transpose, closeTranspose);
  transpose.addEventListener("cancel", e => { e.preventDefault(); closeTranspose(); });
  $("transposeSlotsClose").addEventListener("click", closeTranspose);
  function shiftPreview() {
    if (!shiftSource) return [];
    const offset = shiftAmount;
    if (!Number.isInteger(offset) || !offset || Math.abs(offset) > 12) return [];
    return shiftSource.slots.flatMap((chord, slot) => {
      if (!chord) return [];
      const midis = chord.midis.map(n => n + offset);
      const automatic = chord.name && chord.name === api.nameFor(chord.midis);
      const value = {midis, name: automatic ? api.nameFor(midis) || chord.name : chord.name};
      return [{bank:shiftSource.bank, slot, value, outOfRange:
        !midis.length || midis.some(n => !Number.isInteger(n) || n < 21 || n > 108)}];
    });
  }
  function renderTranspose() {
    const sign = shiftAmount > 0 ? "+" : shiftAmount < 0 ? "−" : "";
    $("transposeSlotsShift").value = sign + Math.abs(shiftAmount) + (Math.abs(shiftAmount) === 1 ? " semitone" : " semitones");
    previewDown.disabled = shiftAmount <= -12;
    previewUp.disabled = shiftAmount >= 12;
    const changes = shiftPreview();
    const invalid = changes.some(change => change.outOfRange);
    $("transposeSlotsStatus").textContent = invalid ? "This shift goes beyond the piano’s range."
      : changes.length ? "Updates the saved chords in this bank only."
        : shiftSource?.slots.some(Boolean) ? "No shift selected." : "No saved chords in this bank.";
    $("transposeSlotsPreview").replaceChildren(...changes.map(({slot, value}) => {
      const row = document.createElement("li");
      const before = shiftSource.slots[slot];
      row.textContent = "Slot " + (slot + 1) + (before.name ? " · " + before.name : "") + ": "
        + api.noteNames(before.midis) + " → " + api.noteNames(value.midis);
      return row;
    }));
    transposeApply.disabled = invalid || !changes.length;
    transposeApply.textContent = changes.length ? "Transpose " + changes.length + (changes.length === 1 ? " slot" : " slots") : "Transpose slots";
  }
  function openTranspose(invoker, direction) {
    if (transpose.open) return;
    api.prepareEdit();
    const bank = api.currentBank();
    shiftInvoker = invoker;
    shiftSource = {bank, slots:bankSlots(bank)};
    shiftAmount = direction;
    $("transposeSlotsTitle").textContent = "Transpose " + api.bankName(bank) + " bank";
    renderTranspose();
    transpose.showModal();
    (direction < 0 ? previewDown : previewUp).focus();
  }
  $("transposeSlotsDown").addEventListener("click", e => openTranspose(e.currentTarget, -1));
  $("transposeSlotsUp").addEventListener("click", e => openTranspose(e.currentTarget, 1));
  previewDown.addEventListener("click", () => { if (shiftAmount > -12) { shiftAmount--; renderTranspose(); } });
  previewUp.addEventListener("click", () => { if (shiftAmount < 12) { shiftAmount++; renderTranspose(); } });
  $("transposeSlotsForm").addEventListener("submit", e => {
    e.preventDefault();
    if (!transpose.open || !shiftSource || transposeApply.disabled) return;
    const changes = shiftPreview();
    if (!changes.length || changes.some(change => change.outOfRange)) return;
    if (api.currentBank() !== shiftSource.bank || bankSlots(shiftSource.bank).some((chord,i) => chord !== shiftSource.slots[i])) {
      $("transposeSlotsStatus").textContent = "The bank changed. Close and reopen to preview again.";
      transposeApply.disabled = true;
      return;
    }
    if (!api.commit(changes)) {
      $("transposeSlotsStatus").textContent = "Couldn’t save. No slots changed.";
      return;
    }
    $("slotActionStatus").textContent = "Transposed " + changes.length + (changes.length === 1 ? " slot." : " slots.");
    closeTranspose();
  });
  const clearBankButton = $("clearChordBank"), clearBankDialog = $("clearChordBankModal");
  const clearBankCancel = $("clearChordBankCancel"), clearBankConfirm = $("clearChordBankConfirm");
  let clearBankSource = null;
  function refreshClearBank() {
    clearBankButton.disabled = !bankSlots(api.currentBank()).some(Boolean);
  }
  function closeClearBank() {
    clearBankSource = null;
    clearBankDialog.close();
    (clearBankButton.disabled ? edit : clearBankButton).focus({preventScroll:true});
  }
  clearBankButton.addEventListener("click", () => {
    if (clearBankDialog.open || document.querySelector("dialog[open]")) return;
    const bank = api.currentBank(), slots = bankSlots(bank), count = slots.filter(Boolean).length;
    if (!count) return;
    clearBankSource = {bank, slots};
    $("clearChordBankTitle").textContent = "Clear " + api.bankName(bank) + " bank?";
    $("clearChordBankMessage").textContent = "Remove " + count + (count === 1 ? " saved chord" : " saved chords") + " from this bank only.";
    $("clearChordBankError").textContent = "";
    clearBankConfirm.disabled = false;
    clearBankDialog.showModal();
    clearBankCancel.focus();
  });
  clearBankCancel.addEventListener("click", closeClearBank);
  clearBankDialog.addEventListener("cancel", e => { e.preventDefault(); closeClearBank(); });
  dismissOnBackdrop(clearBankDialog, closeClearBank);
  $("clearChordBankForm").addEventListener("submit", e => {
    e.preventDefault();
    if (!clearBankDialog.open || !clearBankSource || clearBankConfirm.disabled) return;
    const {bank, slots} = clearBankSource;
    if (bank !== api.currentBank() || bankSlots(bank).some((value, i) => value !== slots[i])) {
      $("clearChordBankError").textContent = "The bank changed. Close this and try again.";
      clearBankConfirm.disabled = true;
      return;
    }
    const changes = slots.flatMap((value, slot) => value ? [{bank, slot, value:null}] : []);
    api.prepareEdit();
    if (!api.commit(changes, {collapseBank: bank})) {
      $("clearChordBankError").textContent = "Couldn’t save. No slots were cleared.";
      return;
    }
    if (clipboard?.kind === "cut" && clipboard.location.bank === bank) clipboard = null;
    $("slotActionStatus").textContent = "Cleared " + api.bankName(bank) + " bank.";
    closeClearBank();
  });
  refreshClearBank();
  window.KTSlotEditor = {
    refreshClearBank,
    openSlot(bank, slot) {
      if (!enabled) return false;
      if (dialog.open) return true;
      invoker = $("memoryGrid").querySelector('[data-slot="' + slot + '"]');
      current = { bank, slot, notes: validNotes(api.notesToSave()) };
      api.prepareEdit();
      resetForm(); update();
      dialog.showModal();
      (actions.querySelector("button:enabled") || $("slotEditorClose")).focus();
      return true;
    },
  };
})();
