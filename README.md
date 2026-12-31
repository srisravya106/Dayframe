# Dayframe

Dayframe has two modes. Local development uses the Express backend and Gemini for AI recommendations. The GitHub Pages build is browser-only: data stays in memory in the current tab, schedule auto-fill uses local rules, and the AI button shows a coming-soon message.

## Privacy

- GitHub Pages keeps planner data and timer state in memory in the current tab only. Refreshing or closing the tab clears it; it is not saved or synced.
- Local development uses the local backend file for planner data. Do not enter sensitive or confidential information.
- Local AI recommendations send task titles, status, priority, deadlines, and estimates to Google Gemini through the local backend. Descriptions are not sent. Review Google's current data terms before using real task details.
- Exported backups contain your saved data. Keep them private.

## Run locally

Use Node.js 22.20 or newer and npm. From the project root:

```powershell
npm ci
npm start
```

If you want AI recommendations, put `GEMINI_API_KEY=your_key` in `backend\.env` before starting. Keep that file private; it is git-ignored. Open [http://localhost:4200](http://localhost:4200). The local Angular app proxies API requests to the backend on port 3000.

## Publish on GitHub Pages

1. Push this repository to GitHub.
2. In the repository, open **Settings → Pages** and select **GitHub Actions** as the build and deployment source.
3. Push to the `main` or `master` branch, or run the **Deploy GitHub Pages** workflow manually.
4. Open the Pages URL shown in **Settings → Pages**.

The workflow builds only the Angular frontend in production mode, sets its base path for the repository automatically, and deploys the static build. Production mode disables backend calls and the Gemini feature; the Pages site shows the AI placeholder. Planner data and timer state are kept in memory and disappear when the tab is refreshed or closed. The first load of this version also removes previously saved Dayframe data and timer state from browser storage; export a backup before updating if you need that data. Hash-based routes work on project Pages URLs without a server-side fallback. The backend workspace and its environment files are not included in the published site; never add API keys or personal data to the frontend source.

## Verify changes

```powershell
npm run build -w frontend-app
```
