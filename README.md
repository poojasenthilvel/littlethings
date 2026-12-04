# Project Planner Desktop

A personal planner desktop app built with Electron, a renderer UI, an isolated preload bridge, and a local SQLite database.

## Features
- **Home:** editable daily schedule with color blocks and planner summary counts.
- **Daily log:** dated notes, mood labels, summaries, and editing/deleting.
- **Projects:** status, deadline, notes, and edit/delete.
- **Calendar:** monthly grid; click a date to create a note, shown as a green label on that date.
- **Timer:** focus countdown and a small side “Shadow Timer”.
- **Lucid:** dated dream journal with lucidity tags.
- **Epic stuff:** checklist with completion ticks and category/notes.

## Run on Windows
1. Install **Node.js LTS** from the official Node.js website.
2. Extract this ZIP to a normal folder (not inside a ZIP preview).
3. Open that folder in VS Code.
4. Open Terminal in VS Code and run:
   ```bash
   npm install
   ```
   The install script attempts to rebuild the SQLite native module for Electron. If it fails, try:
   ```bash
   npm run rebuild
   ```
5. Start the desktop app:
   ```bash
   npm start
   ```

## Your data is saved
The app creates `planner.sqlite` in Electron's per-user application data folder (Windows: `%APPDATA%/project-planner-desktop/`). Entries remain after closing/reopening the app. Back up that SQLite file if you want a manual backup.

## Notes
- The Google font import is optional; if offline, the app falls back to local sans-serif/serif fonts.
- The sample routine appears as a starter schedule until you add your own activities. Additions are stored in SQLite.
- This is a starter implementation; test the install/build on the target Windows computer before relying on it for important records.
