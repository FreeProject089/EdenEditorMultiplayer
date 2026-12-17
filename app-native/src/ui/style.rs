//! Look of the app: fonts read from the system, egui visuals built from the generated palette
//! (src/gen/theme.rs). The colour values live in theme/tokens.json (`node tools/gen_theme.cjs`);
//! this file only decides which token goes on which egui widget state.
use crate::gen::theme::{self, Palette};
use eframe::egui::{
    self, epaint::Shadow, Color32, CornerRadius, FontData, FontDefinitions, FontFamily, FontId,
    Stroke, TextStyle, Visuals,
};
use std::sync::Arc;

pub fn c(rgb: [u8; 3]) -> Color32 {
    Color32::from_rgb(rgb[0], rgb[1], rgb[2])
}

/// `rgb` laid over `bg` at `alpha` (0..1), for tinted pills and hover fills that stay opaque.
pub fn mix(rgb: [u8; 3], bg: [u8; 3], alpha: f32) -> Color32 {
    let m = |a: u8, b: u8| (a as f32 * alpha + b as f32 * (1.0 - alpha)).round() as u8;
    Color32::from_rgb(m(rgb[0], bg[0]), m(rgb[1], bg[1]), m(rgb[2], bg[2]))
}

pub const SEMIBOLD: &str = "semibold";

pub fn semibold(size: f32) -> FontId {
    FontId::new(size, FontFamily::Name(SEMIBOLD.into()))
}

fn system_font(names: &[&str]) -> Option<Vec<u8>> {
    let dirs: Vec<std::path::PathBuf> = if cfg!(windows) {
        let root = std::env::var_os("WINDIR")
            .map(std::path::PathBuf::from)
            .unwrap_or_else(|| "C:\\Windows".into());
        vec![root.join("Fonts")]
    } else {
        vec![
            "/usr/share/fonts/truetype/noto".into(),
            "/usr/share/fonts/noto".into(),
            "/usr/share/fonts/truetype/dejavu".into(),
            // Fedora and Arch keep the same files elsewhere.
            "/usr/share/fonts/google-noto".into(),
            "/usr/share/fonts/dejavu-sans-fonts".into(),
            "/usr/share/fonts/TTF".into(),
            "/usr/share/fonts/opentype/noto".into(),
            "/usr/share/fonts/noto-cjk".into(),
            "/usr/share/fonts/google-noto-cjk".into(),
        ]
    };
    for d in &dirs {
        for n in names {
            if let Ok(b) = std::fs::read(d.join(n)) {
                return Some(b);
            }
        }
    }
    None
}

/// System faces that carry a CJK script (read from the system, never shipped), best first.
pub fn cjk_faces(script: &str) -> &'static [&'static str] {
    match script {
        "Jpan" => &[
            "YuGothM.ttc",
            "meiryo.ttc",
            "msgothic.ttc",
            "NotoSansCJK-Regular.ttc",
        ],
        "Kore" => &["malgun.ttf", "NotoSansCJK-Regular.ttc"],
        "Hans" => &["msyh.ttc", "simsun.ttc", "NotoSansCJK-Regular.ttc"],
        _ => &[],
    }
}

/// Reads the first CJK face found for `script`; slow (10 to 20 MB), so off the UI thread.
pub fn read_cjk(script: &str) -> Option<Vec<u8>> {
    let faces = cjk_faces(script);
    if faces.is_empty() {
        return None;
    }
    system_font(faces)
}

/// `base` with `bytes` as the last fallback of every family, so Latin text keeps the UI font.
pub fn with_fallback(mut base: FontDefinitions, name: &str, bytes: Vec<u8>) -> FontDefinitions {
    base.font_data
        .insert(name.into(), Arc::new(FontData::from_owned(bytes)));
    for fam in base.families.values_mut() {
        fam.push(name.into());
    }
    base
}

/// egui's own faces (Ubuntu Light, Hack), compiled into every build with no extra file: what the app draws
/// with when the system has none of the faces fonts() looks for, and what the layout test measures on every
/// system, so Windows and Linux judge the same pixels. `scale` widens (and heightens) every glyph and
/// `semibold` the face of the semibold family (headings, table titles); the test's second run uses them to
/// stand for fonts wider than any the app picks up. The brand font (assets/font) only exists as WOFF2,
/// which egui cannot read, hence not this.
pub fn builtin_fonts(scale: f32, semibold: f32) -> FontDefinitions {
    let mut f = FontDefinitions::default();
    for d in f.font_data.values_mut() {
        let mut x = (**d).clone();
        x.tweak.scale *= scale;
        *d = Arc::new(x);
    }
    let mut prop = f
        .families
        .get(&FontFamily::Proportional)
        .cloned()
        .unwrap_or_default();
    if let Some(first) = prop.first().and_then(|n| f.font_data.get(n)).cloned() {
        let mut x = (*first).clone();
        x.tweak.scale *= semibold / scale;
        f.font_data.insert("ui-semibold".into(), Arc::new(x));
        prop.insert(0, "ui-semibold".into());
    }
    f.families.insert(FontFamily::Name(SEMIBOLD.into()), prop);
    f
}

