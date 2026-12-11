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

- **Lighter while it sits there.** With no controller plugged in, Lumen no longer checks for one sixty times a second; it looks four times a second and wakes the moment one is switched on. The moving background stops completely when Lumen is not the window in front (it used to keep ticking just to do nothing), and the Big Screen clock no longer redraws every row of games each time it updates.
- **Quieter behind games.** A paused or queued update in Steam used to make Lumen re-read Steam's files, and ask Windows where Steam lives, every second and a half for as long as it was open, games included. It now reads quickly only while something is really downloading, and behind a game it reads every ten seconds at most. The news and picks cards stop turning over while nobody can see them, and "OK Lumen" stops listening while you play and starts again when you come back.
- Fixed: a game whose program is only a starter (it opens the real game and closes) could make Lumen jump back up over the game a few seconds after it started. Lumen now stays down when the program it started closes within a minute.
- Fixed: an update of Lumen could restart Lumen while a game was running, if the game had been started that way. It now waits until you are back in Lumen.

### Known limits

- Windows only.
- A controller's battery only shows when Windows knows it, which in practice means a pad paired over Bluetooth.
- Unsigned, so the SmartScreen box above.

MIT licensed. Not connected to Valve, Epic, GOG, EA, Ubisoft, Microsoft, Blizzard, Amazon, Nintendo or Sony; their names appear only to say where a game came from. No launcher or console artwork, sounds or code is shipped.
