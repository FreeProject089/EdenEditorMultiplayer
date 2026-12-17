//! The colours a client may claim for its marker (port of palette.ts, generated from
//! theme/tokens.json by tools/gen_theme.cjs). Closed on purpose: a marker is drawn over
//! somebody else's terrain.

use crate::json::to_fixed;

pub const PEER_PALETTE: [&str; 40] = [
    "#290f0b", "#521f17", "#7a2e22", "#a33d2e", "#cc4d39", "#29250b", "#524b17", "#7a7022", "#a3952e", "#ccbb39",
    "#16290b", "#2c5217", "#437a22", "#59a32e", "#6fcc39", "#0b2917", "#17522d", "#227a44", "#2ea35b", "#39cc71",
    "#0b2529", "#174a52", "#226f7a", "#2e94a3", "#39b8cc", "#0b0f29", "#171e52", "#222d7a", "#2e3ba3", "#394acc",
    "#1e0b29", "#3c1752", "#5a227a", "#782ea3", "#9639cc", "#290b1e", "#52173b", "#7a2259", "#a32e76", "#cc3994",
];

/// `Number(x.toFixed(3))`.
pub(crate) fn round3(x: f64) -> f64 {
    to_fixed(x, 3).parse::<f64>().unwrap_or(f64::NAN)
}

/// "#a3bf35" -> [0.639, 0.749, 0.208]. Like the TS, only the first '#' is removed.
pub fn hex_to_rgb(h: &str) -> Option<[f64; 3]> {
    let s = h.replacen('#', "", 1);
    let b = s.as_bytes();
    if b.len() != 6 || !b.iter().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    let ch = |i: usize| round3(u8::from_str_radix(&s[i..i + 2], 16).unwrap_or(0) as f64 / 255.0);
    Some([ch(0), ch(2), ch(4)])
}

/// The 40 allowed colours, as `[r,g,b]` triples.
pub fn peer_palette() -> Vec<[f64; 3]> {
    PEER_PALETTE.iter().filter_map(|h| hex_to_rgb(h)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::json::{stringify, Value};

    fn rgb(v: Option<[f64; 3]>) -> String {
        match v {
            Some(a) => stringify(&Value::Arr(a.iter().map(|x| Value::Num(*x)).collect())),
            None => "null".into(),
        }
    }

    #[test]
    fn matches_node() {
        // node -e "const p=require('./server/src/palette.ts'); ..."
        assert_eq!(rgb(hex_to_rgb("#a3bf35")), "[0.639,0.749,0.208]");
        assert_eq!(rgb(hex_to_rgb("A3BF35")), "[0.639,0.749,0.208]");
        assert_eq!(rgb(hex_to_rgb("a3#bf35")), "[0.639,0.749,0.208]");
        assert_eq!(rgb(hex_to_rgb("##a3bf35")), "null");
        assert_eq!(rgb(hex_to_rgb("#a3bf3")), "null");
        assert_eq!(rgb(hex_to_rgb("#a3bf35ff")), "null");
        assert_eq!(rgb(hex_to_rgb("#a3bg35")), "null");
        assert_eq!(rgb(hex_to_rgb("#ffffff")), "[1,1,1]");
        assert_eq!(rgb(hex_to_rgb("")), "null");
        let all: Vec<Value> = peer_palette().iter().map(|a| Value::Arr(a.iter().map(|x| Value::Num(*x)).collect())).collect();
        assert_eq!(all.len(), 40);
        assert_eq!(stringify(&Value::Arr(all)), PALETTE_NODE);
    }

    // JSON.stringify(peerPalette()) from Node.
    const PALETTE_NODE: &str = "[[0.161,0.059,0.043],[0.322,0.122,0.09],[0.478,0.18,0.133],[0.639,0.239,0.18],[0.8,0.302,0.224],[0.161,0.145,0.043],[0.322,0.294,0.09],[0.478,0.439,0.133],[0.639,0.584,0.18],[0.8,0.733,0.224],[0.086,0.161,0.043],[0.173,0.322,0.09],[0.263,0.478,0.133],[0.349,0.639,0.18],[0.435,0.8,0.224],[0.043,0.161,0.09],[0.09,0.322,0.176],[0.133,0.478,0.267],[0.18,0.639,0.357],[0.224,0.8,0.443],[0.043,0.145,0.161],[0.09,0.29,0.322],[0.133,0.435,0.478],[0.18,0.58,0.639],[0.224,0.722,0.8],[0.043,0.059,0.161],[0.09,0.118,0.322],[0.133,0.176,0.478],[0.18,0.231,0.639],[0.224,0.29,0.8],[0.118,0.043,0.161],[0.235,0.09,0.322],[0.353,0.133,0.478],[0.471,0.18,0.639],[0.588,0.224,0.8],[0.161,0.043,0.118],[0.322,0.09,0.231],[0.478,0.133,0.349],[0.639,0.18,0.463],[0.8,0.224,0.58]]";
}
