// ============================================================
// server.js — Express Server & API Routes
// ============================================================
// This is the main entry point. It sets up the Express server,
// serves static files, and defines all API endpoints:
//   POST /api/login    — Register or log in a student
//   GET  /api/questions — Fetch exam questions (no answers)
//   POST /api/submit   — Submit answers for grading
//   GET  /api/results  — Fetch all results (admin view)
//
// The database uses sql.js (pure-JS SQLite) which initializes
// asynchronously, so the server starts only after the DB is ready.
// ============================================================

const express = require('express');
const crypto = require('crypto');
const path = require('path');
const { initializeDatabase, getDb, saveDatabase } = require('./db');

// ── Create Express application ──────────────────────────────
const app = express();
const PORT = process.env.PORT || 3000;

// ── Middleware ───────────────────────────────────────────────
// Parse JSON request bodies (for POST requests)
app.use(express.json());

// Enable CORS and allow tunnel bypass headers
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization, x-admin-token, Bypass-Tunnel-Reminder, bypass-tunnel-reminder');
  res.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') {
    return res.sendStatus(200);
  }
  next();
});

// Serve static files (HTML, CSS, JS) from the 'public' folder
app.use(express.static(path.join(__dirname, 'public')));

// ============================================================
// HELPER: Convert sql.js query results to an array of objects
// ============================================================
// sql.js returns results as { columns: [...], values: [[...], ...] }
// This helper converts that to a familiar [{ col: val, ... }, ...] format.

function queryAll(sql, params) {
  const db = getDb();
  const stmt = db.prepare(sql);

  if (params) {
    stmt.bind(params);
  }

  const rows = [];
  while (stmt.step()) {
    rows.push(stmt.getAsObject());
  }
  stmt.free();
  return rows;
}

/**
 * Runs a query that returns a single row (e.g., SELECT with WHERE).
 * Returns the row as an object, or null if no match.
 */
function queryOne(sql, params) {
  const rows = queryAll(sql, params);
  return rows.length > 0 ? rows[0] : null;
}

/**
 * Runs an INSERT/UPDATE/DELETE statement and returns info.
 * After the run, saves the database to disk.
 */
function runStatement(sql, params) {
  const db = getDb();
  db.run(sql, params);
  // Get the last inserted row ID
  const lastId = db.exec('SELECT last_insert_rowid() AS id')[0].values[0][0];
  // Persist changes to disk
  saveDatabase();
  return { lastInsertRowid: lastId };
}

// ============================================================
// API ROUTE: Student Login
// ============================================================
// Accepts a name and roll number. If the student already exists
// (by roll number), returns their record. Otherwise, creates
// a new student entry.
app.post('/api/login', (req, res) => {
  const { name, rollNumber } = req.body;

  // Validate required fields
  if (!name || !rollNumber) {
    return res.status(400).json({
      success: false,
      error: 'Name and Roll Number are required'
    });
  }

  try {
    // Check if a student with this roll number already exists
    let student = queryOne(
      'SELECT id, name, roll_number FROM students WHERE roll_number = ?',
      [rollNumber]
    );

    if (!student) {
      // Student doesn't exist — create a new record
      const result = runStatement(
        'INSERT INTO students (name, roll_number) VALUES (?, ?)',
        [name, rollNumber]
      );

      student = {
        id: result.lastInsertRowid,
        name: name,
        roll_number: rollNumber
      };

      console.log(`New student registered: ${name} (${rollNumber})`);
    } else {
      console.log(`Student logged in: ${student.name} (${student.roll_number})`);
    }

    // Return student data to the client
    res.json({
      success: true,
      studentId: student.id,
      name: student.name,
      rollNumber: student.roll_number
    });
  } catch (error) {
    console.error('Login error:', error.message);
    res.status(500).json({ success: false, error: 'Server error during login' });
  }
});

// ============================================================
// API ROUTE: Get Exam Questions
// ============================================================
// Returns all questions WITHOUT the correct_answer field.
// The correct answer is only used server-side during grading.
app.get('/api/questions', (req, res) => {
  try {
    const questions = queryAll(`
      SELECT id, question_text, option_a, option_b, option_c, option_d
      FROM questions
      ORDER BY id
    `);

    res.json({ success: true, questions });
  } catch (error) {
    console.error('Error fetching questions:', error.message);
    res.status(500).json({ success: false, error: 'Server error fetching questions' });
  }
});

