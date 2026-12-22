// kicad-hub desktop app: the core behind the page in ../ui.
//
// It remembers the project, watches its folder and, once a save has settled, runs the
// engine's quick check (`kicad_hub.py status`, with the Python bundled with the app) and
// sends the page what the engine wrote to .kicad-hub/status.json. No web server, no port:
// the page talks to this process only (Tauri commands and one "state" event).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

/// The engine's output folder, at the top of the project's repository (as the plugin's).
const OUT: &str = ".kicad-hub";
/// The files whose saving means "check again". KiCad also writes backups and the
/// .kicad_prl (window layout) on save: those don't change the design.
const WATCHED: [&str; 4] = ["kicad_pcb", "kicad_sch", "kicad_pro", "kicad_dru"];
/// How long the files must stay quiet before checking: a save writes several files.
const SETTLE: Duration = Duration::from_millis(1500);
const SIDE_WIDTH: f64 = 400.0;
const FULL: (f64, f64) = (1280.0, 860.0);
const THEMES: [&str; 5] = ["green", "blue", "purple", "red", "black"];

#[cfg(windows)]
const NO_WINDOW: u32 = 0x0800_0000; // CREATE_NO_WINDOW: kicad-cli and git are console programs

#[derive(Serialize, Deserialize, Clone)]
#[serde(default)]
struct Settings {
    project: Option<PathBuf>,
    theme: String,
    mode: String,
}

impl Default for Settings {
    fn default() -> Self {
        Settings { project: None, theme: "green".into(), mode: "full".into() }
    }
}

#[derive(Serialize, Clone, Debug)]
struct Project {
    dir: String,
    work: String,
    name: String,
    #[serde(skip)]
    rel: String,
}

#[derive(Serialize, Clone)]
struct Features {
    show_in_kicad: bool,
}

/// What the page shows.
#[derive(Serialize, Clone)]
struct View {
    project: Option<Project>,
    theme: String,
    mode: String,
    checking: bool,
    problem: Option<String>,
    status: Option<Value>,
    features: Features,
    ordering: Option<String>,
    order: Option<Value>,
    order_problem: Option<String>,
}

#[derive(Default)]
struct Inner {
    settings: Settings,
    project: Option<Project>,
    checking: bool,
    /// The last change of a watched file not checked yet.
    changed_at: Option<Instant>,
    problem: Option<String>,
    watcher: Option<RecommendedWatcher>,
    /// Prepare the order is running: the engine's step now ("Starting" first).
    ordering: Option<String>,
    /// Why the last Prepare the order stopped, until the next one.
    order_problem: Option<String>,
    /// The projects found in the folder last chosen, when it holds several.
    offered: Vec<PathBuf>,
}

type Shared = Arc<Mutex<Inner>>;

// --- settings -------------------------------------------------------------------------------

fn settings_file(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("settings.json"))
}

fn load_settings(app: &AppHandle) -> Settings {
    settings_file(app)
        .and_then(|f| fs::read_to_string(f).ok())
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default()
}

fn save_settings(app: &AppHandle, s: &Settings) {
    if let Some(file) = settings_file(app) {
        if let Some(dir) = file.parent() {
            let _ = fs::create_dir_all(dir);
        }
        if let Ok(text) = serde_json::to_string_pretty(s) {
            let tmp = file.with_extension("json.tmp");
            if fs::write(&tmp, text).is_ok() {
                let _ = fs::rename(&tmp, &file);
            }
        }
    }
}

// --- the project ----------------------------------------------------------------------------

fn quiet(cmd: &mut Command) -> &mut Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(NO_WINDOW);
    }
    cmd
}

/// git: on the PATH, else where Git for Windows installs it.
fn git_bin() -> PathBuf {
    #[cfg(windows)]
    for base in ["ProgramFiles", "ProgramW6432", "LOCALAPPDATA"] {
        if let Some(b) = std::env::var_os(base) {
            let sub = if base == "LOCALAPPDATA" { "Programs\\Git\\cmd\\git.exe" } else { "Git\\cmd\\git.exe" };
            let c = Path::new(&b).join(sub);
            if c.is_file() && quiet(Command::new("git").arg("--version")).output().is_err() {
                return c;
            }
        }
    }
    PathBuf::from("git")
}

const NO_GIT: &str = "Saving versions needs Git: install Git for Windows (git-scm.com), then try again.";

/// Run git in a folder; its output, or its last error line in plain text.
fn git(dir: &Path, args: &[&str]) -> Result<String, String> {
    git_paths(dir, args, &[])
}

/// The same, on the files given: by stdin, as Windows takes 32,000 characters in a command.
fn git_paths(dir: &Path, args: &[&str], paths: &[String]) -> Result<String, String> {
    let mut cmd = Command::new(git_bin());
    cmd.arg("--literal-pathspecs").arg("-C").arg(dir).args(args); // "[1].step" is a name, not a pattern
    if !paths.is_empty() {
        cmd.args(["--pathspec-from-file=-", "--pathspec-file-nul"]);
    }
    let mut child = quiet(&mut cmd)
        .env("GIT_TERMINAL_PROMPT", "0") // there is no terminal: signing in is a window or the browser
        .env("LC_ALL", "C") // its messages in English: some are looked for below
        .stdin(if paths.is_empty() { Stdio::null() } else { Stdio::piped() })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|_| NO_GIT.to_string())?;
    if let Some(mut stdin) = child.stdin.take() {
        use std::io::Write;
        let _ = stdin.write_all(paths.join("\0").as_bytes());
    }
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
    } else {
        Err(git_error(&String::from_utf8_lossy(&out.stderr)))
    }
}

/// The line of git's messages that says what went wrong: its last lines are often advice
/// ("hint: See the 'Note about fast-forwards'…").
fn git_error(err: &str) -> String {
    let lines: Vec<&str> = err.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with("hint:")).collect();
    // GitHub's reason comes before git's own last words ("failed to push some refs", "Could
    // not read from remote repository")
    if let Some(l) = lines.iter().find(|l| l.contains("[remote rejected]")) {
        if let Some((_, why)) = l.split_once(" (") {
            return why.trim_end_matches(')').to_string();
        }
    }
    let gone = ["Repository not found", "does not appear to be a git repository"];
    if let Some(l) = lines.iter().find(|l| gone.iter().any(|g| l.contains(g))) {
        return l.trim_start_matches("remote: ").trim_start_matches("ERROR: ").trim_start_matches("fatal: ").to_string();
    }
    let line = lines.iter().rev().find(|l| l.starts_with("fatal:") || l.starts_with("error:")).or(lines.last());
    let line = line.copied().unwrap_or("git failed");
    line.trim_start_matches("fatal: ").trim_start_matches("error: ").to_string()
}

/// The top of the git repository the folder is in, else the folder itself (as the plugin).
fn work_folder(dir: &Path) -> PathBuf {
    let out = quiet(Command::new(git_bin()).arg("-C").arg(dir).args(["rev-parse", "--show-toplevel"]))
        .stdin(Stdio::null())
        .output();
    if let Ok(out) = out {
        let top = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if out.status.success() && !top.is_empty() && Path::new(&top).is_dir() {
            return PathBuf::from(top);
        }
    }
    dir.to_path_buf()
}

/// The .kicad_pro files in a folder, or else in the folders below it (a repository often
/// keeps the board in hardware/<name>); not in hidden folders nor KiCad's backups.
fn projects_in(dir: &Path, depth: usize) -> std::io::Result<Vec<PathBuf>> {
    let (mut pros, mut folders) = (vec![], vec![]);
    for p in fs::read_dir(dir)?.filter_map(|e| e.ok().map(|e| e.path())) {
        let name = p.file_name().unwrap_or_default().to_string_lossy().to_string();
        if p.extension().map_or(false, |x| x == "kicad_pro") {
            pros.push(p);
        } else if depth > 0 && !name.starts_with('.') && !name.ends_with("-backups") && name != "node_modules" && p.is_dir() {
            folders.push(p);
        }
    }
    if pros.is_empty() {
        for f in folders {
            pros.extend(projects_in(&f, depth - 1).unwrap_or_default());
        }
    }
    pros.sort();
    Ok(pros)
}

/// The projects of a folder that holds several, each in its own folder, to choose from.
fn several(dir: &Path) -> Vec<PathBuf> {
    let pros = projects_in(dir, 4).unwrap_or_default();
    let mut folders: Vec<PathBuf> = pros.iter().filter_map(|p| p.parent().map(Path::to_path_buf)).collect();
    folders.dedup(); // sorted already
    if folders.len() == pros.len() && pros.len() > 1 { pros } else { vec![] }
}

/// The project of a folder the user picked: the one in it, or the only one below it.
fn resolve(dir: &Path) -> Result<Project, String> {
    let mut pros = projects_in(dir, 4).map_err(|e| format!("Can't open {}: {e}", plain(dir)))?;
    let pro = match pros.len() {
        0 => return Err(format!("There is no KiCad project (.kicad_pro file) in {}.", plain(dir))),
        1 => pros.remove(0),
        _ => {
            let some: Vec<String> = pros.iter().take(5).map(|p| plain(p.strip_prefix(dir).unwrap_or(p))).collect();
            return Err(format!("{} holds more than one KiCad project: choose the folder of one ({}).", plain(dir), some.join(", ")));
        }
    };
    let name = pro.file_stem().unwrap_or_default().to_string_lossy().to_string();
    let dir = pro.parent().unwrap_or(dir);
    let dir = fs::canonicalize(dir).unwrap_or_else(|_| dir.to_path_buf());
    let work = work_folder(&dir);
    let work = fs::canonicalize(&work).unwrap_or(work);
    let rel = dir.strip_prefix(&work).map(|r| r.to_string_lossy().replace('\\', "/")).unwrap_or_default();
    // "." for the top itself: with "" the engine looks for a project in the whole repository
    let rel = if rel.is_empty() { ".".to_string() } else { rel };
    Ok(Project { dir: plain(&dir), work: plain(&work), name, rel })
}

/// A path as people read it (no \\?\ prefix from canonicalize on Windows).
fn plain(p: &Path) -> String {
    let s = p.to_string_lossy().to_string();
    if let Some(share) = s.strip_prefix(r"\\?\UNC\") {
        return format!(r"\\{share}"); // a folder on the network
    }
    s.strip_prefix(r"\\?\").map(str::to_string).unwrap_or(s)
}

/// Keep .kicad-hub/ out of git: a line in .git/info/exclude (local, never committed),
/// unless .gitignore already lists it. The same rule as the plugin's.
fn ignore_outputs(work: &Path) {
    let git = work.join(".git");
    if !git.is_dir() {
        return;
    }
    let info = git.join("info");
    for f in [work.join(".gitignore"), info.join("exclude")] {
        if let Ok(text) = fs::read_to_string(&f) {
            if text.lines().any(|l| l.trim().trim_matches('/') == OUT) {
                return;
            }
        }
    }
    let _ = fs::create_dir_all(&info);
    let file = info.join("exclude");
    let mut text = fs::read_to_string(&file).unwrap_or_default();
    text.push_str(&format!("\n# kicad-hub's local outputs (the desktop app)\n{OUT}/\n"));
    let _ = fs::write(file, text);
}

fn read_json(p: &Project, name: &str) -> Option<Value> {
    let text = fs::read_to_string(Path::new(&p.work).join(OUT).join(name)).ok()?;
    serde_json::from_str(&text).ok()
}

fn read_status(p: &Project) -> Option<Value> {
    read_json(p, "status.json")
}

fn view(inner: &Inner) -> View {
    View {
        project: inner.project.clone(),
        theme: inner.settings.theme.clone(),
        mode: inner.settings.mode.clone(),
        checking: inner.checking,
        problem: inner.problem.clone(),
        status: inner.project.as_ref().and_then(read_status),
        features: Features { show_in_kicad: true },
        ordering: inner.ordering.clone(),
        order: inner.project.as_ref().and_then(|p| read_json(p, "order.json")),
        order_problem: inner.order_problem.clone(),
    }
}

fn push(app: &AppHandle, shared: &Shared) {
    let v = view(&shared.lock().unwrap());
    let _ = app.emit("state", v);
}

// --- watching -------------------------------------------------------------------------------

/// Does this change call for a check? A watched file, not in a hidden folder (.git,
/// .kicad-hub, and .kicad-hub-base, where the engine checks out main to compare the BOM)
/// nor in KiCad's backups folder (<name>-backups). Only the part below the project folder
/// counts: the folder itself may be anywhere.
fn matters(path: &Path, root: &Path) -> bool {
    let watched = path.extension().and_then(|x| x.to_str()).map_or(false, |x| WATCHED.contains(&x));
    let inside = path.strip_prefix(root).unwrap_or(path);
    watched
        && !inside.components().any(|c| {
            let c = c.as_os_str().to_string_lossy();
            c.starts_with('.') || c.ends_with("-backups")
        })
}

fn watch(shared: &Shared, dir: &Path) -> Result<RecommendedWatcher, String> {
    let s = shared.clone();
    let root = dir.to_path_buf();
    let mut w = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        if let Ok(event) = res {
            if event.kind.is_access() || event.kind.is_other() {
                return;
            }
            if event.paths.iter().any(|p| matters(p, &root)) {
                s.lock().unwrap().changed_at = Some(Instant::now());
            }
        }
    })
    .map_err(|e| format!("Can't watch the project folder: {e}"))?;
    w.watch(dir, RecursiveMode::Recursive).map_err(|e| format!("Can't watch the project folder: {e}"))?;
    Ok(w)
}

