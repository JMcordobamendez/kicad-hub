# Roadmap

Time estimates are rough, for one person.

## Where we are

```mermaid
flowchart LR
  classDef done fill:#1a7f37,stroke:#116329,color:#ffffff
  classDef doing fill:#d9622b,stroke:#a8461b,color:#ffffff
  classDef todo fill:#eaeef2,stroke:#8c959f,color:#1f2328
  classDef optional fill:#ffffff,stroke:#8c959f,color:#59636e,stroke-dasharray:4 3

  subgraph P1["1 · Template"]
    direction TB
    p1a["Layout, .gitignore, LFS<br/>KIPRJMOD libs, PR checklist"]:::done
    p1b["Tried on a real<br/>personal board"]:::doing
  end

  subgraph P2["2 · CI"]
    direction TB
    p2a["ERC / DRC + job summary"]:::done
    p2b["PDF, BOM, iBOM, Gerbers,<br/>drill, pick & place"]:::done
    p2c["Example board, first green run"]:::done
    p2d["Release zip on tag vX.Y"]:::done
  end

  subgraph P2B["2b · BOM, sourcing, manufacturing"]
    direction TB
    b1["1 · BOM diff in PR comment"]:::done
    b4["4 · Field checks<br/>MPN, footprint, datasheet, voltage"]:::done
    b6["6 · Datasheets"]:::done
    b5["5 · Variants"]:::done
    b3["3 · Generic fab package<br/>(+ optional fab profiles)"]:::done
    b2["2 · Cost and stock<br/>multi-supplier, choose per part"]:::done
    b7["7 · Before/after images<br/>changes highlighted"]:::done
  end

  subgraph P3["3 · Web portal"]
    direction TB
    p3["KiCanvas viewer, iBOM,<br/>downloads on GitHub Pages"]:::done
  end

  subgraph P4["4 · Visual diff"]
    direction TB
    p4["Interactive compare<br/>in the portal"]:::done
  end

  subgraph P5["5 · Pinned comments"]
    direction TB
    p5["Click a part → PR comment"]:::done
  end

  PUB(["Go public · v1"]):::done

  subgraph P6["6 · Ideas from commercial platforms"]
    direction TB
    i1["Fab profiles + fab DRC"]:::done
    i2["Timeline, compare<br/>any two versions"]:::done
    i3["Requirements in the repo"]:::done
    i4["Approval flows"]:::done
    i5["Net navigation, measuring"]:::done
    i6["Sharing private boards"]:::todo
    i7["Target price"]:::done
    i8["Activity page<br/>branches, PRs, pushes"]:::done
  end

  subgraph P7["7 · Plug and play"]
    direction TB
    a1["A · Short GitHub setup<br/>no options, Quickstart, GitHub Desktop"]:::done
    a2["B · One engine<br/>(kicad-hub run, local mode)"]:::done
    a3["C · KiCad plugin"]:::done
    a4["D · Versions and review<br/>without the terminal"]:::done
    a5["E · Desktop app<br/>(Tauri, beside KiCad)"]:::doing
  end

  P1 --> P2 --> P2B --> P3 --> P4 --> PUB
  P4 --> P5
  PUB --> P6
  PUB --> P7
  b7 -. same diff engine .- p4
```

