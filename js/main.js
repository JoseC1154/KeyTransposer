// FILE: js/main.js
// Main application logic for Piano Chord Transposer
// Note: Utilities, chord detection, and alternates are in separate modules

// Constants from utils.js are available globally
// MIN/MAX octaves for viewport control
const MIN_OCTAVES = 2;
const MAX_OCTAVES = 7;

// Octaves controls viewport/visible area sizing
let octaves = 4;

// Display only: chord memory and MIDI note numbers always retain their original pitches.
const midiLayoutStarts = new Map([[25,48], [32,41], [37,48], [49,36], [61,36], [73,28], [76,28], [88,21]]);
let midiLayoutSize = null;
function displayRange() {
  if (midiLayoutSize === null) return rangeMidis();
  const min = midiLayoutStarts.get(midiLayoutSize);
  return { min, max: min + midiLayoutSize - 1 };
}
function isBlackKey(note) {
  return IS_BLACK.has(midiToPitchClass(note));
}
function setMidiLayout(size) {
  const next = midiLayoutStarts.has(size) ? size : null;
  if (next === midiLayoutSize) return;
  midiLayoutSize = next;
  applyResponsiveSizing();
  renderPiano();
  updateSelectionUI();
  updateHeader();
  if (elPianoScroll) elPianoScroll.scrollLeft = 0;
}

let selectedMidis = new Set();

let elPiano;
let elPianoScroll;
let elRangeText;
let elChordNameText;
let elOctaveText;
let elStatus;
let elTransposeKeyText;
let elTransposeHint;
let elExportNameText;

let elTopbar;
let elCommandDeck;
let elFooter;

// ===== Chord Memory & Controls =====
let elBtnMenu;
let elMenuModal;
let elMemoryMeta;
let elBtnMemory;
let elMemoryModal;
let elMemoryGrid;
let elMemoryGridModal;

let elBtnOpenMemory;
let elBtnPickScale;

let elScaleSelect;
let elBtnScaleAdd;
let elBtnScaleRemove;
let elSlotHint;
let elBtnSlotLoad;
let elBtnSlotClear;

let elBankSelector;
let elBtnBankPrev;
let elBtnBankCurrent;
let elBtnBankNext;

let elBtnAlternates;
let elAlternatesModal;
let elAlternatesList;
let elBtnUndo;

let elBtnHelp;
let elHelpModal;

let elBtnExport;
let elBtnImport;
let elFileInput;

let elPromptModal;
let elPromptInput;
let elPromptOk;

function cacheDomRefs() {
  elPiano = document.getElementById("piano");
  elPianoScroll = document.getElementById("pianoScroll");
  elRangeText = document.getElementById("rangeText");
  elChordNameText = document.getElementById("chordNameText");
  elOctaveText = document.getElementById("octaveText");
  elStatus = document.getElementById("status");
  elTransposeKeyText = document.getElementById("transposeKeyText");
  elTransposeHint = document.getElementById("transposeHint");
  elExportNameText = document.getElementById("exportNameText");

  elTopbar = document.getElementById("topbar");
  elCommandDeck = document.getElementById("commandDeck");
  elFooter = document.getElementById("footer");

  elBtnMenu = document.getElementById("btnMenu");
  elMenuModal = document.getElementById("menuModal");
  elMemoryMeta = document.getElementById("memoryMeta");
  elBtnMemory = document.getElementById("btnMemory");
  elMemoryModal = document.getElementById("memoryModal");
  elMemoryGrid = document.getElementById("memoryGrid");
  elMemoryGridModal = document.getElementById("memoryGridModal");

  elBtnOpenMemory = document.getElementById("btnOpenMemory");
  elBtnPickScale = document.getElementById("btnPickScale");

  elScaleSelect = document.getElementById("scaleSelect");
  elBtnScaleAdd = document.getElementById("btnScaleAdd");
  elBtnScaleRemove = document.getElementById("btnScaleRemove");
  elSlotHint = document.getElementById("slotHint");
  elBtnSlotLoad = document.getElementById("btnSlotLoad");
  elBtnSlotClear = document.getElementById("btnSlotClear");

  elBankSelector = document.getElementById("bankSelector");
  elBtnBankPrev = document.getElementById("btnBankPrev");
  elBtnBankCurrent = document.getElementById("btnBankCurrent");
  elBtnBankNext = document.getElementById("btnBankNext");

  elBtnAlternates = document.getElementById("btnAlternates");
  elAlternatesModal = document.getElementById("alternatesModal");
  elAlternatesList = document.getElementById("alternatesList");
  elBtnUndo = document.getElementById("btnUndo");

  elBtnHelp = document.getElementById("btnHelp");
  elHelpModal = document.getElementById("helpModal");

  elBtnExport = document.getElementById("btnExport");
  elBtnImport = document.getElementById("btnImport");
  elFileInput = document.getElementById("fileInput");

  elPromptModal = document.getElementById("promptModal");
  elPromptInput = document.getElementById("promptInput");
  elPromptOk = document.getElementById("promptOk");
}

function onReady(callback) {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", callback, { once: true });
  } else {
    callback();
  }
}

