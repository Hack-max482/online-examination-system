// ============================================================
// exam.js — Client-Side Logic for the Online Examination System
// ============================================================
// This file handles all client-side functionality:
//   Section 1: Global State Variables
//   Section 2: DOM Element References
//   Section 3: Login Handler
//   Section 4: Exam Engine (questions, navigation, timer)
//   Section 5: Webcam Proctoring (face detection + tab visibility)
//   Section 6: Submission & Result Display
//   Section 7: PDF Generation (jsPDF)
//   Section 8: Initialization & Event Listeners
// ============================================================

'use strict';

// ============================================================
// SECTION 1: GLOBAL STATE VARIABLES
// ============================================================

let studentData = null;         // { studentId, name, rollNumber }
let questions = [];             // Array of question objects from the server
let currentQuestionIndex = 0;   // Index of the currently displayed question
let answers = {};               // Map of questionId -> selected option ('A','B','C','D')
let timerInterval = null;       // Reference to setInterval for countdown
let timeRemaining = 15 * 60;    // 15 minutes in seconds (900 seconds)
let examActive = false;         // Whether the exam is currently running
let violationCount = 0;         // Total proctoring violations
let resultData = null;          // Server response after submission

// Proctoring state
let faceDetector = null;        // MediaPipe FaceDetection instance
let webcamStream = null;        // MediaStream from getUserMedia
let isDetecting = false;        // Prevents overlapping detection calls
let noFaceStartTime = null;     // Timestamp when face was first lost
let lastMultiFaceTime = 0;      // Cooldown tracker for multiple-face violations
let detectionTimeoutId = null;  // setTimeout ID for detection loop
let proctoringEnabled = false;  // Whether proctoring was successfully initialized

/**
 * Safe fetch wrapper that automatically attaches tunnel headers
 * and safely validates JSON responses before parsing.
 */
async function safeFetchJson(url, options = {}) {
  const headers = {
    'Bypass-Tunnel-Reminder': 'true',
    'bypass-tunnel-reminder': 'true',
    ...(options.headers || {})
  };

  if (options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  const response = await fetch(url, {
    ...options,
    headers
  });

  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    const text = await response.text();
    if (text.includes('loca.lt') || text.includes('tunnel') || text.includes('Friendly Reminder')) {
      throw new Error('Localtunnel check required: Please refresh this page and tap "Click to Continue" first.');
    }
    throw new Error(`Server returned HTTP ${response.status}. Please check your connection and try again.`);
  }

  return await response.json();
}

// ============================================================
// SECTION 2: DOM ELEMENT REFERENCES
// ============================================================

// Login elements
const loginSection = document.getElementById('login-section');
const loginForm = document.getElementById('login-form');
const studentNameInput = document.getElementById('student-name');
const rollNumberInput = document.getElementById('roll-number');
const loginBtn = document.getElementById('login-btn');
const loginError = document.getElementById('login-error');

// Pre-Exam Rules Modal elements
const rulesModal = document.getElementById('rules-modal');
const rulesCheckbox = document.getElementById('rules-checkbox');
const rulesStartBtn = document.getElementById('rules-start-btn');
const rulesCancelBtn = document.getElementById('rules-cancel-btn');

// Exam elements
const examSection = document.getElementById('exam-section');
const displayName = document.getElementById('display-name');
const displayRoll = document.getElementById('display-roll');
const timerBox = document.getElementById('timer-box');
const timerDisplay = document.getElementById('timer-display');
const violationBox = document.getElementById('violation-box');
const violationCountEl = document.getElementById('violation-count');
const violationAlert = document.getElementById('violation-alert');
const lastViolationNotice = document.getElementById('last-violation-notice');
const lastViolationText = document.getElementById('last-violation-text');
const questionNumber = document.getElementById('question-number');
const questionText = document.getElementById('question-text');
const optionsContainer = document.getElementById('options-container');
const prevBtn = document.getElementById('prev-btn');
const nextBtn = document.getElementById('next-btn');
const submitBtn = document.getElementById('submit-btn');
const paletteGrid = document.getElementById('palette-grid');
const webcamContainer = document.getElementById('webcam-container');
const webcamVideo = document.getElementById('webcam');
const webcamStatus = document.getElementById('webcam-status');

