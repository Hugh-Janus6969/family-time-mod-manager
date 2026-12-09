# Family Time Mod Manager (Liber Modorum)

A desktop mod manager for **Family Time** (sgthale), in the spirit of LTK / CurseForge / Vortex.
Built for the current itch build (`Family_Time_Ep_4_WINDOWS_DX11_b130`, Unity 6000.2, Mono) and ready for the Steam release.

## What it does

- **Library**: every mod you add is stored outside the game, in the manager's own folder.
- **Toggle and load order**: switch mods on and off, and drag to reorder. When two mods change the same file, the one **lower in the list wins**, and the app shows which mods clash.
- **Safe deploy**: pressing **Apply** (or **Play**) copies the enabled mods into the game folder. Any original game file that gets replaced is backed up first (`<game>/.fmm/backup`) and put back when no mod needs it. **Settings → Restore vanilla game** undoes everything.
- **Survives game updates**: if a game update changes a file a mod replaced, the new file becomes the new original.
- **Drag and drop**: drop `.zip` files or folders anywhere on the window.
- **Auto-detect**: zips without a `mod.json` still work.
  - `.language` / `.lore` files go to `FamilyTime_Data/StreamingAssets/Languages/`
  - loose `.dll` files go to `BepInEx/plugins/<mod-id>/`
  - zips that already contain `BepInEx/` or `FamilyTime_Data/` folders are copied as they are
- **BepInEx installer**: one click downloads the latest BepInEx 5 (x64). It's installed as a normal mod, so turning it off removes it cleanly.
- **Profiles**: separate sets of enabled mods and orders (e.g. "Vanilla", "Translations", "Chaos").
- **Browse**: online mod catalogs (simple JSON files anyone can host) with one-click install and update detection.
- **Mod authoring**: **Create a new mod** sets up a mod folder (a language mod starts as a copy of the game's English text), and **Export** zips it up to share.
- **Play** applies your mods, then launches the game.

## Running it

- **Just use it**: run `FamilyTimeModManager-1.0.0-portable.exe`. There's no installer. Settings and mods are kept in `%APPDATA%\Family Time Mod Manager`.
- **From source**: install Node 20+, then
  ```
  npm install
  npm start          # run in dev mode
  npm test           # engine tests
  npm run dist       # build dist/ (portable exe + zip)
  ```

## Mod format (for mod authors)

A mod is a zip with this layout:

```
my-mod.zip
├── mod.json
├── preview.png          (optional, shown in the list)
└── files/               (copied into the game folder, keeping the same paths)
    └── FamilyTime_Data/StreamingAssets/Languages/english.language
```

`mod.json`:

```json
{
  "id": "my-first-mod",
  "name": "My First Mod",
  "version": "1.0.0",
  "author": "Arklo",
  "type": "language",
  "description": "Changes some of the game's menu text.",
  "gameBuild": "b130",
  "dependencies": [],
  "tags": ["text"],
  "homepage": "https://..."
}
```

- `id`: lowercase letters, digits, `-`, `_`, `.`. Importing a zip with the same id **updates** that mod.
- `type`: `language`, `bepinex` (code plugin), `files`, or `framework`. This only affects how the mod is labelled and what warnings appear.
- `gameBuild` (optional): the app warns if the player's build is different.
- `dependencies`: ids of mods that must also be enabled.
- The manager will never overwrite `FamilyTime.exe` or `UnityPlayer.dll`.

### What can be modded in this build

| Target | Where | Notes |
| --- | --- | --- |
| UI text | `StreamingAssets/Languages/<lang>.language` | `TERM=VALUE` per line. `english.language` defines the valid keys and is the fallback. Headers: `NAME`, `FORMAT`, `SCALE`. |
| New languages | add `<newlang>.language` | Appears in the in-game language picker (the game scans the folder). |
| Lore books | `StreamingAssets/Languages/<lang>.lore` | Sections start with `@id`, then a `#Title` line, then the text. |
| Gameplay / code | `BepInEx/plugins/<mod>/YourMod.dll` | BepInEx 5 + Harmony. Reference `FamilyTime_Data/Managed/Assembly-CSharp.dll` and the `UnityEngine.*.dll`s. |

Tip: a text mod that replaces `english.language` must contain the **whole** file, because the game uses it as the master key list. If a game update adds new keys, re-copy the file and reapply your changes.

## Catalog format (the "Browse" tab)

Host a JSON file anywhere (a GitHub repo's raw URL works) and add its URL under **Settings → Mod catalogs**:

```json
{
  "name": "My Family Time mods",
  "mods": [
    {
      "id": "my-first-mod",
      "name": "My First Mod",
      "version": "1.0.0",
      "author": "Arklo",
      "description": "Changes some of the game's menu text.",
      "download": "https://github.com/you/ft-mods/releases/download/v1/my-first-mod-1.0.0.zip",
      "thumbnail": "https://.../preview.png",
      "homepage": "https://...",
      "tags": ["text"],
      "gameBuild": "b130"
    }
  ]
}
```

When a catalog lists a higher `version` than the one you have installed, the Browse tab shows an **Update** button.

## How the code is laid out

```
src/core/game.js     find and inspect the game install (build, Unity version, BepInEx, languages)
src/core/library.js  mod storage, zip import and auto-detection, scaffolding, export
src/core/deploy.js   deploy engine: plan, conflicts, backup and restore, drift detection
src/core/manager.js  settings, profiles, load order; ties everything together
src/core/online.js   BepInEx download, catalogs
src/main.js          Electron main process and IPC
src/renderer/        the UI (plain HTML/CSS/JS)
test/                engine tests (node --test)
```

## For the Steam release

- Auto-detect already checks Steam libraries for a `Family Time` folder.
- Builds are detected from the folder name (`_b130`). Steam folders won't have one, so `gameBuild` warnings will simply be skipped. Updating `game.js` to read the Steam build id from `steamapps/appmanifest_<appid>.acf` is an easy next step.
- If the developer adds official mod support (a `Mods/` folder or Steam Workshop), add it as a new deploy target in `deploy.js`. The rest of the app doesn't need to change.