function initApp() {
  cacheDomRefs();

  const btnPlus = document.getElementById("btnPlus");
  if (btnPlus) {
    btnPlus.addEventListener("click", invertSelectionUp);
  }

  const btnMinus = document.getElementById("btnMinus");
  if (btnMinus) {
    btnMinus.addEventListener("click", invertSelectionDown);
  }
  const btnUp = document.getElementById("btnUp");
  if (btnUp) btnUp.addEventListener("click", () => transposeSelection(+1));

  const btnDown = document.getElementById("btnDown");
  if (btnDown) btnDown.addEventListener("click", () => transposeSelection(-1));

  const btnClear = document.getElementById("btnClear");
  if (btnClear) {
    btnClear.addEventListener("click", () => {
      selectedMidis.clear();
      window.KTPractice?.slotLoaded([]);
      activeSlot = -1;
      activeBankPc = -1;
      setChordName("");
      undoHistory = [];
      updateUndoButton();
      updateSelectionUI();
      updateHint();
    });
  }

  if (elBtnUndo) {
    elBtnUndo.addEventListener("click", undoAlternateChord);
  }

  if (elBtnMenu) elBtnMenu.addEventListener("click", () => openModal(elMenuModal));
  if (elBtnMemory) {
    elBtnMemory.addEventListener("click", () => {
      syncMemoryModalGrid();
      openModal(elMemoryModal);
    });
  }
  if (elBtnOpenMemory) {
    elBtnOpenMemory.addEventListener("click", () => {
      closeModal(elMenuModal);
      syncMemoryModalGrid();
      openModal(elMemoryModal);
    });
  }
  if (elBtnPickScale) {
    elBtnPickScale.addEventListener("click", () => {
      closeModal(elMenuModal);
      syncMemoryModalGrid();
      openModal(elMemoryModal);
      if (elScaleSelect) elScaleSelect.focus({ preventScroll: true });
    });
  }
  if (elBtnHelp) {
    elBtnHelp.addEventListener("click", () => {
      closeModal(elMenuModal);
      openModal(elHelpModal);
    });
  }

  if (elBtnExport) {
    elBtnExport.addEventListener("click", () => {
      exportChordBanks();
    });
  }

  if (elBtnImport && elFileInput) {
    elBtnImport.addEventListener("click", () => {
      elFileInput.click();
    });

    elFileInput.addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (!file) return;

      const reader = new FileReader();
      reader.onload = (event) => {
        const content = event.target?.result;
        if (typeof content === "string") {
          importChordBanks(content);
        }
        // Reset input so same file can be imported again
        elFileInput.value = "";
      };
      reader.onerror = () => {
        if (elStatus) {
          elStatus.textContent = "Failed to read file";
          setTimeout(() => {
            elStatus.textContent = "Offline-ready.";
          }, 3000);
        }
        elFileInput.value = "";
      };
      reader.readAsText(file);
    });
  }

  if (elPianoScroll) {
    elPianoScroll.addEventListener("pointermove", (e) => {
      if (pointerDownPos.x !== 0 || pointerDownPos.y !== 0) {
        const deltaX = Math.abs(e.clientX - pointerDownPos.x);
        const deltaY = Math.abs(e.clientY - pointerDownPos.y);
        // If moved more than 5px, consider it scrolling
        if (deltaX > 5 || deltaY > 5) {
          isScrolling = true;
        }
      }
    });

    elPianoScroll.addEventListener("pointerup", () => {
      pointerDownPos = { x: 0, y: 0 };
    });

    elPianoScroll.addEventListener("pointercancel", () => {
      pointerDownPos = { x: 0, y: 0 };
    });
  }

  loadState();
  rebuildScaleSelect();
  setCurrentScalePc(currentScalePc);
  updateBankDisplay();
  renderMemoryButtons();
  syncMemoryModalGrid();
  setChordName("");

  applyResponsiveSizing();
  renderPiano();
  updateHeader();
  updateTransposeKeyDisplay();
  updateHint();
}

// Cache references once immediately (scripts load after DOM in index.html)
cacheDomRefs();


const STORAGE_KEY = "pct_state_v1";

// Fixed 12 scale banks (C..B)
let scales = Array.from({ length: 12 }, (_, pc) => pc);
let currentScalePc = 0; // bank index 0..11

// Twelve key banks, each starting with twelve slots.
const MIN_MEMORY_SLOTS = 12, MAX_MEMORY_SLOTS = 96;
const emptyChordBank = () => Array(MIN_MEMORY_SLOTS).fill(null);
const validBank = row => Array.isArray(row) && row.length >= MIN_MEMORY_SLOTS && row.length <= MAX_MEMORY_SLOTS;
let bankChords = Array.from({ length: 12 }, emptyChordBank);
let recordedTakes = {};
// The bank can keep hidden capacity without showing unused tiles.
let revealedSlots = Array(12).fill(null);
function normalizeRevealed(value, rows) {
  return rows.map((row, bank) => Number.isInteger(value?.[bank])
    ? Math.max(0, Math.min(row.length, value[bank])) : null);
}
function visibleMemoryCount(bank = currentScalePc) {
  const row = bankChords[bank];
  return Math.max(row.findLastIndex(Boolean) + 1,
    revealedSlots[bank] ?? (row.length > MIN_MEMORY_SLOTS ? row.length : 0));
}
function takesMatching(chords, takes) {
  if (!takes || typeof takes !== "object") return {};
  return Object.fromEntries(Object.entries(takes).filter(([bank, take]) => {
    const row = chords[bank];
    return Array.isArray(row) && take && Number.isInteger(take.bars)
      && take.bars >= 1 && take.bars <= 256 && ["2/4","3/4","4/4","5/4","6/8","7/8"].includes(take.meter)
      && typeof take.hit === "string" && Array.isArray(take.events) && take.events.length > 0 && take.events.length <= row.length
      && new Set(take.events.map(e => e?.slot)).size === take.events.length
      && take.events.every((e,i) => e && Number.isInteger(e.slot) && e.slot >= 1 && e.slot <= row.length
        && Number.isInteger(e.bar) && e.bar >= 0 && e.bar < take.bars
        && Number.isInteger(e.beat) && e.beat >= 1 && e.beat <= Number(take.meter[0])
        && (!i || (e.bar * 8 + e.beat > take.events[i-1].bar * 8 + take.events[i-1].beat))
        && typeof e.notes === "string" && row[e.slot-1]?.midis.join(",") === e.notes
        && (e.voices === undefined || (Array.isArray(e.voices)
          && e.voices.length === row[e.slot-1].midis.length
          && new Set(e.voices.map(v => v?.[0])).size === e.voices.length
          && e.voices.every(v => Array.isArray(v) && v.length === 3 && row[e.slot-1].midis.includes(v[0])
            && Number.isFinite(v[1]) && v[1] >= 0 && v[1] <= 1
            && Number.isFinite(v[2]) && v[2] > 0 && v[2] <= take.bars * Number(take.meter[0])))));
  }));
}

let activeSlot = -1;
let activeBankPc = -1; // Track which bank the active slot belongs to
let activeChordName = "";

// Undo history stack for alternate chord changes (max 5 steps)
const MAX_UNDO_STEPS = 5;
let undoHistory = []; // Array of { midis: Set<number>, name: string }
// Removed stray event listener for btnPlus
// ===== Undo Alternate Chord =====
function updateUndoButton() {
  if (elBtnUndo) {
    elBtnUndo.hidden = undoHistory.length === 0;
    // Update button text to show number of undo steps available
    if (undoHistory.length > 1) {
      elBtnUndo.textContent = `↶${undoHistory.length}`;
    } else {
      elBtnUndo.textContent = "↶";
    }
  }
}

function undoAlternateChord() {
  if (undoHistory.length === 0) return;
  
  const previousState = undoHistory.pop();
  
  selectedMidis.clear();
  previousState.midis.forEach(m => selectedMidis.add(m));
  setChordName(previousState.name);
  
  updateUndoButton();
  updateSelectionUI();
  updateHint();
}

// ===== Custom Prompt Modal =====

