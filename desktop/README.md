# Planning Poker Jira Helper (desktop app)

The local Jira helper as an app, for people who host rooms and don't want to install Node or edit a `.env`.
It asks for the Jira address, creates a personal access token after you sign in to Jira (one click,
Jira Server / Data Center 8.14+; or paste one made by hand), and then serves `http://127.0.0.1:8787` for the Planning Poker site.

```bash
cd desktop
npm install
npm start        # run it
npm run dist     # Windows: dist/PlanningPokerJiraHelper-<version>.exe (portable, no installation)
```

- To pre-fill the Jira address for your team, create `desktop/defaults.json` before building:
  `{ "jiraUrl": "https://jira.example.com/jira" }` (not committed).
- The token is stored encrypted with the operating system's key store (Electron `safeStorage`).
- The executable is not code-signed, so Windows SmartScreen warns on first start (More info → Run anyway).