/// Every few tenths of a second: start a check once a save has settled and none runs.
fn ticker(app: AppHandle, shared: Shared) {
    thread::spawn(move || loop {
        thread::sleep(Duration::from_millis(300));
        let due = {
            let i = shared.lock().unwrap();
            match i.changed_at {
                Some(t) if !i.checking && i.ordering.is_none() && i.project.is_some() && t.elapsed() >= SETTLE => {
                    true // check() clears it as it starts: nothing looks settled in between
                }
                _ => false,
            }
        };
        if due {
            check(&app, &shared);
        }
    });
}

fn open_project(app: &AppHandle, shared: &Shared, dir: &Path) -> Result<(), String> {
    let project = resolve(dir)?;
    ignore_outputs(Path::new(&project.work));
    let watcher = watch(shared, Path::new(&project.dir))?;
    {
        let mut i = shared.lock().unwrap();
        i.settings.project = Some(PathBuf::from(&project.dir));
        i.project = Some(project);
        i.watcher = Some(watcher);
        i.problem = None;
        i.changed_at = None;
        save_settings(app, &i.settings);
    }
    check(app, shared);
    Ok(())
}

// --- the engine ------------------------------------------------------------------------------

/// The folder of the files bundled with the app. Without Windows' \\?\ prefix: with it, a
/// path with ".." (the engine's way to its fab profiles) is not found.
fn resources(app: &AppHandle) -> Option<PathBuf> {
    app.path().resource_dir().ok().map(|d| PathBuf::from(plain(&d)))
}

/// The Python that runs the engine: $KICAD_HUB_PYTHON, the one bundled with the app
/// (resources/python), else python3 / python on the PATH (a build from the repository).
fn python(app: &AppHandle) -> PathBuf {
    if let Some(p) = std::env::var_os("KICAD_HUB_PYTHON") {
        return PathBuf::from(p);
    }
    if let Some(res) = resources(app) {
        for c in [res.join("python").join("python.exe"), res.join("python").join("bin").join("python3")] {
            if c.is_file() {
                return c;
            }
        }
    }
    PathBuf::from(if cfg!(windows) { "python" } else { "python3" })
}

/// kicad_hub.py: $KICAD_HUB_ENGINE, the copy bundled with the app, else the repository's.
fn engine(app: &AppHandle) -> PathBuf {
    if let Some(p) = std::env::var_os("KICAD_HUB_ENGINE") {
        return PathBuf::from(p);
    }
    if let Some(res) = resources(app) {
        let c = res.join("engine").join("scripts").join("kicad_hub.py");
        if c.is_file() {
            return c;
        }
    }
    Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join("..").join("scripts").join("kicad_hub.py")
}

/// Run the quick check in the background; the page hears when it starts and ends.
fn check(app: &AppHandle, shared: &Shared) {
    let project = {
        let mut i = shared.lock().unwrap();
        if i.checking || i.ordering.is_some() {
            i.changed_at.get_or_insert(Instant::now()); // once this one ends: they share .kicad-hub-base
            return;
        }
        match i.project.clone() {
            Some(p) => {
                i.checking = true;
                if i.changed_at.map_or(false, |t| t.elapsed() >= SETTLE) {
                    i.changed_at = None;
                }
                p
            }
            None => return,
        }
    };
    push(app, shared);
    let (app, shared) = (app.clone(), shared.clone());
    let (python, engine) = (python(&app), engine(&app));
    thread::spawn(move || {
        let out = Path::new(&project.work).join(OUT);
        let _ = fs::create_dir_all(&out);
        let ask = |what: &str| {
            let mut cmd = Command::new(&python);
            cmd.arg(&engine).args([what, "--out", OUT, "--project-dir"]).arg(&project.rel);
            cmd.current_dir(&project.work).env("PYTHONUTF8", "1").env("PYTHONIOENCODING", "utf-8").stdin(Stdio::null());
            cmd
        };
        if out.join("status.json").is_file() {
            // the versions first, in a second: what was just saved or started is seen at once
            let _ = quiet(ask("versions").stdout(Stdio::null()).stderr(Stdio::null())).status();
            push(&app, &shared);
        }
        let log = fs::File::create(out.join("app.log"));
        let mut cmd = ask("status");
        if let Ok(log) = log {
            if let Ok(err) = log.try_clone() {
                cmd.stdout(log).stderr(err);
            }
        }
        let written = || fs::metadata(out.join("status.json")).and_then(|m| m.modified()).ok();
        let before = written();
        let problem = match quiet(&mut cmd).status() {
            Ok(code) if !code.success() && written() == before => {
                // not even the engine's own "failed" status: the last result is not today's
                Some("The check stopped before it could say why.".to_string())
            }
            Ok(_) => None, // a failed check writes status.json, with what went wrong
            Err(e) => Some(format!("{} could not start: {e}", python.display())),
        };
        {
            let mut i = shared.lock().unwrap();
            i.checking = false;
            i.problem = problem;
        }
        push(&app, &shared);
    });
}

/// Prepare the order: the engine's whole run but the portal (datasheet links, prices and
/// stock, the fab package, requirements, report), ~3 minutes. The page hears each step;
/// at the end it gets order.json and a quick check, so links found broken join the list.
fn prepare(app: &AppHandle, shared: &Shared) -> Result<(), String> {
    let project = {
        let mut i = shared.lock().unwrap();
        if i.ordering.is_some() {
            return Ok(());
        }
        if i.checking {
            return Err("Wait for the check to finish, then try again.".into());
        }
        let p = i.project.clone().ok_or("Choose a project first.")?;
        i.ordering = Some("Starting".into());
        i.order_problem = None;
        p
    };
    push(app, shared);
    let (app, shared) = (app.clone(), shared.clone());
    let (python, engine) = (python(&app), engine(&app));
    thread::spawn(move || {
        use std::io::{BufRead, BufReader, Write};
        let out = Path::new(&project.work).join(OUT);
        let _ = fs::create_dir_all(&out);
        let mut log = fs::File::create(out.join("order.log")).ok();
        let mut cmd = Command::new(&python);
        cmd.arg(&engine).args(["run", "--skip", "portal", "--out", OUT, "--project-dir"]).arg(&project.rel);
        cmd.current_dir(&project.work).env("PYTHONUTF8", "1").env("PYTHONIOENCODING", "utf-8");
        cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
        let problem = match quiet(&mut cmd).spawn() {
            Ok(mut child) => {
                // kicad-cli's messages come on stderr: into the log, so the pipe never fills up
                let err = child.stderr.take().map(|e| {
                    let path = out.join("order-errors.log");
                    thread::spawn(move || {
                        if let Ok(mut f) = fs::File::create(path) {
                            let _ = std::io::copy(&mut BufReader::new(e), &mut f);
                        }
                    })
                });
                if let Some(stdout) = child.stdout.take() {
                    for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                        if let Some(f) = log.as_mut() {
                            let _ = writeln!(f, "{line}");
                        }
                        if let Some(step) = line.strip_prefix("== ") {
                            shared.lock().unwrap().ordering = Some(step.trim().to_string());
                            push(&app, &shared);
                        }
                    }
                }
                let code = child.wait().map(|s| s.success()).unwrap_or(false);
                if let Some(t) = err {
                    let _ = t.join();
                }
                if code { None } else {
                    Some("Preparing the order stopped. Its messages are in .kicad-hub/order.log and order-errors.log.".to_string())
                }
            }
            Err(e) => Some(format!("{} could not start: {e}", python.display())),
        };
        {
            let mut i = shared.lock().unwrap();
            i.ordering = None;
            i.order_problem = problem; // apart from the check's, which starts now
        }
        push(&app, &shared);
        check(&app, &shared);
    });
    Ok(())
}

/// Show a file in the system's file manager (the fab package's zip).
fn reveal(path: &Path) -> Result<(), String> {
    #[cfg(windows)]
    {
        // explorer wants backslashes, and the quotes around the path only: /select,"C:\a b\c.zip"
        use std::os::windows::process::CommandExt;
        let mut c = Command::new("explorer");
        c.raw_arg(format!("/select,\"{}\"", plain(path).replace('/', "\\")));
        return c.spawn().map(|_| ()).map_err(|e| format!("Can't open the folder: {e}"));
    }
    #[cfg(not(windows))]
    {
    let mut cmd = if cfg!(target_os = "macos") {
        let mut c = Command::new("open");
        c.arg("-R").arg(path);
        c
    } else {
        let mut c = Command::new("xdg-open");
        c.arg(path.parent().unwrap_or(path));
        c
    };
    cmd.spawn().map(|_| ()).map_err(|e| format!("Can't open the folder: {e}"))
    }
}

// --- the window ------------------------------------------------------------------------------

/// Full window, or the strip down the right-hand side of the screen, beside KiCad.
fn apply_mode(window: &WebviewWindow, mode: &str) {
    let Ok(Some(monitor)) = window.current_monitor() else { return };
    let scale = monitor.scale_factor();
    let area = monitor.work_area();
    let (pos, size) = (area.position, area.size);
    let _ = window.unmaximize();
    // set_size is the inside of the window: leave room for its title bar and borders, or the
    // bottom of the strip ends up under the taskbar
    let frame = match (window.outer_size(), window.inner_size()) {
        (Ok(o), Ok(i)) => (o.width.saturating_sub(i.width), o.height.saturating_sub(i.height)),
        _ => (0, 0),
    };
    let room = (size.width.saturating_sub(frame.0), size.height.saturating_sub(frame.1));
    if mode == "side" {
        let w = ((SIDE_WIDTH * scale).round() as u32).min(room.0);
        let _ = window.set_size(PhysicalSize::new(w, room.1));
        let _ = window.set_position(PhysicalPosition::new(pos.x + size.width as i32 - (w + frame.0) as i32, pos.y));
    } else {
        let w = ((FULL.0 * scale).round() as u32).min(room.0);
        let h = ((FULL.1 * scale).round() as u32).min(room.1);
        let _ = window.set_size(PhysicalSize::new(w, h));
        let _ = window.center();
    }
}

// --- commands --------------------------------------------------------------------------------

#[tauri::command]
fn get_state(shared: State<Shared>) -> View {
    view(&shared.lock().unwrap())
}

#[tauri::command]
async fn choose_project(app: AppHandle, shared: State<'_, Shared>, title: Option<String>) -> Result<View, String> {
    let picked = app.dialog().file().set_title(title.unwrap_or_else(|| "Choose your KiCad project folder".into())).blocking_pick_folder();
    let Some(folder) = picked else { return Ok(view(&shared.lock().unwrap())) }; // cancelled
    let dir = folder.into_path().map_err(|e| e.to_string())?;
    let shared: Shared = shared.inner().clone();
    let pros = several(&dir);
    if !pros.is_empty() {
        let said = offer(&dir, &pros);
        shared.lock().unwrap().offered = pros;
        return Err(said);
    }
    open_project(&app, &shared, &dir)?; // a wrong folder: said beside the button, the open project stays
    let v = view(&shared.lock().unwrap());
    Ok(v)
}

/// The answer when a folder holds several projects: the page shows them to choose one.
fn offer(dir: &Path, pros: &[PathBuf]) -> String {
    let list: Vec<Value> = pros
        .iter()
        .map(|p| {
            let folder = p.parent().unwrap_or(dir);
            serde_json::json!({"name": p.file_stem().unwrap_or_default().to_string_lossy(),
                               "folder": plain(folder.strip_prefix(dir).unwrap_or(folder))})
        })
        .collect();
    let name = dir.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| plain(dir));
    format!("several:{}", serde_json::json!({"folder": name, "projects": list}))
}

/// One of the projects last offered, by its place in the list: the page never names a path.
#[tauri::command]
async fn choose_offered(app: AppHandle, shared: State<'_, Shared>, index: usize) -> Result<View, String> {
    let shared: Shared = shared.inner().clone();
    let pro = shared.lock().unwrap().offered.get(index).cloned().ok_or("Choose the folder again.")?;
    open_project(&app, &shared, pro.parent().unwrap_or(&pro))?;
    let v = view(&shared.lock().unwrap());
    Ok(v)
}

#[tauri::command]
fn check_now(app: AppHandle, shared: State<Shared>) -> View {
    let shared: Shared = shared.inner().clone();
    check(&app, &shared);
    let v = view(&shared.lock().unwrap());
    v
}

