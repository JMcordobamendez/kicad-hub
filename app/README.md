# kicad-hub desktop app

A window that sits beside KiCad and says, in plain English, what is left before the board
can be ordered. It watches the project folder; each time you save in KiCad it runs the
engine's quick check (`scripts/kicad_hub.py status`: ERC, DRC, the board against the
schematic, the BOM against `main`, missing fields and datasheets) and shows the result:
one sentence, five indicators (Schematic, Board, In sync, Parts, Datasheets) and the
things to tidy up, the ones that stop an order first. Full window, or a 400 px strip down
the right-hand side of the screen. Five themes.

Roadmap phase 7E. **Preview**: the quick check, the window, *Show in KiCad*, *Prepare
the order*, versions and the Windows installer (with its own Python) work, tried on a
Windows Server machine with KiCad 10; not yet on many people's PCs.

**Parts** shows where each part goes: the board drawn from the `.kicad_pcb` (top or
bottom) beside the BOM grouped by part. Point at a line and its parts light up on the
board; click a part to find its line; tick lines as placed when assembling by hand.

**Versions** has its own section, in both layouts: what is saved on this computer, the change
you are on and what is on GitHub, each with its buttons.

**Save version** keeps a version of the project (a git commit) with a sentence of what
changed: the window lists the files changed since the last version, in plain words, and
the parts added, removed or changed. A folder that is not a git repository yet gets
*Start keeping versions*. Needs Git (Git for Windows). Only the board's files count:
its folder, and the libraries its tables name outside it; the rest of the repository
(firmware, documents) is never saved from here.

**Put it on GitHub** takes a project that is only on this computer there: a button opens
GitHub's page to create the repository (name and "private" filled in), and the app
connects the folder to the address pasted and sends every version. With the box ticked it
also saves the workflows of `template/`, so GitHub checks the board on every sending; a
project already on GitHub without them gets *Check it on GitHub too*. A repository that is
not empty is refused, and a workflow of the user's is never written over.

