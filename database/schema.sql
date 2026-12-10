/* =====================================================================
   Avaya Support Assistant: database schema
   Run this on an EMPTY database. Choose the target database first
   (do not add USE or CREATE DATABASE here; Azure SQL does not allow USE).
   Safe to run again: tables are only created if they do not exist yet.
   ===================================================================== */

/* ---------- users ---------- */
IF OBJECT_ID(N'dbo.users', N'U') IS NULL
CREATE TABLE dbo.users (
  id            INT IDENTITY(1,1) PRIMARY KEY,
  email         NVARCHAR(255) NOT NULL UNIQUE,
  password_hash NVARCHAR(255) NOT NULL,
  role          NVARCHAR(20)  NOT NULL
                CONSTRAINT DF_users_role DEFAULT 'customer'
                CONSTRAINT CK_users_role CHECK (role IN ('customer', 'agent')),
  created_at    DATETIME2     NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

/* ---------- conversations (a deleted chat is hidden, not removed) ---------- */
IF OBJECT_ID(N'dbo.conversations', N'U') IS NULL
CREATE TABLE dbo.conversations (
  id         INT IDENTITY(1,1) PRIMARY KEY,
  user_id    INT NOT NULL REFERENCES dbo.users(id) ON DELETE CASCADE,
  title      NVARCHAR(200) NOT NULL DEFAULT 'New chat',
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  deleted_at DATETIME2 NULL
);
GO

/* ---------- messages (the chat with the AI) ---------- */
IF OBJECT_ID(N'dbo.messages', N'U') IS NULL
CREATE TABLE dbo.messages (
  id              INT IDENTITY(1,1) PRIMARY KEY,
  conversation_id INT NOT NULL REFERENCES dbo.conversations(id) ON DELETE CASCADE,
  role            NVARCHAR(20) NOT NULL CHECK (role IN ('user', 'assistant')),
  content         NVARCHAR(MAX) NOT NULL,
  created_at      DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

/* ---------- cases ---------- */
IF OBJECT_ID(N'dbo.cases', N'U') IS NULL
CREATE TABLE dbo.cases (
  id              INT IDENTITY(1,1) PRIMARY KEY,
  user_id         INT NOT NULL REFERENCES dbo.users(id),
  conversation_id INT NULL REFERENCES dbo.conversations(id),
  title           NVARCHAR(200) NOT NULL,
  description     NVARCHAR(MAX) NOT NULL,
  severity        NVARCHAR(20) NOT NULL DEFAULT 'medium'
                  CHECK (severity IN ('low', 'medium', 'high', 'urgent')),
  status          NVARCHAR(20) NOT NULL DEFAULT 'open'
                  CHECK (status IN ('open', 'in_progress', 'resolved', 'closed')),
  assigned_to     INT NULL REFERENCES dbo.users(id),
  created_at      DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  updated_at      DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

/* ---------- internal notes (agents only, never shown to customers) ---------- */
IF OBJECT_ID(N'dbo.case_notes', N'U') IS NULL
CREATE TABLE dbo.case_notes (
  id         INT IDENTITY(1,1) PRIMARY KEY,
  case_id    INT NOT NULL REFERENCES dbo.cases(id),
  author_id  INT NOT NULL REFERENCES dbo.users(id),
  note       NVARCHAR(MAX) NOT NULL,
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

/* ---------- conversation between the customer and an agent on a case ---------- */
IF OBJECT_ID(N'dbo.case_messages', N'U') IS NULL
CREATE TABLE dbo.case_messages (
  id          INT IDENTITY(1,1) PRIMARY KEY,
  case_id     INT NOT NULL REFERENCES dbo.cases(id) ON DELETE CASCADE,
  sender_id   INT NOT NULL REFERENCES dbo.users(id),
  sender_role NVARCHAR(20) NOT NULL CHECK (sender_role IN ('customer', 'agent')),
  body        NVARCHAR(MAX) NOT NULL,
  created_at  DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

/* ---------- knowledge base ---------- */
IF OBJECT_ID(N'dbo.kb_articles', N'U') IS NULL
CREATE TABLE dbo.kb_articles (
  id         INT IDENTITY(1,1) PRIMARY KEY,
  title      NVARCHAR(200) NOT NULL,
  content    NVARCHAR(MAX) NOT NULL,
  keywords   NVARCHAR(500) NOT NULL DEFAULT '',
  is_sample  BIT NOT NULL DEFAULT 1,
  is_active  BIT NOT NULL DEFAULT 1,
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  updated_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

/* ---------- customer rating when a case is resolved (added later) ---------- */
IF COL_LENGTH(N'dbo.cases', N'rating') IS NULL
  ALTER TABLE dbo.cases ADD
    rating         TINYINT NULL CONSTRAINT CK_cases_rating CHECK (rating BETWEEN 1 AND 5),
    rating_comment NVARCHAR(1000) NULL,
    rated_at       DATETIME2 NULL;
GO

/* ---------- case category, for auto-assignment (added later) ---------- */
IF COL_LENGTH(N'dbo.cases', N'category') IS NULL
  ALTER TABLE dbo.cases ADD
    category NVARCHAR(40) NOT NULL
      CONSTRAINT DF_cases_category DEFAULT 'other'
      CONSTRAINT CK_cases_category CHECK (category IN
        ('login', 'audio', 'routing', 'reports', 'upgrades', 'licences', 'other'));
GO

/* ---------- when the customer last read the agent's replies (added later) ---------- */
IF COL_LENGTH(N'dbo.cases', N'customer_read_at') IS NULL
  ALTER TABLE dbo.cases ADD customer_read_at DATETIME2 NULL;
GO

/* ---------- when an agent last read the customer's messages (added later) ---------- */
IF COL_LENGTH(N'dbo.cases', N'agent_read_at') IS NULL
BEGIN
  ALTER TABLE dbo.cases ADD agent_read_at DATETIME2 NULL;
  -- Existing cases count as read, so old messages are not shown as new.
  EXEC(N'UPDATE dbo.cases SET agent_read_at = SYSUTCDATETIME()');
END
GO

/* ---------- the case categories each agent handles ---------- */
IF OBJECT_ID(N'dbo.agent_skills', N'U') IS NULL
CREATE TABLE dbo.agent_skills (
  user_id  INT NOT NULL REFERENCES dbo.users(id) ON DELETE CASCADE,
  category NVARCHAR(40) NOT NULL
           CHECK (category IN ('login', 'audio', 'routing', 'reports', 'upgrades', 'licences', 'other')),
  PRIMARY KEY (user_id, category)
);
GO

/* ---------- which emails each agent wants (no row = all of them) ---------- */
IF OBJECT_ID(N'dbo.agent_email_settings', N'U') IS NULL
CREATE TABLE dbo.agent_email_settings (
  user_id           INT NOT NULL PRIMARY KEY REFERENCES dbo.users(id) ON DELETE CASCADE,
  case_assigned     BIT NOT NULL DEFAULT 1,
  customer_reply    BIT NOT NULL DEFAULT 1,
  urgent_unassigned BIT NOT NULL DEFAULT 1
);
GO

/* ---------- emails that failed to send, waiting to be tried again ---------- */
IF OBJECT_ID(N'dbo.email_outbox', N'U') IS NULL
CREATE TABLE dbo.email_outbox (
  id              INT IDENTITY(1,1) PRIMARY KEY,
  to_address      NVARCHAR(255) NOT NULL,
  subject         NVARCHAR(400) NOT NULL,
  text_body       NVARCHAR(MAX) NOT NULL,
  html_body       NVARCHAR(MAX) NOT NULL,
  reply_to        NVARCHAR(255) NULL,
  attempts        INT NOT NULL DEFAULT 1,
  -- waiting = will be tried again at next_attempt_at; sent; failed = gave up
  status          NVARCHAR(20) NOT NULL DEFAULT 'waiting'
                  CHECK (status IN ('waiting', 'sent', 'failed')),
  next_attempt_at DATETIME2 NOT NULL,
  last_error      NVARCHAR(1000) NULL,
  created_at      DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  sent_at         DATETIME2 NULL
);
GO

/* ---------- customer emails already added to a case (so none is added twice) ---------- */
IF OBJECT_ID(N'dbo.inbound_emails', N'U') IS NULL
CREATE TABLE dbo.inbound_emails (
  message_id  NVARCHAR(400) NOT NULL PRIMARY KEY,
  case_id     INT NULL,
  -- added = became a case message; anything else is why it was skipped
  result      NVARCHAR(40) NOT NULL,
  received_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

/* ---------- thumbs up / down on an assistant answer (one per answer) ---------- */
IF OBJECT_ID(N'dbo.message_feedback', N'U') IS NULL
CREATE TABLE dbo.message_feedback (
  message_id INT NOT NULL PRIMARY KEY REFERENCES dbo.messages(id) ON DELETE CASCADE,
  rating     SMALLINT NOT NULL CHECK (rating IN (-1, 1)),
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

/* ---------- knowledge gaps: customer questions that found no article ---------- */
IF OBJECT_ID(N'dbo.knowledge_gaps', N'U') IS NULL
CREATE TABLE dbo.knowledge_gaps (
  id              INT IDENTITY(1,1) PRIMARY KEY,
  conversation_id INT NULL REFERENCES dbo.conversations(id),
  question        NVARCHAR(1000) NOT NULL,
  search_query    NVARCHAR(500) NOT NULL DEFAULT '',
  created_at      DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  resolved_at     DATETIME2 NULL
);
GO

/* ---------- saved replies: ready-made answers any agent can insert ---------- */
IF OBJECT_ID(N'dbo.saved_replies', N'U') IS NULL
CREATE TABLE dbo.saved_replies (
  id         INT IDENTITY(1,1) PRIMARY KEY,
  title      NVARCHAR(100) NOT NULL,
  body       NVARCHAR(2000) NOT NULL,
  created_by INT NOT NULL REFERENCES dbo.users(id),
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

/* ---------- files attached to case messages (added later) ----------
   message_id is empty while the file is uploaded but not yet sent. */
IF OBJECT_ID(N'dbo.case_attachments', N'U') IS NULL
CREATE TABLE dbo.case_attachments (
  id           INT IDENTITY(1,1) PRIMARY KEY,
  case_id      INT NOT NULL REFERENCES dbo.cases(id),
  message_id   INT NULL REFERENCES dbo.case_messages(id),
  uploaded_by  INT NOT NULL REFERENCES dbo.users(id),
  file_name    NVARCHAR(200) NOT NULL,
  content_type NVARCHAR(100) NOT NULL,
  size_bytes   INT NOT NULL,
  data         VARBINARY(MAX) NOT NULL,
  created_at   DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

/* ---------- case history: status, assignment, category and rating changes ---------- */
IF OBJECT_ID(N'dbo.case_events', N'U') IS NULL
CREATE TABLE dbo.case_events (
  id         INT IDENTITY(1,1) PRIMARY KEY,
  case_id    INT NOT NULL REFERENCES dbo.cases(id),
  actor_id   INT NULL REFERENCES dbo.users(id),   -- NULL = done automatically
  kind       NVARCHAR(30) NOT NULL,
  detail     NVARCHAR(400) NULL,
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

/* ---------- password reset links (only a hash of the secret is kept) ---------- */
IF OBJECT_ID(N'dbo.password_resets', N'U') IS NULL
CREATE TABLE dbo.password_resets (
  id         INT IDENTITY(1,1) PRIMARY KEY,
  user_id    INT NOT NULL REFERENCES dbo.users(id),
  token_hash CHAR(64) NOT NULL UNIQUE,
  expires_at DATETIME2 NOT NULL,
  used_at    DATETIME2 NULL,
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

/* ---------- message language and English translation (added later) ----------
   language: the language the message is written in (e.g. 'Malay'); NULL = not checked yet.
   english_body: the English version when the message is not in English. */
IF COL_LENGTH('dbo.case_messages', 'language') IS NULL
  ALTER TABLE dbo.case_messages ADD language NVARCHAR(40) NULL;
IF COL_LENGTH('dbo.case_messages', 'english_body') IS NULL
  ALTER TABLE dbo.case_messages ADD english_body NVARCHAR(MAX) NULL;
GO

/* ---------- merged duplicate cases (added later) ----------
   merged_into: the case this duplicate was merged into (its messages, files
   and notes were moved there). NULL = not merged. */
IF COL_LENGTH('dbo.cases', 'merged_into') IS NULL
  ALTER TABLE dbo.cases ADD merged_into INT NULL
    CONSTRAINT FK_cases_merged_into REFERENCES dbo.cases(id);
GO

/* ---------- answer sources (added later) ----------
   sources: the knowledge base articles an AI answer was based on, as JSON
   ([{"id": 4, "title": "..."}]). NULL = none. */
IF COL_LENGTH('dbo.messages', 'sources') IS NULL
  ALTER TABLE dbo.messages ADD sources NVARCHAR(MAX) NULL;
GO

/* ---------- memory for long chats (added later) ----------
   summary: an AI-written summary of the older messages of a long chat.
   summary_upto_id: the last message included in the summary. */
IF COL_LENGTH('dbo.conversations', 'summary') IS NULL
  ALTER TABLE dbo.conversations ADD summary NVARCHAR(MAX) NULL;
IF COL_LENGTH('dbo.conversations', 'summary_upto_id') IS NULL
  ALTER TABLE dbo.conversations ADD summary_upto_id INT NULL;
GO

/* ---------- case tags (added later) ----------
   Short labels agents put on cases ("vip", "outage") to group and filter
   them. Agents only. Tags are saved in lower case, up to 24 characters. */
IF OBJECT_ID(N'dbo.case_tags', N'U') IS NULL
CREATE TABLE dbo.case_tags (
  case_id    INT NOT NULL REFERENCES dbo.cases(id),
  tag        NVARCHAR(24) NOT NULL,
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_case_tags PRIMARY KEY (case_id, tag)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_case_tags_tag' AND object_id = OBJECT_ID(N'dbo.case_tags'))
  CREATE INDEX IX_case_tags_tag ON dbo.case_tags (tag, case_id);
GO

/* ---------- indexes (speed only, they do not change behaviour) ---------- */
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_knowledge_gaps_open' AND object_id = OBJECT_ID(N'dbo.knowledge_gaps'))
  CREATE INDEX IX_knowledge_gaps_open ON dbo.knowledge_gaps (resolved_at, id);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_cases_created' AND object_id = OBJECT_ID(N'dbo.cases'))
  CREATE INDEX IX_cases_created ON dbo.cases (created_at);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_conversations_user' AND object_id = OBJECT_ID(N'dbo.conversations'))
  CREATE INDEX IX_conversations_user ON dbo.conversations (user_id, id);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_messages_conversation' AND object_id = OBJECT_ID(N'dbo.messages'))
  CREATE INDEX IX_messages_conversation ON dbo.messages (conversation_id, id);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_cases_user' AND object_id = OBJECT_ID(N'dbo.cases'))
  CREATE INDEX IX_cases_user ON dbo.cases (user_id, id);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_case_notes_case' AND object_id = OBJECT_ID(N'dbo.case_notes'))
  CREATE INDEX IX_case_notes_case ON dbo.case_notes (case_id);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_case_messages_case_id' AND object_id = OBJECT_ID(N'dbo.case_messages'))
  CREATE INDEX IX_case_messages_case_id ON dbo.case_messages (case_id, id);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_case_attachments_case' AND object_id = OBJECT_ID(N'dbo.case_attachments'))
  CREATE INDEX IX_case_attachments_case ON dbo.case_attachments (case_id, message_id);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_case_events_case' AND object_id = OBJECT_ID(N'dbo.case_events'))
  CREATE INDEX IX_case_events_case ON dbo.case_events (case_id, id);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_password_resets_user' AND object_id = OBJECT_ID(N'dbo.password_resets'))
  CREATE INDEX IX_password_resets_user ON dbo.password_resets (user_id);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_cases_merged_into' AND object_id = OBJECT_ID(N'dbo.cases'))
  CREATE INDEX IX_cases_merged_into ON dbo.cases (merged_into);
GO

/* ---------- starter knowledge base articles (SAMPLE content) ----------
   Replace these with official Avaya information before real use.
   They are only inserted when the table is empty. */
IF NOT EXISTS (SELECT 1 FROM dbo.kb_articles)
INSERT INTO dbo.kb_articles (title, content, keywords) VALUES
(N'Support channels and hours',
 N'Critical (Severity 1) issues: support is available 24 hours a day, 7 days a week. Other issues: support is available during business hours on working days. Customers can raise an issue through this assistant, the support portal or their account manager.',
 N'support hours channels contact business hours 24x7 portal account manager'),

(N'Severity levels',
 N'Severity 1 (Critical): the contact centre is down or most customers cannot reach agents. Severity 2 (High): a major feature is unavailable or performance is badly degraded, but a workaround exists. Severity 3 (Medium): a feature is not working as expected and the impact is limited. Severity 4 (Low): general questions, minor issues or feature requests.',
 N'severity priority critical high medium low urgent levels'),

(N'What to prepare before opening a case',
 N'Company name, contact details, the product and version if known, a clear description of the problem, the exact time it started, how many users are affected, any error messages or screenshots, and what has already been tried.',
 N'open case ticket prepare details information required'),

(N'Agents cannot log in',
 N'Ask the customer to check: the username and password are typed correctly, the network or VPN connection is working, and the account has not been locked or disabled. Ask for the exact error message and the time it happened. Password resets and account unlocks are done by the customer''s own system administrator.',
 N'login log in sign in password locked account disabled cannot access agent'),

(N'One-way audio or no audio on calls',
 N'Check that the correct headset or audio device is selected, test with a different headset, check that the connection is on a stable network (wired is better than Wi-Fi), and check whether a firewall or VPN is interfering with voice traffic. Collect the time of an example call and the numbers involved.',
 N'audio one-way no audio cannot hear silence headset microphone voice rtp firewall vpn'),

(N'Poor or choppy call quality',
 N'Common causes are limited bandwidth, an unstable Wi-Fi connection, VPN overhead and network congestion. Ask whether it affects one agent or many, and at what times of day. Network quality settings (QoS) are managed by the customer''s network team.',
 N'choppy poor quality jitter robotic delay lag breaking up bandwidth wifi qos'),

(N'Calls not reaching agents or queues look wrong',
 N'Check that agents are in a Ready state, are assigned to the correct queue or skill, and that the routing settings have not been changed recently. Collect the queue name, the time of the problem and a few example calls. Routing changes are made by the customer''s administrator.',
 N'calls not reaching agents queue routing skill ready state not receiving calls'),

(N'Reports or dashboards missing data',
 N'Check the selected date range and filters, check that the user has permission to see the data, and allow for refresh delays in dashboards. Ask for the report name, the date range and what the customer expected to see.',
 N'report dashboard missing data empty wrong numbers filter date range permission'),

(N'Software upgrades and patches',
 N'Upgrades should be planned in a maintenance window, with a backup taken first. For upgrade plans, versions and compatibility, the customer should contact their account manager or the support team. Do not state specific version numbers.',
 N'upgrade update patch version maintenance window backup compatibility'),

(N'Licences and contracts',
 N'This assistant cannot change licences or discuss contract terms or pricing. Pass these questions to a human agent or the customer''s account manager.',
 N'licence license contract pricing price cost renewal quote');
GO

/* ---------- after creating your first account on the website ----------
   To make a person an agent, run this with their email (it cannot be done
   from the website, on purpose):

   UPDATE dbo.users SET role = 'agent' WHERE email = 'you@example.com';
   ---------------------------------------------------------------------- */