#[tauri::command]
fn prepare_order(app: AppHandle, shared: State<Shared>) -> Result<View, String> {
    let shared: Shared = shared.inner().clone();
    prepare(&app, &shared)?;
    let v = view(&shared.lock().unwrap());
    Ok(v)
}

/// The name and e-mail git writes in each version; asked once and kept in this repository's
/// settings (not the computer's).
fn identity(work: &Path, name: Option<String>, email: Option<String>) -> Result<(), String> {
    for (key, value) in [("user.name", name), ("user.email", email)] {
        if let Some(v) = value.map(|v| v.trim().to_string()).filter(|v| !v.is_empty()) {
            git(work, &["config", key, &v])?;
        }
    }
    let known = |key: &str| git(work, &["config", key]).map(|v| !v.is_empty()).unwrap_or(false);
    if known("user.name") && known("user.email") {
        Ok(())
    } else {
        Err("identity: Who is saving? Git writes a name and an e-mail in each version.".into())
    }
}

/// Save version: commit the files status.json lists as changed, with the user's sentence.
fn ready_to_save(project: &Project, message: &str, name: Option<String>, email: Option<String>) -> Result<(), String> {
    if message.trim().is_empty() {
        return Err("Say in a few words what you changed.".into());
    }
    identity(Path::new(&project.work), name, email)
}

fn save(project: &Project, message: &str, name: Option<String>, email: Option<String>) -> Result<(), String> {
    ready_to_save(project, message, name, email)?;
    let message = message.trim();
    let work = Path::new(&project.work);
    let status = read_status(project).ok_or("Wait for the check to finish.")?;
    let paths: Vec<String> = status
        .pointer("/versions/changed")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(|f| f.get("path").and_then(Value::as_str).map(str::to_string)).collect())
        .unwrap_or_default();
    // the list is from the last check: a new file removed since would stop git ("did not match")
    let paths: Vec<String> = paths.into_iter()
        .filter(|p| work.join(p).exists() || git(work, &["ls-files", "--", p]).map_or(false, |o| !o.is_empty()))
        .collect();
    if paths.is_empty() {
        return Err("Nothing has changed since the last saved version.".into());
    }
    git_paths(work, &["add", "-A"], &paths)?;
    // only these files: not what someone left staged for the firmware's next commit. Git
    // takes no choice of files when it is finishing a merge
    let merging = git(work, &["rev-parse", "--verify", "--quiet", "MERGE_HEAD"]).is_ok();
    git_paths(work, &["commit", "-q", "-m", message], if merging { &[] } else { &paths })?;
    Ok(())
}

const GITIGNORE: &str = include_str!("../../../template/.gitignore");

/// Start keeping versions: a git repository in the project folder (branch main), the
/// template's .gitignore when there is none, and the first version.
fn start_versions(project: &Project, name: Option<String>, email: Option<String>) -> Result<(), String> {
    let dir = Path::new(&project.dir);
    // a repository without versions is one that stopped half way (e.g. to ask for the name)
    if dir.join(".git").exists() && git(dir, &["rev-parse", "--verify", "--quiet", "HEAD"]).is_ok() {
        return Err("This folder already keeps versions.".into());
    }
    if !dir.join(".git").exists() {
        git(dir, &["init", "-q", "-b", "main"])?;
    }
    identity(dir, name, email)?;
    ignore_outputs(dir); // also when the folder's own .gitignore doesn't list them
    if !dir.join(".gitignore").exists() {
        fs::write(dir.join(".gitignore"), GITIGNORE).map_err(|e| e.to_string())?;
    }
    git(dir, &["add", "-A"])?;
    git(dir, &["commit", "-q", "-m", "First version"])?;
    Ok(())
}

#[tauri::command]
async fn save_version(app: AppHandle, shared: State<'_, Shared>, message: String, name: Option<String>,
                      email: Option<String>) -> Result<View, String> {
    let shared: Shared = shared.inner().clone();
    let project = shared.lock().unwrap().project.clone().ok_or("Choose a project first.")?;
    ready_to_save(&project, &message, name, email)?; // asked at once, not after the wait
    if settled(&shared, false)?.dir != project.dir {
        return Err("The project was changed meanwhile: nothing was saved.".into());
    }
    save(&project, &message, None, None)?;
    check(&app, &shared); // the list of changed files is now empty
    let v = view(&shared.lock().unwrap());
    Ok(v)
}

#[tauri::command]
async fn keep_versions(app: AppHandle, shared: State<'_, Shared>, name: Option<String>,
                       email: Option<String>) -> Result<View, String> {
    let shared: Shared = shared.inner().clone();
    let project = shared.lock().unwrap().project.clone().ok_or("Choose a project first.")?;
    start_versions(&project, name, email)?;
    open_project(&app, &shared, Path::new(&project.dir))?; // the repository is the work folder now
    let v = view(&shared.lock().unwrap());
    Ok(v)
}

// --- changes and review (git branches, GitHub in the browser) -----------------------------------

/// A branch name from the user's words: "Move the USB connector" -> "move-the-usb-connector".
fn branch_name(words: &str) -> String {
    let mut out = String::new();
    for c in words.trim().to_lowercase().chars() {
        let c = match c {
            'á' | 'à' | 'â' | 'ä' => 'a',
            'é' | 'è' | 'ê' | 'ë' => 'e',
            'í' | 'ì' | 'î' | 'ï' => 'i',
            'ó' | 'ò' | 'ô' | 'ö' => 'o',
            'ú' | 'ù' | 'û' | 'ü' => 'u',
            'ñ' => 'n',
            'ç' => 'c',
            c => c,
        };
        if c.is_ascii_alphanumeric() {
            out.push(c);
        } else if !out.ends_with('-') && !out.is_empty() {
            out.push('-');
        }
    }
    let out = out.trim_end_matches('-');
    out.chars().take(50).collect::<String>().trim_end_matches('-').to_string()
}

/// The versions part of status.json (what the engine said at the last check).
fn versions_of(project: &Project) -> Value {
    read_status(project).and_then(|s| s.get("versions").cloned()).unwrap_or(Value::Null)
}

fn text(v: &Value, key: &str) -> String {
    v.get(key).and_then(Value::as_str).unwrap_or("").to_string()
}

fn unsaved(v: &Value) -> bool {
    v.get("changed").and_then(Value::as_array).map_or(false, |a| !a.is_empty())
}

const REOPEN: &str = "If KiCad has the project open, close it and open it again to see the new files.";

/// Start a change: a branch for it, from where the user is; unsaved work comes along.
fn start_change(project: &Project, words: &str) -> Result<String, String> {
    let name = branch_name(words);
    if name.is_empty() {
        return Err("Give the change a name, e.g. \"Move the USB connector\".".into());
    }
    let work = Path::new(&project.work);
    if git(work, &["rev-parse", "--verify", "--quiet", &format!("refs/heads/{name}")]).is_ok() {
        return Err(format!("There is already a change called {name}."));
    }
    git(work, &["switch", "-q", "-c", &name])?;
    Ok(format!("You are now working on the change \"{name}\". Save versions as usual, then Send for review."))
}

/// Send for review: push the branch; for a change, the browser opens GitHub's page to ask
/// for the review (the pull request). Signing in to GitHub is Git's (Git for Windows asks
/// in the browser), so the app keeps no token.
fn send_for_review(project: &Project, open: &dyn Fn(&str) -> Result<(), String>) -> Result<String, String> {
    let v = versions_of(project);
    if unsaved(&v) {
        return Err("Save a version first: Send for review sends the saved versions.".into());
    }
    if !v.get("remote").and_then(Value::as_bool).unwrap_or(false) {
        return Err("This project is not on GitHub yet: press Put it on GitHub first.".into());
    }
    let (branch, default, github) = (text(&v, "branch"), text(&v, "default"), text(&v, "github"));
    if branch.is_empty() {
        return Err("Start a change first: there is no branch to send.".into());
    }
    let _turn = github_turn();
    git(Path::new(&project.work), &["push", "-q", "-u", "origin", &branch])
        .map_err(|e| push_error(&e))?;
    if branch != default && !github.is_empty() {
        open(&format!("{github}/compare/{default}...{branch}?expand=1"))?;
        return Ok("Sent. GitHub opens in your browser: press \"Create pull request\" to ask for the review.".into());
    }
    Ok("Sent to GitHub.".into())
}

const CHECKS: &str = include_str!("../../../template/.github/workflows/kicad.yml");
const CLEANUP: &str = include_str!("../../../template/.github/workflows/kicad-hub-cleanup.yml");

/// A repository's address from what the user pastes: the browser's address bar, the green
/// button's (https or SSH), or "ana/riego".
fn repository_address(pasted: &str) -> Result<String, String> {
    const WHAT: &str = "Paste the repository's address, like https://github.com/ana/riego";
    let pasted = pasted.trim();
    let ssh = pasted.strip_prefix("git@github.com:");
    let rest = ssh.unwrap_or_else(|| {
        let p = pasted.strip_prefix("https://").or_else(|| pasted.strip_prefix("http://")).unwrap_or(pasted);
        let p = p.strip_prefix("www.").unwrap_or(p);
        p.strip_prefix("github.com/").unwrap_or(p)
    });
    let mut parts = rest.split(['/', '?', '#']);
    let (owner, name) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""));
    let name = name.strip_suffix(".git").unwrap_or(name);
    let fine = |s: &str, more: &str| !s.is_empty() && !s.starts_with(['-', '.'])
        && s.chars().all(|c| c.is_ascii_alphanumeric() || more.contains(c));
    if !fine(owner, "-") || !fine(name, "-_.") {
        return Err(WHAT.into());
    }
    Ok(if ssh.is_some() { format!("git@github.com:{owner}/{name}.git") } else { format!("https://github.com/{owner}/{name}.git") })
}

/// GitHub's page to create a repository, with the board's name and "private" filled in.
fn new_repository_url(name: &str) -> String {
    let name: String = name.chars().map(|c| if c.is_ascii_alphanumeric() || "-_.".contains(c) { c } else { '-' }).collect();
    format!("https://github.com/new?name={}&visibility=private", name.trim_matches(['-', '.']))
}

/// The branch the checks and the first sending are for; not from a change, which joins it later.
fn on_default(project: &Project) -> Result<String, String> {
    let v = versions_of(project);
    if unsaved(&v) {
        return Err("Save a version first: only saved versions go to GitHub.".into());
    }
    let (branch, default) = (text(&v, "branch"), text(&v, "default"));
    if branch.is_empty() {
        return Err("Save a first version, then try again.".into());
    }
    // a repository with one branch of another name has no default yet: that one is
    if branch != default && exists(Path::new(&project.work), &format!("refs/heads/{default}")) {
        return Err(format!("You are on a change. Press Back to {default} first."));
    }
    Ok(branch)
}

/// The template's workflows in the repository, saved as a version of their own: GitHub then
/// checks the board on every sending. False when some workflow already runs kicad-hub.
fn write_checks(project: &Project, branch: &str) -> Result<bool, String> {
    if versions_of(project).get("checks").and_then(Value::as_bool).unwrap_or(false) {
        return Ok(false);
    }
    let work = Path::new(&project.work);
    identity(work, None, None)?;
    let folder = work.join(".github").join("workflows");
    let mut main = CHECKS.replace("\r\n", "\n").replace("branches: [main]", &format!("branches: [\"{branch}\"]"));
    let boards = git(work, &["ls-files"])?.lines().filter(|f| f.trim_end_matches('"').ends_with(".kicad_pro")).count();
    if boards > 1 { // this one
        let option = "          # project-dir: hardware/my-board   # only if the repository has more than one KiCad project\n";
        let rel = serde_json::to_string(&project.rel).map_err(|e| e.to_string())?;
        main = main.replace(option, &format!("          project-dir: {rel}\n"));
    }
    let mut written = vec![];
    fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    for (names, content) in [(["kicad.yml", "kicad-hub.yml"], main.as_str()), (["kicad-hub-cleanup.yml"; 2], CLEANUP)] {
        // never over a workflow of the user's
        let Some(name) = names.iter().find(|n| !folder.join(n).exists()) else { continue };
        fs::write(folder.join(name), content).map_err(|e| e.to_string())?;
        written.push(format!(".github/workflows/{name}"));
    }
    if written.is_empty() {
        return Err("The repository already has files with the names of the checks: see .github/workflows.".into());
    }
    let saved = git_paths(work, &["add", "-f"], &written)
        .and_then(|_| git_paths(work, &["commit", "-q", "-m", "Check the board on GitHub"], &written));
    if let Err(e) = saved {
        for f in &written { // as if nothing had been tried
            let _ = fs::remove_file(work.join(f));
        }
        let _ = git_paths(work, &["reset", "-q"], &written);
        return Err(e);
    }
    Ok(true)
}

