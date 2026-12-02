**One library for every PC game.** Lumen finds what you already own across Steam, Epic, GOG, EA, Ubisoft, Xbox, Battle.net, Amazon, Quiver and RecompLauncher, plus any game you point it at yourself, and launches each one through its own launcher. It has a desktop view and a Big Screen mode built for a TV and a controller.

### Which file to take

| | |
|---|---|
| **Lumen-{{version}}-setup.exe** | The installer. Asks where to put it, makes the shortcuts, and is the only copy that can update itself. Take this one if you are not sure. |
| **Lumen-{{version}}-portable.exe** | Portable, one file, nothing installed. Good for a USB stick. |
| **Lumen-{{version}}-win.zip** | The same program as a folder. Unzip it and run `Lumen.exe` inside. |

Windows 10 or 11, 64-bit. Nothing else to install.

### "Windows protected your PC"

You will see that blue box the first time. It appears because this build is not signed with a paid certificate, not because anything is wrong with it. Click **More info** and then **Run anyway**. With the zip, right-click it before you unzip, choose **Properties**, tick **Unblock**, and the warning does not come back.

### What is in it

- Your whole library in one place, with artwork, favourites, recently played and how long you have played each game.
- **Big Screen**: a full-screen mode for the sofa, driven entirely by a controller, with its own menu, search keyboard and screensaver.
- **Controller first** everywhere: rebindable buttons, stick navigation that goes where you expect, and the pad working as a mouse when a launcher window wants an answer.
- **Installs and uninstalls from inside Lumen**, with live progress, and a way straight into a launcher's own download list when something is stuck in its queue.
- **What is happening**: gaming headlines, Steam's new releases and its live most-played chart, the weather, deals and your achievements.
- **Your PC at a glance**: drive space, and a controller's battery where Windows reports one.
- Twelve languages, eight tile styles, themes, wallpapers and music written for it.

### New in {{version}}

- **RecompLauncher games show up in Lumen.** Everything you installed with it appears on the Emulation tab beside Quiver's games, with its artwork, and Play starts it directly.
- **Recomps you unpacked yourself are found too**, anywhere on any drive, by the manifest a recomp ships or by the program's own name. It is bounded and it can be switched off in Settings → Library.

- **Lumen keeps itself up to date, without being asked.** It finds a new version, downloads it and restarts into it on its own, after a twenty second countdown with a **Not now** button. A game you started from Lumen is never closed for an update, and neither is a launcher part way through a download: the new version waits and goes in when you next close Lumen. Settings → General has a switch for it, and with the switch off the download and the install are two buttons as before. Only the installed copy can replace itself; the portable exe and the zip have nothing to install into.
- **A 3D tile style.** Game artwork can be a card you turn: it faces your pointer, the picture drifts behind the glass as it moves, and on a controller the game you are on turns by itself. Settings → Library → Tile style → 3D.
- **A background that follows your controller**, with a set that comes with Lumen for PlayStation and Xbox, and room for your own videos per make.
- **New to the library** and **Single player**, in the sidebar and as Big Screen tabs.
- **The on-screen keyboard works in the desktop window too**, on the controller's Y button, so a pad can search without a keyboard on the desk.
- **No temperature readings and no background polling.** The CPU, graphics card, motherboard and drive temperatures are gone, with the code that read them. What Lumen still checks, such as drive space, the weather and a controller's charge, it checks only while you are looking at it.
- A shorter README, with everything that was in it kept in MANUAL.md.
- Fixed: a game whose program Windows could not open said it had started anyway. Lumen counted a session, wrote "last played" and told you nothing, so a recomp that had been moved or renamed looked like a Lumen fault. A launch that Windows refuses now says so, in words, and names the file it tried.
- Fixed: a game pointed at a shortcut, an internet shortcut or a .bat file could never start, because those are not programs. Windows opens them now.
- The game panel shows **which program Play runs**, under the install folder, for any game Lumen starts directly.
- RecompLauncher's library is read more forgivingly: the game's folder and its program are looked for under every name that launcher family uses, so a game does not quietly fall back to the largest file in its folder.
- Fixed: one game from a launcher this copy of Lumen did not know about, which can happen after going back to an older version, blanked the screen with "Something went wrong on this screen". It now shows as a plain grey tile and nothing else is affected.
- Fixed: the line between rows did not move in Big Screen unless you had scrolled down to a row below the first one. Every line breathes now, each offset from the one above.
- Fixed: the Big Screen intro and the GG outro did not animate on a PC with Windows' animation effects turned off. Lumen's own Reduce motion switch decides now.
- Fixed: starting Lumen again while it was closing could show "A JavaScript error occurred in the main process".

### Known limits

- Windows only.
- A controller's battery only shows when Windows knows it, which in practice means a pad paired over Bluetooth.
- Unsigned, so the SmartScreen box above.

MIT licensed. Not connected to Valve, Epic, GOG, EA, Ubisoft, Microsoft, Blizzard, Amazon, Nintendo or Sony; their names appear only to say where a game came from. No launcher or console artwork, sounds or code is shipped.