function customPrompt(message, defaultValue = "") {
  return new Promise((resolve) => {
    const promptTitle = document.getElementById("promptTitle");
    if (promptTitle) promptTitle.textContent = message;
    if (elPromptInput) elPromptInput.value = defaultValue;
    
    openModal(elPromptModal);
    
    // Focus and select the input
    if (elPromptInput) {
      setTimeout(() => {
        elPromptInput.focus();
        elPromptInput.select();
      }, 100);
    }

    const handleOk = () => {
      const value = elPromptInput ? elPromptInput.value : "";
      closeModal(elPromptModal);
      cleanup();
      resolve(value);
    };

    const handleCancel = () => {
      closeModal(elPromptModal);
      cleanup();
      resolve(null);
    };

    const handleKeydown = (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        handleOk();
      } else if (e.key === "Escape") {
        e.preventDefault();
        handleCancel();
      }
    };

    const handleDismiss = (e) => {
      if (e.target.closest('[data-close="promptModal"]')) handleCancel();
    };
    const cleanup = () => {
      elPromptModal?.removeEventListener("click", handleDismiss);
      if (elPromptOk) elPromptOk.removeEventListener("click", handleOk);
      if (elPromptInput) elPromptInput.removeEventListener("keydown", handleKeydown);
    };

    elPromptModal?.addEventListener("click", handleDismiss);
    if (elPromptOk) elPromptOk.addEventListener("click", handleOk);
    if (elPromptInput) elPromptInput.addEventListener("keydown", handleKeydown);
  });
}

// ===== Modal wiring =====
function dismissOnBackdrop(dialog, close) {
  const outside = event => {
    if (!dialog.open || event.target !== dialog) return false;
    const rect = dialog.getBoundingClientRect();
    return event.clientX < rect.left || event.clientX >= rect.right
      || event.clientY < rect.top || event.clientY >= rect.bottom;
  };
  let startedOutside = false;
  dialog.addEventListener("pointerdown", event => { startedOutside = event.button === 0 && outside(event); });
  dialog.addEventListener("pointercancel", () => { startedOutside = false; });
  dialog.addEventListener("click", event => {
    const dismiss = startedOutside && outside(event);
    startedOutside = false;
    if (dismiss) close();
  });
}
function openModal(el) {
  if (!el) return;
  el.hidden = false;
  const focusable = el.querySelector(
    "button, [href], input, select, textarea, [tabindex]:not([tabindex='-1'])"
  );
  if (focusable) focusable.focus({ preventScroll: true });
}

function closeModal(el) {
  if (!el) return;
  el.hidden = true;
}

function closeFromTarget(t) {
  if (!t || !t.getAttribute) return false;
  const id = t.getAttribute("data-close");
  if (!id) return false;
  const el = document.getElementById(id);
  if (el) closeModal(el);
  return true;
}

document.addEventListener("click", (e) => {
  closeFromTarget(e.target.closest?.("[data-close]"));
});

document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (elPromptModal && !elPromptModal.hidden) return; // Let customPrompt handle it
  if (elAlternatesModal && !elAlternatesModal.hidden) return closeModal(elAlternatesModal);
  if (elMemoryModal && !elMemoryModal.hidden) return closeModal(elMemoryModal);
  if (elMenuModal && !elMenuModal.hidden) return closeModal(elMenuModal);
});

// ===== Export / Import Chord Banks =====
async function exportChordBanks() {
  // Ask the user for an export name (optional). Cancel aborts export.
  const name = await customPrompt("Export name (optional):", "");
  if (name === null) return false;

  const exportData = {
    version: "1.0",
    timestamp: new Date().toISOString(),
    name: (name || "").trim(),
    currentScalePc,
    recordedTakes: takesMatching(bankChords, recordedTakes),
    revealedSlots,
    bankChords: bankChords.map(bank => 
      bank.map(slot => 
        slot ? { midis: [...slot.midis], name: slot.name } : null
      )
    )
  };

  const dataStr = JSON.stringify(exportData, null, 2);
  const dataBlob = new Blob([dataStr], { type: "application/json" });
  const url = URL.createObjectURL(dataBlob);
  
  const timestamp = new Date().toISOString().slice(0, 19).replace(/:/g, "-");
  // Sanitize name for filename
  const safeName = exportData.name
    ? exportData.name.replace(/\s+/g, '-').replace(/[^\w-]/g, '').slice(0, 50)
    : null;
  const filename = safeName ? `piano-chords-${safeName}-${timestamp}.json` : `piano-chords-${timestamp}.json`;
  
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  
  URL.revokeObjectURL(url);
  
  if (elStatus) {
    elStatus.textContent = `Exported: ${filename}`;
    setTimeout(() => {
      elStatus.textContent = "Offline-ready.";
    }, 3000);
  }
  if (elExportNameText) {
    if (exportData.name) {
      elExportNameText.hidden = false;
      elExportNameText.textContent = exportData.name;
    } else {
      // If user didn't provide a name, keep HUD label hidden
      elExportNameText.hidden = true;
      elExportNameText.textContent = "";
    }
  }

  return true;
}

function importChordBanks(fileContent) {
  try {
    const data = JSON.parse(fileContent);
    
    // Validate structure
    if (!data.bankChords || !Array.isArray(data.bankChords) || data.bankChords.length !== 12) {
      throw new Error("Invalid backup file structure");
    }
    
    // Validate each bank
    for (let bankIdx = 0; bankIdx < 12; bankIdx++) {
      const bank = data.bankChords[bankIdx];
      if (!validBank(bank)) {
        throw new Error(`Invalid bank ${bankIdx} structure`);
      }
      
      // Validate each slot
      for (let slotIdx = 0; slotIdx < bank.length; slotIdx++) {
        const slot = bank[slotIdx];
        if (slot !== null) {
          if (!slot.midis || !Array.isArray(slot.midis) || typeof slot.name !== "string") {
            throw new Error(`Invalid slot data at bank ${bankIdx}, slot ${slotIdx}`);
          }
        }
      }
    }
    
    // Import data
    bankChords = data.bankChords.map(bank =>
      bank.map(slot =>
        slot ? { midis: slot.midis, name: slot.name } : null
      )
    );
    
    recordedTakes = takesMatching(bankChords, data.recordedTakes);
    revealedSlots = normalizeRevealed(data.revealedSlots, bankChords);
    if (typeof data.currentScalePc === "number" && data.currentScalePc >= 0 && data.currentScalePc < 12) {
      currentScalePc = data.currentScalePc;
      updateBankDisplay();
    }
    
    saveState();
    renderMemoryButtons();
    syncMemoryModalGrid();
    
    if (elStatus) {
      elStatus.textContent = "Chord banks imported successfully!";
      setTimeout(() => {
        elStatus.textContent = "Offline-ready.";
      }, 3000);
    }
    if (elExportNameText) {
      if (data.name) {
        elExportNameText.hidden = false;
        elExportNameText.textContent = data.name;
      } else {
        elExportNameText.hidden = true;
        elExportNameText.textContent = "";
      }
    }
    
    return true;
  } catch (err) {
    console.error("Import error:", err);
    if (elStatus) {
      elStatus.textContent = `Import failed: ${err.message}`;
      setTimeout(() => {
        elStatus.textContent = "Offline-ready.";
      }, 4000);
    }
    return false;
  }
}