// ============================================================
// API ROUTE: Submit Exam Answers
// ============================================================
// Receives the student's answers, compares them against the
// correct answers in the database, calculates the score,
// and stores the result.
app.post('/api/submit', (req, res) => {
  const { studentId, answers, violationCount, terminated } = req.body;

  // Validate required fields
  if (!studentId || !answers) {
    return res.status(400).json({
      success: false,
      error: 'Student ID and answers are required'
    });
  }

  try {
    // Fetch all questions WITH correct answers for grading
    const questions = queryAll('SELECT id, correct_answer FROM questions');

    // Calculate the score by comparing submitted answers
    let score = 0;
    for (const question of questions) {
      // answers is an object like { "1": "A", "2": "C", ... }
      // Convert question.id to string for comparison with object keys
      if (answers[String(question.id)] === question.correct_answer) {
        score++;
      }
    }

    const totalQuestions = questions.length;
    const violations = violationCount || 0;
    const wasTerminated = terminated ? 1 : 0;

    // Insert the result into the results table
    const result = runStatement(`
      INSERT INTO results (student_id, score, total_questions, violation_count, terminated)
      VALUES (?, ?, ?, ?, ?)
    `, [studentId, score, totalQuestions, violations, wasTerminated]);

    // Calculate percentage and pass/fail status (40% passing threshold)
    const percentage = Math.round((score / totalQuestions) * 100);
    const passed = percentage >= 40;

    console.log(
      `Exam submitted: Student ${studentId} scored ${score}/${totalQuestions} ` +
      `(${percentage}%) — ${passed ? 'PASSED' : 'FAILED'} ` +
      `| Violations: ${violations} | Terminated: ${wasTerminated ? 'Yes' : 'No'}`
    );

    // Return the result to the client
    res.json({
      success: true,
      resultId: Number(result.lastInsertRowid),
      score,
      total: totalQuestions,
      percentage,
      violations,
      terminated: !!wasTerminated,
      passed
    });
  } catch (error) {
    console.error('Submission error:', error.message);
    res.status(500).json({ success: false, error: 'Server error during submission' });
  }
});

// ============================================================
// API ROUTE: Admin / Faculty Authentication
// ============================================================
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const ADMIN_SESSION_TOKEN = crypto.randomBytes(24).toString('hex');

app.post('/api/admin/login', (req, res) => {
  if (!ADMIN_PASSWORD) {
    return res.status(503).json({
      success: false,
      error: 'Faculty passcode is not configured. Set the ADMIN_PASSWORD environment variable on the server.'
    });
  }
  const { password } = req.body || {};
  if (password === ADMIN_PASSWORD) {
    console.log('✓ Faculty authenticated to admin console');
    return res.json({ success: true, token: ADMIN_SESSION_TOKEN });
  }
  return res.status(401).json({ success: false, error: 'Incorrect faculty passcode. Please try again.' });
});

// ============================================================
// API ROUTE: Get All Results (Admin View - Protected)
// ============================================================
// Returns all exam results joined with student information.
// Requires authorization header so students cannot scrape results.
app.get('/api/results', (req, res) => {
  try {
    const authHeader = req.headers['authorization'] || req.headers['x-admin-token'];
    const token = authHeader ? authHeader.replace(/^Bearer\s+/i, '') : null;

    if (!ADMIN_PASSWORD || token !== ADMIN_SESSION_TOKEN) {
      return res.status(401).json({ success: false, error: 'Unauthorized: Faculty authentication required' });
    }

    const results = queryAll(`
      SELECT
        r.id,
        s.name,
        s.roll_number,
        r.score,
        r.total_questions,
        r.violation_count,
        r.terminated,
        r.submitted_at
      FROM results r
      JOIN students s ON r.student_id = s.id
      ORDER BY r.submitted_at DESC
    `);

    res.json({ success: true, results });
  } catch (error) {
    console.error('Error fetching results:', error.message);
    res.status(500).json({ success: false, error: 'Server error fetching results' });
  }
});

// ============================================================
// START THE SERVER (after database is initialized)
// ============================================================
async function startServer() {
  try {
    // Initialize the database first (creates tables, seeds data)
    await initializeDatabase();

    // Start listening for HTTP requests
    app.listen(PORT, () => {
      console.log('');
      console.log('========================================');
      console.log('   Online Examination System Running');
      console.log('========================================');
      console.log(`   Student Exam:  http://localhost:${PORT}`);
      console.log(`   Admin Panel:   http://localhost:${PORT}/admin.html`);
      console.log('========================================');
      console.log('');
    });
  } catch (error) {
    console.error('Failed to start server:', error);
    process.exit(1);
  }
}

// Call the async startup function
startServer();