// Tap-to-enlarge mobile camera preview toggle
if (webcamContainer) {
  webcamContainer.addEventListener('click', () => {
    webcamContainer.classList.toggle('enlarged');
  });
}

// Result elements
const resultSection = document.getElementById('result-section');
const resultBadgeContainer = document.getElementById('result-badge-container');
const resultDetails = document.getElementById('result-details');
const downloadPdfBtn = document.getElementById('download-pdf-btn');

let pendingLoginData = null;
let violationAlertTimeout = null;
let violationLogs = []; // Array of { strike, reason, time }


// ============================================================
// SECTION 3: LOGIN & PRE-EXAM RULES HANDLER
// ============================================================

/**
 * Handles the login form submission.
 * Shows the pre-exam proctoring warning modal so the student is
 * explicitly aware of all rules before the exam and camera start.
 */
loginForm.addEventListener('submit', (event) => {
  event.preventDefault(); // Prevent default form submission
  loginError.textContent = ''; // Clear any previous error

  const name = studentNameInput.value.trim();
  const rollNumber = rollNumberInput.value.trim();

  // Basic client-side validation
  if (!name || !rollNumber) {
    loginError.textContent = 'Please enter both your name and roll number.';
    return;
  }

  // Save credentials and present the Rules Modal beforehand
  pendingLoginData = { name, rollNumber };
  rulesCheckbox.checked = false;
  rulesStartBtn.disabled = true;
  rulesModal.classList.remove('hidden');
});

// Enable start button only when candidate checks acceptance
rulesCheckbox.addEventListener('change', () => {
  rulesStartBtn.disabled = !rulesCheckbox.checked;
});

// Close modal if user clicks back
rulesCancelBtn.addEventListener('click', () => {
  rulesModal.classList.add('hidden');
  loginBtn.disabled = false;
  loginBtn.textContent = 'Start Exam';
});

// Start exam when rules are acknowledged
rulesStartBtn.addEventListener('click', async () => {
  if (!rulesCheckbox.checked || !pendingLoginData) return;

  rulesStartBtn.disabled = true;
  rulesStartBtn.textContent = 'Starting...';

  try {
    // Send login request to the server
    const data = await safeFetchJson('/api/login', {
      method: 'POST',
      body: JSON.stringify(pendingLoginData)
    });

    if (!data.success) {
      throw new Error(data.error || 'Login failed');
    }

    // Store student data for later use
    studentData = {
      studentId: data.studentId,
      name: data.name,
      rollNumber: data.rollNumber
    };

    // Hide rules modal and launch the exam
    rulesModal.classList.add('hidden');
    await startExam();
  } catch (error) {
    rulesModal.classList.add('hidden');
    loginError.textContent = error.message || 'Failed to connect to the server.';
    loginBtn.disabled = false;
    loginBtn.textContent = 'Start Exam';
  } finally {
    rulesStartBtn.disabled = false;
    rulesStartBtn.innerHTML = 'Accept & Start Exam <span class="material-symbols-outlined text-base">arrow_forward</span>';
  }
});


// ============================================================
// SECTION 4: EXAM ENGINE
// ============================================================

/**
 * Starts the exam: fetches questions, initializes the UI,
 * starts the timer, and initializes proctoring.
 */
async function startExam() {
  try {
    // Fetch questions from the server
    const data = await safeFetchJson('/api/questions');

    if (!data.success || !data.questions.length) {
      throw new Error('No questions available.');
    }

    questions = data.questions;
    examActive = true;

    // Switch from login screen to exam screen
    const globalNavbar = document.getElementById('global-navbar');
    if (globalNavbar) globalNavbar.classList.add('hidden');
    loginSection.classList.add('hidden');
    examSection.classList.remove('hidden');

    // Display student info in the header
    displayName.textContent = `👤 ${studentData.name}`;
    displayRoll.textContent = `| Roll: ${studentData.rollNumber}`;

    // Build the question palette buttons
    buildPalette();

    // Render the first question
    renderQuestion(0);

    // Start the countdown timer
    startTimer();

    // Initialize webcam proctoring
    await initializeProctoring();

  } catch (error) {
    alert('Error starting exam: ' + error.message);
    const globalNavbar = document.getElementById('global-navbar');
    if (globalNavbar) globalNavbar.classList.remove('hidden');
    loginBtn.disabled = false;
    loginBtn.textContent = 'Start Exam';
    loginSection.classList.remove('hidden');
    examSection.classList.add('hidden');
  }
}

