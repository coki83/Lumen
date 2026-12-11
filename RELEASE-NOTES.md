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

- Fixed: starting a game could leave Lumen on top of it, and the game ran slowly underneath. Big Screen stayed full screen behind the game, and Windows does not always let a new game take the front from a full-screen window. Lumen now always steps aside when a game starts, in Big Screen too: it lets go of the front, minimizes (Settings → General → "Minimize Lumen when a game starts", on by default), and nothing in it may pull itself forward while the game is running.
- **Lumen goes quiet while you play.** Every animation stops where it is, videos pause, the moving background draws nothing, and the controller belongs to the game, so a button pressed in the game can no longer move around Lumen's menus behind it.
- When a game Lumen started directly closes, Lumen comes back, and in Big Screen it comes back full screen. Games started through Steam, Epic and the other launchers do not tell Lumen when they close, so for those Lumen waits in the taskbar until you open it.

### Known limits

- Windows only.
- A controller's battery only shows when Windows knows it, which in practice means a pad paired over Bluetooth.
- Unsigned, so the SmartScreen box above.

MIT licensed. Not connected to Valve, Epic, GOG, EA, Ubisoft, Microsoft, Blizzard, Amazon, Nintendo or Sony; their names appear only to say where a game came from. No launcher or console artwork, sounds or code is shipped.