// ===== Bank Selector Event Handlers =====
function updateBankDisplay() {
  if (elBtnBankCurrent) {
    elBtnBankCurrent.textContent = NOTES_SHARP[currentScalePc];
  }
  updateMemoryMeta();
  updateTransposeKeyDisplay();
  renderMemoryButtons();
  syncMemoryModalGrid();
}

function changeBank(direction) {
  currentScalePc = normalizePc(currentScalePc + direction);
  activeSlot = -1;
  activeBankPc = -1;
  setChordName("");
  updateBankDisplay();
  saveState();
}

if (elBtnBankPrev) {
  elBtnBankPrev.addEventListener("click", () => changeBank(-1));
}

if (elBtnBankNext) {
  elBtnBankNext.addEventListener("click", () => changeBank(1));
}

if (elBtnBankCurrent) {
  elBtnBankCurrent.addEventListener("click", () => {
    // Show a quick picker for all 12 scales
    syncMemoryModalGrid();
    openModal(elMemoryModal);
    if (elScaleSelect) elScaleSelect.focus({ preventScroll: true });
  });
}

// ===== Scale Context =====
function updateMemoryMeta() {
  if (!elMemoryMeta) return;
  elMemoryMeta.textContent = "Bank: " + NOTES_SHARP[currentScalePc];
}

function romanForPcInMajorKey(rootPc, keyPc) {
  const d = normalizePc(rootPc - keyPc);
  // Major scale degrees by semitone distance
  const DEG = {
    0: "I",
    2: "II",
    4: "III",
    5: "IV",
    7: "V",
    9: "VI",
    11: "VII",
    // chromatic common spellings
    1: "bII",
    3: "bIII",
    6: "bV",
    8: "bVI",
    10: "bVII"
  };
  return DEG[d] || "?";
}

function applyQualityToRoman(roman, suffix) {
  const s = (suffix || "").toLowerCase();
  let r = roman;

  // Lowercase for minor-quality chords (avoid lowering maj7)
  const isMinor = (s.startsWith("m") && !s.startsWith("maj")) || s.includes("m7") || s.includes("m6");
  if (isMinor && r !== "?") r = r.toLowerCase();

  // Diminished marker
  if (s.includes("dim") || s.includes("m7b5")) {
    if (r !== "?") r = r + "°";
  }

  // Augmented marker
  if (s.includes("aug")) {
    if (r !== "?") r = r + "+";
  }

  return r;
}

function formatChordDisplay(autoName) {
  const lastDetectedRootPc = getLastDetectedRoot();
  if (lastDetectedRootPc === null) return autoName;

  const baseRoman = romanForPcInMajorKey(lastDetectedRootPc, currentScalePc);
  const roman = applyQualityToRoman(baseRoman, getLastDetectedSuffix());
  if (roman === "?") return autoName;
  return roman + " — " + autoName;
}

function setChordName(name) {
  activeChordName = (name || "").trim();
  if (elChordNameText) {
    // Don't show chord name if there are no keys selected or no name available
    if (selectedMidis.size === 0 || !activeChordName) {
      elChordNameText.hidden = true;
      elChordNameText.textContent = "";
    } else {
      elChordNameText.hidden = false;
      elChordNameText.textContent = "Chord: " + activeChordName;
    }
  }
}

// ===== Scales =====
function rebuildScaleSelect() {
  if (!elScaleSelect) return;
  elScaleSelect.innerHTML = "";

  // Fixed 12 scale banks (no adding/removing)
  scales = Array.from({ length: 12 }, (_, pc) => pc);

  for (const pc of scales) {
    const opt = document.createElement("option");
    opt.value = String(pc);
    opt.textContent = NOTES_SHARP[pc];
    elScaleSelect.appendChild(opt);
  }

  elScaleSelect.value = String(currentScalePc);

  // Disable scale add/remove controls if present
  if (elBtnScaleAdd) {
    elBtnScaleAdd.disabled = true;
    elBtnScaleAdd.hidden = true;
  }
  if (elBtnScaleRemove) {
    elBtnScaleRemove.disabled = true;
    elBtnScaleRemove.hidden = true;
  }
}


function setCurrentScalePc(pc) {
  currentScalePc = normalizePc(pc);
  if (elScaleSelect) elScaleSelect.value = String(currentScalePc);
  activeSlot = -1;
  activeBankPc = -1;
  setChordName("");
  updateMemoryMeta();
  updateTransposeKeyDisplay();
  saveState();
  renderMemoryButtons();
  syncMemoryModalGrid();
}

// Change scale bank when dropdown changes
if (elScaleSelect) {
  elScaleSelect.addEventListener("change", () => {
    setCurrentScalePc(Number(elScaleSelect.value));
  });
}

// ===== Memory =====

// Wrapper for chord detection from selected notes
function detectChordNameFromSelected() {
  return detectChordNameFromMidis([...selectedMidis]);
}

function showAlternateChords() {
  if (selectedMidis.size === 0) {
    if (elAlternatesList) {
      elAlternatesList.innerHTML = '<div class="modalHint">Select some keys first to see alternate chord suggestions.</div>';
    }
    openModal(elAlternatesModal);
    return;
  }

  const alternates = generateAlternateChords(selectedMidis, getLastDetectedRoot());
  
  if (!elAlternatesList) return;
  elAlternatesList.innerHTML = "";

  if (alternates.length === 0) {
    elAlternatesList.innerHTML = '<div class="modalHint">No alternate suggestions available for this selection.</div>';
  } else {
    alternates.forEach((alt, idx) => {
      const item = document.createElement("div");
      item.className = "alternateItem";
      
      const info = document.createElement("div");
      const nameDiv = document.createElement("div");
      nameDiv.className = "alternateChordName";
      nameDiv.textContent = alt.name;
      
      const descDiv = document.createElement("div");
      descDiv.className = "alternateChordDesc";
      descDiv.textContent = alt.description;
      
      info.appendChild(nameDiv);
      info.appendChild(descDiv);
      
      const btn = document.createElement("button");
      btn.className = "alternateBtn";
      btn.textContent = "Apply";
      btn.type = "button";
      btn.addEventListener("click", () => {
        // Save current state to undo history
        undoHistory.push({
          midis: new Set(selectedMidis),
          name: activeChordName
        });
        
        // Keep only last MAX_UNDO_STEPS entries
        if (undoHistory.length > MAX_UNDO_STEPS) {
          undoHistory.shift();
        }
        
        updateUndoButton();
        
        selectedMidis.clear();
        alt.midis.forEach(m => selectedMidis.add(m));
        setChordName(alt.name);
        updateSelectionUI();
        updateHint();
        closeModal(elAlternatesModal);
      });
      
      item.appendChild(info);
      item.appendChild(btn);
      elAlternatesList.appendChild(item);
    });
  }

  openModal(elAlternatesModal);
}