/**
 * Renders a question at the given index.
 * Updates the question text, options, and navigation buttons.
 */
function renderQuestion(index) {
  const question = questions[index];
  currentQuestionIndex = index;

  // Update the question number indicator
  questionNumber.textContent = `Question ${index + 1} of ${questions.length}`;

  // Update the question text
  questionText.textContent = question.question_text;

  // Clear previous options and build new ones
  optionsContainer.innerHTML = '';

  // Define the four options
  const optionKeys = [
    { key: 'A', text: question.option_a },
    { key: 'B', text: question.option_b },
    { key: 'C', text: question.option_c },
    { key: 'D', text: question.option_d }
  ];

  optionKeys.forEach((opt) => {
    // Create the label container for each option
    const label = document.createElement('label');
    label.className = 'option-label';

    // Mark as selected if this option was previously chosen
    if (answers[question.id] === opt.key) {
      label.classList.add('selected');
    }

    // Create the radio button input
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'answer';
    radio.value = opt.key;
    radio.checked = (answers[question.id] === opt.key);

    // When the student selects this option, save the answer
    radio.addEventListener('change', () => {
      answers[question.id] = opt.key;
      // Update visual selection
      document.querySelectorAll('.option-label').forEach(l => l.classList.remove('selected'));
      label.classList.add('selected');
      // Update the question palette to show this question as answered
      updatePalette();
    });

    // Create the text span
    const span = document.createElement('span');
    span.textContent = `${opt.key}. ${opt.text}`;

    label.appendChild(radio);
    label.appendChild(span);
    optionsContainer.appendChild(label);
  });

  // Enable/disable navigation buttons based on position
  prevBtn.disabled = (index === 0);
  
  // On the final question: hide the Next button so the student clearly sees Submit Exam
  const isLastQuestion = (index === questions.length - 1);
  if (isLastQuestion) {
    nextBtn.classList.add('hidden');
    submitBtn.classList.add('ring-2', 'ring-emerald-400', 'scale-105');
  } else {
    nextBtn.classList.remove('hidden');
    nextBtn.disabled = false;
    submitBtn.classList.remove('ring-2', 'ring-emerald-400', 'scale-105');
  }

  // Update palette to highlight the current question
  updatePalette();
}

/**
 * Builds the question palette — a grid of numbered buttons
 * that show answered/unanswered/current status.
 */
function buildPalette() {
  paletteGrid.innerHTML = '';

  questions.forEach((question, index) => {
    const btn = document.createElement('button');
    btn.className = 'palette-btn';
    btn.textContent = index + 1;
    btn.title = `Go to Question ${index + 1}`;

    // Click to jump to that question
    btn.addEventListener('click', () => {
      renderQuestion(index);
    });

    paletteGrid.appendChild(btn);
  });
}

/**
 * Updates the palette button styles to reflect:
 * - Current question (blue)
 * - Answered questions (green)
 * - Unanswered questions (default)
 */
function updatePalette() {
  const buttons = paletteGrid.querySelectorAll('.palette-btn');

  buttons.forEach((btn, index) => {
    btn.classList.remove('current', 'answered');

    if (index === currentQuestionIndex) {
      btn.classList.add('current');
    } else if (answers[questions[index].id]) {
      btn.classList.add('answered');
    }
  });
}

// Navigation button handlers
prevBtn.addEventListener('click', () => {
  if (currentQuestionIndex > 0) {
    renderQuestion(currentQuestionIndex - 1);
  }
});

nextBtn.addEventListener('click', () => {
  if (currentQuestionIndex < questions.length - 1) {
    renderQuestion(currentQuestionIndex + 1);
  } else {
    // If on the last question, prompt to submit the exam
    submitBtn.click();
  }
});

