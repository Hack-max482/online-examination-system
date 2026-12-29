// ============================================================
// db.js — Database Setup & Seed Data (using sql.js)
// ============================================================
// This file creates the SQLite database in memory, defines the
// schema (students, questions, results tables), and seeds 10
// sample MCQ questions on first run. The database is persisted
// to disk as 'exam_system.db' after every write operation.
//
// sql.js is a pure-JavaScript SQLite implementation compiled
// from C via Emscripten — no native compilation (node-gyp)
// needed, so it works on any system without Visual Studio.
// ============================================================

const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

// Path to the database file on disk
const DB_PATH = path.join(__dirname, 'exam_system.db');

// This will hold the initialized database instance
let db = null;

/**
 * Initializes the SQLite database.
 * Loads an existing file if present, otherwise creates a new database.
 * Returns a promise that resolves to the database instance.
 */
async function initializeDatabase() {
  // Initialize the sql.js engine
  const SQL = await initSqlJs();

  // Try to load an existing database file from disk
  try {
    if (fs.existsSync(DB_PATH)) {
      const fileBuffer = fs.readFileSync(DB_PATH);
      db = new SQL.Database(fileBuffer);
      console.log('✓ Loaded existing database from disk');
    } else {
      // No existing file — create a fresh database
      db = new SQL.Database();
      console.log('✓ Created new database');
    }
  } catch (error) {
    console.warn('Could not load existing database, creating new one:', error.message);
    db = new SQL.Database();
  }

  // ============================================================
  // TABLE CREATION
  // ============================================================

  // Students table — stores student login information
  // Each student is identified by a unique roll number
  db.run(`
    CREATE TABLE IF NOT EXISTS students (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      name          TEXT    NOT NULL,
      roll_number   TEXT    NOT NULL UNIQUE,
      created_at    DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Questions table — stores MCQ questions with 4 options
  // correct_answer must be one of 'A', 'B', 'C', or 'D'
  db.run(`
    CREATE TABLE IF NOT EXISTS questions (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      question_text   TEXT NOT NULL,
      option_a        TEXT NOT NULL,
      option_b        TEXT NOT NULL,
      option_c        TEXT NOT NULL,
      option_d        TEXT NOT NULL,
      correct_answer  TEXT NOT NULL CHECK(correct_answer IN ('A', 'B', 'C', 'D'))
    )
  `);

  // Results table — stores exam results for each attempt
  // 'terminated' is 1 if the exam was auto-submitted due to violations
  db.run(`
    CREATE TABLE IF NOT EXISTS results (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id      INTEGER NOT NULL,
      score           INTEGER NOT NULL,
      total_questions INTEGER NOT NULL,
      violation_count INTEGER DEFAULT 0,
      terminated      INTEGER DEFAULT 0,
      submitted_at    DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (student_id) REFERENCES students(id)
    )
  `);

  // ============================================================
  // SEED DATA — 10 Sample MCQ Questions
  // ============================================================
  // These questions cover basic Computer Engineering topics
  // suitable for a diploma-level exam.

  // Check if questions already exist to avoid duplicate seeding
  const result = db.exec('SELECT COUNT(*) AS count FROM questions');
  const questionCount = result[0].values[0][0];

  if (questionCount === 0) {
    console.log('Seeding database with 10 sample questions...');

    // Array of 10 sample questions
    // Format: [question_text, option_a, option_b, option_c, option_d, correct_answer]
    const seedQuestions = [
      [
        'What does CPU stand for?',
        'Central Processing Unit',
        'Central Program Utility',
        'Computer Personal Unit',
        'Central Processor Unifier',
        'A'
      ],
      [
        'Which data structure follows the FIFO (First In, First Out) principle?',
        'Stack',
        'Queue',
        'Tree',
        'Graph',
        'B'
      ],
      [
        'What is the binary representation of the decimal number 10?',
        '1000',
        '1100',
        '1010',
        '1001',
        'C'
      ],
      [
        'Which language is primarily used to define the structure of a web page?',
        'Python',
        'JavaScript',
        'CSS',
        'HTML',
        'D'
      ],
      [
        'What does RAM stand for?',
        'Random Access Memory',
        'Read Access Memory',
        'Run Application Memory',
        'Random Application Module',
        'A'
      ],
      [
        'Which protocol is used for secure communication over the internet?',
        'HTTP',
        'HTTPS',
        'FTP',
        'SMTP',
        'B'
      ],
      [
        'What is the output of the expression 5 + 3 * 2 in most programming languages?',
        '16',
        '10',
        '11',
        '13',
        'C'
      ],
      [
        'Which of the following is NOT an operating system?',
        'Windows',
        'Linux',
        'Oracle',
        'macOS',
        'C'
      ],
      [
        'What does SQL stand for?',
        'Structured Query Language',
        'Simple Query Language',
        'Standard Question Language',
        'Sequential Query Logic',
        'A'
      ],
      [
        'How many bits are in one byte?',
        '4',
        '8',
        '16',
        '32',
        'B'
      ]
    ];

    // Insert each question using a prepared statement
    const stmt = db.prepare(`
      INSERT INTO questions (question_text, option_a, option_b, option_c, option_d, correct_answer)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    for (const q of seedQuestions) {
      stmt.run(q);
    }
    stmt.free(); // Free the prepared statement

    console.log('✓ Successfully seeded 10 sample questions');
  }

  // Save the database to disk
  saveDatabase();

  return db;
}

/**
 * Saves the current in-memory database to disk.
 * Called after every write operation to persist changes.
 */
function saveDatabase() {
  try {
    const data = db.export();
    const buffer = Buffer.from(data);
    fs.writeFileSync(DB_PATH, buffer);
  } catch (error) {
    console.error('Error saving database to disk:', error.message);
  }
}

/**
 * Returns the database instance.
 * Must call initializeDatabase() first.
 */
function getDb() {
  return db;
}

// ── Export functions for use in server.js ─────────────────────
module.exports = { initializeDatabase, getDb, saveDatabase };