if (elBtnAlternates) {
  elBtnAlternates.addEventListener("click", showAlternateChords);
}


function maybeAutoSetChordName() {
  // Don't overwrite a loaded slot name
  if (activeSlot >= 0) {
    const slot = getSlot(currentScalePc, activeSlot);
    if (slot && slot.name) return;
  }

  if (selectedMidis.size === 0) {
    if (!activeChordName) setChordName("");
    return;
  }

  const auto = detectChordNameFromSelected();
  if (auto) setChordName(formatChordDisplay(auto));
}


function getSlot(bankPc, slotIndex) {
  return bankChords?.[bankPc]?.[slotIndex] || null;
}

function syncMemoryStripSize(requested = 0) {
  if (!elMemoryGrid) return;
  const count = visibleMemoryCount();
  const visible = Math.max(count, Math.min(MAX_MEMORY_SLOTS, requested));
  const add = document.getElementById("addMemorySlot");
  const numbered = [...elMemoryGrid.querySelectorAll(".memBtn[data-slot]")];
  numbered.slice(visible).forEach(button => button.remove());
  for (let i = numbered.length; i < visible; i++) {
    const button = document.createElement("button");
    button.className = "memBtn";
    button.type = "button";
    button.dataset.slot = i;
    button.textContent = i + 1;
    button.disabled = i >= count;
    button.setAttribute("aria-label", "Memory slot " + (i + 1));
    if (elMemoryGrid.classList.contains("is-editing")) button.setAttribute("aria-haspopup", "dialog");
    elMemoryGrid.insertBefore(button, add);
  }
  if (add) {
    add.hidden = visible >= MAX_MEMORY_SLOTS;
    add.title = "Add slot " + (visible + 1);
  }
  elMemoryGrid.setAttribute("aria-label", "Chord memory");
}

function renderMemoryButtons() {
  if (!elMemoryGrid) return;
  syncMemoryStripSize();
  document.getElementById("addMemorySlot").disabled = visibleMemoryCount() >= MAX_MEMORY_SLOTS;
  const btns = elMemoryGrid.querySelectorAll(".memBtn");
  btns.forEach((btn) => {
    const i = Number(btn.dataset.slot);
    const slot = getSlot(currentScalePc, i);
    btn.classList.toggle("filled", !!slot);
    btn.classList.toggle("active", i === activeSlot && activeBankPc === currentScalePc && activeSlot !== -1);
    btn.textContent = String(i + 1); // always numbered
    const editing = elMemoryGrid.classList.contains("is-editing");
    const detail = slot ? (slot.name || "Saved chord") : "Empty";
    const action = editing ? "Open slot actions" : slot ? "Load this chord" : "Select notes, then save here";
    btn.title = "Slot " + (i + 1) + ": " + detail + ". " + action + ".";
  });
  window.KTPractice?.bankChanged();
  window.KTSlotEditor?.refreshClearBank?.();
}


let savingPracticeChord = false;
async function savePracticeSlot(i, notes) {
  if (savingPracticeChord) return;
  const bank = currentScalePc;
  const { min, max } = rangeMidis();
  const midis = [...new Set(notes.map(m => wrapIntoRange(m, min, max)))].sort((a, b) => a - b);
  if (!midis.length) return;
  const autoName = detectChordNameFromMidis(midis);
  savingPracticeChord = true;
  try {
    const name = await customPrompt("Name this chord (auto-filled, edit if you want):", autoName || "");
    if (name === null || getSlot(bank, i)) return;
    bankChords[bank][i] = { midis, name: name.trim() || autoName || "" };
    saveState();
    renderMemoryButtons();
    syncMemoryModalGrid();
  } finally {
    savingPracticeChord = false;
  }
}

function syncMemoryModalGrid() {
  if (!elMemoryGridModal) return;

  const count = visibleMemoryCount();
  if (elMemoryGridModal.childElementCount !== count) {
    elMemoryGridModal.replaceChildren();
    for (let i = 0; i < count; i++) {
      const b = document.createElement("button");
      b.className = "memBtn";
      b.type = "button";
      b.dataset.slot = String(i);
      b.addEventListener("click", async () => {
        activeSlot = i;
        activeBankPc = currentScalePc;

        if (selectedMidis.size === 0) {
          if (elSlotHint) elSlotHint.textContent = "Select some keys first, then tap a slot to save.";
          renderMemoryButtons();
          syncMemoryModalGrid();
          return;
        }

        const autoName = detectChordNameFromSelected();
        const defaultName = (activeChordName || autoName || "").trim();
        const name = await customPrompt("Name this chord (auto-filled, edit if you want):", defaultName);
        if (name === null) return;

        const { min, max } = rangeMidis();
        const midis = [...selectedMidis]
          .map((m) => wrapIntoRange(m, min, max))
          .sort((a, b) => a - b);

        const finalName = (name || "").trim() || autoName || "";
        bankChords[currentScalePc][i] = { midis, name: finalName };
        setChordName(finalName);

        if (elSlotHint) {
          elSlotHint.textContent =
            "Saved slot " + (i + 1) + " for " + NOTES_SHARP[currentScalePc] + ".";
        }
        saveState();
        renderMemoryButtons();
        syncMemoryModalGrid();
        closeModal(elMemoryModal);
      });
      elMemoryGridModal.appendChild(b);
    }
  }

  const btns = elMemoryGridModal.querySelectorAll(".memBtn");
  btns.forEach((btn) => {
    const i = Number(btn.dataset.slot);
    const slot = getSlot(currentScalePc, i);
    btn.classList.toggle("filled", !!slot);
    btn.classList.toggle("active", i === activeSlot && activeSlot !== -1);
    btn.textContent = String(i + 1);
    btn.title = "Slot " + (i + 1) + ": " + (slot?.name || (slot ? "Saved chord" : "Empty")) + ". Save selected notes here.";
  });

  rebuildScaleSelect();
}


function loadSlot(i) {
  const slot = getSlot(currentScalePc, i);
  if (!slot) return;

  const { min, max } = rangeMidis();
  selectedMidis = new Set((slot.midis || []).map((m) => wrapIntoRange(m, min, max)));

  setChordName(slot.name || "");
  updateSelectionUI();
  updateHint();
}