// Submit button handler — confirm before submitting
submitBtn.addEventListener('click', () => {
  // Count how many questions were answered
  const answeredCount = Object.keys(answers).length;
  const totalCount = questions.length;

  const confirmMsg = answeredCount < totalCount
    ? `You have answered ${answeredCount} out of ${totalCount} questions. Submit anyway?`
    : 'Are you sure you want to submit the exam?';

  if (confirm(confirmMsg)) {
    submitExam(false); // false = not terminated by violations
  }
});


// ── COUNTDOWN TIMER ──────────────────────────────────────────

/**
 * Starts a 15-minute countdown timer.
 * Updates the display every second and auto-submits at zero.
 */
function startTimer() {
  updateTimerDisplay(); // Show initial time

  timerInterval = setInterval(() => {
    timeRemaining--;

    if (timeRemaining <= 0) {
      // Time's up — auto-submit
      clearInterval(timerInterval);
      timeRemaining = 0;
      updateTimerDisplay();
      alert('⏱ Time is up! Your exam will be submitted automatically.');
      submitExam(false);
    } else {
      updateTimerDisplay();

      // Add warning style when less than 2 minutes remain
      if (timeRemaining <= 120) {
        timerBox.classList.add('warning');
      }
    }
  }, 1000); // Run every 1 second
}

/**
 * Formats timeRemaining (in seconds) and updates the timer display.
 * Format: MM:SS (e.g., "14:30")
 */
function updateTimerDisplay() {
  const minutes = Math.floor(timeRemaining / 60);
  const seconds = timeRemaining % 60;

  // Pad with leading zeros: 5 → "05"
  timerDisplay.textContent =
    String(minutes).padStart(2, '0') + ':' +
    String(seconds).padStart(2, '0');
}


// ============================================================
// SECTION 5: WEBCAM PROCTORING
// ============================================================

/**
 * Initializes the webcam and MediaPipe Face Detection.
 * Also sets up the Page Visibility API listener.
 */
async function initializeProctoring() {
  // ── Step 1: Set up Page Visibility API ─────────────────────
  // This detects when the student switches tabs or minimizes the window
  document.addEventListener('visibilitychange', handleVisibilityChange);
  window.addEventListener('blur', handleWindowBlur);

  // ── Step 2: Request webcam access (COMPULSORY) ──────────────
  // The exam CANNOT proceed without camera access.
  try {
    webcamStream = await navigator.mediaDevices.getUserMedia({
      video: { width: 320, height: 240, facingMode: 'user' },
      audio: false
    });

    // Attach the video stream to the <video> element
    webcamVideo.srcObject = webcamStream;
    webcamStatus.textContent = '📷 Camera Active';
    webcamStatus.className = 'webcam-status';

    console.log('✓ Webcam access granted');
  } catch (error) {
    // Camera denied or unavailable — BLOCK the exam
    console.error('Webcam access denied:', error.message);
    alert(
      '❌ Camera access is required to take this exam.\n\n' +
      'Please allow camera permission in your browser and try again.'
    );

    // Stop the timer and go back to login screen
    if (timerInterval) {
      clearInterval(timerInterval);
      timerInterval = null;
    }
    examActive = false;
    timeRemaining = 15 * 60; // Reset timer
    const globalNavbar = document.getElementById('global-navbar');
    if (globalNavbar) globalNavbar.classList.remove('hidden');
    examSection.classList.add('hidden');
    loginSection.classList.remove('hidden');
    loginBtn.disabled = false;
    loginBtn.textContent = 'Start Exam';
    loginError.textContent = 'Camera access is required. Please allow it and try again.';
    return;
  }

  // ── Step 3: Initialize MediaPipe Face Detection ────────────
  try {
    // Check if MediaPipe was loaded from the CDN
    if (typeof FaceDetection === 'undefined') {
      throw new Error('MediaPipe Face Detection not loaded');
    }

    faceDetector = new FaceDetection({
      // Tell MediaPipe where to find its WASM binary files
      locateFile: (file) => {
        return `https://cdn.jsdelivr.net/npm/@mediapipe/face_detection@0.4.1646425229/${file}`;
      }
    });

    // Configure the face detector
    faceDetector.setOptions({
      modelSelection: 0, // 0 = short-range model (best for webcam selfie)
      minDetectionConfidence: 0.5 // Minimum confidence threshold
    });

    // Set up the results callback — called every time a frame is analyzed
    faceDetector.onResults(handleFaceDetectionResults);

    // Wait for the model to fully initialize
    // Send a blank frame to trigger model loading
    await faceDetector.initialize();

    proctoringEnabled = true;
    console.log('✓ MediaPipe Face Detection initialized');

    // Start the continuous detection loop
    runDetectionLoop();

  } catch (error) {
    console.warn('Face detection setup failed:', error.message);
    webcamStatus.textContent = '⚠ Face Detection Off';
    webcamStatus.className = 'webcam-status warning';
    // Continue without face detection — only tab-switch proctoring active
  }
}