**Now:** v1.5.0 released (2026-11-21); the KiCad plugin (7C) merged after it worked on the
owner's real board. The owner found it unfriendly (a ZIP to install, one button, results
in the browser full of jargon) and commissioned a **desktop app beside KiCad** (phase 7E,
2026-11-25): the quick check in plain words (`kicad_hub.py status`) and the app's window
(`app/`), Show in KiCad, Prepare the order (#67–#70) and the Windows installer (#71) are
merged; phase 7D done in the app (#72, #73). v1.6.0 published with the installer and the
plugin (2026-11-28); v1.7.0 (2026-12-22) adds Parts and the review of the app; v1.8.0
(2026-12-22) adds "See what changed" and safe updates, tried with the installer and KiCad
open together on a real Windows; v1.8.1 the same day corrects its frames and colours; v1.9.0
adds Spanish, how to fix each error, going back to a version, the real cost and "Put it on GitHub". Next: the owner uses it on their own PC with a real board
(above all Send for review, signed in to GitHub). Left in B: KiBot optional.
Left in A: the template repository. Then versions without the terminal (D).

**Legend:** green = done · orange = next / in progress · grey = planned ·
dashed = optional.

*Last update: 2026-12-22. Update the classes (`:::done`, `:::doing`, `:::todo`)
whenever a task changes state.*

## Phase 1 — Project template (~1 day)
Lives in `template/`.

- [x] Folder structure for a board repository
- [x] KiCad `.gitignore` (`*-backups/`, `fp-info-cache`, `*.lck`, `~*.lck`)
- [x] Git LFS for 3D models (`*.step`, `*.stp`, `*.wrl`) and LF line endings
      for KiCad files, in `.gitattributes`
- [x] Project libraries referenced with `${KIPRJMOD}` paths
- [x] Pull request template with a design review checklist (decoupling,
      clearances, fiducials…)
- [x] CI workflows in `template/.github/workflows/`: `kicad.yml` (every option,
      supplier keys from secrets) and `kicad-hub-cleanup.yml` (2026-10-29)
- [ ] Try it on a real personal board and adjust. First run on the owner's board in progress
      (2026-10-29) found and fixed: KiBot failing on an unannotated part stopped the whole
      job (now a warning, the rest is published); PWR_FLAG symbols annotated without `#`
      counted as parts (now dropped from every BOM); no warning for unannotated parts or
      `TBD` values (new "Design to finish" section); an empty price table when nothing has
      an LCSC code or MPN (now a short hint)
- [ ] Make it usable as a GitHub template repository (or a `new-board` script): now
      part of phase 7A

## Phase 2 — CI (~1–2 days)
First user: one of the owner's personal boards (schematic in progress, empty PCB).

- [x] `kibot/default.kibot.yaml`: schematic PDF, BOM (CSV/HTML), iBOM. Gerbers,
      drill and pick & place moved to the fab package made with `kicad-cli` (2b.3)
- [x] Composite action `action.yml` (instead of a reusable workflow: it can ship
      the KiBot config next to it and read it from `github.action_path`)
- [x] ERC/DRC with `kicad-cli`, counts in the job summary, reports in the artifact
- [x] Board without outline → DRC and PCB outputs skipped with a warning
- [x] `strict: true` makes ERC/DRC errors fail the job
- [x] Example board with a routed PCB: `examples/royalblue54l-feather` (KiCad demo,
      CERN-OHL-P), checked on every push by `.github/workflows/test.yml`
- [x] First green run on GitHub Actions (2026-10-28, example board: all outputs OK)
- [x] Standard KiCad libraries registered for kicad-cli in the container (ERC on the
      example went from 203 to 18 findings, DRC lost 67 spurious library warnings)
- [x] Tag `vX.Y` → fabrication zip named with board name and revision, attached to
      a GitHub Release (see 2b.3; confirmed with tag v0.0.1-test, 2026-10-28)

### 2b — BOM, sourcing and manufacturing

What a reviewer and a buyer need most, ranked by value. All of it is text or files
in the CI artifact and the PR comment, so it doesn't depend on the web portal.

1. **BOM diff in the PR comment** (cheap — do first)
   - [x] Compare the BOM of the PR branch with the target branch (per reference,
         `kicad-cli sch export bom`, base checked out in a git worktree)
   - [x] Post the changes as text: added / removed table + changed fields
         (`Value: 10k → 4k7`), one sticky comment per board updated on each push
   - [x] Confirmed on a real PR on GitHub (kicad-hub #1, 2026-10-28)
2. **Cost and availability**
   - [x] Offers per part from several suppliers (`scripts/sourcing.py`): unit price
         breaks, stock, minimum order / multiple, lifecycle, link
     - LCSC and JLCPCB by the `LCSC` field, no API key (the JSON behind their web
       pages: unofficial, so failures are reported, never fatal). Checked from
       GitHub runners on 2026-10-29
     - Mouser, Farnell and DigiKey by MPN (or the MPN LCSC reports), each user with
       their own free API keys as repository secrets, passed as action inputs; a
       missing key skips that supplier. **Written from the APIs' docs, not yet run
       with real keys** — test when the owner adds keys to this repo (`test.yml`
       already passes the secrets)
   - [x] One currency for everything (`currency`, ECB rates from frankfurter.app)
   - [x] Total per board and per batch (`boards: 1,5,10,100`), per build (default and
         each variant), minimum orders, multiples and price breaks included. Per part
         and batch: the supplier chosen by the user, else the cheapest with stock
   - [x] Comparison page `sourcing.html` in the artifact: all offers per part, pick
         one, totals update; downloads the selection file and a purchase list per
         supplier. The selection lives in the board repo as `kicad-hub-sourcing.csv`
         (`Part,Supplier,SKU`), read by the CI
   - [x] Warn on not found, out of stock for the largest batch, bad lifecycle, an
         LCSC code that doesn't match the MPN, and a chosen offer no longer available
   - [x] Example board (EUR, LCSC + JLCPCB): 47 of 48 parts priced, €26.06 for one
         board, €8.09 each for 100. R5/R7 are out of stock at LCSC but JLCPCB has 17M
   - [ ] Run Mouser / Farnell / DigiKey with real keys and fix what the real
         answers show
3. **Ready-to-order package — generic, any fab house**
   - [x] One zip in standard formats every fab accepts, no vendor lock-in, built on
         every run and attached to a GitHub Release on tag `vX.Y`:
     - Gerber X2 (+ `.gbrjob`) and Excellon drill (PTH/NPTH split, drill map)
     - IPC-D-356 netlist, so the fab can run its electrical test against the design
     - Assembly: BOM (CSV with MPN, manufacturer, quantity, references, DNP) and
       pick & place (CSV, mm, top/bottom)
     - Fab notes (`README.txt`): board name, revision, layer count, thickness,
       stackup, finish, min track/space and drill, generated from the KiCad project
     - Optional ODB++ / IPC-2581 (KiCad exports both) for fabs that prefer them
   - [x] File names with board name + revision; checksum list inside the zip
   - [x] Fab notes warn when the smallest features used are below the project rules
         (example board: vias with a 0.00001 mm drill)
   - [x] Confirmed on GitHub: tag `v0.0.1-test` → release with
         `RoyalBlue54L-Feather-v0.0.1-test-fab.zip` (666 KB)
   - [x] Fab profiles as an **optional** layer on top (`fab-profile: jlcpcb |
         pcbway | eurocircuits …`): only renames columns/files and applies that
         fab's DRC rules. Default: `generic`
     - `fab-profiles/<name>/rules.kicad_dru` (values and source URL/date from each
       fab's public capabilities page) + `profile.json`; JLCPCB gets
       `assembly/jlcpcb/` (BOM with LCSC, CPL Top/Bottom). PCBWay and Eurocircuits:
       rules only (no BOM template or class-independent limits we could verify)
     - 2026-10-29: written from the fabs' pages; exercised by CI on the example
       board with `fab-profile: jlcpcb`
     - JLCPCB silkscreen-to-pad rule dropped (owner decision, 2026-10-29): the fab clips
       silkscreen itself and the rule alone gave ~200 findings on the example board
4. **Checks the ERC doesn't do** (cheap — do with 1)
   - [x] Every part has MPN, footprint and datasheet (except `DNP` / not-in-BOM);
         configurable with `required-fields`, `A|B` alternatives (`MPN|LCSC`)
   - [x] Capacitors have a voltage rating field (or a value like `10uF 16V`)
   - [x] DRC against the project's own rules by default; a fab profile can add that
         fab's rules (`.kicad_dru`): second DRC on a copy of the project, own line in
         report / PR comment / portal, never affects `strict`
   - [x] Report missing fields as a list in the job summary and PR comment
         (example board: 42 of 59 parts, mostly datasheet and capacitor voltage)
5. **Variants** — same design, different builds (e.g. the same board with or
   without an optional sensor)
   - [x] KiCad 10 native variants: names in `.kicad_pro` (`schematic.variants`),
         overrides per symbol instance in the schematic (`(variant (name …) (dnp yes)
         (field …))`). Input `variants: auto | list | none`
   - [x] One BOM and pick & place per variant in the fab package (`assembly/<variant>/`).
         Pick & place filtered with the schematic's per-variant DNP, because
         `kicad-cli pcb export pos --variant` reads DNP from the PCB, which may not
         be updated yet
   - [x] Report: per variant, fitted parts, parts not fitted / fitted only there and
         changed fields
   - [x] Example board: variant `lite` (no debugger: U5, U6, Y2, C18, C20 DNP; C10
         10uF as a field-change test)
   - [x] Variant as a dimension in the PR BOM diff: each variant compared with the same
         variant on the base (when the base has it), table per variant in the PR comment
   - [x] Warn when a variant changes a part's value but keeps its MPN or LCSC code (the
         order would bring the old part; example: lite's C10)
   - [x] Schematic vs PCB variant check (DNP/attributes/values per variant), shown in the
         report; requirement `variants_in_sync` (2026-10-30). `scripts/variant_sync.py`
         reads the .kicad_pcb as text (footprint `attr`, and `(variant (name …) …)` nodes if
         the board has them) and compares with the BOMs; variants are only compared when the PCB
         has per-variant data. The fab notes warn when the pick & place disagrees with the
         PCB. The example board has none (KiCad 9 format): default in sync, `lite` not checked
   - [x] Variant selector in the portal viewer (DNP marked on PCB and schematic, variant
         values in the Selected panel) — 2026-10-30: picker in both toolbars, kept in the URL
         (`?variant=`), data embedded per build from `variants.json` and the per-variant BOMs
         (`scripts/variants-view.js`)
6. **Datasheets**
   - [x] `datasheets/index.html` in the artifact linking every part to its datasheet
         (URL and/or offline copy)
   - [x] Datasheet column as a clickable link in the KiBot HTML BOM and the iBOM
   - [x] Local datasheets resolved and copied into the artifact, so the package is
         self-contained: paths in the Datasheet field (`${KIPRJMOD}` or relative), and
         files in datasheet folders matched by MPN/value, family names included
         (`S-82A2A_B_C.pdf` → `S-82A2AAA-A8T2U`). Offline copy even when a URL exists
   - [x] Check that every datasheet link or file exists: 404/410/DNS = broken,
         sites that block bots (403, timeouts) = unverified, not counted as broken
   - [x] Generic parts (R, C, test points, holes, fiducials…) don't need a datasheet
         (`datasheet-optional-refs`)
   - [x] (Phase 3) open the datasheet from the selected part in the web viewer
         (side panel, "Selected")
7. **Before/after images in the PR comment, with the changes highlighted**
   - [x] Render every schematic sheet and PCB layer (copper, silkscreen, outline) of
         both branches with `kicad-cli … export svg` (PCB in black and white, same
         page for both sides) and rasterize them (`rsvg-convert`)
   - [x] Pixel diff (`scripts/visual_diff.py`, PIL + numpy in the KiBot image):
         Before | After cropped to the changes, unchanged dimmed, removed in red,
         added in green, an orange box around each changed area; small changes zoomed in
   - [x] Only the sheets/layers that changed; a full-page overlay is linked too
   - [x] Images embedded in the PR comment. They are committed to the branch
         `kicad-hub-images` (`pr-<N>/`, replaced on each push) and linked by commit,
         so older versions of the comment keep working; without `contents: write`
         (e.g. PRs from forks) they stay in the artifact only (`visual/`)
   - [x] Confirmed on GitHub with a demo PR (kicad-hub #3, 2026-10-29: R5 value and
         position → nRF54L15 sheet, F.Cu and F.Silkscreen)
   - [x] Clean up `kicad-hub-images` folders of closed PRs: workflow
         `kicad-hub-cleanup.yml` (on PR close, or by hand with a PR number), in the
         template and in this repo
   - [x] Reuse the engine for phase 4 (visual diff in the portal)

## Phase 3 — Web portal (~2–3 days)
- [x] Static page per branch, release (`releases/<tag>/`) and PR (`pr-<N>/`) on GitHub
      Pages, plus a front page listing them (`scripts/portal.py`, `scripts/portal.html`).
      Published to the `kicad-hub-site` branch as a single commit replaced on every
      run (`--force-with-lease`, retried), so zips and PDFs don't pile up in history
- [x] KiCanvas viewer embedded: all schematic sheets and the PCB. Checked with the
      KiCad 10 example (2026-10-29); KiCanvas is alpha, loaded from kicanvas.org
- [x] Report, interactive BOM, BOM, supplier comparison, datasheets and downloads
      (fab zip, schematic PDF, BOM and offers CSV) on each page
- [x] PR comment links to the PR's page ("Open this design in the browser")
- [x] Cleanup workflow removes a closed PR's page and updates the front page
- [x] Pages enabled on `kicad-hub-site` in this repo (2026-10-29)
- [x] Layout like the mockup (2026-10-29): dark top bar with check status, viewer
      with a side panel (clicked part with nets, datasheet and supplier offers;
      layers; checks; downloads), PCB fitted to the board, Top/Bottom, layer list
      with presets, schematic sheet picker opening on the root sheet
- [x] Version control in the portal: version picker (branches, releases, PRs),
      "Changes vs <base>" tab on PRs (BOM diff + before/after images), links to
      the commit history
- [x] Independent review of the UI (three blind reviewers, 2026-10-29): fixed the
      viewer height on laptops, the "rev" pill showing the PR merge hash (now only
      the title-block revision or tag), the front-page table, sheet names, report
      HTML sanitised (DOMPurify), KiBot banner removed, tab scrolled into view on
      phones. KiCanvas, marked and DOMPurify vendored and pinned (`scripts/vendor/`)
- [ ] 3D view (KiCanvas has none; maybe a render on releases)

## Phase 4 — Visual diff (~1–2 days)
- [x] Before/after images of the changed sheets and layers in the portal's
      "Changes" tab (same engine as 2b.7)
- [x] Interactive compare in the "Changes" tab (2026-10-29): both versions of each changed
      page (rendered by `visual_diff.py`, same crop) with Swipe, Fade, Side by side and
      Changes (red/green) modes, wheel zoom and drag pan. Chosen over two synced KiCanvas
      viewers: no more KiCanvas internals, works for schematic and every PCB layer
- [ ] Overlay the two versions in the KiCanvas viewer itself (selectable parts)

## Phase 5 — Comments pinned on the design
The only piece no existing tool provides. A small web app on top of KiCanvas:
clicking a component creates a PR review comment through the GitHub API
(e.g. "U12 (x, y): missing decoupling").

- [x] Prototype (2026-10-29, `scripts/pins.js`, loaded by the portal on PR pages only):
      **Comment** button on the PCB and Schematic tabs, click a part (its position) or
      any point (camera `screen_to_world`) and write a note. Posted as a PR conversation
      comment through the REST API with a hidden `kicad-hub-pin` marker
      (`ref, x, y, layer, page, sheet, sha`) and an `?at=x,y&ref=…#pcb` link back to the
      page; fine-grained token (Pull requests: write) kept in `localStorage`, "Forget
      token" button, sent only to `api.github.com`; without a token the comment is
      copied and the PR opened. The PR's comments are read on load (paginated, token
      optional) and listed in a "Comments" card (author, part, text, GitHub link);
      clicking one selects the part or zooms to the point and turns the board to the
      pin's side. Numbered markers are drawn over the viewer (`world_to_screen`,
      repositioned when the camera changes). Comment text is escaped, never rendered
      as HTML. Confirmed in a browser by the owner (2026-10-29): comment posted without a
      token (copy and paste on the PR), read back, numbered marker on the board.
      Fixed after that test: a part selected just after the click is taken (the form
      showed "free point"); the form closes on its own when the pasted comment comes
      back (checked when the page gets the focus again).
- [ ] After the prototype: replies and resolve from the page, review comments on the
      Changes diff, pins on releases (read-only), follow a part that moves between
      commits

Wanted (owner, 2026-10-29), no longer optional. It is a software project in its own
right: start with a prototype on the PR portal page.

## Phase 7 — Plug and play
Owner, 2026-11-17: kicad-hub is tedious to set up, and someone with no software
background should be able to start working with it, and later commit, branch and merge,
without a terminal. Counted that day: nine manual steps and two waits from an empty
repository to a working portal, and about five minutes per run (the owner's board).

**Two doors, one engine.** Working alone: a KiCad plugin (button → checks, BOM, prices,
viewer and fab package in the browser; no account, no git, no terminal). Working with
others: GitHub, as today, with a setup of three steps. Both run the same code.

### A — Short GitHub setup (small; no change of architecture)
- [x] **`project-dir` optional** (2026-11-17): without it the action uses the only
      `.kicad_pro` in the repository (hidden folders and the output folder are not
      searched); none or several is an error that says what to do. `scripts/detect.py`,
      unit tests in `tests/` (new `unit` job in `test.yml`), and `test.yml` itself no
      longer passes `project-dir`. Confirmed by the CI runs of PR #48 and of `main`
- [x] **Link to the Pages settings** in the report when Pages is not serving the portal,
      with the branch to choose (2026-11-17). Pages can't be turned on by the workflow
      token, so one click stays
- [x] **Quickstart** at the top of the README: add one file, wait for the run, turn on
      the portal (2026-11-17)
- [x] **Manual section 9, "Without the command line"**: the same flow with GitHub Desktop
      (put a project on GitHub, branch, commit, PR, merge, tag) (2026-11-17). Written from
      the application's documented menus, not walked through: the owner should follow it
      once on a new project and correct what differs
- [x] **"Workflow permissions" is no longer a setup step** (manual 2.5, 2026-11-17): the
      workflow declares the permissions it needs, so the setting only matters when an
      organisation forbids write tokens. To confirm on a new personal repository with
      the default (read-only) setting
- [x] **Release v1.4.0 and move `v1`** (2026-11-17, with the new Release workflow): the
      template and the Quickstart use `@v1` with no `project-dir`, which v1.3.0 did not
      accept
- [ ] **Template repository** with the "Use this template" button, kept in sync with
      `template/` (needs a new repository: the owner creates it)

### B — One engine (large)
- [x] **Spike on the owner's Windows PC** (2026-11-17, read-only, run from a session on
      that PC). KiCad 10.0.5 in `C:\APP\Kicad10` (not under Program Files; a 7.0 beside
      it). Its own Python is 3.11.5 with `pcbnew`, `wx`, `requests` and a working
      `python -m pip`, and it sits next to `kicad-cli.exe`. PIL, numpy and cairosvg are
      there but were added with pip a month after KiCad was installed (their `INSTALLER`
      says pip), so **a stock KiCad should be assumed not to have them**; `yaml` is not
      there. No `rsvg-convert` and no Docker, on Windows or in WSL. `bin\` has
      `cairo-2.dll`. Git 2.55 with LFS on Windows; git in WSL has no LFS.
      `kicad-cli` 10.0.5 exports, among others: `sch` bom, netlist, pdf, svg; `pcb`
      gerbers, drill, pos, ipcd356, ipc2581, odb, pdf, svg, stats
- [x] **First piece of the engine: `kicad_hub.py checks`** (2026-11-17): ERC, DRC and
      the DRC with a fab's rules, with the KiCad installed on the PC or with the Docker
      image (`scripts/kicad.py` hides which one). The action's "ERC / DRC" and "DRC vs
      fab rules" steps are now one call to it. `kicad-cli` is found by itself: a given
      path, `KICAD_CLI`, the PATH, next to the running Python (KiCad's own), the usual
      install folders. Tests with a fake `kicad-cli` in `tests/test_engine.py`.
      **Run with the real KiCad 10.0.5 on the owner's Windows PC** (2026-11-17, with
      KiCad's own Python, from a clone on `C:`): it found `kicad-cli.exe` by itself and
      gave the same numbers as CI on the example board (ERC 5 errors and 13 warnings, DRC
      237 and 46, 408 violations with the jlcpcb rules), in 79 s with the fab DRC and
      22 s without; no dialog, no path trouble. It found one bug, fixed: a run without
      `--fab-profile` showed the fab DRC of the run before (old reports are now removed
      first). Also fixed after it: a wrong profile name stops before any check, and the
      tests no longer assume Linux (7 of 29 failed on Windows: `os.getuid`, and a fake
      `kicad-cli` Windows could not start). Awaiting a second run of the tests on Windows
- [x] **Second piece: `kicad_hub.py bom`** (2026-11-17): the per-part BOM, one per design
      variant (`variants.json`) and, with `--base <commit or branch>`, the same from that
      commit for the diff (a PR's target in CI with `--fetch`; `main` or any commit on a
      PC, where the working tree is what gets compared, committed or not). The action's
      "Per-part BOM" step, 60 lines of bash and `jq`, is now one call. `bom_virtual.py`
      is a function too. Tests in `tests/test_engine.py` with real git repositories
- [x] **Third piece: `kicad_hub.py datasheets` and `sourcing`** (2026-11-17): the engine
      runs `datasheets.py` and `sourcing.py` on the BOMs it wrote (no KiCad needed), and
      the action's two steps call it. **Supplier keys on a PC** come from the environment
      or from a personal file outside the repository (`%APPDATA%\kicad-hub\keys.env` on
      Windows, `~/.config/kicad-hub/keys.env` elsewhere; lines `NAME=value`, only the
      supplier key names are read, the environment wins). A supplier that fails is still
      a warning, and now leaves no old `sourcing.json` behind
- [x] **Fourth piece: `kicad_hub.py package`** (2026-11-17): the fab package. Gerbers,
      drill, IPC-D-356, BOM and pick & place of the default build and of each variant
      (and the fab's own layout with a profile), fab notes, the schematic vs PCB check,
      checksums and the zip, which no longer need `sha256sum`, `zip` or `jq` (Windows has
      none). The action's longest step, 80 lines of bash, is one call; the engine sets
      its outputs. `fabnotes.py` runs with a Python that has `pcbnew`: the image's in CI,
      on a PC the one beside `kicad-cli` (found by itself, or `--kicad-python`).
      Tried on the owner's PC: no dialog (see the second run below)
- [x] **Fifth piece: `kicad_hub.py requirements`** (2026-11-17): the requirements check
      from the engine. In CI it still runs inside the image, with PyYAML. On a PC,
      where KiCad's Python has no PyYAML, `requirements.py` reads the file with
      `scripts/yaml_subset.py`: the plain entries the file is made of (`key: value`,
      numbers, text, lists), and anything else YAML allows is refused with its line
      number, never guessed. Tested against PyYAML on the example's and the template's
      files, and with `import yaml` made to fail
- [x] **Sixth piece: `kicad_hub.py report`** (2026-11-17): the markdown report (the PR
      comment and the job summary) from whatever the other steps left in
      `<out>/reports`; a file a step did not write (not run, or no board yet) is left
      out and its section skipped, as before. It finds the fab zip in `<out>/package/`,
      passes the profile's rules file for the fab DRC table (see "Language of local
      reports"), adds the report to the job summary and sets the step outputs the strict
      mode reads, without `jq`. The action's "Report" step is one call. On a PC:
      `report --base-ref main` after `bom --base main`; `run` will pass it by itself
- [x] **Seventh piece: `kicad_hub.py portal`** (2026-11-17): the design portal page. On a
      PC it builds the working tree's page in `<out>/portal/<branch>/` (label, commit, board
      revision and the GitHub repository from git and the board; "+ local changes" when the
      project has uncommitted edits) and the site around it (front page, builds list, viewer
      scripts), so it opens with `python -m http.server --directory .kicad-hub/portal`;
      pages of other branches built earlier stay listed. In CI the action's three page
      builds (the build, the history snapshot, the PR commit snapshot) call it with `--site`
      and everything they passed before; nothing is guessed from git there. Publishing to
      the site branch stays in the action (GitHub only). Checked in Chromium on the example
      board: viewer (schematic and PCB) and front page work from the local server. Limits:
      without a GitHub `origin` the "on GitHub" and commit links point to `local/<board>`;
      the page has no KiBot outputs (schematic PDF, BOM HTML, iBOM) until KiBot is optional
- [x] **Language of local reports** (2026-11-17): on a PC `kicad-cli` writes its messages
      in the system's language (Spanish there, with a decimal comma: `0,0500 mm`), in CI
      in English. The report grouped the fab DRC violations by reading English text
      (`(rule '…'`), which a Spanish KiCad writes as `(regla '…'`. Now
      `scripts/drc_groups.py` groups them by the violation's `type` (the same in every
      language) and by the fab rule's name, found quoted in the text: the names come
      from the profile's `.kicad_dru` and KiCad never translates them. The row shows the
      title as `kicad-cli` wrote it, so a local report reads "Ancho de anular: JLC min
      annular ring". Violations of no fab rule (e.g. a netclass clearance) are now one row
      per type instead of one per measured value. Tests in `tests/test_drc_groups.py` use
      the strings of KiCad 10's Spanish translation (`translation/pofiles/es.po`). No other
      script reads `kicad-cli`'s text: the rest uses the JSON's `severity` and counts
- [x] `kicad-hub run`: the rest of the sequence that was bash inside `action.yml`
      moved to `scripts/kicad_hub.py`, one step per pull request so CI stayed green, in
      the action's order (pieces above). **`kicad_hub.py run`** (2026-11-17) does them all
      on a PC: ERC/DRC (+ fab DRC), BOMs compared with `main` (else `master`; `--base`
      to choose, `none` for no comparison), datasheets, prices, fab package,
      requirements, report and portal, each step titled in the terminal, then a summary
      with where the report and the portal are. `--skip` leaves out datasheets, sourcing,
      package, requirements or portal (e.g. no network). The action keeps calling the
      steps one by one: it has GitHub-only steps between them. The visual diff, the page
      renders and the KiBot outputs stay bash in the action until the two items below (no
      PIL or `rsvg-convert` locally; KiBot optional). Tried on the owner's PC in the third
      run below
- [x] **Second run on the owner's PC** (2026-11-17, KiCad 10.0.5 and its own Python,
      Windows git): all 73 tests pass on Windows (2 skipped: a Linux-only one, and the
      comparison with PyYAML, which KiCad's Python lacks). `checks`, `bom --base HEAD`,
      `datasheets`, `sourcing`, `package --fab-profile jlcpcb` and `requirements` all
      ended by themselves, with the same results as CI on the example board (ERC 5/13,
      DRC 237/46, 408 jlcpcb violations, 48 and 43 fitted parts, 6 datasheet links,
      6 of 7 requirements, the same fab warning). **`package` did not hang**: 65 s, and
      the "font not found" message came out as a line of text, no dialog. The base
      worktree was removed and no temporary file was left. Only finding, fixed: the
      `bom` summary counted not-fitted rows ("59 parts" for 48 fitted)
- [x] **Third run on the owner's PC: `run`, `report`, `portal`** (2026-11-18, KiCad
      10.0.5): 100 tests pass on Windows; `run` gives the same numbers as CI, the fab DRC
      rows read in Spanish with the same counts ("Ancho de anular: JLC min annular ring 35"),
      the report says "No BOM changes" against `main`, and the local portal serves its
      pages, design files and viewer (all HTTP 200 from `python -m http.server`). `run`
      takes 40 s, 29 s with `--skip sourcing,datasheets`. **It hung once**: `fabnotes.py`
      showed the "Font 'Ubuntu Sans' not found" message in a modal Windows window ("Message",
      OK button) and waited, until the 600 s limit; it happened in 2 of 4 runs, the second
      run before had none. Fixed (#62): `fabnotes.py` sends wxWidgets' log to stderr
      before and after importing `pcbnew`, and the engine stops it after 300 s with an
      error that says why, so a step can no longer hang. Also from that run: the
      datasheet line now counts a link that could not be checked as found, as the report
      does ("6 found (1 link not checked)" instead of "5 found ... 1 not checked")
- [x] **Fourth run on the owner's PC: the fix works** (2026-11-18, the commit of #62,
      KiCad 10.0.5 open on the PC as before): 101 tests pass on Windows; five `package`
      runs (5-6 s each) and one full `run` (35 s) with no "Message" window at all, watched
      by a script that only logged windows; the font message of `fabnotes.py` came out as
      a line of text. With KiCad's Python, `wx.Log.SetActiveTarget(wx.LogStderr())` is
      accepted and `import pcbnew` keeps it. No file or process left behind. Not explained:
      the first test run took about 21 minutes while `unittest` reported 31.7 s; repeated,
      it took 35 s
- [x] From the third run, small: the cost is in `run`'s final summary ("Cost of the parts:
      $53.74 for one board, $26.13 each for 10", 2026-12-22); the portal's pages carry the
      board's name in the browser's tab (already so in v1.7.0)
- [x] Before/after drawings **without PIL, numpy or `rsvg-convert` in local mode** (#80,
      2026-12-22): `kicad_hub.py changes [saved | incoming | conflict]` exports the
      sheets and layers of both versions with `kicad-cli` and `scripts/changes.py` compares
      the SVGs piece by piece, not pixel by pixel (they are flat lists of strokes; only the
      date differs between two exports of the same file): in both, only before, only after,
      and where. Sharp at any zoom; a copper zone that was filled again shows only where its
      shape differs. The app shows it ("See what changed" before saving, "See it" for what
      others sent, "See both" before keeping one side). On the owner's 95-part board: 4 s
      with the schematic and the board changed, 1 s when a version was drawn before (kept in
      `.kicad-hub/cache/drawings/`, the last 8). The markup is rebuilt from numbers, never
      copied, so a repository can't put a script in the app. CI keeps its PNG renders.
      Not drawn, and the window says so: thickness, rules, net names, hidden properties.
      Left: the same in the local portal's compare page, if anyone asks for it
- [ ] KiBot optional (see decisions): schematic PDF from `kicad-cli sch export pdf`, BOM
      HTML from our own script, iBOM only where its generator is available
- [x] `kicad-hub serve`: a small local server for the portal (it can't load its JSON and
      KiCad files from `file://`), used by the plugin; the quick ERC/DRC and BOM run is
      `status` (phase 7E)
- Not in local mode (GitHub only): the PR comment, pinned comments, the activity page's
  PRs and reviews, publishing the portal, releases

### C — KiCad plugin (medium, after B)
Research of 2026-11-21 (KiCad docs and the 10.0.5 source): KiCad's older plugin interface
(SWIG, `pcbnew.ActionPlugin`) is deprecated since 9.0 and already gone from the nightly
builds; it stops working in KiCad 11. The IPC API plugins (`plugin.json`, kicad-python) are
the current way: each action runs as its own process (KiCad doesn't freeze during a run),
and it can ask KiCad for the open project's folder and the path of `kicad-cli`. In 10.0
their buttons are in the PCB editor (the schematic editor's API can't tell the project's
folder); the user has to tick Preferences → Plugins → "Enable KiCad API" (off by default);
on install KiCad makes a Python environment for the plugin and pip-installs kicad-python
from PyPI (needs network once; broken environments reported on Windows). A KiCad
developer wrote that KiCad 11 will not ship Python any more.

- [x] **Fab notes without `pcbnew`** (2026-11-21): `scripts/board_file.py` reads the
      `.kicad_pcb` (a documented s-expression format) with plain Python, and `fabnotes.py`
      takes the design rules from the `.kicad_pro`. Same numbers as pcbnew on the example
      board (size from the Edge.Cuts outline with its strokes, layers, thickness, tracks,
      vias, pads, assembly counts), checked by `tests/test_board_file.py`. The engine runs
      it with its own Python, so no step needs KiCad's Python or `pcbnew` any more, the
      Windows "font not found" window can't happen there, and `--kicad-python` is gone.
      `kicad-cli pcb export stats` was not used: its JSON keys and numbers come out in
      the PC's language ("58,52 mm")
- [x] **A thin IPC API plugin**, PCB editor (2026-11-21, `plugin/`): a "kicad-hub" button
      asks KiCad (kicad-python) for the open board's project folder and `kicad-cli`, runs
      `kicad_hub.py run` at the top of the project's git repository (else in the project
      folder) and shows a progress page in the browser that turns into the design portal at
      the end, or shows the end of the log on an error. The portal is served by
      `kicad_hub.py serve` (new): 127.0.0.1 only, any free port, reused by the next press,
      stops after an hour without requests. `.kicad-hub/` is kept out of git through
      `.git/info/exclude` (local, never committed) unless `.gitignore` already has it.
      Child processes start with no console window on Windows. `run` writes
      `.kicad-hub/run.json` (where the portal page is) for the plugin. The ZIP for the
      Plugin and Content Manager is made by `scripts/build_plugin.py` (`metadata.json`
      with `"runtime": "ipc"`, the plugin, the engine) and attached to every release.
      Tests with a stand-in for KiCad's API (`tests/test_plugin.py`).
      **Tried on the owner's PC** (2026-11-22, KiCad 10.0.5, the owner's 95-part board):
      it works (ERC, DRC, BOM equal to `main`, fab package, the server on 127.0.0.1 only,
      no console windows, git status untouched, the kicad-python 0.7.1 KiCad installed).
      177 s in all: ERC/DRC/BOM 16 s, datasheet links 121 s, prices 7 s, package 28 s,
      report 5 s. Merged (#66, 2026-11-25). Found then and fixed with 7E's first
      subsystem: the engine's log broken by the Windows code page (now UTF-8 mode), and
      the report counting unchecked datasheet links once by part and once by link.
      Still open: a `GET /main/$$:0:$$` 404 when the portal opens (probably the viewer's
      scripts)
- [x] **"Put it on GitHub"** in the desktop app (v1.9.0, 2026-12-22; was the "Prepare for
      GitHub" button of the plugin). Two steps: *Create it on GitHub* opens GitHub's own page
      with the name and "private" filled in (no token in the app, as decided), and the
      address pasted becomes the folder's `origin`; every version is sent. A tick, on by
      default, saves the template's two workflows as a version of their own, with the
      repository's main branch and, with several boards in it, this one's `project-dir`.
      For a project already on GitHub without them: *Check it on GitHub too*. Refused: a
      repository that is not empty, unsaved work, a change's branch; never over a workflow of
      the user's; when GitHub says no, nothing is left half done and its reason is said in
      plain words (also for Send for review, where a protected branch used to read "press
      Update"). Not written: the rest of the template (requirements, issue forms, README).
      Tried in the real app on Linux with git sending `github.com` to a local folder; not
      against GitHub itself
- [ ] Distribution: the ZIP is built on each release (done, see above); then a merge
      request to gitlab.com/kicad/addons/metadata. The price lookups count as "commercial
      services" there: write to plugins@kicad.org before submitting (the owner)
- [ ] Before KiCad 11: where the engine's Python comes from when KiCad ships none
      (the plugin's own environment, made by KiCad, is the likely answer)

### E — Desktop app beside KiCad (large; owner, 2026-11-25)
The owner's commission (spec "kicad-hub de escritorio: encargo" and its mockup, both
claude.ai artifacts of the owner): a window that sits beside KiCad and tells, in plain
English, what is left before the board can be ordered. Tauri 2 (HTML/CSS) with an
embedded Python running the same engine; the plugin's button only brings the window to
the front. Look: a PCB (mask green, gold pads; pads as the indicators, sentences instead
of labels), fonts Bricolage Grotesque, Figtree and DM Mono, five themes (Classic green,
Deep blue, Purple, Red, Matte black) of 18 colours each, one file per theme. v1: watch the
project folder and check on every save (~16 s); one sentence of status and five
indicators (Schematic, Board, In sync, Parts, Datasheets); the "To tidy up" list, what
stops an order first; **Show in KiCad** (select and zoom, only select when zooming
fails); **Prepare the order** for the slow steps (datasheet links, prices, package); full
window or a ~400 px strip beside KiCad, remembering the last one. Later: Save version
(7D), the official catalogue, "Prepare for GitHub". One branch and one PR per subsystem;
merged only when the owner says; the owner's Windows PC session tries each build.

- [x] **1 · The quick check in plain words** (#67, 2026-11-28): `kicad_hub.py status` runs ERC,
      DRC with the board against the schematic, the BOM against `main` and the field and
      datasheet checks (no network) and writes `.kicad-hub/status.json`: the headline
      ("No errors. Six small things left to tidy up."), the five indicators with a note
      each, and the rows to tidy up, errors first. `scripts/status.py` makes the sentences
      from each violation's type (about 150 kinds of ERC and DRC, taken from KiCad 10's
      own list), from the board file (what each item is: a part's name, a pad, a GND
      track) and from the project's references, never from KiCad's text, which comes in
      the PC's language; only the lengths are read from it (the last two: needed, found).
      Many of one kind make one row ("183 holes are too small"). Each row has the ids
      KiCad needs to select it, and the footprints of its parts. Its reports go to
      `.kicad-hub/quick/`, apart from `run`'s. The BOM of `main` is exported once per
      commit and kept in `.kicad-hub/cache/`. 9 s on the example board in Docker.
      Also: datasheet links found working are remembered for a week
      (`.kicad-hub/cache/datasheet-links.json`, `run` on a PC), the engine's log in UTF-8
      on Windows, unchecked links counted as links everywhere
- [x] **2 · Show in KiCad** (#69, 2026-11-28): `app/python/show_in_kicad.py`, run by
      the core with the app's Python, takes a row's ids from `status.json`, finds them on
      the board open in KiCad (`Board.get_items_by_id`), selects them and runs
      `common.Control.zoomFitSelection`; when the zoom fails it only selects. When none of
      the ids is on the board any more, or the row comes from the schematic, it selects
      the footprints of the row's parts. It says in plain words what to do when KiCad is
      closed, its API is off, no board or another board is open. The answer shows under
      the row; in the strip the whole row is the button. Tried for real: KiCad 10.0.4's
      PCB editor on a virtual display, the app's button on "183 holes are too small"
      selected the 183 vias in KiCad; a pad and 14 overlapping footprints too. Needs
      Preferences → Plugins → "Enable KiCad API" in KiCad
- [x] **3 · The app** (#68, 2026-11-28, `app/`): Tauri 2. The page (`app/ui/`, plain
      HTML/CSS/JS, no build step) follows the mockup: the headline, the five pads (a ring
      with a check when fine, a filled pad with the count, a square pad for errors so they
      differ by shape too, a dashed ring when not checked), the list, errors first with
      "Fix before ordering". Five theme files of 18 colours; the three fonts bundled (SIL
      OFL), so it works offline. Full window (1280×860) or the 400 px strip down the
      right-hand side of the screen (one page, two layouts below 720 px), remembered with
      the project and the theme. The core (`app/src-tauri/`, Rust) watches the project
      folder: only `.kicad_pcb`, `.kicad_sch`, `.kicad_pro` and `.kicad_dru`, not hidden
      folders (`.kicad-hub-base/`, where the engine checks out `main`, set off a second
      check when it was watched) nor `*-backups`, and checks 1.5 s after the last write;
      a save during a check gets one more check after it. It runs `kicad_hub.py status`
      with no console window and reads `.kicad-hub/status.json` directly: no web server.
      Tried for real on Linux (Xvfb) on the example: a check at start, a check after a
      save and none after that, the strip on the right edge, back to the full window,
      the mode remembered; `cargo check` for Windows passes. Tests: the page in Chromium
      (`app/tests/ui.test.mjs`, 10 tests, every theme in both layouts) and the core
      (`cargo test`), in CI's new `app` job. Tried on a
      real Windows on 2026-12-22 (see 7D, "The whole round on a real Windows")
- [x] **4 · Prepare the order** (#70, 2026-11-28): the button runs `kicad_hub.py run
      --skip portal` (datasheet links, prices and stock, fab package, requirements, report);
      the card shows each step in plain words ("Getting prices and stock… (step 4 of 7)"),
      then the gold card of the mockup: cost per board for each batch, the parts short on
      stock for the largest one ("JLCPCB has 1 of 200", from a new `short` list in
      `sourcing.json`), which suppliers priced it and which need a key, the fab package
      with *Show the fab package* (the file manager) and its "check before ordering"
      warnings, the datasheet links that could not be checked. `run` writes it all to
      `.kicad-hub/order.json` (`status.order()`); a quick check follows, so links found
      broken join the list. The strip has the button and one line ("One board: $53.74 ·
      5 short on stock · fab package ready"). Never at the same time as a quick check (both
      use `.kicad-hub-base/`). Tried for real in the app on the example: 32 s, prices from
      LCSC and JLCPCB ($29.01 one board, $10.18 each for 100), three parts short for 100
      boards, the package and its via-drill warning
- [x] **5 · Installer** (#71, 2026-11-28): `app/scripts/bundle_python.py` puts the
      official embeddable Python 3.13 for Windows (SHA-256 checked) in the app, with
      kicad-python and its Windows wheels (31 MB unpacked); `tauri.windows.conf.json`
      ships it. `.github/workflows/app.yml` builds the NSIS installer on a Windows runner
      (per user, no admin rights) after checking that the bundled Python loads kicad-python
      and runs the engine; it runs on pull requests that touch the app (the installer is
      the run's artifact) and the Release workflow calls it and attaches
      `kicad-hub-app-<version>-windows-setup.exe`. One window only: a second launch brings
      the first to the front, and `--project <folder>` switches it to that project (tried
      on Linux). The plugin's button opens the app on the board's project when the app is
      installed, else does what it did. Not signed: Windows SmartScreen warns on first run

- [x] **6 · Parts: where each part goes** (#76, 2026-12-20; owner: "una BOM
      inteligente donde vea cada componente dónde va en la PCB"). A Parts section in the
      app, like an interactive BOM but local and without KiCad: the board drawn from the
      `.kicad_pcb` (`scripts/board_view.py`, plain Python: the Edge.Cuts outline joined into
      one filled shape, every footprint's pads in board coordinates and its courtyard),
      top or bottom (mirrored, as seen from below), beside the BOM grouped by part in the
      order an assembler works (capacitors, resistors, … connectors; not fitted last).
      Pointing at a line lights its parts up on the board with their references; clicking a
      part on the board finds its line; a search box filters by reference, value,
      footprint or part number; a tick per line marks it placed for hand assembly (kept
      on that computer), with "Placed 12 of 48"; *KiCad* on each line selects those parts
      in KiCad. The drawing is made on every quick check (`.kicad-hub/quick/board-view.json`,
      64 KB for the example's 71 footprints and 428 pads). Tried in the app on the example

- [x] **Review of the app after v1.6.0** (#77, for v1.7.0, 2026-12-22; owner: "revisa lo hecho
      hasta ahora"), with the engine run on the owner's real board (108 footprints) and
      each failure reproduced before fixing it:
      - a file changed on both sides left the user stuck: KiCad can't open a board with
        git's conflict marks, the check failed and the "Keep mine / Keep theirs" dialog
        never showed. `status` now says `"state": "conflict"` without calling KiCad;
      - an unexpected error in the engine left the previous result on screen as if it were
        today's; now it is a failed check, and Save version still works after one;
      - an order prepared before a change of the board still said "Fab package ready":
        status and order carry a fingerprint of the design (`design`), and the card says
        "The board has changed since this was prepared";
      - on Windows (by reading, tests now run there in CI): *Show the fab package* passed
        explorer a path it doesn't take, and the strip's bottom went under the taskbar;
      - picking the repository's folder finds the only board below it; a project at the top
        of a repository with others is the one checked; git's advice lines are not shown as
        the error ("press Update, then send again" instead); a wrong folder no longer looks
        like a failure of the open project; no downloads of 3D models (LFS) to read main's
        BOM; a checkout left by a stopped run no longer blocks the comparison;
      - found by the tests on Windows on their first run: the bundled Python could not run
        `sourcing.py` since #75 (never released: no prices), and the plugin took the
        wrong project folder when Windows gives its short path; network folders too;
      - "sits on top of" only when prints touch, "is too close to" when there is a gap;
        Parts: a ring around each part pointed at, and short footprint names.
      - on a PC where git had no name set, *Start keeping versions* asked for it and then
        said "already keeps versions" for ever; why an order stopped was gone in seconds.
      Decision (owner, 2026-12-22): Save version, Send for review and Update only look at the
      board's files: its folder, and the libraries its tables name outside it. The rest of the
      repository (firmware, documents) is counted in one line, never saved nor waited for

### D — Versions and review without the terminal (medium to large, after B and C)
Done in the desktop app (owner, 2026-11-28: "sigue con la 7D"), one action per PR.

- [x] **Save version** (#72, 2026-11-28): `status` now says what changed since the
      last saved version: the files in plain words ("Board", "Schematic, Power sheet",
      "3D model · new") and the parts added, removed or changed (the BOM of the last
      commit, exported once per commit and cached like main's). KiCad's own working files
      are never listed, even where the repository does not ignore them: its local history
      (`.history/`, a repository of its own since KiCad 10), backups, locks, autosaves.
      The app shows "You have changed three files since the last saved version (744cb38)"
      under the list and a *Save version* button there and in the sidebar; the dialog
      shows the files and parts and asks "What did you change?"; the core commits exactly
      those files. Git's name and e-mail are asked once when git has none (kept in that
      repository's settings). A folder that is not a repository gets *Start keeping
      versions*: `git init` (branch main), the template's `.gitignore`, a first version.
      Without Git: a sentence saying to install Git for Windows. Tried for real in the app
      on the example repository. The before/after images of sheets and layers in the
      dialog are left for later (they need the renders, CI-only today)
- [x] **Start a change, Send for review, Update, Accept change** (#73, 2026-11-28;
      owner: pull requests in the browser, "dale"). The app keeps no GitHub token:
      signing in is Git's (Git for Windows asks in the browser), and the pull request is
      created and merged on GitHub's own pages, where its checks show.
      *Start a change* asks what the change is and makes a branch of it ("Move the USB
      connector" → `move-the-usb-connector`, accents dropped); unsaved work comes along.
      *Send for review* pushes the branch and opens GitHub's "compare" page to create the
      pull request (on main it only pushes). *Update* fetches and brings the new versions
      (fast-forward, else a merge); a file changed on both sides is kept from one side,
      chosen per file ("Keep mine" / "Keep theirs", or "Cancel the update"), because
      KiCad files can't be combined line by line. *Accept change* opens the change's pull
      request on GitHub, to merge it there once the checks are green; *Back to main*
      switches back and brings main up to date. Send for review and Update refuse while
      there is unsaved work. Where you are shows above the buttons ("On the change
      "move-usb" · 2 versions not sent for review yet"); `status` gives the branch, the
      GitHub repository, versions ahead and behind (as of the last fetch: no network on
      every save) and the files in conflict. After an update or a switch the app says to
      reopen the project in KiCad: KiCad's behaviour with files changed under it is not
      checked yet. Tested with real git against a local remote standing in for GitHub
      (`cargo test`: a change sent, an update with the board changed on both sides);
      Start a change and Back to main tried in the app
- [x] **Updates that lose nobody's work** (#78, 2026-12-22). Tried first with KiCad
      10.0.4's real windows and with git on the example board, and it was worse than thought:
      - KiCad does not notice that a file it has open changed on disk: no warning, and its
        next save puts the old file back, so what others did is undone and git shows it as
        the user's own change. *Update*, *Back to main* and the choice of sides now ask to
        close the board or the schematic first, only when those files are going to change.
        Known from KiCad's lock files (`~riego.kicad_pcb.lck`, there while an editor is
        open). A crash leaves them behind: "KiCad is already closed" goes on;
      - git joined two versions of a board without a word when they had changed different
        lines (two parts put on the same spot by two people: both there). Boards, schematics,
        symbols and footprints are now always kept from one side (`merge=binary` from an
        attributes file of the app's, `.kicad-hub/gitattributes`; the repository and the
        user's git settings are not touched). GitHub's own merge button still joins lines:
        that is why *Update* on a change now also brings what main got meanwhile;
      - the app asks GitHub for news when a project opens and every ten minutes (`git fetch`,
        never a sign-in window; still no network on a save), and `status` says who changed
        what (`versions.incoming`). Under the headline, also in the strip: "Ana also changed
        the board on GitHub… press Update before you go on";
      - no side is chosen beforehand in the conflict dialog ("Keep mine" was), and it says
        whose the other one is.
      Tried in the real app on Linux with two copies of the example and a local remote; the
      lock files were KiCad's own names, KiCad itself not open at the same time
- [x] **The whole round on a real Windows** (2026-12-22; owner: "haz tú todas esas cosas").
      A GitHub Windows Server 2025 machine with KiCad 10 and the installer built from #80,
      both open on the example board in a folder with a space and an "ñ", the app's own
      buttons pressed by Playwright and the parts moved through KiCad's API. All ten steps
      pass: the app finds KiCad and checks the board, Show in KiCad selects, a part moved
      and saved is seen by itself and drawn (5 s), Save version, Start a change, Send for
      review, Update stops while KiCad has the board open and goes on once it is closed,
      and "See both" before keeping one side. The test is in the project since the
      same day (owner: "sí, añade la prueba de Windows"): `app/tests/windows/real.mjs`, run
      by hand before each release from *Actions → Windows, for real*.
      Not covered: signing in to GitHub (a local repository stood in for it) and the
      owner's own PC. Seen there: when KiCad fills the copper zones again, small changes all
      over the board join into one frame almost as big as the board (fixed, next item)
- [x] **The page, reviewed by using it** (v1.9.0, 2026-12-22; owner's yes to all of it).
      Versions is a section beside Status and Parts, also in the strip (it was at the bottom
      of Status, four screens down on a board with errors); the list is two, "Fix before
      ordering" and "To tidy up"; errors have a colour of their own (two more variables per
      theme) besides the square pad; rows that read the same are one ("… (3 places)",
      `status.once`), and a pad with errors counts only the errors, as the headline does.
      Parts: a wide board goes over the list and stays in view, and names are never cut in
      the middle of a word. Theme is a small button. The keyboard: every render keeps the
      focus, Tab stays inside a dialog, and closing it goes back to what opened it
- [x] **The app in Spanish** (v1.9.0, 2026-12-22). Decided: the engine, the core and the page
      go on speaking English, and the page changes each text for its translation as it makes
      it (`app/ui/language.js`, with the sentences in `app/ui/es.js`). One without a
      translation stays in English. The language is the system's, with a button beside the
      theme. What people wrote and the names of files are never translated. Four tests look
      for a sentence without Spanish: the engine's (all its tables, some 2700), the core's, the
      guides' and whatever the other tests show. Another language is another file like
      `es.js`. The installer, the report and the portal are still in English
- [x] **How to fix it** (v1.9.0, 2026-12-22): under each row, two or three steps with the
      keys and menus of KiCad 10 and a drawing of how it is and how it should be
      (`app/ui/guides.js`, about 30 guides for over 100 kinds of row). A test asks for a guide
      for every kind the engine gives, except a short list of rare ones. The names of the
      menus were compared with KiCad 10.0.4's own
- [x] **What it really costs** (v1.9.0, 2026-12-22). The card gave the price of the parts
      under "What it costs to build", which made a board look like $1.57. Now it says they
      are the parts, and adds having 5 boards made, with the parts soldered by the fab or by
      you (`scripts/making.py`). Decided: only JLCPCB's **published** prices, in
      `fab-profiles/jlcpcb/prices.json` with their pages and the day they were read; what it
      does not publish (boards over 100 × 100 mm or of 6 layers, shipping, taxes) is said, not
      guessed, and a button opens its quote. When the prices change, only that file does
- [x] **Go back to an earlier version** (v1.9.0, 2026-12-22; owner: "haz las mejoras
      propuestas menos la 5", four of the five proposed: this, how to fix each error, the real
      cost and Spanish; not signing the installer). "Earlier versions" in Versions: each one
      with what changed since (`changes since:<commit>`) and "Go back to this one", which
      saves the design as it was then as one version more. What was not saved is saved first,
      so nothing is ever lost and no question about it is asked. Only the design's files
      (`DESIGN`): not the firmware, the documents or `.github`. Tried in the real app
- [x] **A board made with it, as a newcomer would** (#85, v1.9.0, 2026-12-22; owner: "hazte
      un proyectillo casero de una PCB básica usando la herramienta, para depurarla como lo
      haría un humano"). A USB-C night light of 13 parts, KiCad 10.0.4, with a beginner's
      mistakes (CC2 unconnected, a track forgotten, no part numbers), used through the real
      app with clicks and keys: from the welcome screen to a change sent for review. What
      stumbled, and is fixed: "Every part is in stock" with a connector that no shop had;
      twenty seconds of the page contradicting what was just done ("Version saved" beside
      "This folder doesn't keep versions yet"): `kicad_hub.py versions` runs before each
      check; "Wait for the check to finish" when saving: the app waits by itself; a folder
      with several projects now offers them; frames around texts nobody touched (KiCad draws
      some symbols twice, in one version and not in the next) and around a via added on a
      zone, where nothing was seen (now a ring); the answer of an action pushed the page
      down under the pointer and never left; Enter and Ctrl+Enter in the save dialog; the
      same part without a datasheet, one row; Open on GitHub, and no Send with nothing to
      send. Not tried: KiCad's own window, and the real GitHub
- [x] **Frames where the change is** (#81, for v1.8.1, 2026-12-22; owner: "arregla el recuadro").
      Reproduced with KiCad 10.0.4 on the example: C25 moved 1.5 mm and the zones filled
      again gave one frame of 55 x 26 mm on six layers. KiCad draws the arcs of a zone with
      other corners each time it fills it: thousands of corners differ, 95 % of them less than
      0.01 mm from the old edge. Now a corner of a filled shape counts when it is more than
      0.05 mm away from the other version's edge (a pad moved a hair still counts), near
      places are joined by the board's size and not the paper's, and layers with nothing to
      see are not pages: the window says how many. The same board: the first frame is C25's,
      6.7 x 4.7 mm. Found on the way: in browsers newer than that Windows machine's WebView2,
      all the copper in both versions was painted green, as added (a CSS rule that no longer
      reaches inside `<use>`); v1.8.0 has it
- [ ] Sign-in through Git for Windows (browser login and LFS included)
- Before starting: the owner tries KiCad 10's own Version Control menu (commit, switch
  branch, default remote, file status icons; push, pull and merge not confirmed) to see
  how much it already covers. Until D exists, manual section 9 (GitHub Desktop) covers it

## Improvements to what's done
Picked by the owner (2026-10-29):

- [x] **UTF-8 locale in every container** (2026-11-13). Real-use bug: on the owner's board
      the CI DRC reported 270 clearance errors that a local DRC did not show. Every net of the
      netclasses with non-ASCII names (`Señal`, `Alimentación`) was checked with the clearance
      of another class, as if the names had collapsed into one; classes with ASCII names were
      fine. The image runs with a POSIX locale, so kicad-cli now gets
      `-e LANG=C.UTF-8 -e LC_ALL=C.UTF-8` in every `docker run`.
- [ ] **DigiKey**: run it with real keys (Product Information V4) and fix what the
      real answers show (Mouser and Farnell confirmed with real keys on 2026-10-29)
- [ ] **Pinned comments**: reply and resolve from the portal, read-only pins on
      releases, pins that follow a part when it moves between commits
- [ ] **Activity**: rebuild the snapshots of older commits (a manual workflow over a
      commit range), so they also get "Open design" and "Compare with parent"
- [x] **Compare the commits of a pull request** (owner, 2026-11-06). Real-use trigger: in the
      owner's board repository a user had to open a throwaway PR just to get a snapshot of an
      older commit of another PR and compare the two. Done 2026-11-06 (awaiting a check on a
      real board): every push to a PR publishes a light snapshot of its head commit at
      `pr-<N>/commits/<sha7>/` (input `pr-commits`, default the newest 20 per PR, `0` = off;
      `portal.py build --kind commit --pr N`, pruned by `index --keep-pr-commits`, removed with
      the PR's page by the cleanup workflow, which also rebuilds `builds.json`; the PR page
      replaced on each push keeps its `commits/` folder). The PR page gets a **Commits** tab
      (strip of pushes with comment counts, click A and B, `compare.html?embed=1` inline with a
      summary), `compare.html` groups them per PR, and the **Activity** page was reworked: events
      (PRs, reviews, comments, issues, releases) interleaved in the graph, *Show* checkboxes, A/B
      selection bar with Compare, greyed commits without snapshot, and a side panel with the commit
      message, its PR (description, comments, review comments, pinned board comments) and the
      issues it mentions with their comments (GraphQL, the workflow token; `issues: read` needed in
      private repos). `activity-details.json` carries the texts so `activity.json` stays light.
      Chosen: snapshot of the head of each push (not every commit of a push), built from the PR
      merged into its base like `pr-N/`, so it includes what the base had at that time.
      Mockups approved by the owner; the mockup's "parts moved" count needs placement data the
      CI doesn't export yet, so the summary shows BOM changes and pages that differ instead
  - [ ] Rebuild snapshots for PRs pushed before the feature (a manual workflow over a PR's
        commits), and an "N parts moved" count from the PCB placement
- [ ] **Electrical requirements** (max current, voltage derating…): need data the CI
      doesn't produce yet
- [ ] **Template repository**: make the board template a GitHub template repository
      ("Use this template" button). Now part of phase 7A
- [x] **Cross-probing PCB ↔ schematic**: Show in schematic / Show on PCB for parts and nets,
      optional sync mode (requested by the owner on 2026-10-30, from the commercial-platform
      review; done 2026-10-30). Stock KiCanvas cannot pick pins, labels or wires, so at first
      a net in the schematic was marked with rings and reached from the selected part: see the
      next item, which replaces that
- [x] **Click a net in the schematic** (owner, 2026-10-30): a click on a wire, bus, junction,
      label, power symbol or pin picks its net, highlighted natively on the sheet (the rest
      dimmed) and on the other sheets, with Show on PCB and Sync. Done in a **fork of
      KiCanvas** (https://github.com/JMcordobamendez/kicanvas, branch
      `feat/schematic-net-select`, pinned in `scripts/vendor/README.md`): it builds the
      schematic's connectivity (wires, junctions, labels by scope, power symbols, sheet pins,
      bus members, invisible power pins), names nets like KiCad as far as reasonable, picks
      items, highlights nets (`viewer.highlight_net`) and has unit and viewer tests.
      Chosen over a netlist exported in CI: it works on every page with no extra CI step, and
      a net of the board is its schematic net by the pins on its pads, not by name. The fork
      also reads a `kicad-cli sch export netlist` (`viewer.apply_netlist(text)`) to take KiCad's
      own names: not wired in CI yet, add it if the names matter. Checked in a real browser
      through the "Docs screenshots" workflow (`xprobe` page) on the example board.
      Names against the board's on the example board: 66 of 68 nets with pins get the name
      the board has (the 2 left are bus nets, UART.RX / UART.TX).
      Limits: nets that run through bus entries are not tied to their bus (only bus members
      by name), ties between drivers of the same priority are broken alphabetically, local
      power symbols are treated as global, and a click on a part's pin picks the net, not
      the part
      Also (2026-10-30): the Comment and Measure placement modes ignore net picks (a click
      while placing a pin or measuring does not highlight a net), and the highlight is easier to
      see on a whole-sheet view (vivid yellow, thicker strokes, soft halo, bigger junction dots)
  - [ ] **Exact net names from KiCad**: publish the `kicad-cli sch export netlist` from CI
        and apply it with `viewer.apply_netlist` so the names are KiCad's (bus nets
        UART.RX / UART.TX currently differ)
- **Variant limits** (owner, 2026-10-30), see 2b.5:
  - [ ] *In progress* (`feat/variant-viewer`): variant selector in the portal viewer —
        parts not fitted marked on the PCB and the schematic, the variant's values in the
        Selected panel, `?variant=` links
  - [ ] *In progress* (`feat/variant-sync-check`): schematic vs PCB check per variant
        (DNP, attributes, values), in the report and as a requirement
  - Boards that differ physically (another outline, stackup or layout) are a new PCB,
    not a variant: see "Long-lived customer branches" below
- **Long-lived customer branches** (owner, 2026-10-30): a board in `main` reworked for one
  customer lives in its own branch (e.g. `customer/acme`), taken from `main`, never
  merged back, while `main` keeps maturing. Already works: PRs into that branch are
  checked against it, Compare can show it against `main`, Activity draws it as its own
  lane. To do:
  - [ ] Template workflow runs on those branches too (a `customer/**` pattern), so each
        gets its portal page
  - [ ] History per long-lived branch (snapshots and timeline, not only `main`)
  - [ ] Releases per customer: tags like `acme-v1.0` → release, fab zip and portal page
        named after the customer
  - [ ] A standing "vs main" view on the branch's page (BOM, sheets, layers)
  - [ ] Feature branches off a customer branch (e.g. `feature-1` from `customer/acme`):
        a PR into `customer/acme` is already checked against it (BOM diff, visual
        changes, Changes tab); make it explicit in the docs and let Compare pick any two
        branches or builds (customer branch vs its feature, vs `main`, vs a release)
  - [ ] Drift indicator: "`main` has 23 commits this branch doesn't, 4 touch the PCB", with
        the list, to decide what to carry over (by hand or cherry-pick: KiCad files merge
        badly). Only-assembly differences belong in KiCad variants on `main`, not a branch

From the first real use (owner's private board, 2026-11-06):

- [x] **Noise cut** (done 2026-11-06, branch `fix/real-use-noise`): the portal link is
      replaced by an explanation when GitHub Pages is not serving the repository
      (`scripts/pages_status.py`: API 404 or another source = disabled; no permission =
      unknown, link kept); datasheet links that time out get one retry with a longer wait and
      are reported as "not checked" in one compact line, apart from broken ones (404…; no
      cross-run cache: a cache entry can't be overwritten, so it would need a key per URL
      list and gain little over the retry); lifecycle warnings only when the status hits an
      offer the totals use or several suppliers agree, otherwise a note in `sourcing.html`;
      BOM diff rows ordered by importance with Datasheet URL changes folded into a collapsed
      list; a note when the workflow uses `@main` (a branch ref) instead of a tag
- [x] **A supplier is "failed" only when all its lookups fail** (2026-11-17). Real-use bug
      (PR comment of kicad-hub #54): the report said "not used: Mouser (failed)" and, two
      lines below, that 7 parts came from Mouser. One failed request marked the whole
      supplier as failed, although its other requests had returned offers; the likely
      trigger was Mouser's limit of 30 requests per minute after several CI runs in a row
      (not confirmed from the logs). Now lookups and failures are counted per supplier
      (`scripts/supplier_status.py`): `ok`, `partial (3 of 40 lookups failed: <error>)` or
      `failed (<error>)` when every lookup failed; `sourcing.json` also carries the two
      counts. The report lists a partial supplier with those used, "Mouser (3 of 40 lookups
      failed)", and `sourcing.html` shows it in the warning colour. A lookup refused for a
      rate limit (HTTP 429, or Mouser's "calls per minute" error, read from the body of an
      error status too; not the quota per day) gets one retry after 10 s, at most 3 per
      supplier and run, so a quota that stays spent adds about 30 s at worst. Tests in
      `tests/test_sourcing.py`: the real `sourcing.py` and `report.py` with canned Mouser
      answers. **Not seen yet against Mouser's real rate-limit answer**: its status code and
      text are taken from what is known of the API, so check the first real case
- [ ] **Layout progress in PR comments**: unrouted-items trend between pushes, kept apart
      from real DRC errors (a board being routed shows hundreds of unconnected items that
      are not errors)
- [ ] **Real JLCPCB order cost**: PCB + assembly + extended-part fees (basic/extended flag
      per part) on top of the components price
- [ ] **Board card in the report**: size, layers, part count, single/double sided, minimum
      track and drill against the chosen fab profile
- [ ] *Under study*, **automatic placement hints** (warnings only): decoupling or input
      capacitor too far from its IC, missing copper keepout under module antennas,
      estimated length of power-class nets before routing, no test points on power nets

## Later
- [ ] GitLab port (GitLab CI + Pages + merge requests) for self-hosted teams
- [ ] Microcontroller pin map from the schematic (GPIO → net) as a table and a
      `pinout.h`, so firmware and board don't drift apart
- [ ] Notifications (e.g. Telegram) when CI finishes or a release is published
- [ ] 3D render output (slow, low value per push: maybe only on releases)

## Ideas from commercial platforms
Reviewed against the public docs of a commercial cloud platform for PCB design
(2026-10-29). Chosen ones, in order:

- [x] **Timeline in the portal**: a page per commit on `main` (or a listed range), and
      compare any two versions (e.g. release 1.0 vs 1.2), not only a PR against its base.
      Done 2026-10-29: light snapshots of the last `history` (default 10) commits of `main`
      under `/history/<sha>/`, History view on the front page, `compare.html` with BOM diff
      and client-side compare of the page renders every build now stores; awaiting a check
      on a real push to `main`
- [x] **Requirements in the repo**: a YAML/Markdown file of requirements (max current,
      voltage rating, part count, cost per board…) checked by CI against ERC, DRC,
      BOM and sourcing, with a pass/fail table in the report. Done 2026-10-29:
      `kicad-hub-requirements.yaml` (13 check types, see README), `scripts/requirements.py`,
      table in the report, count in the portal's Checks panel; failures fail the job
      only with `strict`. Electrical limits (max current…) need data we don't produce yet.
- [x] **Approval flows on GitHub**: part requests and design reviews as Issue forms,
      PR review rules and environments (documented recipes in the template, no engine
      of our own). Done 2026-10-29: issue forms, `CODEOWNERS.example`, opt-in
      release environment and `template/docs/approvals.md`
- [x] **Activity page** (visual branch history, PRs, reviews, comments, pushes): `activity.html`,
      a dependency-free SVG lane graph of the last `activity` (default 500) commits of all
      branches and tags next to a feed of PRs, reviews, comments, merges, pushes and releases,
      with filters and links to the portal's snapshots and compare page. Data from git and the
      GitHub GraphQL API (`scripts/activity.py`); who pushed comes from a push log kept in the
      site branch, so it only covers pushes since it was installed. No e-mail address is ever
      published (owner decision). Done 2026-10-29, awaiting a check on a real push to `main`
- [x] **Net navigation and measuring in the viewer**: highlight a net, jump between
      its pads, measure distances. Depends on KiCanvas (alpha). `scripts/viewer-tools.js`:
      a **Nets** card (search over every net, net buttons in the Selected card, a click on
      a track too) highlights the net with KiCanvas's own `highlight_net` and dims the copper;
      Prev / Next pad walks its pads ("U3 pad 12 · 3 of 18"); **Measure** (PCB and schematic)
      draws distance, dx and dy between two clicks or taps, snapping to pad centres on the
      PCB; Esc clears; exclusive with the Comment mode of `pins.js`. Not in the schematic:
      net highlight (KiCanvas has none). Done 2026-10-29, awaiting a check in a real browser
- [ ] **Sharing private boards**: a way to show a private repo's portal to people
      without access (e.g. a password-protected or expiring static export)
- [x] **Target price per part** (last): optional column in `kicad-hub-sourcing.csv`,
      warn when the chosen offer is above it. Done 2026-10-29: `Target` column, report table,
      editable in `sourcing.html`, `max_above_target` requirement
- [ ] *Under study:* **versioned component library**: a KiCad library in its own repo
      with tags, a lifecycle field (planned / production / obsolete) and a where-used
      index across board repos

Not planned: fab house comments on a release, BOM health score, STEP comparison between revisions, compliance and
end-of-life data (paid sources), MCAD plugins, PLM integration.

## Before going public
- [x] License: MIT (2026-10-29)
- [x] Documentation and a working example board
- [x] Third-party trademarks: no other vendors' names in the repo or its About; the
      name kicad-hub is kept with a "not affiliated with the KiCad project" note
- [x] Tags `v1.0.0` and moving `v1`; examples use `@v1`
- [x] Repository public (2026-10-29)
- [x] User manual: docs/manual.md (2026-10-29); pinned comments section with a
      screenshot (2026-10-30)

## Decisions so far
- **A desktop app after all, beside KiCad** (owner, 2026-11-25): it replaces the "not a
  desktop application" of 2026-11-17 below. The plugin worked, but a ZIP install, one
  button and a browser page of jargon were not plug and play. Tauri 2 (exe 4.3 MB, NSIS
  installer 1.3 MB, ~13 MB with the embeddable Python, measured on the owner's PC; WebView2
  ships with Windows). GitHub stays the door for working with others.
- **kicad-python inside the app's installer** (owner, 2026-11-27): Show in KiCad needs
  kicad-python; the installer bundles it with the app's own Python (~5 MB more), so the
  app works alone, without the plugin. Bundled when the app is built, never pip-installed
  on the user's PC. KiCad's API still has to be turned on in its preferences.
- **The app reads `.kicad-hub/` directly** (owner, 2026-11-25): no local web server for
  the app (no open port, no process left behind). The plugin's `serve` stays for the
  plugin's portal until the app replaces it.
- **Local mode depends only on what a stock KiCad ships** (2026-11-17, from the spike):
  `kicad-cli` and a Python with the standard library (KiCad's own today; no `pcbnew`
  needed since 2026-11-21). No PIL, numpy, `rsvg-convert` or Docker (the owner's PC has
  no Docker at all), and nothing installed with pip by kicad-hub. Whatever needs more
  (pixel comparison of renders) is done in the browser or stays a CI-only extra.
- **The KiCad plugin uses the IPC API** (owner, 2026-11-21): the older interface stops
  working in KiCad 11. The owner accepts that **KiCad itself** makes the plugin's Python
  environment and pip-installs kicad-python from PyPI when the plugin is installed: it
  is KiCad's own, visible mechanism for every plugin of this kind, not kicad-hub
  installing things behind the user's back. Buttons in the PCB editor first.
- **Releases with a button** (2026-11-17): `.github/workflows/release.yml`, run by hand
  with the version, tags the head of `main`, moves the major tag and creates the GitHub
  Release from `docs/releases/vX.Y.Z.md`. No terminal needed (it came up when v1.4.0 had
  to be published from a session that could not push tags). The tests of a release are
  those of its commit on `main`: a tag pushed by a workflow does not start `test.yml`.
- **Plug and play: two doors, one engine** (2026-11-17): a KiCad plugin for working
  alone and GitHub for working with others, both on one Python engine (phase 7). **Not a
  desktop application**: it would need code signing on Windows and macOS, installers and
  updates, and it would lose what the project is for (the PR comment, a portal others open
  with a link). **Not Docker or `pipx` as the way in**: on Windows they need WSL, admin
  rights and a terminal. *Desktop app: overruled by the owner on 2026-11-25, see above.*
- **KiBot becomes optional with the engine** (2026-11-17, takes effect with phase 7B):
  it is made for Linux, so in local mode the schematic PDF, BOM HTML and iBOM come from
  `kicad-cli` and our own scripts. CI may keep KiBot. Until then "`kicad-cli` first,
  KiBot for the rest" stands.
- **Five actions, not a git client** (2026-11-17): phase 7D adds save version, start a
  change, send for review, update and accept change. *The list of versions and going back
  to one: added on 2026-12-22, a tool that keeps versions "worth going back to" and can't go
  back is half a tool.* Undo, stash and the rest
  stay in GitHub Desktop or in KiCad ("reuse existing tools"; each feature costs more
  than the last, as with the viewer).
- **`project-dir` optional** (2026-11-17): a board repository's workflow needs no
  option. Explicit `project-dir` still wins and is required with several projects.
- **Viewer frozen** (2026-10-30): after schematic net picking (#39) no more viewer
  features (buttons, modes, KiCanvas changes) unless a real use asks for it. Each one
  costs more than the last and adds to the KiCanvas fork to maintain; reviewers who
  need more open the design in KiCad. Fixes are still welcome. Next: try kicad-hub
  on a real personal board and cut the noise it shows, then release.
- **KiCanvas fork for schematic nets** (2026-10-30): the vendored KiCanvas is a build of
  JMcordobamendez/kicanvas (upstream b031159 plus the net features), see
  `scripts/vendor/README.md` to update it. **Not offered upstream**: the maintainer of
  theacodes/kicanvas wrote on 2026-10-14 (PR #201) that he will not accept LLM-assisted or
  generated code, the project has had no commit since 2026-04-29 and PRs from September
  (#198, #200) have no reply, and a feature this size without an agreed issue is against
  its README (file an issue first). The request for it exists (issue #129 "Highlight net",
  open). The owner decides whether to open an issue there or to write a smaller version
  by hand; the code lives in `src/kicad/schematic-nets.ts` and `src/viewers/schematic/`.
- **PR commit snapshots: head of each push, light, 20 per PR** (2026-11-06): the same
  content as `history/` snapshots under `pr-<N>/commits/<sha7>/`, ordered by the time they were
  published (a rebase can't scramble it), cut to the newest `pr-commits` at each publish and
  gone with the PR. Compare, the PR page's Commits tab and the Activity graph all read them
  through `builds.json` (kind `commit`, field `pr`). The Activity side panel's texts live in
  `activity-details.json`, so `activity.json` stays small.
- **Public under MIT, name kept** (2026-10-29): kicad-hub with a non-affiliation
  note. Versions: `vX.Y.Z` tags plus a moving major tag (`v1`) that users pin;
  `main` is development. Tags `v*` run the tests but don't attach the example's fab
  package to a release (only `example-*` tags do, to test releases).
- **Build on GitHub, not on a custom server.** Actions + Pages are free for public
  repos; nothing to host or maintain.
- **Two kinds of repositories.** This repo is the platform (reusable action +
  template). Each board lives in its own repo and calls the action.
- **Reuse existing tools** (KiBot, KiCanvas, Kiri, iBOM) instead of writing our own.
- **`kicad-cli` first, KiBot for the rest** (2026-10-28): ERC/DRC, BOMs and the fab
  package use `kicad-cli` (respects the project's saved settings, stable options);
  KiBot keeps schematic PDF, BOM HTML and iBOM. Small Python scripts on the runner
  glue it together (`scripts/`).
- **Test on a finished board** (2026-10-28): the action is developed against the
  KiCad demo `royalblue54l-feather`, not a board in progress.
- **Developed as a personal project**, with personal designs only.
- **Usefulness over copying commercial platforms** (2026-10-28): BOM diff, cost,
  ready-to-order packages, extra checks, variants and datasheets (phase 2b) come
  before the web viewer polish. Pinned comments on the board (phase 5) were
  optional at first; planned since 2026-10-29 at the owner's request.
- **Fab-house agnostic** (2026-10-28): the release package uses standard formats
  (Gerber X2, Excellon, IPC-D-356, CSV BOM/CPL, fab notes) that any fab accepts.
  Vendor formats (JLCPCB, PCBWay…) are optional profiles, never the default.
- **Web portal needs public repos** (or GitHub Pro): GitHub Pages is free only
  for public repositories.
- **Prices: keyless suppliers by default, users bring their own keys** (2026-10-29):
  LCSC and JLCPCB need no key. Mouser, Farnell and DigiKey use each user's own free
  keys from their repository secrets; the tool never ships or shares keys. RS has no
  public API.
- **Portal on a branch, not the Pages artifact API** (2026-10-29): `actions/deploy-pages`
  replaces the whole site on each deploy, which can't keep a page per PR and
  release. A `kicad-hub-site` branch served by Pages can; one commit, force-pushed.
- **Supplier choice lives in a file in the board repo** (2026-10-29):
  `kicad-hub-sourcing.csv`, made with the comparison page, reviewable in PRs.
- **PR images live in a branch of the board repo** (2026-10-29): a comment can only
  show images with a URL; a `kicad-hub-images` branch needs no extra service and
  works in private repos for anyone who can read the repo.
- **Commercial-platform features, picked by usefulness** (2026-10-29): timeline,
  requirements, approval flows, net navigation, private sharing and
  target price are planned; component library under study; BOM health score, STEP
  diff, paid compliance data, MCAD and PLM integration dropped. Fab comments on releases (a Discussion per
  release) dropped too.
- **Screenshots instead of mockups** (2026-10-29): `docs/screenshots/` holds real
  screenshots of the example board's portal and PR comment, taken in GitHub Actions
  by the "Docs screenshots" workflow (Playwright) on a PR with visual changes; the
  first mockups are gone. Rerun it by hand with a PR number after UI changes.