function clearSlot(i) {
  if (!getSlot(currentScalePc, i)) return;
  bankChords[currentScalePc][i] = null;

  if (activeSlot === i && activeBankPc === currentScalePc) {
    activeSlot = -1;
    activeBankPc = -1;
    setChordName("");
  }

  saveState();
  renderMemoryButtons();
  syncMemoryModalGrid();
}


if (elMemoryGrid) {
  elMemoryGrid.addEventListener("click", event => {
      const btn = event.target.closest("button.memBtn[data-slot]");
      if (!btn || btn.disabled || savingPracticeChord) return;
      const i = Number(btn.dataset.slot);
      if (i >= bankChords[currentScalePc].length) return;
      if (window.KTSlotEditor?.openSlot(currentScalePc, i)) return;
      const practicing = window.KTPractice?.isOpen();
      const practiceNotes = practicing ? window.KTPractice.notesForSlot() || [...selectedMidis] : null;
      if (practicing) window.KTPractice.beforeSlot();
      activeSlot = i;
      activeBankPc = currentScalePc;

      const slot = getSlot(currentScalePc, i);
      if (!slot) {
        if (practiceNotes?.length) {
          void savePracticeSlot(i, practiceNotes);
          return;
        }
        syncMemoryModalGrid();
        openModal(elMemoryModal);
        if (elSlotHint) {
          elSlotHint.textContent =
            "Slot " + (i + 1) + " is empty. Select keys, name the chord, then tap slot to save.";
        }
        renderMemoryButtons();
        return;
      }

      loadSlot(i);
      if (practicing) window.KTPractice.slotLoaded(slot.midis);
      renderMemoryButtons();
  });
}

document.getElementById("addMemorySlot").addEventListener("click", () => {
  const bank = currentScalePc;
  const count = visibleMemoryCount(bank) + 1;
  if (count > MAX_MEMORY_SLOTS) return;
  window.KTPractice?.beforeSlot();
  const next = bankChords.map(row => row.slice());
  if (next[bank].length < count) next[bank].push(null);
  const nextRevealed = revealedSlots.slice();
  nextRevealed[bank] = count;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({currentScalePc, bankChords: next, recordedTakes, revealedSlots: nextRevealed}));
  } catch {
    document.getElementById("slotActionStatus").textContent = "Couldn’t save a new slot.";
    return;
  }
  bankChords = next;
  revealedSlots = nextRevealed;
  renderMemoryButtons();
  syncMemoryModalGrid();
  document.getElementById("slotActionStatus").textContent = "Added slot " + count + ".";
});

if (elBtnSlotLoad) {
  elBtnSlotLoad.addEventListener("click", () => {
    if (activeSlot < 0) return;
    loadSlot(activeSlot);
    if (elSlotHint) elSlotHint.textContent = "Loaded slot " + (activeSlot + 1) + ".";
  });
}

if (elBtnSlotClear) {
  elBtnSlotClear.addEventListener("click", () => {
    if (activeSlot < 0) return;
    clearSlot(activeSlot);
    if (elSlotHint) elSlotHint.textContent = "Cleared slot " + (activeSlot + 1) + ".";
  });
}

// ===== Persistence =====
function saveState() {
  try {
    recordedTakes = takesMatching(bankChords, recordedTakes);
    const payload = { currentScalePc, bankChords, recordedTakes, revealedSlots };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // ignore
  }
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const p = JSON.parse(raw);
    if (!p || typeof p !== "object") return;

    if (typeof p.currentScalePc === "number") currentScalePc = normalizePc(p.currentScalePc);

    if (Array.isArray(p.bankChords) && p.bankChords.length === 12) {
      const next = Array.from({ length: 12 }, emptyChordBank);
      for (let bank = 0; bank < 12; bank++) {
        const row = p.bankChords[bank];
        if (!validBank(row)) continue;
        next[bank] = Array(row.length).fill(null);
        for (let i = 0; i < row.length; i++) {
          const s = row[i];
          if (!s) continue;
          const midis = Array.isArray(s.midis)
            ? s.midis.map((m) => Number(m)).filter((m) => Number.isFinite(m))
            : [];
          const name = typeof s.name === "string" ? s.name : "";
          next[bank][i] = { midis, name };
        }
      }
      bankChords = next;
      recordedTakes = takesMatching(bankChords, p.recordedTakes);
      revealedSlots = normalizeRevealed(p.revealedSlots, bankChords);
    }
  } catch {
    // ignore
  }
}

function transposeSelection(deltaSemitone) {
  const { min, max } = rangeMidis();
  const shift = note => wrapIntoRange(note + deltaSemitone, min, max);
  const practiceNotes = window.KTPractice?.notesForSlot();
  if (practiceNotes?.length) {
    window.KTPractice.slotLoaded(practiceNotes.map(shift));
    return;
  }
  if (!selectedMidis.size) return;

  // Transpose the working chord, not the saved library or current bank.
  selectedMidis = new Set([...selectedMidis].map(shift));
  activeSlot = activeBankPc = -1;
  setChordName("");
  if (window.KTPractice?.isOpen()) window.KTPractice.slotLoaded([...selectedMidis]);
  renderMemoryButtons();
  updateSelectionUI();
  updateHint();
}

// Invert selection upwards: move lowest selected note up one octave
function invertSelectionUp() {
  if (selectedMidis.size === 0) return;
  const { min, max } = rangeMidis();
  const ordered = [...selectedMidis].sort((a, b) => a - b);
  const lowest = ordered[0];
  const next = new Set(selectedMidis);
  next.delete(lowest);
  next.add(wrapIntoRange(lowest + 12, min, max));
  selectedMidis = next;
  updateSelectionUI();
  updateHint();
}

// Invert selection downwards: move highest selected note down one octave
function invertSelectionDown() {
  if (selectedMidis.size === 0) return;
  const { min, max } = rangeMidis();
  const ordered = [...selectedMidis].sort((a, b) => a - b);
  const highest = ordered[ordered.length - 1];
  const next = new Set(selectedMidis);
  next.delete(highest);
  next.add(wrapIntoRange(highest - 12, min, max));
  selectedMidis = next;
  updateSelectionUI();
  updateHint();
}


function updateTransposeKeyDisplay() {
  if (elTransposeKeyText) {
    elTransposeKeyText.textContent = NOTES_SHARP[currentScalePc];
  }
}

function updateHint() {
  if (selectedMidis.size === 0) {
    if (elTransposeHint) elTransposeHint.textContent = "Select keys";
    maybeAutoSetChordName();
    return;
  }
  const ordered = [...selectedMidis].sort((a, b) => a - b);
  const pcs = ordered.map(midiToPitchClassName);
  const uniq = [...new Set(pcs)];
  if (elTransposeHint) elTransposeHint.textContent = uniq.join(" - ");

  // Auto-label (unless a loaded slot name should stay)
  maybeAutoSetChordName();
}