/// Put it on GitHub: the empty repository the user has just created there becomes this
/// one's, with every version saved until now.
fn put_on_github(project: &Project, url: &str, checks: bool) -> Result<String, String> {
    let work = Path::new(&project.work);
    if git(work, &["remote", "get-url", "origin"]).is_ok() {
        return Err("This project is already connected to a repository.".into());
    }
    let branch = on_default(project)?;
    let _turn = github_turn();
    // asked before anything is written; signing in, when needed, happens here
    let there = git(work, &["ls-remote", url]).map_err(|e| connect_error(&e))?;
    if !there.is_empty() {
        return Err("That repository is not empty. Create a new one, without README, .gitignore or license.".into());
    }
    let added = checks && write_checks(project, &branch)?;
    git(work, &["remote", "add", "origin", url])?;
    if let Err(e) = git(work, &["push", "-q", "-u", "origin", &branch]) {
        let _ = git(work, &["remote", "remove", "origin"]); // to try again from the same dialog
        return Err(connect_error(&e));
    }
    Ok(if added {
        "It's on GitHub. The first check there takes about five minutes: press Open on GitHub and see its Actions tab.".into()
    } else {
        "It's on GitHub.".into()
    })
}

fn connect_error(e: &str) -> String {
    let has = |what: &[&str]| what.iter().any(|w| e.contains(w));
    if has(&["could not read Username", "Authentication failed", "terminal prompts disabled"]) {
        return "Git could not sign in to GitHub. Install Git for Windows (git-scm.com) with its credential manager, \
                which asks in the browser, then try again.".into();
    }
    if has(&["ot found", "does not appear to be a git repository"]) {
        return "GitHub doesn't find that repository, or your account can't see it. Check the address.".into();
    }
    if has(&["without `workflow` scope"]) {
        return "GitHub didn't let this computer add the checks. Try again without them, and add them later.".into();
    }
    if has(&["email privacy"]) {
        return "GitHub refused it because the versions carry an e-mail you keep private there. On github.com, in \
                Settings → Emails, untick \"Block command line pushes that expose my email\", then try again.".into();
    }
    format!("GitHub did not take it: {e}")
}

fn push_error(e: &str) -> String {
    if e.contains("failed to push some refs") || e.contains("rejected") {
        return "GitHub has versions you don't have yet: press Update, then send again.".into();
    }
    connect_error(e)
}

/// Git keeps from overwriting a file with unsaved changes: the board's are saved by now, so
/// these are of the rest of the repository (firmware, documents).
fn in_the_way(e: String) -> String {
    if e.contains("would be overwritten") {
        return "Other files of this repository (not the board's) have unsaved changes and new versions too: \
                save those first, with the program you use for them.".into();
    }
    e
}

/// The files that going back to a version changes: the design's (kicad_hub.py's DESIGN), in
/// the board's folders. Firmware, documents and .github stay as they are.
fn design_since(work: &Path, id: &str, paths: &[String]) -> Result<Vec<String>, String> {
    let mut args = vec!["diff", "--name-only", "--no-renames", "-z", id, "HEAD", "--"];
    if !paths.iter().any(|p| p.is_empty()) {
        args.extend(paths.iter().map(String::as_str));
    }
    let design = |p: &str| {
        let name = p.rsplit('/').next().unwrap_or(p).to_lowercase();
        let ext = name.rsplit_once('.').map_or("", |x| x.1);
        matches!(name.as_str(), "sym-lib-table" | "fp-lib-table")
            || matches!(ext, "kicad_pro" | "kicad_sch" | "kicad_pcb" | "kicad_sym" | "kicad_mod" | "kicad_dru" | "kicad_wks"
                             | "step" | "stp" | "wrl")
    };
    let hidden = |p: &str| p.split('/').any(|c| c.starts_with('.') || c.ends_with("-backups"));
    Ok(git(work, &args)?.split('\0').filter(|p| !p.is_empty() && design(p) && !hidden(p)).map(str::to_string).collect())
}

/// Go back to a version: the design as it was then, saved as a version more. Nothing is lost:
/// what was not saved is first saved as a version of its own, and those in between stay.
fn go_back(project: &Project, id: &str, anyway: bool) -> Result<String, String> {
    let v = versions_of(project);
    let list = v.get("history").and_then(Value::as_array).cloned().unwrap_or_default();
    let version = list.iter().find(|h| text(h, "id") == id).ok_or("That version is not in the list any more.")?;
    let work = Path::new(&project.work);
    if exists(work, "MERGE_HEAD") {
        return Err("Finish the update first: choose which files to keep.".into());
    }
    let paths: Vec<String> = v.get("paths").and_then(Value::as_array)
        .map(|a| a.iter().filter_map(Value::as_str).map(str::to_string).collect()).unwrap_or_default();
    if paths.is_empty() {
        return Err("Wait for the check to finish, then try again.".into());
    }
    identity(work, None, None).map_err(|_| "Save a version first: it asks for your name, which each version keeps.")?;
    if design_since(work, id, &paths)?.is_empty() && !unsaved(&v) {
        return Ok("The board is already as it was then.".into());
    }
    ask_to_close(project, anyway)?;
    let message = text(version, "message");
    let kept = unsaved(&v);
    if kept {
        save(project, &format!("Before going back to: {message}"), None, None)?;
    }
    let files = design_since(work, id, &paths)?;
    if !files.is_empty() {
        // a file that was not there then goes away (it stays in the versions after)
        git_paths(work, &["restore", &format!("--source={id}"), "--staged", "--worktree"], &files)?;
        git_paths(work, &["commit", "-q", "-m", &format!("Back to: {message}")], &files)?;
    }
    let also = if kept { " What you had not saved is in the list too." } else { "" };
    Ok(format!("The board is as it was in \"{message}\".{also} {REOPEN}"))
}

/// What the page looks for in an error, to ask instead of showing it (as "identity:").
const KICAD_OPEN: &str = "kicad-open:";

/// The editors KiCad has open on the project, from the lock files it keeps beside each file
/// open (`~riego.kicad_pcb.lck`, gone when the editor closes; left behind if KiCad crashed).
fn open_in_kicad(dir: &Path, depth: usize) -> std::collections::BTreeSet<&'static str> {
    let mut found = std::collections::BTreeSet::new();
    for p in fs::read_dir(dir).into_iter().flatten().filter_map(|e| e.ok().map(|e| e.path())) {
        let name = p.file_name().unwrap_or_default().to_string_lossy().to_string();
        if name.starts_with('~') && name.ends_with(".kicad_pcb.lck") {
            found.insert("board");
        } else if name.starts_with('~') && name.ends_with(".kicad_sch.lck") {
            found.insert("schematic");
        } else if depth > 0 && !name.starts_with('.') && !name.ends_with("-backups") && p.is_dir() {
            found.extend(open_in_kicad(&p, depth - 1));
        }
    }
    found
}

/// KiCad doesn't notice that a file it has open changed, and its next save puts the old one
/// back without a word (tried with KiCad 10.0.4): what others did would be undone. So its
/// editors have to be closed before an action that writes those files.
fn ask_to_close(project: &Project, anyway: bool) -> Result<(), String> {
    let open = open_in_kicad(Path::new(&project.dir), 4);
    if anyway || open.is_empty() {
        return Ok(());
    }
    Err(format!("{KICAD_OPEN}{}", open.into_iter().collect::<Vec<_>>().join(" and the ")))
}

/// Does going from one version to another ("a..b", "a...b") write files KiCad edits?
fn writes_kicad_files(work: &Path, range: &str) -> bool {
    git(work, &["diff", "--name-only", "--no-renames", "-z", range])
        .map_or(true, |o| o.split('\0').any(|p| p.contains(".kicad_")))
}

/// Git joins two versions of a text file when they changed different lines. A board joined
/// like that opens, with two parts on the same spot: KiCad's drawings are always one side's.
const ONE_SIDE: &str = "*.kicad_pcb merge=binary\n*.kicad_sch merge=binary\n*.kicad_sym merge=binary\n*.kicad_mod merge=binary\n";

/// `git merge` with that rule, without touching the user's settings or the repository's: it
/// goes in an attributes file of the app's, after the user's own if there is one.
fn merge(project: &Project, args: &[&str]) -> Result<String, String> {
    let work = Path::new(&project.work);
    let own = git(work, &["config", "--path", "core.attributesFile"]).ok().filter(|p| !p.is_empty()).map(PathBuf::from)
        .or_else(|| std::env::var_os("XDG_CONFIG_HOME").map(|c| PathBuf::from(c).join("git").join("attributes")))
        .or_else(|| std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE"))
            .map(|h| PathBuf::from(h).join(".config").join("git").join("attributes")));
    let own = own.and_then(|p| fs::read_to_string(p).ok()).unwrap_or_default();
    let file = work.join(OUT).join("gitattributes");
    let _ = fs::create_dir_all(work.join(OUT));
    fs::write(&file, format!("{own}\n{ONE_SIDE}")).map_err(|e| e.to_string())?;
    let setting = format!("core.attributesFile={}", file.display());
    let mut all = vec!["-c", setting.as_str(), "merge"];
    all.extend(args);
    git(work, &all)
}

/// One conversation with GitHub at a time: two git fetches at once refuse each other.
static GITHUB: Mutex<()> = Mutex::new(());

fn github_turn() -> std::sync::MutexGuard<'static, ()> {
    GITHUB.lock().unwrap_or_else(|e| e.into_inner())
}

fn exists(work: &Path, reference: &str) -> bool {
    git(work, &["rev-parse", "--verify", "--quiet", reference]).is_ok()
}

/// Update: bring the versions others sent, to this branch and, on a change, to main too (its
/// pull request could not join a board that main has changed since). Unsaved work must be
/// saved first, and a KiCad file changed on both sides is kept from one side.
fn update(project: &Project, anyway: bool) -> Result<String, String> {
    let v = versions_of(project);
    if unsaved(&v) {
        return Err("Save a version first, then Update.".into());
    }
    let work = Path::new(&project.work);
    let _turn = github_turn();
    git(work, &["fetch", "-q", "origin"]).map_err(|e| format!("GitHub did not answer: {e}"))?;
    let (branch, default) = (text(&v, "branch"), text(&v, "default"));
    let sent = format!("origin/{branch}");
    if git(work, &["rev-parse", "--abbrev-ref", "@{u}"]).is_err() && exists(work, &format!("refs/remotes/{sent}")) {
        git(work, &["branch", "-q", "--set-upstream-to", &sent])?;
    }
    let mut from = vec![];
    if exists(work, "@{u}") {
        from.push("@{u}".to_string());
    }
    if branch != default && exists(work, &format!("refs/remotes/origin/{default}")) {
        from.push(format!("origin/{default}"));
    }
    if from.is_empty() {
        return Err("Nothing to update from: this is not on GitHub yet.".into());
    }
    let mut count = vec!["rev-list", "--count"];
    count.extend(from.iter().map(String::as_str));
    count.extend(["--not", "HEAD"]);
    let behind = git(work, &count)?.parse::<u32>().unwrap_or(0);
    if behind == 0 {
        return Ok("Already up to date.".into());
    }
    if from.iter().any(|f| writes_kicad_files(work, &format!("HEAD...{f}"))) {
        ask_to_close(project, anyway)?;
    }
    let n = if behind == 1 { "1 new version".to_string() } else { format!("{behind} new versions") };
    let mut combined = "";
    for f in &from {
        if git(work, &["merge-base", "--is-ancestor", f, "HEAD"]).is_ok() || merge(project, &["-q", "--ff-only", f]).is_ok() {
            continue;
        }
        if let Err(e) = merge(project, &["-q", "--no-edit", f]) {
            let conflicts = git(work, &["diff", "--name-only", "--diff-filter=U"]).unwrap_or_default();
            if conflicts.is_empty() {
                return Err(in_the_way(e));
            }
            return Ok("Some files were changed on both sides: choose which to keep.".into());
        }
        combined = ", combined with yours";
    }
    Ok(format!("Updated: {n}{combined}. {REOPEN}"))
}

/// Ask GitHub for news without the user having asked: no sign-in window, no long wait.
/// Whether there are any.
fn quiet_fetch(work: &Path) -> bool {
    if git(work, &["remote", "get-url", "origin"]).is_err() {
        return false;
    }
    let _turn = github_turn();
    let refs = || git(work, &["for-each-ref", "--format=%(refname) %(objectname)", "refs/remotes/origin"]).unwrap_or_default();
    let before = refs();
    let mut cmd = Command::new(git_bin());
    cmd.arg("-C").arg(work).args(["-c", "http.lowSpeedLimit=1000", "-c", "http.lowSpeedTime=15", "fetch", "-q", "origin"])
        .env("GIT_TERMINAL_PROMPT", "0").env("GCM_INTERACTIVE", "never").env("GIT_ASKPASS", "true")
        .env("SSH_ASKPASS_REQUIRE", "never")
        .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    let _ = quiet(&mut cmd).status(); // offline or not signed in: Update says so when asked
    before != refs()
}

