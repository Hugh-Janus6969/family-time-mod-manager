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

## In-game Mods menu

When BepInEx is installed, the manager also installs its built-in **Mods Menu** mod. It adds a **Mods** button to the game's main menu book (the Table of Contents), copied from the game's own buttons, so it uses the same font, tag style and click sound. The button opens a two-page spread:
- **Left page:** the mods that are turned on, as tag buttons, 6 per spread. With more mods, the book's own page arrows appear in the top corners, with a page number (e.g. "1 / 3") under the list. Pages also turn with the gamepad shoulder buttons (like the game's tutorial pages) and Page Up/Page Down.
- **Right page:** the selected mod's version, author, type and description, plus Back.

It follows the game's language setting for its own text, and keyboard/gamepad navigation works through the game's menu system.

- **Where the list comes from:** before every Apply/Play the manager writes `BepInEx/plugins/FamilyTimeModsMenu/mods.txt`. It lists the mods that are turned on, not counting BepInEx itself or the Mods Menu.
- **Scrolling Table of Contents:** when the main menu has more buttons than fit on the page, the list scrolls: mouse wheel, the small up/down arrows (copies of the book's page arrow, shown only when there's more to see), or the scroll bar beside the list. With a gamepad, the list follows the selected button. With few enough buttons, the page looks exactly like the original.
- **Testing the layout:** in `BepInEx/config/com.arklo.familytime.modsmenu.cfg`, set `SampleModCount` to show that many made-up mods instead of the real list, or `SampleMenuButtonCount` to add that many dummy main menu buttons. Set them back to 0 afterwards.
- **Turning it off:** players can switch the Mods Menu off in the Library like any mod. It can't be deleted, because it's part of the manager, and it updates automatically with new manager versions.
- **Adding your own main menu button** (for example "Multiplayer"): reference `FamilyTimeModsMenu.dll` from your plugin and call `MainMenuButtons.Add`. Buttons are copies of the game's own, so they match its font and style, and they always sit above Quit Game.

  ```csharp
  using BepInEx;
  using FamilyTimeModsMenu;

  [BepInPlugin("yourname.multiplayer", "Multiplayer", "1.0.0")]
  [BepInDependency("com.arklo.familytime.modsmenu")]
  public class MultiplayerPlugin : BaseUnityPlugin
  {
      private void Awake()
      {
          MainMenuButtons.Add("yourname.multiplayer", () => "Multiplayer", OpenLobby,
              order: 500,                                   // lower comes first; the Mods button is 900
              visible: () => MainMenuButtons.InTitleScreen); // hide it in the pause menu during play
      }

      private void OpenLobby() { /* your code */ }
  }
  ```

  The label is a function so it can follow the game's language; there's also an overload that takes plain text. Adding the same id again replaces the button, and `MainMenuButtons.Remove(id)` takes it away.
- **Source:** `plugin/ModsMenu/ModsMenuPlugin.cs` (BepInEx 5 + Harmony). The compiled plugin is in `vendor/plugins/FamilyTimeModsMenu/`.
- **Rebuilding it:** install Mono, then run `REFS=<folder> plugin/build.sh`, where `<folder>` contains the game's `FamilyTime_Data/Managed` DLLs (including `Unity.InputSystem.dll`) plus `BepInEx.dll` and `0Harmony.dll` from `BepInEx/core`. Those DLLs belong to the game and BepInEx, so they aren't in this repo. Compile against the game's own (stripped) Unity DLLs: if something doesn't compile, it doesn't exist in this game.

## Running it

- **Just use it**: run `FamilyTimeModManager-1.0.0-portable.exe`. There's no installer. Settings and mods are kept in `%APPDATA%\Family Time Mod Manager`.
- **From source**: install Node 20+, then
  ```
  npm install
  npm start          # run in dev mode
  npm test           # engine tests (set FTMM_GAME_DIR=<game folder> to also check a real install)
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

### BepInEx and stripped .NET libraries

Family Time is built with Unity's managed code stripping, so its `mscorlib.dll`, `System.dll` and `System.Core.dll` are missing types BepInEx needs. With only BepInEx installed, the game crashes on launch.

The fix is to give BepInEx full copies of those libraries in `BepInEx/unstripped_corlib/` and point `dll_search_path_override` in `doorstop_config.ini` at them. The game's own files are never changed. The libraries must be:
- **the Windows build.** The macOS/Linux build calls `System.Native`, which doesn't exist on Windows, so `Random`, `Guid` and `Dictionary` all fail and the game can't reach its menus. The manager refuses non-Windows libraries.
- **from the exact Unity version the game uses** (shown in Settings, read from `UnityPlayer.dll`).

**The manager includes these libraries** for the Unity version the game currently uses (`vendor/corlibs/6000.2.12f1/win/`, built into the app). Pressing **Settings → BepInEx → Download & install latest** downloads BepInEx and adds the libraries, so players don't need Unity. Existing BepInEx setups get them automatically on the next Apply/Play. See `vendor/corlibs/THIRD-PARTY-NOTICES.txt` for where they come from and their license (Mono class libraries, MIT).

If the game moves to a Unity version the manager doesn't include, BepInEx stays switched off until either:
- a newer manager adds that version, or
- that exact Unity Editor is installed through Unity Hub (**Install in Unity Hub** opens it at the right version; the manager checks Unity Hub's default and custom install folders), or
- you point the manager at a folder or zip yourself.

**Adding a new Unity version (for maintainers):** install that Unity Editor version, copy the game's .NET libraries (the `mscorlib`, `System.*` and `Mono.*` names in the game's `Managed` folder) from `Editor\Data\MonoBleedingEdge\lib\mono\unityjit-win32` into `vendor/corlibs/<version>/win/`, then rebuild.

Until valid libraries are in place, the manager sets `enabled = false` in the deployed `doorstop_config.ini`. BepInEx stays installed but inactive, so the game still starts normally.

Only .NET base libraries the game already ships (`mscorlib`, `System.*`, `Mono.*`) are overridden. Unity's own modules are never replaced.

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
src/core/corlibs.js  unstripped .NET libraries so BepInEx can start on this game
src/core/builtins.js the built-in Mods Menu mod and its mods.txt
plugin/              source of the in-game Mods Menu plugin
src/main.js          Electron main process and IPC
src/renderer/        the UI (plain HTML/CSS/JS)
test/                engine tests (node --test)
```

## For the Steam release

- Auto-detect already checks Steam libraries for a `Family Time` folder.
- Builds are detected from the folder name (`_b130`). Steam folders won't have one, so `gameBuild` warnings will simply be skipped. Updating `game.js` to read the Steam build id from `steamapps/appmanifest_<appid>.acf` is an easy next step.
- If the developer adds official mod support (a `Mods/` folder or Steam Workshop), add it as a new deploy target in `deploy.js`. The rest of the app doesn't need to change.