function handleKeyToggle(midi) {
  if (window.KTPractice?.pick(midi)) return;
  // Manual selection breaks the association with a loaded slot
  activeSlot = -1;
  activeBankPc = -1;
  
  // Clear undo history on manual selection
  undoHistory = [];
  updateUndoButton();

  if (selectedMidis.has(midi)) selectedMidis.delete(midi);
  else selectedMidis.add(midi);

  updateSelectionUI();
  updateHint();
}

function rebuild() {
  const { min, max } = rangeMidis();
  selectedMidis = new Set([...selectedMidis].map((m) => wrapIntoRange(m, min, max)));

  // Keep stored chords wrapped if range changes (octave +/-)
  if (Array.isArray(bankChords) && bankChords.length === 12) {
    for (let bank = 0; bank < 12; bank++) {
      for (let i = 0; i < bankChords[bank].length; i++) {
        const slot = bankChords[bank][i];
        if (!slot || !Array.isArray(slot.midis)) continue;
        slot.midis = slot.midis.map((m) => wrapIntoRange(m, min, max)).sort((a, b) => a - b);
      }
    }
  }

  renderPiano();
  updateSelectionUI();
  updateHeader();
  updateHint();
  renderMemoryButtons();
  syncMemoryModalGrid();
}



function updateHeader() {
  const { min, max } = displayRange();
  if (elRangeText) elRangeText.textContent = `Range: ${midiToNote(min)} → ${midiToNote(max)} (${max - min + 1} keys)`;
  if (elOctaveText) elOctaveText.textContent = `${octaves}`;
}

function applyResponsiveSizing() {
  // Fit the selected MIDI layout where space permits; keep a usable key width
  // and let the shared keyboard scroll on narrow screens.
  let viewportWhiteCount = octaves * 7;
  if (midiLayoutSize !== null) {
    const { min, max } = displayRange();
    viewportWhiteCount = 0;
    for (let n = min; n <= max; n++) if (!isBlackKey(n)) viewportWhiteCount++;
  }
  const rs = getComputedStyle(document.documentElement);
  const gap = parseFloat(rs.getPropertyValue("--gap")) || 2;

  const containerW = elPianoScroll ? elPianoScroll.clientWidth : window.innerWidth;
  const paddingAllowance = 20; // .piano padding L+R (10 + 10)
  const availableW = Math.max(240, containerW - paddingAllowance);

  const totalGap = (viewportWhiteCount - 1) * gap;
  const whiteW = Math.max(16, (availableW - totalGap) / viewportWhiteCount);

  // Remaining height budget after topbar + controlBar + footer
  const topH = elTopbar ? elTopbar.offsetHeight : 0;
  const practicePanel = document.getElementById("ktPractice");
  const practiceH = practicePanel && !practicePanel.hidden && elCommandDeck
    ? practicePanel.offsetHeight + (parseFloat(getComputedStyle(elCommandDeck).rowGap) || 0) : 0;
  const controlsH = elCommandDeck ? elCommandDeck.offsetHeight - practiceH : 0;
  const footerH = elFooter ? elFooter.offsetHeight : 0;
  const safe = 28; // wrap padding + gaps buffer
  const availableH = Math.max(160, window.innerHeight - topH - controlsH - footerH - safe);

  // Set top padding to match header height + buffer to prevent overlap
  const elWrap = document.querySelector(".wrap");
  if (topH > 0 && elWrap) {
    const buffer = 20; // Extra spacing for clearance
    elWrap.style.paddingTop = `${topH + buffer}px`;
  }

  // More realistic piano key ratio (6:1 instead of 11:1)
  const baseRatio = 6;
  const whiteH = Math.max(140, Math.min(availableH, whiteW * baseRatio));

  // Calculate responsive border radius (capped between 3px and 10px)
  const whiteBorderRadius = Math.max(3, Math.min(10, whiteW * 0.15));
  const blackBorderRadius = Math.max(2, Math.min(8, whiteW * 0.12));

  document.documentElement.style.setProperty("--white-w", `${whiteW.toFixed(3)}px`);
  document.documentElement.style.setProperty("--white-h", `${whiteH.toFixed(3)}px`);
  document.documentElement.style.setProperty("--black-w", `${(whiteW * 0.65).toFixed(3)}px`);
  document.documentElement.style.setProperty("--black-h", `${(whiteH * 0.62).toFixed(3)}px`);
  document.documentElement.style.setProperty("--key-radius", `${whiteBorderRadius.toFixed(2)}px`);
  document.documentElement.style.setProperty("--black-radius", `${blackBorderRadius.toFixed(2)}px`);
}

// Track scroll vs tap for touch devices
let pointerDownPos = { x: 0, y: 0 };
let isScrolling = false;

function renderPiano() {
  if (!elPiano) {
    cacheDomRefs();
  }
  if (!elPiano) {
    console.warn("Piano element missing; render skipped");
    return;
  }
  elPiano.innerHTML = "";

  const keys = [];
  let whiteIndex = 0;
  const { min, max } = displayRange();
  elPiano.setAttribute("aria-label", `Piano keyboard, ${max - min + 1} keys, ${midiToNote(min)} to ${midiToNote(max)}`);

  for (let midi = min; midi <= max; midi++) {
    if (!isBlackKey(midi)) {
      keys.push({ midi, isBlack: false, whiteIndex });
      whiteIndex++;
    } else {
      keys.push({ midi, isBlack: true, anchorWhiteIndex: whiteIndex - 1 });
    }
  }

  const whiteRow = document.createElement("div");
  whiteRow.className = "whiteRow";
  elPiano.appendChild(whiteRow);

  const whites = keys.filter((k) => !k.isBlack);
  for (const k of whites) {
    const div = document.createElement("div");
    div.className = "key white";
    div.dataset.midi = String(k.midi);

    const lbl = document.createElement("div");
    lbl.className = "noteLabel";
    lbl.textContent = midiToPitchClassName(k.midi);
    div.appendChild(lbl);

    div.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      pointerDownPos = { x: e.clientX, y: e.clientY };
      isScrolling = false;
    });

    div.addEventListener("pointerup", (e) => {
      if (!isScrolling) {
        handleKeyToggle(k.midi);
      }
    });

    whiteRow.appendChild(div);
  }

  // Blacks: pixel positioning based on computed CSS vars
  const rs = getComputedStyle(document.documentElement);
  const whiteW = parseFloat(rs.getPropertyValue("--white-w")) || 46;
  const gap = parseFloat(rs.getPropertyValue("--gap")) || 2;
  const blackW = parseFloat(rs.getPropertyValue("--black-w")) || whiteW * 0.65;

  const blacks = keys.filter((k) => k.isBlack);
  for (const k of blacks) {
    if (k.anchorWhiteIndex < 0) continue;

    const div = document.createElement("div");
    div.className = "key black";
    div.dataset.midi = String(k.midi);

    const lbl = document.createElement("div");
    lbl.className = "noteLabel";
    lbl.textContent = midiToPitchClassName(k.midi);
    div.appendChild(lbl);

    div.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      pointerDownPos = { x: e.clientX, y: e.clientY };
      isScrolling = false;
    });

    div.addEventListener("pointerup", (e) => {
      if (!isScrolling) {
        handleKeyToggle(k.midi);
      }
    });

    // Position black key between the anchor white and the next white
    // Black key is centered at the right edge of the anchor white key
    const leftPx = (k.anchorWhiteIndex * (whiteW + gap)) + whiteW - (blackW / 2) + 10;
    div.style.left = `${leftPx}px`;

    elPiano.appendChild(div);
  }
}

