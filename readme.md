# Simple Time Tracker

How much time spend on tasks? Start tracking it right now with Simple Time Tracker. Tired of complicated time tracking applications? No need any registration, permissions or unnecessary features. Add a task, start and stop the timer. And that's it 🎉

## Install

- Chrome: https://chrome.google.com/webstore/detail/simple-time-tracker/ifdmgpcchapjlldljfegfdnojaieacmn
- Microsoft Edge: install it from the Chrome Web Store link above after turning on "Allow extensions from other stores"

## Features

- Start and stop timers for any number of tasks, grouped by project if you like; a project group opens and closes with a click
- Type a name and press Enter to add a task and start it; the same box finds tasks, archived ones too
- Clean rows: edit, reset, archive and delete are in a ⋯ menu that shows on hover, and a delete, reset or archive can be undone
- Works from the keyboard: N new task, / find, arrows to move, Space to start or stop
- Timers keep running while the popup is closed, and the icon shows the running time
- Countdowns: a task stops by itself after the time you set, with an optional notification
- Earnings from the hourly rate, per task and in total
- Add or take off 5 minutes when you forgot to start or stop a timer
- Archive finished tasks instead of deleting them
- Single-task mode: starting a task stops the others (optional)
- Idle detection: offers to remove the time you were away from the computer (optional, off by default)
- Sync tasks between browsers signed in to the same account (optional, uses the browser's own sync)
- Keyboard shortcuts: open the tracker and pause or resume the timer
- Open the tracker in its own window and keep it on screen
- Export tasks or every start/stop session as CSV, back up and restore as JSON
- Daily backups of the last 7 days in the browser, to go back to a day (optional, off by default)
- Ignore accidental short sessions with a minimum session length
- Today's, this week's and the total time at a glance
- English, Türkçe, Deutsch, Français, Español, Italiano and Русский
- Light and dark theme, colors per project and custom colors

## Development

There is no bundler: the extension runs the files in this repository as they are.

```sh
npm install
npm test           # unit tests (Vitest)
npm run build      # dist/extension and dist/simple-time-tracker-<version>.zip
npm run test:e2e   # builds, then runs the extension in Chromium (Playwright)
```

Load `dist/extension` (or the repository folder) as an unpacked extension from `chrome://extensions` to try it.
The zip in `dist/` is the package for both the Chrome Web Store and Microsoft Edge Add-ons.
For the end-to-end tests run `npx playwright install chromium` once. To use an installed browser instead,
set `PW_CHANNEL`, for example `PW_CHANNEL=msedge npm run test:e2e`.

| Path               | What it holds                                                      |
|--------------------|--------------------------------------------------------------------|
| `js/lib/`          | Logic without DOM: tasks, time, storage, migration, CSV, i18n,     |
|                    | earnings, badge, idle detection and daily backups                  |
| `js/popup.js`      | The popup and the separate window                                  |
| `js/options.js`    | The options page                                                   |
| `js/background.js` | Service worker: upgrade from v2, badge, countdowns, idle detection,|
|                    | daily backups and keyboard shortcuts                               |
| `_locales/`        | Translations in the `chrome.i18n` format                           |
| `tests/unit/`      | Vitest tests, with an in-memory `chrome.storage`                   |
| `tests/e2e/`       | Playwright tests against the built extension                       |

# CHANGELOG

## 3.4.0

- Find or add a task from the box at the top: typing filters the list by name and project, in closed groups and in the archive too; Enter starts the task with that name, or adds it and starts it
- Cleaner rows: edit, reset, archive and delete moved into a ⋯ menu; ±5 and ⋯ show when the mouse is over a row
- Undo for ten seconds after deleting, resetting or archiving a task, and after Reset all and Delete all
- Keyboard keys in the list: N for a new task, / to find, the arrows to move between tasks and Space to start or stop
- Daily backups (optional, off by default): a copy of the tasks once a day, the last 7 days kept in the browser; the options list them by day and can go back to one, keeping what was there before
- A friendlier empty list that says how to start

## 3.3.0

- Project groups open and close with a click on their header, and stay that way the next time the popup opens; a closed group with a running task has the running color
- Saving a task into a closed group opens that group
- Archiving a task asks first, like reset and delete

## 3.2.1

- Simpler footer: hours and minutes instead of seconds, values that are still zero are left out, and the earnings are listed largest first, in the number format of the interface language
- The version number moved from the popup to the bottom of the options page
- Fix: a rate with a note after it, like `₺500/h + KDV`, was counted as a separate currency in the earnings

## 3.2.0

- This week's time in the footer; the week starts on Monday or Sunday, as is usual where the browser is set up
- Ready for Microsoft Edge Add-ons: the same package works in both stores, and the sync option no longer says Chrome only

## 3.1.0

- The toolbar icon shows the running time, or the time left of a countdown; `RUN` is still available in the options
- Countdown per task: the timer stops by itself when the time is up, with an optional notification (#16)
- Earnings from the hourly rate, per task, in the footer and in both CSV exports (as a last column, so existing spreadsheets keep working)
- +5 and −5 minute buttons on each task
- Archive tasks: archived tasks are hidden, kept out of the totals and can be shown from the menu
- Single-task mode: starting a task stops the one that runs (optional)
- Idle detection: after a break away from the computer, the popup offers to remove that time from the running tasks (optional, off by default)
- Pick a color per project in the options, and a custom highlight color (#14)
- Fix: editing the time of a running task left the session so far out of the session export and today's time

## 3.0.0

- Rewritten without jQuery and JsStore: the extension is about 160 KB smaller and opens faster
- Tasks are stored in `chrome.storage`; tasks from 2.x are moved over automatically on the first start, running timers included (the old database is kept as a backup)
- Sync tasks between Chrome browsers signed in to the same account (#9)
- Keyboard shortcuts to open the tracker and to pause or resume the timer (#17)
- Open the tracker in a separate window that can stay open, e.g. on a second screen (#7, #18)
- Minimum session length: stopping a timer sooner puts it back to its previous time (#19)
- Every start/stop session is recorded: export them as CSV with date, start and end time (#6, #11)
- Today's time in the footer (#6)
- Group tasks by project with a subtotal per project (#10)
- Optional colors per project and a custom color for the running task (#14)
- Backup and restore as JSON
- Translations: English, Turkish, German, French, Spanish, Italian and Russian; the language follows the browser and can be changed in the options
- Dark theme
- Fix: "Reset all" did not reset running tasks
- Fix: editing the time could save `NaN`; durations like `1:30:00`, `90m` or `1h 30m` are now accepted
- Fix: CSV export broke on commas, quotes and new lines and garbled non-English characters in Excel
- Fix: task names and notes with HTML or quotes were not shown as typed
- Fix: the `RUN` badge was only updated while the popup was open
- Fix: the total time did not include running timers
- Resetting a single task now asks for confirmation
- Removed the WebSQL migration from 2.1.0 and its expired origin trial

## 2.3.0

- Fix reset tasks
- Added dynamic ordering and sort by option

## 2.2.0

- More compact view
- Improved default order by tasks

## 2.1.0

- Added Migration WebSQL to IndexedDB (Origin Trials for WebSQL) and will be removed v3. Up to Chrome 123 (ends with the rollout of next Chrome release), no later than 29 May 2024

## 2.0.0

- Switched to IndexedDB from WebSQL (Attention: Backup your tasks before the upgrade)
- Add hourly rate field
- Add notes field
- Improved UI

## 1.0.3

- Added total time counter

## 1.0.2

- Fixed delete confirmations

## 1.0.1

- Added reset all feature
- Improved UI

## 1.0.0

- Initial version
