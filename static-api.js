// Client-side static API adapter for GitHub Pages deployment.
// Allows the full exam flow (login, questions, grading, violations, PDF, and local results)
// to run in any browser without requiring a separate Node.js server.
(function () {
  const STUDENTS_KEY = 'oes_static_students_v1';
  const RESULTS_KEY = 'oes_static_results_v1';
  const TOKEN_KEY = 'oes_static_admin_token_v1';
  const ADMIN_PASSCODE_SHA256 = '240be518fabd2724ddb6f04eeb1da5967448d7e831c08c8fa822809f74c720a9';

  async function sha256Hex(text) {
    const buf = new TextEncoder().encode(text);
    const hash = await crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(hash))
      .map(b => b.toString(16).padStart(2, '0'))
      .join('');
  }

  const QUESTIONS = [
    {
      id: 1,
      question_text: 'What does CPU stand for?',
      option_a: 'Central Processing Unit',
      option_b: 'Central Program Utility',
      option_c: 'Computer Personal Unit',
      option_d: 'Central Processor Unifier',
      correct_answer: 'A'
    },
    {
      id: 2,
      question_text: 'Which data structure follows the FIFO (First In, First Out) principle?',
      option_a: 'Stack',
      option_b: 'Queue',
      option_c: 'Tree',
      option_d: 'Graph',
      correct_answer: 'B'
    },
    {
      id: 3,
      question_text: 'What is the binary representation of the decimal number 10?',
      option_a: '1000',
      option_b: '1100',
      option_c: '1010',
      option_d: '1001',
      correct_answer: 'C'
    },
    {
      id: 4,
      question_text: 'Which language is primarily used to define the structure of a web page?',
      option_a: 'Python',
      option_b: 'JavaScript',
      option_c: 'CSS',
      option_d: 'HTML',
      correct_answer: 'D'
    },
    {
      id: 5,
      question_text: 'What does RAM stand for?',
      option_a: 'Random Access Memory',
      option_b: 'Read Access Memory',
      option_c: 'Run Application Memory',
      option_d: 'Random Application Module',
      correct_answer: 'A'
    },
    {
      id: 6,
      question_text: 'Which protocol is used for secure communication over the internet?',
      option_a: 'HTTP',
      option_b: 'HTTPS',
      option_c: 'FTP',
      option_d: 'SMTP',
      correct_answer: 'B'
    },
    {
      id: 7,
      question_text: 'What is the output of the expression 5 + 3 * 2 in most programming languages?',
      option_a: '16',
      option_b: '10',
      option_c: '11',
      option_d: '13',
      correct_answer: 'C'
    },
    {
      id: 8,
      question_text: 'Which of the following is NOT an operating system?',
      option_a: 'Windows',
      option_b: 'Linux',
      option_c: 'Oracle',
      option_d: 'macOS',
      correct_answer: 'C'
    },
    {
      id: 9,
      question_text: 'What does SQL stand for?',
      option_a: 'Structured Query Language',
      option_b: 'Simple Query Language',
      option_c: 'Standard Question Language',
      option_d: 'Sequential Query Logic',
      correct_answer: 'A'
    },
    {
      id: 10,
      question_text: 'How many bits are in one byte?',
      option_a: '4',
      option_b: '8',
      option_c: '16',
      option_d: '32',
      correct_answer: 'B'
    }
  ];

  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function saveJson(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Ignore storage quota errors in private browsing modes
    }
  }

  function jsonResponse(body, status = 200) {
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json; charset=utf-8' }
    });
  }

  function parseBody(options) {
    if (!options || !options.body) return {};
    try {
      return JSON.parse(options.body);
    } catch {
      return {};
    }
  }

  function getHeader(headers, name) {
    if (!headers) return '';
    const target = name.toLowerCase();
    if (typeof headers.get === 'function') {
      return headers.get(name) || headers.get(target) || '';
    }
    for (const key of Object.keys(headers)) {
      if (key.toLowerCase() === target) return headers[key];
    }
    return '';
  }

  const nativeFetch = window.fetch.bind(window);

  window.fetch = async function (input, options = {}) {
    let url;
    try {
      url = new URL(typeof input === 'string' ? input : input.url, window.location.origin);
    } catch {
      return nativeFetch(input, options);
    }

    const pathname = url.pathname;
    if (!pathname.startsWith('/api/')) {
      return nativeFetch(input, options);
    }

    const method = (options.method || (typeof input !== 'string' && input.method) || 'GET').toUpperCase();

    if (pathname === '/api/login' && method === 'POST') {
      const { name, rollNumber } = parseBody(options);
      if (!name || !rollNumber) {
        return jsonResponse({ success: false, error: 'Name and Roll Number are required' }, 400);
      }

      const students = loadJson(STUDENTS_KEY, []);
      let student = students.find(s => s.roll_number === rollNumber);
      if (!student) {
        const nextId = students.reduce((max, s) => Math.max(max, s.id || 0), 0) + 1;
        student = {
          id: nextId,
          name,
          roll_number: rollNumber,
          created_at: new Date().toISOString()
        };
        students.push(student);
        saveJson(STUDENTS_KEY, students);
      }

      return jsonResponse({
        success: true,
        studentId: student.id,
        name: student.name,
        rollNumber: student.roll_number
      });
    }

    if (pathname === '/api/questions' && method === 'GET') {
      const publicQuestions = QUESTIONS.map(({ correct_answer, ...rest }) => rest);
      return jsonResponse({ success: true, questions: publicQuestions });
    }

    if (pathname === '/api/submit' && method === 'POST') {
      const { studentId, answers, violationCount, terminated } = parseBody(options);
      if (!studentId || !answers) {
        return jsonResponse({ success: false, error: 'Student ID and answers are required' }, 400);
      }

      let score = 0;
      for (const q of QUESTIONS) {
        if (answers[String(q.id)] === q.correct_answer) {
          score++;
        }
      }

      const totalQuestions = QUESTIONS.length;
      const violations = violationCount || 0;
      const wasTerminated = terminated ? 1 : 0;
      const percentage = Math.round((score / totalQuestions) * 100);
      const passed = percentage >= 40;

      const results = loadJson(RESULTS_KEY, []);
      const nextId = results.reduce((max, r) => Math.max(max, r.id || 0), 0) + 1;
      results.push({
        id: nextId,
        student_id: studentId,
        score,
        total_questions: totalQuestions,
        violation_count: violations,
        terminated: wasTerminated,
        submitted_at: new Date().toISOString().replace('T', ' ').slice(0, 19)
      });
      saveJson(RESULTS_KEY, results);

      return jsonResponse({
        success: true,
        resultId: nextId,
        score,
        total: totalQuestions,
        percentage,
        violations,
        terminated: !!wasTerminated,
        passed
      });
    }

    if (pathname === '/api/admin/login' && method === 'POST') {
      const { password } = parseBody(options);
      if (!password) {
        return jsonResponse({ success: false, error: 'Incorrect faculty passcode. Please try again.' }, 401);
      }
      const enteredHash = await sha256Hex(password);
      if (enteredHash !== ADMIN_PASSCODE_SHA256) {
        return jsonResponse({ success: false, error: 'Incorrect faculty passcode. Please try again.' }, 401);
      }
      const token = 'local-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
      sessionStorage.setItem(TOKEN_KEY, token);
      return jsonResponse({ success: true, token });
    }

    if (pathname === '/api/results' && method === 'GET') {
      const authHeader = getHeader(options.headers, 'authorization') || getHeader(options.headers, 'x-admin-token');
      const token = authHeader.replace(/^Bearer\s+/i, '');
      const expected = sessionStorage.getItem(TOKEN_KEY);
      if (!expected || token !== expected) {
        return jsonResponse({ success: false, error: 'Unauthorized: Faculty authentication required' }, 401);
      }

      const students = loadJson(STUDENTS_KEY, []);
      const studentMap = new Map(students.map(s => [s.id, s]));
      const results = loadJson(RESULTS_KEY, [])
        .map(r => {
          const s = studentMap.get(r.student_id) || { name: 'Student', roll_number: String(r.student_id) };
          return {
            id: r.id,
            name: s.name,
            roll_number: s.roll_number,
            score: r.score,
            total_questions: r.total_questions,
            violation_count: r.violation_count,
            terminated: r.terminated,
            submitted_at: r.submitted_at
          };
        })
        .sort((a, b) => (b.submitted_at || '').localeCompare(a.submitted_at || ''));

      return jsonResponse({ success: true, results });
    }

    return jsonResponse({ success: false, error: 'Unsupported endpoint in static mode' }, 404);
  };
})();