/**
 * Runs face detection on the webcam feed in a loop.
 * Checks every 500ms to balance accuracy and performance.
 */
async function runDetectionLoop() {
  if (!examActive || !faceDetector || !proctoringEnabled) return;

  // Prevent overlapping detection calls
  if (isDetecting) return;
  isDetecting = true;

  try {
    // Only detect if the video is playing and has valid dimensions
    if (webcamVideo.readyState >= 2 && webcamVideo.videoWidth > 0) {
      await faceDetector.send({ image: webcamVideo });
    }
  } catch (error) {
    console.warn('Detection frame error:', error.message);
  }

  isDetecting = false;

  // Schedule the next detection after 500ms
  if (examActive) {
    detectionTimeoutId = setTimeout(runDetectionLoop, 500);
  }
}

/**
 * Callback for MediaPipe Face Detection results.
 * Checks for: no face (5+ seconds) or multiple faces.
 */
function handleFaceDetectionResults(results) {
  const faceCount = results.detections.length;

  if (faceCount === 1) {
    // ✓ Exactly one face — focused and verified
    noFaceStartTime = null; // Reset the "no face" timer
    webcamStatus.textContent = '✓ Focused (In Frame)';
    webcamStatus.className = 'webcam-status success';
    if (webcamContainer) {
      webcamContainer.classList.remove('face-lost', 'face-multi');
      webcamContainer.classList.add('face-ok');
    }

  } else if (faceCount === 0) {
    // ✗ No face detected — start or continue timing
    if (noFaceStartTime === null) {
      // First frame with no face — start the 5-second timer
      noFaceStartTime = Date.now();
    }
    webcamStatus.textContent = '⚠ Face Not Detected!';
    webcamStatus.className = 'webcam-status warning';
    if (webcamContainer) {
      webcamContainer.classList.remove('face-ok', 'face-multi');
      webcamContainer.classList.add('face-lost');
    }

    // Check if no face has persisted for 5+ seconds
    if (Date.now() - noFaceStartTime >= 5000) {
      logViolation('No face detected for 5+ seconds');
      noFaceStartTime = Date.now(); // Reset timer for next potential violation
    }

  } else {
    // ✗ Multiple faces detected
    noFaceStartTime = null;

    // Cooldown: only log one violation per 10 seconds for multiple faces
    const now = Date.now();
    if (now - lastMultiFaceTime >= 10000) {
      logViolation('Multiple faces detected');
      lastMultiFaceTime = now;
    }

    webcamStatus.textContent = '⚠ Multiple Faces!';
    webcamStatus.className = 'webcam-status error';
    if (webcamContainer) {
      webcamContainer.classList.remove('face-ok', 'face-lost');
      webcamContainer.classList.add('face-multi');
    }
  }
}

/**
 * Handles the Page Visibility API 'visibilitychange' event.
 * Triggered when the student switches to another tab.
 */
function handleVisibilityChange() {
  if (!examActive) return;

  // document.hidden is true when the page is not visible (tab switched)
  if (document.hidden) {
    logViolation('Tab switch detected');
  }
}

/**
 * Handles the window 'blur' event.
 * Triggered when the exam window loses focus (e.g., Alt+Tab).
 */
