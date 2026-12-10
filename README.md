# Avaya Support Assistant (prototype)

An AI-powered customer service system for a contact centre vendor. Customers ask questions in a chat, by typing or by speaking, and get answers from a knowledge base. When the assistant cannot help, it prepares a support case that the customer reviews and submits. Support agents then work the case in their own dashboard and talk to the customer directly.

> **Status: prototype.** The knowledge base contains sample content and is not official Avaya information. Use fictional data only.

## Features

### For customers
- Sign up and log in.
- Chat with an AI assistant that answers from a searchable knowledge base. Replies appear word by word as they are written.
- Each answer lists the knowledge base articles it is based on ("Sources"); click one to read the full article.
- Smarter article search: finds the right article when the customer uses other words ("sign in" or "log in", "sound" or "audio", "license" or "licence") or makes a small typing mistake, and ranks the closest match first.
- Remembers long chats: once a chat gets long, its older messages are summarised automatically, so the assistant still knows what the customer said earlier.
- Replies in English, Malay, Mandarin and Cantonese.
- Voice input and read-aloud replies (Chrome).
- When the assistant has no answer, it drafts a support case. The customer checks the details and submits it; the AI never opens a case by itself.
- "My cases" page with each case's status and a live conversation with the support agent.
- Thumbs up or down on each answer, and a 1-5 star rating once a case is resolved.
- A badge on "My cases" when an agent replies, and a warning before submitting a case that looks like one already open.
- Rename chats, and a phone-friendly layout (the chat list opens as a drawer).
- Attach files to case messages (screenshots, PDFs, logs, Word and Excel files, up to 5 MB each and 5 at a time): pick, paste or drop them. Files attached to an email reply are added too.
- "Forgot password?": a one-time link by email, valid for 30 minutes.
- See when a support agent is typing a reply.
- Light and dark theme.

