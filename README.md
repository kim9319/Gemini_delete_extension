# Gemini Instant Delete

A lightweight Chrome extension that lets you delete chats from the Gemini sidebar immediately—either one by one or in bulk.

<br/>
<img width="309" height="126" alt="image" src="https://github.com/user-attachments/assets/bad641a2-187e-40f5-906c-1d3d456eb576" />

<img width="350" height="342" alt="image" src="https://github.com/user-attachments/assets/782ce3f3-72c7-49f0-80f5-577f18f2e19a" />



## Features

- **One-click instant delete** — Adds a subtle trash icon next to the `⋮` menu on every chat row. Click it to delete the chat immediately without opening menus or dialogs.
- **Bulk delete** — Use the floating toolbar at the bottom of the page to toggle selection checkboxes, select all visible chats, and delete them in a batch with live progress and a **Stop** button.
- **Inline safety confirm** — Bulk delete asks for a quick second click (`Confirm (N)`) inside the toolbar before wiping multiple chats.
- **Popup toggle & counter** — Turn the delete icons and bulk toolbar on or off anytime without reloading, and track how many chats you've deleted.
- **Private & local** — Runs only on `https://gemini.google.com`. No external servers, tracking, or data collection.

## How to Install

1. Download or clone this repository.
2. Open Chrome and go to `chrome://extensions`.
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select this extension folder.
5. Open or refresh [gemini.google.com](https://gemini.google.com).

## How to Use

- **Single chat**: Click the trash icon next to any chat in the left sidebar.
- **Multiple chats**:
  1. Click **Bulk Delete** in the floating bar at the bottom of the screen.
  2. Click chats to select them (or click **Select All**).
  3. Click **Delete (N)**, then **Confirm (N)** to start deleting.
  4. Click **Stop** anytime to cancel the rest of the batch.
- **Pause/resume**: Click the extension icon in Chrome's toolbar and toggle **Show delete icons**.

## Notes

- Deleted chats cannot be recovered—double-check your selection before confirming bulk delete.
- If Google updates Gemini's sidebar layout in the future, selectors may need an update.
