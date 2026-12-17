// GENERATED FILE - do not edit.
// Source: theme/tokens.json (app, shape, space, typeCssPx)   Regenerate: node tools/gen_theme.cjs

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Palette {
    pub bg: [u8; 3],
    pub surface: [u8; 3],
    pub sunken: [u8; 3],
    pub ink: [u8; 3],
    pub ink_2: [u8; 3],
    pub ink_3: [u8; 3],
    pub rule: [u8; 3],
    pub rule_2: [u8; 3],
    pub accent: [u8; 3],
    pub accent_hover: [u8; 3],
    pub accent_press: [u8; 3],
    pub on_accent: [u8; 3],
    pub select: [u8; 3],
    pub ok: [u8; 3],
    pub bad: [u8; 3],
    pub warn: [u8; 3],
    pub info: [u8; 3],
    pub code_bg: [u8; 3],
    pub code_ink: [u8; 3],
    pub code_warn: [u8; 3],
    pub code_bad: [u8; 3],
    pub code_info: [u8; 3],
}

pub const LIGHT: Palette = Palette {
    bg: [247, 247, 246],
    surface: [255, 255, 255],
    sunken: [241, 241, 239],
    ink: [27, 27, 26],
    ink_2: [92, 92, 89],
    ink_3: [111, 111, 107],
    rule: [231, 231, 228],
    rule_2: [214, 214, 210],
    accent: [191, 79, 0],
    accent_hover: [168, 67, 0],
    accent_press: [150, 59, 0],
    on_accent: [255, 255, 255],
    select: [246, 236, 217],
    ok: [44, 106, 38],
    bad: [179, 38, 30],
    warn: [125, 84, 0],
    info: [36, 90, 120],
    code_bg: [29, 29, 29],
    code_ink: [236, 236, 234],
    code_warn: [224, 168, 58],
    code_bad: [240, 133, 122],
    code_info: [122, 179, 214],
};

pub const DARK: Palette = Palette {
    bg: [23, 23, 23],
    surface: [29, 29, 29],
    sunken: [36, 36, 36],
    ink: [236, 236, 234],
    ink_2: [169, 169, 165],
    ink_3: [138, 138, 134],
    rule: [44, 44, 44],
    rule_2: [59, 59, 59],
    accent: [255, 176, 0],
    accent_hover: [255, 194, 51],
    accent_press: [230, 158, 0],
    on_accent: [26, 18, 0],
    select: [43, 36, 23],
    ok: [111, 191, 74],
    bad: [240, 133, 122],
    warn: [224, 168, 58],
    info: [122, 179, 214],
    code_bg: [17, 17, 17],
    code_ink: [236, 236, 234],
    code_warn: [224, 168, 58],
    code_bad: [240, 133, 122],
    code_info: [122, 179, 214],
};

pub const CTL: f32 = 36.0;
pub const RADIUS_SM: f32 = 5.0;
pub const RADIUS_MD: f32 = 8.0;
pub const RADIUS_LG: f32 = 12.0;
pub const SPACE: [f32; 6] = [4.0, 8.0, 12.0, 16.0, 24.0, 32.0];
pub const TYPE_DISPLAY_MIN: f32 = 22.0;
pub const TYPE_DISPLAY_MAX: f32 = 26.0;
pub const TYPE_TITLE: f32 = 16.0;
pub const TYPE_BODY: f32 = 14.0;
pub const TYPE_SMALL: f32 = 13.0;
pub const TYPE_MICRO: f32 = 12.0;
pub const TYPE_TINY: f32 = 11.0;