function handleWindowBlur() {
  if (!examActive) return;

  // Only log if visibility API hasn't already caught it
  // Small delay to avoid double-counting with visibilitychange
  setTimeout(() => {
    if (document.hidden) return; // Already handled by visibilitychange
    logViolation('Window focus lost');
  }, 100);
}

/**
 * Logs a proctoring violation.
 * Shows an alert banner with the exact reason, updates the persistent warning bar,
 * increments the counter, and auto-submits if the violation count reaches 3.
 */
function logViolation(reason) {
  if (!examActive) return;

  violationCount++;
  const timestamp = new Date().toLocaleTimeString('en-IN');
  violationLogs.push({ strike: violationCount, reason: reason, time: timestamp });
  console.warn(`⚠ Violation #${violationCount}: ${reason}`);

  // Update the violation counter display in header
  violationCountEl.textContent = violationCount;

  // Add danger styling if violations are high (2 or 3)
  if (violationCount >= 2) {
    violationBox.classList.add('danger');
  }

  // Update the persistent on-screen violation banner
  if (lastViolationNotice && lastViolationText) {
    lastViolationNotice.classList.remove('hidden');
    lastViolationText.innerHTML = `<strong>Violation Strike #${violationCount} of 3:</strong> ${reason} <span class="text-xs text-red-600 font-normal">(${timestamp})</span>`;
  }

  // Show the prominent toast banner with exact reason and strike count
  violationAlert.innerHTML = `
    <span class="material-symbols-outlined text-3xl text-white shrink-0">report</span>
    <div class="flex-1">
      <div class="text-[11px] uppercase tracking-wider font-extrabold text-red-200">Violation Strike ${violationCount} of 3</div>
      <div class="text-xs sm:text-sm font-bold text-white leading-snug">${reason}</div>
      <div class="text-[11px] text-red-100 mt-0.5">${3 - violationCount > 0 ? (3 - violationCount) + ' more strike(s) will terminate your exam' : 'Maximum strikes reached!'}</div>
    </div>
  `;
  violationAlert.classList.add('show');

  // Keep toast visible for 6 seconds so user has time to read it
  if (violationAlertTimeout) {
    clearTimeout(violationAlertTimeout);
  }
  violationAlertTimeout = setTimeout(() => {
    violationAlert.classList.remove('show');
  }, 6000);

  // Auto-submit and terminate if 3 violations reached
  if (violationCount >= 3) {
    setTimeout(() => {
      alert(
        `❌ EXAM TERMINATED DUE TO PROCTORING VIOLATIONS!\n\n` +
        `You have accumulated 3 of 3 allowed violations.\n\n` +
        `Final Violation: "${reason}"\n\n` +
        `Your exam will be submitted immediately and flagged as Terminated.`
      );
      submitExam(true); // true = terminated for violations
    }, 300);
  }
}


// ============================================================
// SECTION 6: SUBMISSION & RESULT DISPLAY
// ============================================================

/**
 * Submits the exam answers to the server for grading.
 * @param {boolean} terminated - Whether the exam was terminated due to violations
 */
async function submitExam(terminated) {
  // Prevent double submission
  if (!examActive) return;
  examActive = false;

  // Stop the countdown timer
  if (timerInterval) {
    clearInterval(timerInterval);
    timerInterval = null;
  }

  // Stop the face detection loop
  if (detectionTimeoutId) {
    clearTimeout(detectionTimeoutId);
    detectionTimeoutId = null;
  }

  // Stop the webcam
  if (webcamStream) {
    webcamStream.getTracks().forEach(track => track.stop());
  }

  // Remove proctoring event listeners
  document.removeEventListener('visibilitychange', handleVisibilityChange);
  window.removeEventListener('blur', handleWindowBlur);

  try {
    // Send answers to the server for grading
    const data = await safeFetchJson('/api/submit', {
      method: 'POST',
      body: JSON.stringify({
        studentId: studentData.studentId,
        answers: answers,
        violationCount: violationCount,
        terminated: terminated
      })
    });

    if (!data.success) {
      throw new Error(data.error || 'Submission failed');
    }

    // Store result data for PDF generation
    resultData = data;

    // Show the result screen
    showResult(data, terminated);

  } catch (error) {
    alert('Error submitting exam: ' + error.message);
    // Re-enable exam in case of error
    examActive = true;
    startTimer();
  }
}

