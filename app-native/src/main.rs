// Entry point of the EEM app: one window per user, and a side door for the game's extension.
//   EEM.exe                      open the window, or bring the one already open to the front
//   EEM.exe --eem-server <args>  run the server for a mod that ships no bin\eem-server.exe
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use eem_app::core::{instance, paths, settings};
use eem_app::ui::{self, model::Model, tr, App, ThemePref};
use eframe::egui;
use std::sync::atomic::Ordering;

struct Shell {
    app: App,
    show_flag: Option<std::sync::Arc<std::sync::atomic::AtomicBool>>,
    data: std::path::PathBuf,
    last_geom: Option<([f32; 4], bool)>,
    clip: ui::clip::Bridge,
}

impl eframe::App for Shell {
    // Copy and paste through the system clipboard (ui::clip says why egui cannot do it alone).
    fn raw_input_hook(&mut self, _ctx: &egui::Context, raw: &mut egui::RawInput) {
        self.clip.input(raw);
    }

    fn output_hook(&mut self, _ctx: &egui::Context, out: &mut egui::FullOutput) {
        if let Some(e) = self.clip.output(&mut out.platform_output) {
            eprintln!("EEM: copy failed: {e}");
            eem_app::core::applog::line(&format!("copy failed: {e}"));
        }
    }

    fn ui(&mut self, ui: &mut egui::Ui, _frame: &mut eframe::Frame) {
        let ctx = ui.ctx().clone();
        // A second EEM.exe raised this flag (instance::listen) before exiting: bring us forward.
        if self
            .show_flag
            .as_ref()
            .map(|f| f.swap(false, Ordering::SeqCst))
            .unwrap_or(false)
        {
            ctx.send_viewport_cmd(egui::ViewportCommand::Minimized(false));
            ctx.send_viewport_cmd(egui::ViewportCommand::Visible(true));
            ctx.send_viewport_cmd(egui::ViewportCommand::Focus);
        }
        self.app.show(ui);
        // Remember the last geometry seen while not minimized: a minimized window has no useful
        // position, and saving it would bring the window back somewhere off screen.
        let geom = ctx.input(|i| {
            let v = i.viewport();
            match (v.outer_rect, v.inner_rect, v.maximized, v.minimized) {
                (Some(o), Some(r), max, Some(false)) | (Some(o), Some(r), max, None) => Some((
                    [o.min.x, o.min.y, r.width(), r.height()],
                    max.unwrap_or(false),
                )),
                _ => None,
            }
        });
        if let Some(g) = geom {
            self.last_geom = Some(g);
        }
    }

    fn on_exit(&mut self, _gl: Option<&eframe::glow::Context>) {
        let mut p = settings::read_prefs(&self.data);
        p.lang = eem_app::gen::i18n::LANGS[self.app.lang].into();
        p.theme = self.app.theme.as_str().into();
        if let Some((g, max)) = self.last_geom {
            p.maximized = max;
            if !max {
                p.window = Some(g);
            }
        }
        let _ = settings::write_prefs(&self.data, &p);
        if let Some(w) = self.app.worker.take() {
            w.shutdown(std::time::Duration::from_secs(3));
        }
    }
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    // Server mode is tested before the single-instance check, and must stay before it: with the
    // window already open, signal_existing() would answer for it, this process would exit, and
    // the game would wait for a server that never starts.
    if args.first().map(|a| a == "--eem-server").unwrap_or(false) {
        std::process::exit(eem_app::core::server::passthrough(&args[1..]));
    }
    if instance::signal_existing() {
        return;
    }
    let data = paths::data_dir();
    let _ = std::fs::create_dir_all(&data);
    eem_app::core::applog::init(&data);
    eem_app::core::applog::line(&format!("EEM app {} started ({} {})", env!("EEM_VERSION"), std::env::consts::OS, std::env::consts::ARCH));
    let prefs = settings::read_prefs(&data);
    let lang = tr::lang_index(&prefs.lang);

    let mut vp = egui::ViewportBuilder::default()
        .with_title("EEM")
        .with_app_id("eem")
        .with_min_inner_size([720.0, 600.0])
        .with_inner_size([1200.0, 780.0]);
    if let Some([x, y, w, h]) = prefs.window {
        vp = vp.with_inner_size([w, h]).with_position([x, y]);
    }
    if prefs.maximized {
        vp = vp.with_maximized(true);
    }
    if let Some(img) = eem_app::core::png::decode(eem_app::core::png::LOGO_128) {
        vp = vp.with_icon(egui::IconData {
            rgba: img.rgba,
            width: img.width,
            height: img.height,
        });
    }
    let opts = eframe::NativeOptions {
        viewport: vp,
        centered: prefs.window.is_none(),
        // The window geometry is saved in our prefs (on_exit) with theme and language, so
        // eframe's own copy is off: one saved geometry, not two.
        persist_window: false,
        ..Default::default()
    };

    // A window that cannot open (no display, no OpenGL: common on a bare Linux box) must not exit 0 in
    // silence. Say why on stderr and exit 1, so a terminal or a .desktop log has something to read.
    let r = eframe::run_native(
        "EEM",
        opts,
        Box::new(move |cc| {
            let ctx = cc.egui_ctx.clone();
            let show_flag = instance::listen(move || ctx.request_repaint());
            let mut app = App::new(Model::default(), lang, ThemePref::parse(&prefs.theme));
            app.keys = ui::keys::Keymap::from_saved(&prefs.shortcuts);
            app.restore_play(&prefs.play);
            app.worker = Some(ui::worker::Worker::start(data.clone(), lang));
            Ok(Box::new(Shell {
                app,
                show_flag,
                data,
                last_geom: None,
                clip: ui::clip::Bridge::default(),
            }))
        }),
    );
    if let Err(e) = r {
        eprintln!("EEM: the window could not open: {e}");
        eem_app::core::applog::line(&format!("the window could not open: {e}"));
        std::process::exit(1);
    }
}