### For support agents
- Dashboard listing all cases, filterable by status and severity, with urgent cases first.
- Case detail with the customer's chat transcript.
- AI summary at the top of each case (problem, impact, what has been tried, next step).
- AI-suggested reply to the customer, grounded in the knowledge base. The agent edits it and presses Send; nothing is sent automatically.
- Change a case's status and assign it to an agent.
- Reply targets (SLA): each waiting case shows a countdown to its first-reply target (urgent 1 hour, high 4 hours, medium 8 hours, low 1 day). It turns amber when time is nearly up and red once overdue. On screen only: nobody is emailed. Targets are set in `server/sla.ts`.
- Bulk actions: "Select" on the dashboard lets an agent pick several cases (or all shown) and change their status, assign them or add a tag in one go. Each case is changed exactly as on its own screen (history, emails); cases that cannot be changed, such as merged ones, are skipped and listed.
- "Someone else is viewing": a case shows which other agents have it open right now, so two agents don't answer the same customer.
- Tags: agents add short labels to cases ("vip", "outage", "follow-up"), see them on the case list and filter by tag (also in the Excel export). Customers never see tags.
- Internal notes that customers can never see; a note another agent adds shows up at once.
- History tab on each case: who opened it, status, category and assignment changes, replies, notes, files and the rating, with times.
- Automatic translation: a customer message in another language (Malay, Chinese...) shows an English machine translation, and the agent can translate their reply into the customer's language before sending. Customers only see the reply in their language.
- Saved replies shared by all agents, search across cases (messages, notes, emails, #id) and a date filter.
- Merge duplicate cases: when a customer opened two cases about the same problem, "Merge into another case" moves the messages, files and notes into the main case and closes the duplicate (it cannot be undone). Likely duplicates are pointed out on the case. The customer is emailed, and email replies to the old case go to the main one.
- Export to Excel: "Export" downloads the cases in the list (with the current search and filters) as an .xlsx file: one row per case (times to first reply and to resolve, rating, messages, files, language) and a Summary sheet with totals per agent, category and status.
- Reply to customers inside the case.
- Knowledge base editor: add, edit, and switch articles on or off.
- Turn a solved case into an article: on a resolved or closed case, "Draft article" has the AI write a knowledge base article from it (without the customer's details). The agent edits it and saves it; it warns when an existing article may already cover the problem.
- Cases have a category (login, audio, routing, reports, upgrades, licences, other). Each agent picks the categories they handle under "My skills", and a new case is assigned to the matching agent with the fewest open cases.
- Email notifications: an agent is emailed when a case is assigned to them and when their customer replies (at most once per case every 10 minutes); all agents are emailed about an urgent case nobody has the skill for. Set `SMTP_HOST` in `server/.env` (`ethereal` for a free test inbox; see `.env.example`).
- Knowledge gaps: customer questions that found no article, with a one-click "Write article".
- Insights (supervisor dashboard): cases by status, severity and day, average time to first reply, helpful-answer rate and average case rating, for the last 7, 30 or 90 days.
- Agents start on the dashboard. "Try the assistant" opens the chat in preview mode to check answers; agents cannot open cases (enforced on the server).

### Security and quality
- Passwords hashed with bcrypt; login tokens (JWT) that expire; automatic logout on an invalid token.
- Roles (customer or agent) enforced on the server, not just on screen.
- Every request validated with Zod; rate limits on login, sign-up, chat and messages; security headers with helmet; configurable CORS; the server refuses to start with a weak login secret.
- Customers never receive agent email addresses.
- Attached files: only allowed types, checked by their content (not just their name), always downloaded rather than opened as a web page, and visible only to agents and the case's customer.
- Password reset links are stored only as a hash, work once and expire; the "forgot password" answer is the same whether or not the email has an account.
- 263 automated tests (Vitest) and a GitHub Actions workflow that runs lint, type checks, tests and a production build on every push.

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    C["React + Vite client<br/>TypeScript, Tailwind"]
  end
  subgraph Backend
    A["Express API<br/>TypeScript"]
  end
  C -->|"REST / JSON + JWT"| A
  A --> D[("SQL Server<br/>database GroqApp")]
  A --> G["Groq API<br/>openai/gpt-oss-120b"]
```

The Groq API key and the database password stay on the server. The browser only ever talks to the Express API.

## Tech stack

| Area | Technology |
|---|---|
| Client | React 19, Vite, TypeScript, Tailwind CSS, react-markdown |
| Voice | Browser Web Speech API (input and read-aloud) |
| Server | Node.js, Express 5, TypeScript |
| Validation and security | Zod, bcryptjs, jsonwebtoken, helmet, express-rate-limit |
| Email | Nodemailer (any SMTP server; Ethereal for testing) |
| Database | Microsoft SQL Server (Express edition for local development) |
| AI | Groq API (`openai/gpt-oss-120b`) with tool calling (`search_knowledge`, `open_case_form`) |
| Quality | Vitest, ESLint, GitHub Actions |

## Getting started (Windows, local)

**You will need:** Node.js 24, Git, SQL Server (Express or Developer edition) with SQL Server Management Studio, and a Groq API key from [console.groq.com](https://console.groq.com).

### 1. Get the code

```powershell
git clone https://github.com/HanMin021/groq-chat-app.git
cd groq-chat-app
```

### 2. Set up the database

In SQL Server Configuration Manager, enable TCP/IP on port 1433, and in SSMS turn on "SQL Server and Windows Authentication mode", then restart the SQL Server service. Then, in SSMS, run:

```sql
CREATE DATABASE GroqApp;
GO
CREATE LOGIN groq_app WITH PASSWORD = 'choose-a-strong-password';
GO
USE GroqApp;
GO
CREATE USER groq_app FOR LOGIN groq_app;
ALTER ROLE db_datareader ADD MEMBER groq_app;
ALTER ROLE db_datawriter ADD MEMBER groq_app;
```

Next, open `database/schema.sql`, select the `GroqApp` database in the toolbar, and run it. It creates all tables and 10 sample knowledge base articles. If you set up the database earlier, run `schema.sql` again after pulling new changes: it only adds what is missing and keeps your data.

### 3. Start the API

```powershell
cd server
Copy-Item .env.example .env
```

Open `server/.env` and fill in your Groq key, your database password and a long random `JWT_SECRET` (the file explains how to generate one). Then:

```powershell
npm install
npx tsx watch index.ts
```

The API listens on http://localhost:3000.

### 4. Start the website

In a second terminal:

```powershell
cd client
Copy-Item .env.example .env
npm install
npm run dev
```

Open http://localhost:5173, create an account, and start chatting.

### 5. Create an agent account

Sign up normally in the website, then promote that account in SSMS:

```sql
USE GroqApp;
UPDATE users SET role = 'agent' WHERE email = 'you@example.com';
```

Log in again to see the agent dashboard.

## Tests

### Shortcut: start everything with one command

After the setup above, you can start the API and the website together:

```powershell
powershell -ExecutionPolicy Bypass -File .\start-dev.ps1
```

This opens two windows: the API on port 3000 and the website on port 5173. Close the two windows to stop them.

```powershell
cd server
npm test
```

```powershell
cd client
npm run lint
npm run build
```

The same checks run automatically on GitHub for every push.

## Project structure

```
client/      React website
server/      Express API: routes in index.ts; data access in cases.ts,
             chats.ts, caseMessages.ts and kb.ts; input rules in validation.ts
database/    schema.sql (tables and sample data)
.github/     CI workflow
```

## Known limitations

- Prototype: not deployed, and not intended for real customer data yet.
- The knowledge base and severity levels are sample content, not official Avaya information.
- Knowledge search is keyword-based (with word endings, common synonyms, one-letter typos and ranking by how rare a word is), not meaning-based.
- Voice features work in Chrome. Chrome's speech recognition sends audio to Google, so use fictional data only.
- In long chats, older messages are sent to the AI as a short summary, not word for word, so a small detail from early on may be lost.
- "Someone else is viewing" is kept in the server's memory, so it works with one API server, not several behind a load balancer.
- Reply targets count calendar hours (nights and weekends included) and only cover the first reply.

## Roadmap

- Deployment (a hosted SQL Server database, the API and the website).
- Replace the sample content with real support content.
- Voice testing in all four languages.