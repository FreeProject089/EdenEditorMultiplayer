//! Every size the layout switches on, in one place. Window widths are logical points; content widths are
//! what is left beside the rail, inside the page margins.

/// Window width from which the rail shows labels (220 px) instead of icons (60 px).
pub const RAIL_EXPAND_AT: f32 = 1000.0;
pub const RAIL_WIDE: f32 = 220.0;
pub const RAIL_NARROW: f32 = 60.0;
/// One rail cell: every nav item, status, display and support button is this square in the collapsed rail.
pub const RAIL_CELL: f32 = 44.0;
/// Height of a nav row in the expanded rail.
pub const RAIL_ROW: f32 = 36.0;
pub const RAIL_ICON: f32 = 18.0;
pub const RAIL_GAP: f32 = 2.0;

/// Content width from which a page shows two panes side by side.
pub const TWO_PANES_AT: f32 = 1040.0;
/// Content width from which a mod's details sit beside the list (about a 1100 px window); below, they take the page.
pub const MOD_DETAIL_BESIDE_AT: f32 = 820.0;
/// Content width from which tables and forms use their wide columns.
pub const WIDE_COLUMNS_AT: f32 = 900.0;
/// Content width under which label + field rows stack.
pub const STACK_FIELDS_UNDER: f32 = 760.0;
/// Content width from which Docs shows its table of contents beside the text.
pub const DOCS_TOC_AT: f32 = 860.0;

/// Content never grows past this, so an ultrawide window keeps lines readable.
pub const MAX_CONTENT: f32 = 1180.0;
/// Reading pages (Settings, Help) stop here.
pub const MAX_READING: f32 = 880.0;
pub const MIN_CONTENT: f32 = 280.0;

/// Smallest pointer target in the content; the rail uses RAIL_CELL.
pub const MIN_TARGET: f32 = 32.0;

pub fn rail_expanded(window_w: f32) -> bool {
    window_w >= RAIL_EXPAND_AT
}

pub fn two_panes(content_w: f32) -> bool {
    content_w >= TWO_PANES_AT
}

/// Page margin for the space the content area has.
pub fn page_pad(avail: f32) -> f32 {
    if avail >= 1200.0 {
        super::widgets::S6
    } else if avail >= 700.0 {
        super::widgets::S5
    } else {
        super::widgets::S4
    }
}
