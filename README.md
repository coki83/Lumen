# Lumen

**One library for every PC game, and a TV mode for the couch.**

Lumen finds the games you already have in Steam, Epic Games, GOG, EA app, Ubisoft Connect, Xbox /
Microsoft Store, Battle.net, Amazon Games, Quiver Launcher and RecompLauncher, puts them in one
library, and starts each one through its own launcher, so saves, achievements and cloud sync keep
working. Emulators, itch.io games and anything else can be added by hand.

![Lumen](ui-full-desktop.png)

## What it is for

Most people have games spread across five or six launchers, each with its own window, its own
updater and its own idea of what a library looks like. Lumen is the one place in front of all of
them. It does not replace them, copy their games or touch their files; it reads what is already on
your PC and gets out of the way when a game starts.

- **Rows that find things for you.** New to the library, Single player, Recently played, Favorites,
  genre tabs that fill themselves (Racing, Shooter, Adventure...), each launcher and tabs of your own,
  in the sidebar and on the TV.
- **One library.** Installed games and, where the store allows it, the games you own but have not
  installed, with an Install button that does the download for you and shows the progress in Lumen.
- **Two ways to use it.** A desktop window with a sidebar, shelves, search and a page per game. And
  **Big Screen**, a full-screen mode for a TV and a controller, which you can leave running.
- **Made for a controller.** Every screen can be driven with a pad, including the launchers' own
  windows when one of them insists on asking you something.
- **Yours to look at.** Themes, fonts, tile shapes and styles, live wallpapers, a background that
  changes with the controller you plug in, calm music written for it, and a Minimal mode that strips
  it back to the games.
- **Keeps itself up to date.** It watches this project's releases and offers the new version in
  Settings, with a download bar and one button to install and restart.
- **Useful while you play.** Drive space, achievements, game news, deals and what the rest of the
  world is playing. No sensors, and nothing checked while you are not looking at it.

It is Windows only, free, and MIT licensed.

## Run it

Take the installer or the zip from the
[latest release](https://github.com/coki83/Lumen/releases/latest); with the zip, unzip it anywhere and
run `Lumen.exe` inside. It is not code-signed, so Windows
may warn you the first time: "More info", then "Run anyway".

From source, with Node.js 20 or newer:

```
npm install
npm start          # build and open the app
npm run dev        # hot-reload development
npm run dev:web    # the interface only, in a browser, with sample games
npm run dist       # Windows installer and portable exe, in release/
```

The installer has to be built on Windows. GitHub Actions does it for every push, and raising
`version` in package.json is what publishes a release: the workflow tags that commit and puts the
installer, the portable exe, the zip and `latest.yml` on it, so installed copies find it.

## Everything else

[**MANUAL.md**](MANUAL.md) is the full description: how each launcher is found, signing in to your
accounts, artwork, voice control, Big Screen, the controller, languages, where your
data lives, the project layout and the known limits.

## License and names

MIT; see [LICENSE](LICENSE). Lumen is an independent project with no connection to Valve, Epic
Games, GOG, Electronic Arts, Ubisoft, Microsoft, Blizzard, Amazon, Nintendo or Sony. Their names are
used only to say which launcher a game came from. No artwork, sound or interface from a console or a
launcher is shipped with Lumen: every icon, tune and animation in it was made for it. Game artwork
comes from the stores' own public addresses and belongs to the publishers.