/// When a project opens and every ten minutes after: what others sent to GitHub, so the
/// window can say "Ana also changed the board" before both have worked on it for hours.
fn listener(app: AppHandle, shared: Shared) {
    const EVERY: Duration = Duration::from_secs(600);
    thread::spawn(move || {
        let mut last: Option<(String, Instant)> = None;
        loop {
            thread::sleep(Duration::from_secs(1));
            let Some(work) = shared.lock().unwrap().project.as_ref().map(|p| p.work.clone()) else { continue };
            if last.as_ref().map_or(false, |(w, at)| *w == work && at.elapsed() < EVERY) {
                continue;
            }
            let news = quiet_fetch(Path::new(&work));
            last = Some((work.clone(), Instant::now()));
            let same = shared.lock().unwrap().project.as_ref().map_or(false, |p| p.work == work);
            if news && same {
                check(&app, &shared); // status.json says who changed what
            }
        }
    });
}

/// After Update met files changed on both sides: keep "mine" or "theirs" for each, or give
/// up the update ("abort").
fn keep_one_side(project: &Project, keep: &std::collections::BTreeMap<String, String>, abort: bool,
                 anyway: bool) -> Result<String, String> {
    let work = Path::new(&project.work);
    ask_to_close(project, anyway)?;
    if abort {
        git(work, &["merge", "--abort"])?;
        return Ok("Update cancelled: your files are as they were.".into());
    }
    for (path, side) in keep {
        let flag = if side == "theirs" { "--theirs" } else { "--ours" };
        if git(work, &["checkout", flag, "--", path]).is_ok() {
            git(work, &["add", "--", path])?;
        } else {
            git(work, &["rm", "-q", "--", path])?; // the side kept is the one that deleted the file
        }
    }
    if !git(work, &["diff", "--name-only", "--diff-filter=U"])?.is_empty() {
        return Err("Choose a side for every file.".into());
    }
    git(work, &["commit", "-q", "--no-edit"])?;
    Ok(format!("Updated. {REOPEN}"))
}

/// Back to main (after a change was accepted on GitHub): switch, then bring it up to date.
fn back_to_default(project: &Project, anyway: bool) -> Result<String, String> {
    let v = versions_of(project);
    if unsaved(&v) {
        return Err("Save a version first, then go back.".into());
    }
    let (work, default) = (Path::new(&project.work), text(&v, "default"));
    let _turn = github_turn();
    let fetched = git(work, &["fetch", "-q", "origin"]).is_ok();
    let sent = format!("origin/{default}");
    if writes_kicad_files(work, &format!("HEAD..{default}"))
        || (exists(work, &format!("refs/remotes/{sent}")) && writes_kicad_files(work, &format!("HEAD..{sent}"))) {
        ask_to_close(project, anyway)?;
    }
    git(work, &["switch", "-q", &default]).map_err(in_the_way)?;
    let synced = fetched && exists(work, "@{u}") && git(work, &["merge", "-q", "--ff-only", "@{u}"]).is_ok();
    let with = if synced { ", up to date with GitHub" } else { "" };
    Ok(format!("Back on {default}{with}. {REOPEN}"))
}

/// Open a web page in the user's browser.
fn open_url(url: &str) -> Result<(), String> {
    let mut cmd = if cfg!(windows) {
        let mut c = Command::new("rundll32");
        c.args(["url.dll,FileProtocolHandler", url]);
        c
    } else if cfg!(target_os = "macos") {
        let mut c = Command::new("open");
        c.arg(url);
        c
    } else {
        let mut c = Command::new("xdg-open");
        c.arg(url);
        c
    };
    quiet(&mut cmd).spawn().map(|_| ()).map_err(|e| format!("Can't open the browser: {e}"))
}

/// Run one of the actions above on the open project, then check again (files, branch).
/// Wait for the check under way (some twenty seconds) and the one a save has just called for,
/// instead of sending the user back to try again: the list of changed files is the check's,
/// and both use .kicad-hub-base. `order`: Prepare the order, which takes minutes, is refused.
fn settled(shared: &Shared, order: bool) -> Result<Project, String> {
    let start = Instant::now();
    loop {
        {
            let i = shared.lock().unwrap();
            let busy = i.checking || i.changed_at.is_some();
            if i.ordering.is_some() && (order || busy) {
                return Err("The order is being prepared: try again when it ends.".into());
            }
            if !busy {
                return i.project.clone().ok_or("Choose a project first.".into());
            }
        }
        if start.elapsed() > Duration::from_secs(180) {
            return Err("Wait for the check to finish, then try again.".into());
        }
        thread::sleep(Duration::from_millis(100));
    }
}

async fn version_action(app: AppHandle, shared: Shared,
                        f: impl FnOnce(&Project) -> Result<String, String>) -> Result<Shown, String> {
    let project = settled(&shared, true)?;
    let message = f(&project)?;
    check(&app, &shared);
    Ok(Shown { ok: true, message })
}

#[tauri::command]
async fn new_change(app: AppHandle, shared: State<'_, Shared>, name: String) -> Result<Shown, String> {
    version_action(app, shared.inner().clone(), move |p| start_change(p, &name)).await
}

#[tauri::command]
async fn send_review(app: AppHandle, shared: State<'_, Shared>) -> Result<Shown, String> {
    version_action(app, shared.inner().clone(), |p| send_for_review(p, &open_url)).await
}

#[tauri::command]
fn new_repository(shared: State<Shared>) -> Result<(), String> {
    let project = shared.lock().unwrap().project.clone().ok_or("Choose a project first.")?;
    open_url(&new_repository_url(&project.name))
}

#[tauri::command]
async fn connect_github(app: AppHandle, shared: State<'_, Shared>, address: String, checks: bool) -> Result<Shown, String> {
    let url = repository_address(&address)?;
    version_action(app, shared.inner().clone(), move |p| put_on_github(p, &url, checks)).await
}

#[tauri::command]
async fn add_checks(app: AppHandle, shared: State<'_, Shared>) -> Result<Shown, String> {
    version_action(app, shared.inner().clone(), |p| {
        let branch = on_default(p)?;
        write_checks(p, &branch)?;
        Ok("Added, and saved as a version. Press Send to GitHub: from then on, the board is checked there too.".into())
    }).await
}

#[tauri::command]
async fn update_project(app: AppHandle, shared: State<'_, Shared>, anyway: Option<bool>) -> Result<Shown, String> {
    version_action(app, shared.inner().clone(), move |p| update(p, anyway.unwrap_or(false))).await
}

#[tauri::command]
async fn keep_sides(app: AppHandle, shared: State<'_, Shared>, keep: std::collections::BTreeMap<String, String>,
                    abort: bool, anyway: Option<bool>) -> Result<Shown, String> {
    version_action(app, shared.inner().clone(), move |p| keep_one_side(p, &keep, abort, anyway.unwrap_or(false))).await
}

#[tauri::command]
async fn back_to_main(app: AppHandle, shared: State<'_, Shared>, anyway: Option<bool>) -> Result<Shown, String> {
    version_action(app, shared.inner().clone(), move |p| back_to_default(p, anyway.unwrap_or(false))).await
}

#[tauri::command]
async fn go_back_to(app: AppHandle, shared: State<'_, Shared>, id: String, anyway: Option<bool>) -> Result<Shown, String> {
    version_action(app, shared.inner().clone(), move |p| go_back(p, &id, anyway.unwrap_or(false))).await
}

/// The Parts view's drawing: the board and the grouped BOM, from the last check.
#[tauri::command]
fn get_board(shared: State<Shared>) -> Option<Value> {
    let project = shared.lock().unwrap().project.clone()?;
    read_json(&project, "quick/board-view.json")
}

/// See what changed: the engine draws two versions one on top of the other ("saved",
/// "incoming" or "conflict", see `kicad_hub.py changes`). Beside a check it is fine: it works
/// on copies in its own folder. One at a time, for the file it writes.
#[tauri::command]
async fn see_changes(app: AppHandle, shared: State<'_, Shared>, what: String) -> Result<Value, String> {
    static ONE: Mutex<()> = Mutex::new(());
    let project = shared.lock().unwrap().project.clone().ok_or("Choose a project first.")?;
    let (python, engine) = (python(&app), engine(&app));
    tauri::async_runtime::spawn_blocking(move || {
        let _turn = ONE.lock().unwrap_or_else(|e| e.into_inner());
        draw_changes(&project, &python, &engine, &what)
    }).await.map_err(|e| e.to_string())?
}

fn draw_changes(project: &Project, python: &Path, engine: &Path, what: &str) -> Result<Value, String> {
    let out = Path::new(&project.work).join(OUT);
    let _ = fs::create_dir_all(&out);
    let _ = fs::remove_file(out.join("changes.json")); // never the drawing of another moment
    let mut cmd = Command::new(python);
    cmd.arg(engine).args(["changes", what, "--out", OUT, "--project-dir"]).arg(&project.rel);
    cmd.current_dir(&project.work).env("PYTHONUTF8", "1").env("PYTHONIOENCODING", "utf-8").stdin(Stdio::null());
    if let Some((log, err)) = fs::File::create(out.join("changes.log")).ok().and_then(|l| l.try_clone().ok().map(|e| (l, e))) {
        cmd.stdout(log).stderr(err);
    }
    quiet(&mut cmd).status().map_err(|e| format!("{} could not start: {e}", python.display()))?;
    let drawn = read_json(project, "changes.json");
    let _ = fs::remove_file(out.join("changes.json")); // several MB on a large board, and seen already
    drawn.ok_or_else(|| "The two versions could not be drawn: .kicad-hub/changes.log says why.".into())
}

/// Show in KiCad for a group of parts of the Parts view: their footprints.
#[tauri::command]
async fn show_footprints(app: AppHandle, shared: State<'_, Shared>, ids: Vec<String>) -> Result<Shown, String> {
    let project = shared.lock().unwrap().project.clone().ok_or("Choose a project first.")?;
    let request = serde_json::json!({"ids": [], "footprints": ids, "project_dir": project.dir,
                                     "board": format!("{}.kicad_pcb", project.name)});
    ask_kicad(&app, &request)
}

/// Accept change: the change's pull request on GitHub, to merge it there once its checks
/// are green (GitHub shows them).
#[tauri::command]
fn open_review(shared: State<Shared>) -> Result<(), String> {
    let project = shared.lock().unwrap().project.clone().ok_or("Choose a project first.")?;
    let v = versions_of(&project);
    let github = text(&v, "github");
    if github.is_empty() {
        return Err("This project is not on GitHub.".into());
    }
    open_url(&format!("{github}/pulls?q=is%3Apr+is%3Aopen+head%3A{}", text(&v, "branch")))
}

/// The project's page on GitHub.
#[tauri::command]
fn open_github(shared: State<Shared>) -> Result<(), String> {
    let project = shared.lock().unwrap().project.clone().ok_or("Choose a project first.")?;
    let github = text(&versions_of(&project), "github");
    if github.is_empty() {
        return Err("This project is not on GitHub.".into());
    }
    open_url(&github)
}

/// The fab's own quote, where the real price is.
#[tauri::command]
fn open_quote() -> Result<(), String> {
    open_url("https://cart.jlcpcb.com/quote")
}

#[tauri::command]
fn open_package(shared: State<Shared>) -> Result<(), String> {
    let project = shared.lock().unwrap().project.clone().ok_or("Choose a project first.")?;
    let order = read_json(&project, "order.json").ok_or("Prepare the order first.")?;
    let zip = order.pointer("/package/zip").and_then(Value::as_str).ok_or("There is no fab package yet.")?;
    let path = Path::new(&project.work).join(zip);
    if !path.is_file() {
        return Err("The fab package is gone: prepare the order again.".into());
    }
    reveal(&path)
}

#[tauri::command]
fn set_theme(app: AppHandle, shared: State<Shared>, theme: String) -> View {
    let mut i = shared.lock().unwrap();
    if THEMES.contains(&theme.as_str()) {
        i.settings.theme = theme;
        save_settings(&app, &i.settings);
    }
    view(&i)
}

#[tauri::command]
fn set_mode(app: AppHandle, window: WebviewWindow, shared: State<Shared>, mode: String) -> View {
    let mode = if mode == "side" { "side" } else { "full" }.to_string();
    apply_mode(&window, &mode);
    let mut i = shared.lock().unwrap();
    i.settings.mode = mode;
    save_settings(&app, &i.settings);
    view(&i)
}

/// What Show in KiCad answers the page: whether it worked, and a sentence.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
struct Shown {
    ok: bool,
    message: String,
}

/// The helper that talks to KiCad: the copy bundled with the app, else the repository's.
fn helper(app: &AppHandle) -> PathBuf {
    if let Some(res) = resources(app) {
        let c = res.join("helper").join("show_in_kicad.py");
        if c.is_file() {
            return c;
        }
    }
    Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join("python").join("show_in_kicad.py")
}

/// The request for one row of status.json: its items, and its parts' footprints.
fn show_request(status: &Value, id: &str, project: &Project) -> Option<Value> {
    let row = status.get("items")?.as_array()?.iter().find(|r| r.get("id").and_then(Value::as_str) == Some(id))?;
    let list = |key: &str| row.get(key).cloned().unwrap_or_else(|| Value::Array(vec![]));
    Some(serde_json::json!({
        "ids": list("select"),
        "footprints": list("footprints"),
        "project_dir": project.dir,
        "board": format!("{}.kicad_pcb", project.name),
    }))
}