/// Segoe UI on Windows; Noto Sans, else DejaVu Sans on Linux (read from the system, never shipped). With
/// none of them, egui's built-in faces (builtin_fonts): the layout is checked with those, so it holds.
pub fn fonts() -> FontDefinitions {
    let mut f = FontDefinitions::default();
    let mut prop = f
        .families
        .get(&FontFamily::Proportional)
        .cloned()
        .unwrap_or_default();
    let mut semi = prop.clone();
    if let Some(b) = system_font(&["segoeui.ttf", "NotoSans-Regular.ttf", "DejaVuSans.ttf"]) {
        f.font_data
            .insert("ui".into(), Arc::new(FontData::from_owned(b)));
        prop.insert(0, "ui".into());
        semi = prop.clone();
    }
    if let Some(b) = system_font(&[
        "seguisb.ttf",
        "NotoSans-SemiBold.ttf",
        "DejaVuSans-Bold.ttf",
    ]) {
        f.font_data
            .insert("ui-semibold".into(), Arc::new(FontData::from_owned(b)));
        semi.insert(0, "ui-semibold".into());
    }
    if let Some(b) = system_font(&["CascadiaMono.ttf", "consola.ttf", "DejaVuSansMono.ttf"]) {
        f.font_data
            .insert("mono".into(), Arc::new(FontData::from_owned(b)));
        f.families
            .entry(FontFamily::Monospace)
            .or_default()
            .insert(0, "mono".into());
    }
    f.families.insert(FontFamily::Proportional, prop);
    f.families.insert(FontFamily::Name(SEMIBOLD.into()), semi);
    f
}

pub fn visuals(p: &Palette, dark: bool) -> Visuals {
    let mut v = if dark {
        Visuals::dark()
    } else {
        Visuals::light()
    };
    let r_sm = CornerRadius::same(theme::RADIUS_SM as u8);
    v.panel_fill = c(p.bg);
    v.window_fill = c(p.surface);
    v.window_stroke = Stroke::new(1.0, c(p.rule));
    v.window_corner_radius = CornerRadius::same(theme::RADIUS_LG as u8);
    v.window_shadow = Shadow {
        offset: [0, 6],
        blur: 18,
        spread: 0,
        color: Color32::from_black_alpha(if dark { 90 } else { 28 }),
    };
    v.popup_shadow = Shadow {
        offset: [0, 4],
        blur: 12,
        spread: 0,
        color: Color32::from_black_alpha(if dark { 80 } else { 22 }),
    };
    v.menu_corner_radius = CornerRadius::same(theme::RADIUS_MD as u8);
    // Inputs sit on the page tone; focus is the accent border (egui draws a focused TextEdit with selection.stroke).
    v.extreme_bg_color = c(p.bg);
    v.text_edit_bg_color = Some(c(p.bg));
    v.faint_bg_color = c(p.sunken);
    v.hyperlink_color = c(p.accent);
    v.warn_fg_color = c(p.warn);
    v.error_fg_color = c(p.bad);
    v.selection.bg_fill = c(p.select);
    v.selection.stroke = Stroke::new(1.0, c(p.accent));

    let w = &mut v.widgets;
    w.noninteractive.bg_fill = c(p.surface);
    w.noninteractive.weak_bg_fill = c(p.surface);
    w.noninteractive.bg_stroke = Stroke::new(1.0, c(p.rule));
    w.noninteractive.fg_stroke = Stroke::new(1.0, c(p.ink));
    w.noninteractive.corner_radius = r_sm;

    w.inactive.bg_fill = c(p.surface);
    w.inactive.weak_bg_fill = c(p.surface);
    w.inactive.bg_stroke = Stroke::new(1.0, c(p.rule_2));
    w.inactive.fg_stroke = Stroke::new(1.0, c(p.ink));
    w.inactive.corner_radius = r_sm;

    w.hovered.bg_fill = c(p.surface);
    w.hovered.weak_bg_fill = c(p.select);
    w.hovered.bg_stroke = Stroke::new(1.0, c(p.ink_3));
    w.hovered.fg_stroke = Stroke::new(1.5, c(p.ink));
    w.hovered.corner_radius = r_sm;
    w.hovered.expansion = 0.0;

    w.active.bg_fill = c(p.rule);
    w.active.weak_bg_fill = c(p.rule);
    w.active.bg_stroke = Stroke::new(1.0, c(p.ink_2));
    w.active.fg_stroke = Stroke::new(1.5, c(p.ink));
    w.active.corner_radius = r_sm;
    w.active.expansion = 0.0;

    w.open = w.hovered;
    v
}

pub fn apply(ctx: &egui::Context, p: &Palette, dark: bool) {
    let v = visuals(p, dark);
    ctx.global_style_mut(|s| {
        s.visuals = v.clone();
        s.spacing.item_spacing = egui::vec2(theme::SPACE[1], theme::SPACE[1]);
        s.spacing.button_padding = egui::vec2(theme::SPACE[2], theme::SPACE[0]);
        s.spacing.interact_size.y = super::layout::MIN_TARGET;
        s.spacing.combo_width = 220.0;
        s.spacing.text_edit_width = 260.0;
        s.spacing.menu_margin = egui::Margin::same(theme::SPACE[0] as i8);
        s.spacing.icon_width = 16.0;
        s.spacing.icon_width_inner = 9.0;
        s.spacing.scroll.floating = true;
        s.text_styles = [
            (
                TextStyle::Heading,
                FontId::new(theme::TYPE_DISPLAY_MIN, FontFamily::Name(SEMIBOLD.into())),
            ),
            (TextStyle::Body, FontId::proportional(theme::TYPE_BODY)),
            (TextStyle::Button, FontId::proportional(theme::TYPE_SMALL)),
            (TextStyle::Small, FontId::proportional(theme::TYPE_MICRO)),
            (TextStyle::Monospace, FontId::monospace(theme::TYPE_SMALL)),
        ]
        .into();
        s.animation_time = 0.12;
    });
}