/**
 * Displays the exam result on the result screen.
 * Shows score, percentage, violations, exact reasons, and pass/fail status.
 */
function showResult(data, terminated) {
  // Show global navbar again
  const globalNavbar = document.getElementById('global-navbar');
  if (globalNavbar) globalNavbar.classList.remove('hidden');

  // Hide exam section, show result section
  examSection.classList.add('hidden');
  resultSection.classList.remove('hidden');

  // Determine the result status
  let badgeText, badgeClass;
  if (terminated) {
    badgeText = '❌ TERMINATED';
    badgeClass = 'terminated';
  } else if (data.passed) {
    badgeText = '✅ PASSED';
    badgeClass = 'passed';
  } else {
    badgeText = '❌ FAILED';
    badgeClass = 'failed';
  }

  // Render the status badge
  resultBadgeContainer.innerHTML =
    `<div class="result-badge ${badgeClass}">${badgeText}</div>`;

  // Build violation breakdown list if any violations were recorded
  let violationBreakdownHtml = '';
  if (violationLogs.length > 0) {
    violationBreakdownHtml = `
      <div class="mt-4 pt-3 border-t border-slate-200">
        <span class="text-xs font-bold uppercase tracking-wider text-rose-700 block mb-1.5">Logged Violation Reasons:</span>
        <div class="space-y-1.5">
          ${violationLogs.map(v => `
            <div class="text-xs bg-rose-50 text-rose-800 p-2 rounded-lg border border-rose-200 flex items-start gap-1.5">
              <span class="material-symbols-outlined text-sm text-rose-600 shrink-0 mt-0.5">report</span>
              <div>
                <strong>Strike ${v.strike}/3:</strong> ${v.reason}
                <span class="text-[10px] text-rose-500 block">${v.time}</span>
              </div>
            </div>
          `).join('')}
        </div>
      </div>
    `;
  }

  // Render the result details rows
  resultDetails.innerHTML = `
    <div class="result-row">
      <span class="label">Student Name</span>
      <span class="value">${studentData.name}</span>
    </div>
    <div class="result-row">
      <span class="label">Roll Number</span>
      <span class="value">${studentData.rollNumber}</span>
    </div>
    <div class="result-row">
      <span class="label">Score</span>
      <span class="value">${data.score} / ${data.total}</span>
    </div>
    <div class="result-row">
      <span class="label">Percentage</span>
      <span class="value">${data.percentage}%</span>
    </div>
    <div class="result-row">
      <span class="label">Violations</span>
      <span class="value">${data.violations}</span>
    </div>
    <div class="result-row">
      <span class="label">Status</span>
      <span class="value">${terminated ? 'Terminated (Violations)' : (data.passed ? 'Passed' : 'Failed')}</span>
    </div>
    <div class="result-row">
      <span class="label">Date</span>
      <span class="value">${new Date().toLocaleDateString('en-IN', {
        year: 'numeric', month: 'long', day: 'numeric'
      })}</span>
    </div>
    ${violationBreakdownHtml}
  `;
}


// ============================================================
// SECTION 7: PDF GENERATION (jsPDF)
// ============================================================

/**
 * Generates and downloads a PDF result sheet using jsPDF.
 * The PDF includes student info, score, violations, and date.
 */