**Start a change, Send for review, Update, Accept change** work with GitHub without a
terminal: a change is a branch; Send for review pushes it and opens GitHub's page to
create the pull request; Update brings what others sent (on a change, main's too), and a
KiCad file changed on both sides is kept from one side ("Keep mine" / "Keep Ana's"), never
joined line by line. Update and Back to main ask to close KiCad's editors first when their
files are going to change: KiCad doesn't notice, and its next save would undo them. The app
looks for news on GitHub when a project opens and every ten minutes, and says who else
changed the board. Accept change opens the pull
request on GitHub to merge it there. The app keeps no GitHub token: Git for Windows signs
in through the browser.

**See what changed** draws the last saved version and the current one, one on top of the
other: removed in red, added in green, the same in grey, for each schematic sheet and
board layer that changed, with zoom and "Next place". Also what others sent before an
Update, and both sides before keeping one (`kicad_hub.py changes`, `ui/changes.js`).

**Languages**: English and Spanish, the system's one at first; the button beside *Theme* changes
it. The sentences are in [ui/es.js](ui/es.js), and the tests fail when a new one has no Spanish.

**How to fix it**, under each row of the list, opens the steps in KiCad with a drawing of
before and after. They are in [ui/guides.js](ui/guides.js), by kind of row.

**What it costs** has two parts: the price of the parts for each batch, and an estimate of
having 5 boards made, bare or with the parts soldered. The estimate uses the prices JLCPCB
publishes ([prices.json](../fab-profiles/jlcpcb/prices.json), with the day they were read),
without shipping or taxes; its quote page has the real one.

**Earlier versions** lists those of the board. "Go back to this one" saves the schematic, the
board and their libraries as they were then as one version more, after saving what was not
saved: nothing is lost, and coming back is the same button.

Whatever touches the versions waits for the check under way instead of asking to try again,
and each check starts by bringing the versions up to date (`kicad_hub.py versions`, a second,
no KiCad): the page never contradicts for twenty seconds what the user has just done.

**Prepare the order** runs the slow steps (`kicad_hub.py run --skip portal`: datasheet
links, prices and stock, the fab package, requirements, report; about three minutes on a
large board) and shows the cost per board for each batch, the parts no shop has, the parts
short on stock, the fab package and what to check before ordering (`.kicad-hub/order.json`).

**Show in KiCad** selects a row's items on the board open in KiCad and zooms to them
(`python/show_in_kicad.py`, with kicad-python, which the installer bundles). KiCad must
have the board open in the PCB editor and *Preferences → Plugins → Enable KiCad API*
ticked.

## Layout

```
app/
  ui/                  the page: index.html, app.js, app.css, fonts.css
    themes/            one file per theme, the 18 colours of each and the errors' two
    fonts/             Bricolage Grotesque, Figtree, DM Mono (SIL OFL 1.1), bundled
  src-tauri/           the core (Rust, Tauri 2): settings, watching, running the engine
  python/              show_in_kicad.py: selects a row's items in KiCad (kicad-python)
  tests/ui.test.mjs    tests of the page in Chromium, with a stand-in core
  tests/windows/       the installed app and KiCad together, on a real Windows
  icon.svg             the app's icon (src-tauri/icons/ is made from it)
```

The page runs nothing itself. The core remembers the project, theme and window mode
(`settings.json` in the app's config folder), watches the project folder (only
`.kicad_pcb`, `.kicad_sch`, `.kicad_pro`, `.kicad_dru`; hidden folders and KiCad's
`*-backups` are ignored; it waits 1.5 s for a save to settle), runs the engine with no
console window and sends the page what the engine wrote to `.kicad-hub/status.json`. No web
server, no port. `.kicad-hub/` is kept out of git through `.git/info/exclude`, as the
plugin does; the engine's messages go to `.kicad-hub/app.log`.

## Run it from the repository

Needs Rust, a Python 3 on the PATH (or `KICAD_HUB_PYTHON`; with `pip install
kicad-python` for Show in KiCad) and KiCad 10 (its `kicad-cli`
is found as the engine finds it, or give it with `KICAD_CLI`). On Linux also the
WebKitGTK development packages (`libwebkit2gtk-4.1-dev libgtk-3-dev librsvg2-dev`).

```
cargo run --manifest-path app/src-tauri/Cargo.toml
```

## Tests

```
NODE_PATH=$(npm root -g) node app/tests/ui.test.mjs [--shots DIR] [--part 1/4]   # the page (Playwright)
cargo test --manifest-path app/src-tauri/Cargo.toml                  # the core
```

`--shots DIR` saves a screenshot of every screen in both layouts and every theme. CI runs
both (`app` job in `.github/workflows/test.yml`).

**The app and KiCad together, on a real Windows** (`tests/windows/real.mjs`): installs the
installer and KiCad on a GitHub machine, opens both on the example board and goes the whole
round, from the first check to choosing between two people's boards. Run it before a
release: *Actions → Windows, for real → Run workflow* (about 20 minutes; the screenshots
are the run's artifact). Signing in to GitHub is not part of it.

## The Windows installer

Built on a Windows runner by `.github/workflows/app.yml` (on pull requests that touch the
app, and by the Release workflow, which attaches it to the release):

```
python app/scripts/bundle_python.py      # app/src-tauri/python: embeddable Python + kicad-python
cd app && npx @tauri-apps/cli@2.12.6 build --bundles nsis
```

`tauri.windows.conf.json` adds the Python to the bundle, next to the engine (`scripts/`,
`fab-profiles/`) and `python/show_in_kicad.py`. The installer installs for the current
user, without admin rights. It is not signed yet: Windows SmartScreen asks once
("More info → Run anyway").

Only one window runs: starting the app again brings it to the front, and
`kicad-hub --project <folder>` also switches it to that project. That is what the KiCad
plugin's button does when the app is installed.
