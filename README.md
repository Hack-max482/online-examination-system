# Online Examination System

Online Examination System with webcam proctoring (MediaPipe Face Detection), server-side grading, PDF result certificates, and a password-protected faculty admin dashboard. Built with Node.js, Express, SQLite (`sql.js`), HTML, Tailwind CSS, and jsPDF.

## Project Structure

- `server.js` — Express backend and REST API (`/api/login`, `/api/questions`, `/api/submit`, `/api/admin/login`, `/api/results`)
- `db.js` — Pure-JS SQLite (`sql.js`) schema initialization and sample MCQ seeding
- `public/index.html` — Student portal (login, pre-exam rules, exam engine, results)
- `public/exam.js` — Exam logic, timer, webcam proctoring, violation tracking, and jsPDF export
- `public/style.css` — Custom styles and mobile-friendly proctoring layout
- `public/admin.html` — Faculty admin dashboard (authenticated results view)
- `public/report.html` — Print-ready 16-chapter project report (Ctrl+P → Save as PDF)

## Run Locally

1. Install dependencies:
   ```bash
   npm install
   ```
2. Set the faculty admin passcode environment variable and start the server:
   - **PowerShell (Windows):**
     ```powershell
     $env:ADMIN_PASSWORD="your-strong-passcode"
     npm start
     ```
   - **macOS / Linux:**
     ```bash
     ADMIN_PASSWORD="your-strong-passcode" npm start
     ```
3. Open in your browser:
   - Student Exam: `http://localhost:3000`
   - Faculty Admin Panel: `http://localhost:3000/admin.html`
   - Project Report: `http://localhost:3000/report.html`

> The SQLite database file (`exam_system.db`) is created automatically on first run and excluded from Git via `.gitignore`.

## Hosting Notes

- **GitHub Pages** only serves static files (HTML/CSS/JS), so it hosts the project report (`report.html`) directly without a server.
- To run the full interactive exam (login, server-side grading, SQLite database, and admin dashboard) 24/7 without keeping your computer on, deploy this repository to a Node.js host such as Render, Railway, or Fly.io with:
  - Build command: `npm install`
  - Start command: `npm start`
  - Environment variable: `ADMIN_PASSWORD=<your-strong-passcode>`