downloadPdfBtn.addEventListener('click', () => {
  // Access jsPDF from the global namespace (loaded via CDN)
  const { jsPDF } = window.jspdf;

  // Create a new PDF document (A4 size, portrait orientation)
  const doc = new jsPDF('p', 'mm', 'a4');

  // ── Page dimensions ────────────────────────────────────────
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 20;
  let y = margin; // Current vertical position (cursor)

  // ── Title ──────────────────────────────────────────────────
  doc.setFontSize(22);
  doc.setFont('helvetica', 'bold');
  doc.text('Online Examination System', pageWidth / 2, y, { align: 'center' });
  y += 10;

  doc.setFontSize(12);
  doc.setFont('helvetica', 'normal');
  doc.text('Computer Engineering — Diploma Microproject', pageWidth / 2, y, { align: 'center' });
  y += 6;

  // ── Horizontal line separator ──────────────────────────────
  doc.setDrawColor(44, 62, 80); // #2c3e50
  doc.setLineWidth(0.5);
  doc.line(margin, y, pageWidth - margin, y);
  y += 12;

  // ── Section: Exam Result Sheet ─────────────────────────────
  doc.setFontSize(16);
  doc.setFont('helvetica', 'bold');
  doc.text('Exam Result Sheet', pageWidth / 2, y, { align: 'center' });
  y += 14;

  // ── Result details ─────────────────────────────────────────
  doc.setFontSize(12);
  doc.setFont('helvetica', 'normal');

  const details = [
    ['Student Name', studentData.name],
    ['Roll Number', studentData.rollNumber],
    ['Score', `${resultData.score} / ${resultData.total}`],
    ['Percentage', `${resultData.percentage}%`],
    ['Violations', `${resultData.violations}`],
    ['Status', resultData.terminated
      ? 'TERMINATED (Excessive Violations)'
      : (resultData.passed ? 'PASSED' : 'FAILED')
    ],
    ['Date', new Date().toLocaleDateString('en-IN', {
      year: 'numeric', month: 'long', day: 'numeric'
    })],
    ['Time', new Date().toLocaleTimeString('en-IN')]
  ];

  // Draw each detail as a label-value row
  details.forEach(([label, value]) => {
    doc.setFont('helvetica', 'bold');
    doc.text(`${label}:`, margin, y);
    doc.setFont('helvetica', 'normal');
    doc.text(value, margin + 55, y);
    y += 8;
  });

  // Include violation log in the PDF if violations exist
  if (violationLogs.length > 0) {
    y += 2;
    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(185, 28, 28);
    doc.text('Proctoring Violation Audit Trail:', margin, y);
    y += 5;
    doc.setFontSize(8.5);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(100, 100, 100);
    violationLogs.forEach(v => {
      doc.text(`• Strike ${v.strike}/3: ${v.reason} at ${v.time}`, margin + 4, y);
      y += 4.5;
    });
    doc.setTextColor(0, 0, 0);
  }

  y += 4;

  // ── Another separator ──────────────────────────────────────
  doc.setDrawColor(189, 195, 199);
  doc.line(margin, y, pageWidth - margin, y);
  y += 10;

  // ── Pass/Fail verdict ──────────────────────────────────────
  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');

  if (resultData.terminated) {
    doc.setTextColor(231, 76, 60); // Red
    doc.text('EXAM TERMINATED DUE TO VIOLATIONS', pageWidth / 2, y, { align: 'center' });
  } else if (resultData.passed) {
    doc.setTextColor(39, 174, 96); // Green
    doc.text('CONGRATULATIONS — YOU PASSED!', pageWidth / 2, y, { align: 'center' });
  } else {
    doc.setTextColor(231, 76, 60); // Red
    doc.text('UNFORTUNATELY — YOU DID NOT PASS', pageWidth / 2, y, { align: 'center' });
  }

  y += 14;

  // Reset text color
  doc.setTextColor(0, 0, 0);

  // ── Footer note ────────────────────────────────────────────
  doc.setFontSize(9);
  doc.setFont('helvetica', 'italic');
  doc.setTextColor(127, 140, 141);
  doc.text(
    'This is a computer-generated document. No signature is required.',
    pageWidth / 2,
    doc.internal.pageSize.getHeight() - 15,
    { align: 'center' }
  );

  // ── Save the PDF ───────────────────────────────────────────
  const fileName = `Result_${studentData.rollNumber}_${Date.now()}.pdf`;
  doc.save(fileName);
});


// ============================================================
// SECTION 8: INITIALIZATION
// ============================================================
// All event listeners are set up above. The page starts on the
// login section. When the form is submitted, startExam() handles
// the transition to the exam view.

console.log('✓ Online Examination System loaded');