// Detect scrolling on piano container
function updateSelectionUI() {
  if (!elPiano) {
    cacheDomRefs();
  }
  if (!elPiano) return;
  const keys = elPiano.querySelectorAll(".key");
  const practice = window.KTPractice;
  const showEditor = !practice?.hideEditorSelection();
  const showLive = !practice?.hideLiveHighlights();
  const memoryNotes = activeBankPc === currentScalePc ? getSlot(currentScalePc, activeSlot)?.midis : null;
  for (const k of keys) {
    const midi = Number(k.dataset.midi);
    k.classList.toggle("selected", showEditor && selectedMidis.has(midi));
    k.classList.toggle("kt-midi-held", showLive && (practice?.isHeld(midi) ?? false));
    practice?.paintKey(k, midi, memoryNotes);
  }
}

window.addEventListener("resize", () => {
  applyResponsiveSizing();
  renderPiano();
  updateSelectionUI();
  updateHeader();
  updateHint();
});


// Service worker registration
if ("serviceWorker" in navigator) {
  window.addEventListener("load", async () => {
    try {
      const reg = await navigator.serviceWorker.register("./service-worker.js");
      elStatus.textContent = reg.active ? "Offline-ready." : "Service worker installed.";
    } catch {
      elStatus.textContent = "Offline not available (SW failed).";
    }
  });
}

// A deliberate capture only; MIDI preview never overwrites saved slots.
window.KTChordMemory = {
  get: getSlot,
  bankName: bank => NOTES_SHARP[bank],
  currentBank: () => currentScalePc,
  notesToSave: () => window.KTPractice?.notesForSlot() || [...selectedMidis],
  nameFor: notes => detectChordNameFromMidis(notes) || "",
  noteNames: notes => notes.map(midiToNote).join(" · "),
  prepareEdit: () => window.KTPractice?.beforeSlot(),
  load(bank, slot) {
    const chord = getSlot(bank, slot);
    if (!chord || bank !== currentScalePc) return false;
    activeBankPc = bank;
    activeSlot = slot;
    loadSlot(slot);
    window.KTPractice?.slotLoaded([...selectedMidis]);
    renderMemoryButtons();
    return true;
  },
  slotCount: bank => bankChords[bank]?.length ?? 0,
  refreshMemoryHints: renderMemoryButtons,
  commit(changes, {collapseBank} = {}) {
    const next = bankChords.map(bank => bank.slice());
    const nextRevealed = revealedSlots.slice();
    if (Number.isInteger(collapseBank) && next[collapseBank]) nextRevealed[collapseBank] = 0;
    for (const { bank, slot, value } of changes) {
      if (!Number.isInteger(slot) || slot < 0 || slot >= (next[bank]?.length ?? 0)) return false;
      next[bank][slot] = value;
    }
    const nextTakes = takesMatching(next, recordedTakes);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({currentScalePc, bankChords: next, recordedTakes: nextTakes, revealedSlots: nextRevealed}));
    } catch {
      return false;
    }
    bankChords = next;
    recordedTakes = nextTakes;
    revealedSlots = nextRevealed;
    if (changes.some(({ bank, slot }) => bank === activeBankPc && slot === activeSlot)) {
      activeSlot = activeBankPc = -1;
      updateHint();
    }
    renderMemoryButtons();
    syncMemoryModalGrid();
    return true;
  }
};

window.KTTransposer = {
  setMidiLayout,
  displayRange,
  nameFor: detectChordNameFromMidis,
  bank: () => currentScalePc,
  maxMemorySlots: MAX_MEMORY_SLOTS,
  previewMemorySlots: syncMemoryStripSize,
  visibleMemorySlots: visibleMemoryCount,
  selection: () => ({ notes: [...selectedMidis], name: activeChordName }),
  chords: () => bankChords[currentScalePc].map((slot, i) => slot && ({ notes: slot.midis.slice(), name: slot.name, slot: i + 1 })),
  recordedTake: () => takesMatching(bankChords, recordedTakes)[currentScalePc] || null,
  saveRecordedTake(bank, {meter, hit, bars, events}) {
    if (bank !== currentScalePc || !events.length) return false;
    const next = bankChords.map(row => row.slice());
    const timeline = [];
    for (const {slot, bar, beat, notes, voices} of events) {
      const i = slot - 1;
      if (!Number.isInteger(i) || i < 0 || i >= MAX_MEMORY_SLOTS || i > next[bank].length || next[bank][i]) return false;
      const midis = [...new Set(notes)].sort((a,b) => a - b);
      if (!midis.length || midis.some(n => !Number.isInteger(n) || n < 21 || n > 108)) return false;
      next[bank][i] = {midis, name: detectChordNameFromMidis(midis) || ""};
      timeline.push({slot, bar, beat, notes: midis.join(","), ...(voices ? {voices} : {})});
    }
    const take = {meter, hit, bars, events: timeline};
    const nextTakes = takesMatching(next, {...recordedTakes, [bank]: take});
    if (!nextTakes[bank]) return false;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({currentScalePc, bankChords: next, recordedTakes: nextTakes, revealedSlots}));
    } catch { return false; }
    bankChords = next;
    recordedTakes = nextTakes;
    renderMemoryButtons();
    syncMemoryModalGrid();
    return true;
  },
  capture(notes) {
    selectedMidis = new Set(notes.filter(n => n >= PIANO_START_MIDI && n < PIANO_END_MIDI));
    activeSlot = -1;
    activeBankPc = -1;
    undoHistory = [];
    updateUndoButton();
    updateSelectionUI();
    updateHint();
  },
  refresh: updateSelectionUI,
};

onReady(initApp);