#[tauri::command]
async fn show_in_kicad(app: AppHandle, shared: State<'_, Shared>, id: String) -> Result<Shown, String> {
    let project = shared.lock().unwrap().project.clone().ok_or("Choose a project first.")?;
    let status = read_status(&project).ok_or("Wait for the check to finish.")?;
    let request = show_request(&status, &id, &project).ok_or("That row is gone: the list has changed.")?;
    ask_kicad(&app, &request)
}

/// Run the Show in KiCad helper with one request; its answer.
fn ask_kicad(app: &AppHandle, request: &Value) -> Result<Shown, String> {
    let mut cmd = Command::new(python(app));
    cmd.arg(helper(app)).env("PYTHONUTF8", "1").stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
    let mut child = quiet(&mut cmd).spawn().map_err(|e| format!("Show in KiCad could not start: {e}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        use std::io::Write;
        let _ = stdin.write_all(request.to_string().as_bytes());
    }
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    let text = String::from_utf8_lossy(&out.stdout);
    serde_json::from_str::<Shown>(text.trim().lines().last().unwrap_or(""))
        .map_err(|_| "Show in KiCad stopped without an answer.".to_string())
}

/// `--project <folder>` (or `--project=<folder>`): the KiCad plugin's button opens the app
/// on the project open in KiCad.
fn project_arg(argv: &[String]) -> Option<PathBuf> {
    let mut args = argv.iter().skip(1);
    while let Some(a) = args.next() {
        if a == "--project" {
            return args.next().map(PathBuf::from);
        }
        if let Some(v) = a.strip_prefix("--project=") {
            return Some(PathBuf::from(v));
        }
    }
    None
}

fn same_folder(a: &Path, b: &Path) -> bool {
    match (fs::canonicalize(a), fs::canonicalize(b)) {
        (Ok(a), Ok(b)) => a == b,
        _ => a == b,
    }
}

/// Bring the window to the front (from the KiCad plugin's button, or a second launch).
fn to_front(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// A second launch (the plugin's button): no second window, this one comes forward and,
/// when it names another project, switches to it.
fn second_launch(app: &AppHandle, argv: Vec<String>) {
    to_front(app);
    let Some(dir) = project_arg(&argv) else { return };
    let shared: Shared = app.state::<Shared>().inner().clone();
    let current = shared.lock().unwrap().project.as_ref().map(|p| PathBuf::from(&p.dir));
    if current.as_deref().map_or(false, |c| same_folder(c, &dir)) {
        return;
    }
    if let Err(e) = open_project(app, &shared, &dir) {
        shared.lock().unwrap().problem = Some(e);
    }
    push(app, &shared);
}

fn main() {
    let shared: Shared = Arc::new(Mutex::new(Inner::default()));
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| second_launch(app, argv)))
        .plugin(tauri_plugin_dialog::init())
        .manage(shared.clone())
        .setup(move |app| {
            let handle = app.handle().clone();
            let settings = load_settings(&handle);
            let asked = project_arg(&std::env::args().collect::<Vec<_>>());
            let (project, mode) = (asked.or(settings.project.clone()), settings.mode.clone());
            shared.lock().unwrap().settings = settings;
            if let Some(window) = app.get_webview_window("main") {
                if mode == "side" {
                    apply_mode(&window, "side");
                }
            }
            if let Some(dir) = project {
                if let Err(e) = open_project(&handle, &shared, &dir) {
                    shared.lock().unwrap().problem = Some(e);
                }
            }
            ticker(handle.clone(), shared.clone());
            listener(handle, shared.clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![get_state, choose_project, choose_offered, open_github, open_quote, check_now, prepare_order, open_package, save_version,
                                                 keep_versions, new_change, send_review, update_project,
                                                 keep_sides, back_to_main, go_back_to, new_repository, connect_github, add_checks, open_review, get_board, see_changes, show_footprints,
                                                 set_theme,
                                                 set_mode, show_in_kicad])
        .run(tauri::generate_context!())
        .expect("kicad-hub could not start");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_a_save_is() {
        let root = Path::new("/boards/riego");
        assert!(matters(Path::new("/boards/riego/hw/board.kicad_pcb"), root));
        assert!(matters(Path::new("/boards/riego/hw/power.kicad_sch"), root));
        assert!(matters(Path::new("/boards/riego/board.kicad_dru"), root));
        assert!(!matters(Path::new("/boards/riego/board.kicad_prl"), root)); // window layout
        assert!(!matters(Path::new("/boards/riego/hw/board-backups/board.kicad_pcb"), root));
        assert!(!matters(Path::new("/boards/riego/.kicad-hub-base/hw/board.kicad_sch"), root));
        assert!(!matters(Path::new("/boards/riego/.kicad-hub/quick/drc.json"), root));
        assert!(!matters(Path::new("/boards/riego/.git/index"), root));
        // the project may itself live under a hidden folder or one named like a backup
        assert!(matters(Path::new("/home/me/.boards/x-backups/riego/board.kicad_pcb"),
                        Path::new("/home/me/.boards/x-backups/riego")));
    }

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("kicad-hub-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    fn project_in(dir: &Path) -> Project {
        fs::write(dir.join("riego.kicad_pro"), "{}").unwrap();
        fs::write(dir.join("riego.kicad_pcb"), "(kicad_pcb)").unwrap();
        resolve(dir).unwrap()
    }

    #[test]
    fn start_keeping_versions_saves_the_first() {
        let dir = tmp("start");
        let p = project_in(&dir);
        start_versions(&p, Some("Ana".into()), Some("ana@example.com".into())).unwrap();
        assert_eq!(git(&dir, &["log", "-1", "--format=%s %an"]).unwrap(), "First version Ana");
        assert!(fs::read_to_string(dir.join(".gitignore")).unwrap().contains("*-backups/"));
        assert!(start_versions(&p, None, None).unwrap_err().contains("already"));
        let _ = fs::remove_dir_all(&dir);

        // it stopped after making the repository, to ask for the name: the second try goes on.
        // A .gitignore of the user's that doesn't list the app's folder: not saved all the same
        fs::create_dir_all(&dir).unwrap();
        let p = project_in(&dir);
        git(&dir, &["init", "-q", "-b", "main"]).unwrap();
        fs::write(dir.join(".gitignore"), "*.tmp\n").unwrap();
        fs::create_dir_all(dir.join(OUT)).unwrap();
        fs::write(dir.join(OUT).join("status.json"), "{}").unwrap();
        start_versions(&p, Some("Ana".into()), Some("ana@example.com".into())).unwrap();
        let saved = git(&dir, &["ls-files"]).unwrap();
        assert!(saved.contains("riego.kicad_pro") && !saved.contains(OUT), "{saved}");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn save_version_commits_the_changed_files() {
        let dir = tmp("save");
        let p = project_in(&dir);
        start_versions(&p, Some("Ana".into()), Some("ana@example.com".into())).unwrap();
        let p = resolve(&dir).unwrap();
        fs::write(dir.join("riego.kicad_pcb"), "(kicad_pcb (moved))").unwrap();
        fs::create_dir_all(dir.join(OUT)).unwrap();
        // the second one was new at the check and is gone now
        let status = serde_json::json!({"versions": {"changed": [{"path": "riego.kicad_pcb"}, {"path": "gone.step"}]}});
        fs::write(dir.join(OUT).join("status.json"), status.to_string()).unwrap();
        assert!(save(&p, "  ", None, None).unwrap_err().contains("what you changed"));
        save(&p, "Moved the USB connector", None, None).unwrap();
        assert_eq!(git(&dir, &["log", "-1", "--format=%s"]).unwrap(), "Moved the USB connector");
        assert_eq!(git(&dir, &["status", "--porcelain", "--", "riego.kicad_pcb"]).unwrap(), "");

        // a new file with odd characters and a deleted one are saved; the firmware's, staged
        // by its own tool, are not
        fs::write(dir.join("Módulo [1].step"), "x").unwrap();
        fs::remove_file(dir.join("riego.kicad_pcb")).unwrap();
        fs::write(dir.join("main.c"), "int main;").unwrap();
        git(&dir, &["add", "main.c"]).unwrap();
        let status = serde_json::json!({"versions": {"changed": [{"path": "riego.kicad_pcb"}, {"path": "Módulo [1].step"}]}});
        fs::write(dir.join(OUT).join("status.json"), status.to_string()).unwrap();
        save(&p, "Another module", None, None).unwrap();
        let saved = git(&dir, &["-c", "core.quotepath=false", "show", "--name-status", "--format=", "HEAD"]).unwrap();
        assert_eq!(saved, "A\tMódulo [1].step\nD\triego.kicad_pcb");
        assert_eq!(git(&dir, &["status", "--porcelain", "--", "main.c"]).unwrap(), "A  main.c");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_project_below_the_folder_picked() {
        let root = tmp("below");
        let board = root.join("hardware").join("riego");
        fs::create_dir_all(&board).unwrap();
        fs::create_dir_all(root.join("riego-backups")).unwrap();
        fs::write(root.join("riego-backups").join("old.kicad_pro"), "{}").unwrap();
        project_in(&board);
        git(&root, &["init", "-q"]).unwrap();
        let p = resolve(&root).unwrap(); // the repository's folder: its only board
        assert_eq!((p.name.as_str(), p.rel.as_str()), ("riego", "hardware/riego"));
        fs::create_dir_all(root.join("other")).unwrap();
        fs::write(root.join("other").join("b.kicad_pro"), "{}").unwrap();
        assert!(resolve(&root).unwrap_err().contains("more than one"));
        // a project at the top is the one picked, whatever there is below; "." for the engine
        fs::write(root.join("top.kicad_pro"), "{}").unwrap();
        let p = resolve(&root).unwrap();
        assert_eq!((p.name.as_str(), p.rel.as_str()), ("top", "."));
        let _ = fs::remove_dir_all(&root);
    }

    /// Two people with the same repository, a bare one between them standing in for GitHub.
    fn two_people(name: &str, board: &str) -> (PathBuf, Project, PathBuf) {
        let root = tmp(name);
        let (origin, ana_dir, luis_dir) = (root.join("origin.git"), root.join("ana"), root.join("luis"));
        git(&root, &["init", "-q", "--bare", "-b", "main", origin.to_str().unwrap()]).unwrap();
        fs::create_dir_all(&ana_dir).unwrap();
        let ana = project_in(&ana_dir);
        fs::write(ana_dir.join("riego.kicad_pcb"), board).unwrap();
        start_versions(&ana, Some("Ana".into()), Some("ana@example.com".into())).unwrap();
        git(&ana_dir, &["remote", "add", "origin", origin.to_str().unwrap()]).unwrap();
        git(&ana_dir, &["push", "-q", "-u", "origin", "main"]).unwrap();
        git(&root, &["clone", "-q", origin.to_str().unwrap(), luis_dir.to_str().unwrap()]).unwrap();
        git(&luis_dir, &["config", "user.name", "Luis"]).unwrap();
        git(&luis_dir, &["config", "user.email", "luis@example.com"]).unwrap();
        (root, resolve(&ana_dir).unwrap(), luis_dir)
    }

    fn commit(dir: &Path, file: &str, content: &str) {
        fs::write(dir.join(file), content).unwrap();
        git(dir, &["add", "-A"]).unwrap();
        git(dir, &["commit", "-q", "-m", "A version"]).unwrap();
    }

    #[test]
    fn two_versions_of_a_board_are_never_joined() {
        // different lines, far apart: git alone would join them without a word
        let lines = |a: &str, b: &str| format!("(kicad_pcb\n (r1 {a})\n{} (r2 {b})\n)\n", " (x)\n".repeat(30));
        let (root, ana, luis_dir) = two_people("joined", &lines("0", "0"));
        let ana_dir = PathBuf::from(&ana.dir);
        commit(&luis_dir, "riego.kicad_pcb", &lines("9", "0"));
        commit(&luis_dir, "notes.txt", "luis\n");
        git(&luis_dir, &["push", "-q", "origin", "main"]).unwrap();
        commit(&ana_dir, "riego.kicad_pcb", &lines("0", "9"));
        versions(&ana, serde_json::json!({"changed": [], "branch": "main", "default": "main"}));
        assert!(quiet_fetch(&ana_dir)); // there is news, once
        assert!(!quiet_fetch(&ana_dir));
        assert!(update(&ana, false).unwrap().contains("both sides"));
        assert_eq!(git(&ana_dir, &["diff", "--name-only", "--diff-filter=U"]).unwrap(), "riego.kicad_pcb");
        let keep = std::collections::BTreeMap::from([("riego.kicad_pcb".to_string(), "theirs".to_string())]);
        keep_one_side(&ana, &keep, false, false).unwrap();
        let kept = fs::read_to_string(ana_dir.join("riego.kicad_pcb")).unwrap();
        assert_eq!(kept.replace("\r\n", "\n"), lines("9", "0")); // Git for Windows writes CRLF
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_change_gets_what_main_got_meanwhile() {
        let (root, ana, luis_dir) = two_people("meanwhile", "(kicad_pcb)");
        let ana_dir = PathBuf::from(&ana.dir);
        start_change(&ana, "Power").unwrap();
        commit(&ana_dir, "power.kicad_sch", "(kicad_sch)");
        commit(&luis_dir, "riego.kicad_pcb", "(kicad_pcb (luis))");
        git(&luis_dir, &["push", "-q", "origin", "main"]).unwrap();
        // a change never sent has no branch on GitHub, but main has news
        versions(&ana, serde_json::json!({"changed": [], "branch": "power", "default": "main"}));
        assert!(update(&ana, false).unwrap().starts_with("Updated: 1 new version, combined with yours."));
        assert_eq!(fs::read_to_string(ana_dir.join("riego.kicad_pcb")).unwrap(), "(kicad_pcb (luis))");
        assert_eq!(update(&ana, false).unwrap(), "Already up to date.");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn kicad_must_be_closed_before_its_files_change() {
        let (root, ana, luis_dir) = two_people("open", "(kicad_pcb)");
        let ana_dir = PathBuf::from(&ana.dir);
        versions(&ana, serde_json::json!({"changed": [], "branch": "main", "default": "main"}));
        fs::write(ana_dir.join("~riego.kicad_pro.lck"), "{}").unwrap(); // KiCad's main window only
        assert!(open_in_kicad(&ana_dir, 4).is_empty());
        fs::create_dir_all(ana_dir.join("sheets")).unwrap();
        fs::write(ana_dir.join("sheets").join("~power.kicad_sch.lck"), "{}").unwrap();
        fs::write(ana_dir.join("~riego.kicad_pcb.lck"), "{}").unwrap();

        commit(&luis_dir, "notes.txt", "nothing KiCad opens");
        git(&luis_dir, &["push", "-q", "origin", "main"]).unwrap();
        assert!(update(&ana, false).unwrap().starts_with("Updated"));

        commit(&luis_dir, "riego.kicad_pcb", "(kicad_pcb (luis))");
        git(&luis_dir, &["push", "-q", "origin", "main"]).unwrap();
        assert_eq!(update(&ana, false).unwrap_err(), "kicad-open:board and the schematic");
        assert_eq!(fs::read_to_string(ana_dir.join("riego.kicad_pcb")).unwrap(), "(kicad_pcb)"); // untouched
        assert!(update(&ana, true).unwrap().starts_with("Updated")); // a lock left by a crash
        assert_eq!(fs::read_to_string(ana_dir.join("riego.kicad_pcb")).unwrap(), "(kicad_pcb (luis))");

        // Back to main: only when the board is another one there
        start_change(&ana, "Same board").unwrap();
        versions(&ana, serde_json::json!({"changed": [], "branch": "same-board", "default": "main"}));
        assert!(back_to_default(&ana, false).is_ok());
        git(&ana_dir, &["switch", "-q", "same-board"]).unwrap();
        fs::write(ana_dir.join("riego.kicad_pcb"), "(kicad_pcb (ana))").unwrap();
        git(&ana_dir, &["commit", "-q", "-am", "Ana's"]).unwrap();
        assert!(back_to_default(&ana, false).unwrap_err().starts_with(KICAD_OPEN));
        assert_eq!(git(&ana_dir, &["branch", "--show-current"]).unwrap(), "same-board");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn paths_as_people_read_them() {
        assert_eq!(plain(Path::new(r"\\?\C:\boards\riego")), r"C:\boards\riego");
        assert_eq!(plain(Path::new(r"\\?\UNC\nas\boards\riego")), r"\\nas\boards\riego");
        assert_eq!(plain(Path::new("/boards/riego")), "/boards/riego");
    }

    #[test]
    fn what_git_says_went_wrong() {
        let push = "To github.com:a/b\n ! [rejected] main -> main (fetch first)\nerror: failed to push some refs to 'x'\n\
                    hint: Updates were rejected\nhint: See the 'Note about fast-forwards' for details.\n";
        assert_eq!(git_error(push), "failed to push some refs to 'x'");
        assert!(push_error(&git_error(push)).contains("press Update"));
        assert_eq!(git_error("warning: x\nfatal: not a git repository\n"), "not a git repository");
        assert_eq!(git_error(""), "git failed");
        // GitHub's own reasons, which git leaves above its last line
        let refused = |why: &str| push_error(&git_error(&format!(
            "remote: error\nTo https://github.com/a/b.git\n ! [remote rejected] main -> main ({why})\nerror: failed to push some refs to 'x'\n")));
        assert!(refused("refusing to allow an OAuth App to create or update workflow `.github/workflows/kicad.yml` without `workflow` scope")
            .contains("without them"));
        assert!(refused("push declined due to email privacy restrictions").contains("Settings → Emails"));
        assert_eq!(refused("protected branch hook declined"), "GitHub did not take it: protected branch hook declined");
        let find = |err: &str| connect_error(&git_error(err));
        for missing in ["remote: Repository not found.\nfatal: repository 'https://github.com/a/b.git/' not found\n",
                        "ERROR: Repository not found.\nfatal: Could not read from remote repository.\n\nPlease make sure you have the correct access rights\nand the repository exists.\n"] {
            assert!(find(missing).contains("doesn't find"), "{missing}");
        }
        assert!(find("fatal: could not read Username for 'https://github.com': terminal prompts disabled\n").contains("sign in"));
    }

    #[test]
    fn branch_names_from_words() {
        assert_eq!(branch_name("  Move the USB connector! "), "move-the-usb-connector");
        assert_eq!(branch_name("Añadir LED de potencia"), "anadir-led-de-potencia");
        assert_eq!(branch_name("***"), "");
    }

    /// status.json's versions, as the engine would write them after a check.
    fn versions(p: &Project, v: Value) {
        fs::create_dir_all(Path::new(&p.work).join(OUT)).unwrap();
        fs::write(Path::new(&p.work).join(OUT).join("status.json"), serde_json::json!({"versions": v}).to_string()).unwrap();
    }

    #[test]
    fn the_address_of_a_repository_as_people_paste_it() {
        let https = "https://github.com/ana/riego.git";
        for pasted in ["https://github.com/ana/riego", " https://github.com/ana/riego.git\n", "github.com/ana/riego/", "ana/riego",
                       "https://github.com/ana/riego/tree/main?tab=readme", "http://www.github.com/ana/riego"] {
            assert_eq!(repository_address(pasted).unwrap(), https, "{pasted}");
        }
        assert_eq!(repository_address("git@github.com:ana/riego.git").unwrap(), "git@github.com:ana/riego.git");
        for bad in ["", "riego", "https://github.com/ana", "https://gitlab.com/ana/riego", "--upload-pack=x/y", "ana/-x", "ana/ri ego",
                    "ext::sh -c x/y", "https://ana:secret@github.com/ana/riego"] {
            assert!(repository_address(bad).is_err(), "{bad}");
        }
        assert_eq!(new_repository_url("Módulo riego & más"), "https://github.com/new?name=M-dulo-riego---m-s&visibility=private");
    }

    #[test]
    fn a_project_put_on_github_with_its_checks() {
        let root = tmp("github");
        let origin = root.join("empty.git");
        let url = origin.to_str().unwrap().to_string();
        git(&root, &["init", "-q", "--bare", "-b", "main", &url]).unwrap();
        let dir = root.join("riego");
        fs::create_dir_all(&dir).unwrap();
        let p = project_in(&dir);
        start_versions(&p, Some("Ana".into()), Some("ana@example.com".into())).unwrap();
        let p = resolve(&dir).unwrap();
        let clean = serde_json::json!({"changed": [], "branch": "main", "default": "main", "checks": false});
        versions(&p, serde_json::json!({"changed": [{"path": "riego.kicad_pcb"}], "branch": "main", "default": "main"}));
        assert!(put_on_github(&p, &url, true).unwrap_err().starts_with("Save a version first"));
        versions(&p, clean.clone());
        let before = git(&dir, &["rev-parse", "HEAD"]).unwrap();
        let missing = root.join("missing.git");
        assert!(put_on_github(&p, missing.to_str().unwrap(), true).unwrap_err().contains("doesn't find"));
        assert_eq!(git(&dir, &["rev-parse", "HEAD"]).unwrap(), before); // nothing half done
        assert!(git(&dir, &["remote"]).unwrap().is_empty());

        assert!(put_on_github(&p, &url, true).unwrap().contains("Actions tab"));
        let there = git(&origin, &["ls-tree", "-r", "--name-only", "main"]).unwrap();
        assert!(there.contains(".github/workflows/kicad.yml") && there.contains("riego.kicad_pro"), "{there}");
        let yml = fs::read_to_string(dir.join(".github/workflows/kicad.yml")).unwrap();
        assert!(yml.contains("branches: [\"main\"]") && yml.contains("# project-dir:"), "{yml}");
        assert!(put_on_github(&p, &url, true).unwrap_err().contains("already connected"));

        // someone else's folder can't be sent over what is there
        let other = root.join("other");
        fs::create_dir_all(&other).unwrap();
        start_versions(&project_in(&other), Some("Ana".into()), Some("ana@example.com".into())).unwrap();
        let o = resolve(&other).unwrap();
        versions(&o, clean);
        assert!(put_on_github(&o, &url, true).unwrap_err().contains("not empty"));
        assert!(!other.join(".github").exists());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn checks_for_one_board_of_several_and_never_over_the_users_files() {
        let root = tmp("checks");
        let board = root.join("hardware").join("riego");
        fs::create_dir_all(&board).unwrap();
        fs::create_dir_all(root.join("other")).unwrap();
        fs::create_dir_all(root.join(".github/workflows")).unwrap();
        project_in(&board);
        fs::write(root.join("other").join("b.kicad_pro"), "{}").unwrap();
        fs::write(root.join(".github/workflows/kicad.yml"), "mine\n").unwrap();
        git(&root, &["init", "-q", "-b", "trabajo"]).unwrap();
        git(&root, &["config", "user.name", "Ana"]).unwrap();
        git(&root, &["config", "user.email", "ana@example.com"]).unwrap();
        git(&root, &["add", "-A"]).unwrap();
        git(&root, &["commit", "-q", "-m", "First"]).unwrap();
        fs::write(root.join("firmware.c"), "int x;").unwrap();
        git(&root, &["add", "firmware.c"]).unwrap(); // staged by hand for another commit
        let p = resolve(&board).unwrap();
        versions(&p, serde_json::json!({"changed": [], "branch": "trabajo", "default": "main", "checks": false}));
        let branch = on_default(&p).unwrap();
        assert!(write_checks(&p, &branch).unwrap());
        assert_eq!(fs::read_to_string(root.join(".github/workflows/kicad.yml")).unwrap(), "mine\n");
        let yml = fs::read_to_string(root.join(".github/workflows/kicad-hub.yml")).unwrap();
        assert!(yml.contains("branches: [\"trabajo\"]") && yml.contains("          project-dir: \"hardware/riego\"\n"), "{yml}");
        assert_eq!(git(&root, &["show", "--name-only", "--format=", "HEAD"]).unwrap(),
                   ".github/workflows/kicad-hub-cleanup.yml\n.github/workflows/kicad-hub.yml");
        // from a change: main first
        git(&root, &["switch", "-q", "-c", "usb"]).unwrap();
        versions(&p, serde_json::json!({"changed": [], "branch": "usb", "default": "trabajo", "checks": false}));
        assert!(on_default(&p).unwrap_err().contains("Back to trabajo"));
        versions(&p, serde_json::json!({"changed": [], "branch": "trabajo", "default": "trabajo", "checks": true}));
        assert!(!write_checks(&p, "trabajo").unwrap()); // already there
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_change_sent_for_review_then_an_update_with_both_sides_changed() {
        let root = tmp("review");
        let origin = root.join("origin.git");
        git(&root, &["init", "-q", "--bare", "-b", "main", origin.to_str().unwrap()]).unwrap();
        // Ana's project, on "GitHub"
        let ana_dir = root.join("ana");
        fs::create_dir_all(&ana_dir).unwrap();
        let ana = project_in(&ana_dir);
        start_versions(&ana, Some("Ana".into()), Some("ana@example.com".into())).unwrap();
        let ana = resolve(&ana_dir).unwrap();
        git(&ana_dir, &["remote", "add", "origin", origin.to_str().unwrap()]).unwrap();
        git(&ana_dir, &["push", "-q", "-u", "origin", "main"]).unwrap();

        // Start a change, save a version, Send for review
        assert!(start_change(&ana, "Move the USB connector").unwrap().contains("move-the-usb-connector"));
        assert!(start_change(&ana, "Move the USB connector").unwrap_err().contains("already"));
        fs::write(ana_dir.join("riego.kicad_pcb"), "(kicad_pcb (usb moved))").unwrap();
        git(&ana_dir, &["commit", "-q", "-am", "Move USB"]).unwrap();
        versions(&ana, serde_json::json!({"changed": [], "remote": true, "branch": "move-the-usb-connector",
                                          "default": "main", "github": "https://github.com/ana/riego"}));
        let opened = std::cell::RefCell::new(Vec::new());
        let msg = send_for_review(&ana, &|u| { opened.borrow_mut().push(u.to_string()); Ok(()) }).unwrap();
        assert!(msg.contains("Create pull request"));
        assert_eq!(opened.borrow().as_slice(),
                   ["https://github.com/ana/riego/compare/main...move-the-usb-connector?expand=1"]);
        assert!(git(&origin, &["rev-parse", "--verify", "refs/heads/move-the-usb-connector"]).is_ok());

        // unsaved work stops Send for review and Update
        versions(&ana, serde_json::json!({"changed": [{"path": "riego.kicad_pcb"}], "remote": true,
                                          "branch": "move-the-usb-connector", "default": "main"}));
        assert!(send_for_review(&ana, &|_| Ok(())).unwrap_err().contains("Save a version first"));
        assert!(update(&ana, false).unwrap_err().contains("Save a version first"));

        // back on main; Luis changes the same board on GitHub, Ana too, locally
        versions(&ana, serde_json::json!({"changed": [], "default": "main", "branch": "move-the-usb-connector"}));
        back_to_default(&ana, false).unwrap();
        let luis_dir = root.join("luis");
        git(&root, &["clone", "-q", origin.to_str().unwrap(), luis_dir.to_str().unwrap()]).unwrap();
        git(&luis_dir, &["config", "user.name", "Luis"]).unwrap();
        git(&luis_dir, &["config", "user.email", "luis@example.com"]).unwrap();
        fs::write(luis_dir.join("riego.kicad_pcb"), "(kicad_pcb (luis))").unwrap();
        git(&luis_dir, &["commit", "-q", "-am", "Luis's board"]).unwrap();
        git(&luis_dir, &["push", "-q", "origin", "main"]).unwrap();
        fs::write(ana_dir.join("riego.kicad_pcb"), "(kicad_pcb (ana))").unwrap();
        git(&ana_dir, &["commit", "-q", "-am", "Ana's board"]).unwrap();

        versions(&ana, serde_json::json!({"changed": [], "branch": "main", "default": "main"}));
        assert_eq!(update(&ana, false).unwrap(), "Some files were changed on both sides: choose which to keep.");
        let mut keep = std::collections::BTreeMap::new();
        assert!(keep_one_side(&ana, &keep, false, false).unwrap_err().contains("every file"));
        keep.insert("riego.kicad_pcb".to_string(), "theirs".to_string());
        assert!(keep_one_side(&ana, &keep, false, false).unwrap().starts_with("Updated."));
        assert_eq!(fs::read_to_string(ana_dir.join("riego.kicad_pcb")).unwrap(), "(kicad_pcb (luis))");
        assert_eq!(git(&ana_dir, &["status", "--porcelain"]).unwrap(), "");
        assert_eq!(update(&ana, false).unwrap(), "Already up to date.");

        // Luis sends again; Ana sends without updating: she is told to update, not git's advice
        fs::write(luis_dir.join("riego.kicad_pcb"), "(kicad_pcb (luis 2))").unwrap();
        git(&luis_dir, &["commit", "-q", "-am", "Luis again"]).unwrap();
        git(&luis_dir, &["push", "-q", "origin", "main"]).unwrap();
        versions(&ana, serde_json::json!({"changed": [], "remote": true, "branch": "main", "default": "main"}));
        assert!(send_for_review(&ana, &|_| Ok(())).unwrap_err().contains("press Update"));

        // Ana deletes the file Luis changed: keeping hers keeps it deleted
        git(&ana_dir, &["rm", "-q", "riego.kicad_pcb"]).unwrap();
        git(&ana_dir, &["commit", "-q", "-m", "No board"]).unwrap();
        assert!(update(&ana, false).unwrap().contains("both sides"));
        keep.insert("riego.kicad_pcb".to_string(), "mine".to_string());
        // meanwhile Ana's firmware has unsaved work: neither cancelling nor updating touches it
        fs::write(ana_dir.join("main.c"), "ana's firmware").unwrap();
        keep_one_side(&ana, &keep, true, false).unwrap();
        assert!(update(&ana, false).unwrap().contains("both sides"));
        assert!(keep_one_side(&ana, &keep, false, false).unwrap().starts_with("Updated."));
        assert!(!ana_dir.join("riego.kicad_pcb").exists());
        assert_eq!(fs::read_to_string(ana_dir.join("main.c")).unwrap(), "ana's firmware");

        // Luis sends that same file: git won't write over Ana's, and she is told why
        fs::write(luis_dir.join("main.c"), "luis's firmware").unwrap();
        git(&luis_dir, &["add", "main.c"]).unwrap();
        git(&luis_dir, &["commit", "-q", "-m", "Firmware"]).unwrap();
        git(&luis_dir, &["push", "-q", "origin", "main"]).unwrap();
        assert!(update(&ana, false).unwrap_err().contains("not the board's"));
        assert_eq!(fs::read_to_string(ana_dir.join("main.c")).unwrap(), "ana's firmware");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn the_project_from_the_command_line() {
        let args = |v: &[&str]| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert_eq!(project_arg(&args(&["kicad-hub", "--project", "C:/b/riego"])), Some(PathBuf::from("C:/b/riego")));
        assert_eq!(project_arg(&args(&["kicad-hub", "--project=/b/x"])), Some(PathBuf::from("/b/x")));
        assert_eq!(project_arg(&args(&["kicad-hub"])), None);
        assert_eq!(project_arg(&args(&["kicad-hub", "--project"])), None);
    }

    #[test]
    fn the_request_for_a_row() {
        let status = serde_json::json!({"items": [
            {"id": "a1", "select": ["u1", "u2"], "footprints": ["f1"]},
            {"id": "b2", "select": [], "footprints": ["f9"]}]});
        let p = Project { dir: "/b/riego".into(), work: "/b".into(), name: "riego".into(), rel: "riego".into() };
        let r = show_request(&status, "a1", &p).unwrap();
        assert_eq!(r["ids"], serde_json::json!(["u1", "u2"]));
        assert_eq!(r["footprints"], serde_json::json!(["f1"]));
        assert_eq!(r["board"], "riego.kicad_pcb");
        assert!(show_request(&status, "zz", &p).is_none());
    }

    #[test]
    fn a_folder_with_one_project() {
        let tmp = std::env::temp_dir().join(format!("kicad-hub-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();
        assert!(resolve(&tmp).unwrap_err().contains("no KiCad project"));
        fs::write(tmp.join("riego.kicad_pro"), "{}").unwrap();
        let p = resolve(&tmp).unwrap();
        assert_eq!(p.name, "riego");
        fs::write(tmp.join("other.kicad_pro"), "{}").unwrap();
        assert!(resolve(&tmp).unwrap_err().contains("more than one"));
        assert!(several(&tmp).is_empty()); // in one folder: nothing to choose by folder
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn a_folder_with_several_projects_offers_them() {
        let dir = tmp("several");
        for name in ["Luz de noche", "Riego/base"] {
            fs::create_dir_all(dir.join(name)).unwrap();
            fs::write(dir.join(name).join("board.kicad_pro"), "{}").unwrap();
        }
        let pros = several(&dir);
        assert_eq!(pros.len(), 2);
        let said: Value = serde_json::from_str(offer(&dir, &pros).strip_prefix("several:").unwrap()).unwrap();
        assert_eq!(said["folder"], dir.file_name().unwrap().to_string_lossy().to_string());
        assert_eq!(said["projects"][0], serde_json::json!({"name": "board", "folder": "Luz de noche"}));
        assert!(several(&dir.join("Riego")).is_empty()); // just one: opened
        assert_eq!(resolve(pros[1].parent().unwrap()).unwrap().name, "board");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn going_back_to_a_version_loses_nothing() {
        let dir = tmp("goback");
        let p = project_in(&dir);
        start_versions(&p, Some("Ana".into()), Some("ana@example.com".into())).unwrap();
        let p = resolve(&dir).unwrap();
        let first = git(&dir, &["rev-parse", "HEAD"]).unwrap();
        let old = fs::read_to_string(dir.join("riego.kicad_pcb")).unwrap();
        // later: the board changed, a sheet and a workflow added, and the firmware
        fs::write(dir.join("riego.kicad_pcb"), "(kicad_pcb (later))").unwrap();
        fs::write(dir.join("Power [2].kicad_sch"), "(kicad_sch)").unwrap();
        fs::create_dir_all(dir.join(".github/workflows")).unwrap();
        fs::write(dir.join(".github/workflows/kicad.yml"), "on: push").unwrap();
        fs::write(dir.join("main.c"), "int main;").unwrap();
        git(&dir, &["add", "-A"]).unwrap();
        git(&dir, &["commit", "-qm", "Later"]).unwrap();
        let later = git(&dir, &["rev-parse", "HEAD"]).unwrap();
        // and something not saved
        fs::write(dir.join("riego.kicad_pcb"), "(kicad_pcb (unsaved))").unwrap();
        let state = |changed: Value| {
            let history = serde_json::json!([{"id": later, "message": "Later"}, {"id": first, "message": "First version"}]);
            let status = serde_json::json!({"versions": {"paths": [""], "history": history, "changed": changed}});
            fs::write(dir.join(OUT).join("status.json"), status.to_string()).unwrap();
        };
        fs::create_dir_all(dir.join(OUT)).unwrap();
        state(serde_json::json!([{"path": "riego.kicad_pcb"}]));
        assert!(go_back(&p, "--help", false).is_err()); // only what is in the list
        fs::write(dir.join("~riego.kicad_pcb.lck"), "").unwrap();
        assert!(go_back(&p, &first, false).unwrap_err().starts_with(KICAD_OPEN));
        assert_eq!(git(&dir, &["rev-parse", "HEAD"]).unwrap(), later); // nothing done yet
        fs::remove_file(dir.join("~riego.kicad_pcb.lck")).unwrap();

        let said = go_back(&p, &first, false).unwrap();
        assert!(said.contains("First version") && said.contains("in the list too"), "{said}");
        assert_eq!(fs::read_to_string(dir.join("riego.kicad_pcb")).unwrap(), old);
        assert!(!dir.join("Power [2].kicad_sch").exists());
        assert!(dir.join(".github/workflows/kicad.yml").exists() && dir.join("main.c").exists());
        assert_eq!(git(&dir, &["log", "--format=%s"]).unwrap(),
                   "Back to: First version\nBefore going back to: First version\nLater\nFirst version");
        assert_eq!(git(&dir, &["show", "HEAD~1:riego.kicad_pcb"]).unwrap(), "(kicad_pcb (unsaved))");
        // and there again
        state(serde_json::json!([]));
        assert!(go_back(&p, &first, false).unwrap().contains("already"));
        go_back(&p, &later, false).unwrap();
        assert_eq!(fs::read_to_string(dir.join("riego.kicad_pcb")).unwrap(), "(kicad_pcb (later))");
        assert!(dir.join("Power [2].kicad_sch").exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_action_waits_for_the_check() {
        let shared: Shared = Arc::new(Mutex::new(Inner::default()));
        assert!(settled(&shared, true).unwrap_err().contains("Choose a project"));
        let dir = tmp("settled");
        fs::write(dir.join("riego.kicad_pro"), "{}").unwrap();
        {
            let mut i = shared.lock().unwrap();
            i.project = Some(resolve(&dir).unwrap());
            i.checking = true;
            i.changed_at = Some(Instant::now());
        }
        let other = shared.clone();
        let check = thread::spawn(move || {
            thread::sleep(Duration::from_millis(200));
            other.lock().unwrap().checking = false; // the check ends, but a save is waiting for its own
            thread::sleep(Duration::from_millis(200));
            other.lock().unwrap().changed_at = None;
        });
        let start = Instant::now();
        assert_eq!(settled(&shared, true).unwrap().name, "riego");
        assert!(start.elapsed() >= Duration::from_millis(400));
        check.join().unwrap();
        // the order takes minutes: said, not waited for; but a version can be saved meanwhile
        shared.lock().unwrap().ordering = Some("Starting".into());
        assert!(settled(&shared, true).unwrap_err().contains("order"));
        assert!(settled(&shared, false).is_ok());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn outputs_kept_out_of_git_once() {
        let tmp = std::env::temp_dir().join(format!("kicad-hub-git-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(tmp.join(".git")).unwrap();
        ignore_outputs(&tmp);
        ignore_outputs(&tmp);
        let text = fs::read_to_string(tmp.join(".git/info/exclude")).unwrap();
        assert_eq!(text.matches(".kicad-hub/").count(), 1);
        let _ = fs::remove_dir_all(&tmp);
    }
}
