//! Which mods a mod needs, read from its own PBOs: every CfgPatches class lists `requiredAddons`, and the
//! mod that declares a required patch is the one needed. Nothing is fetched: Steam keeps no list of a
//! Workshop item's dependencies on disk (appworkshop_107410.acf has sizes and times only), so the PBO
//! headers are the one local source. The same reading as the Mods tab's details (moddetail::mod_patches,
//! cached per folder and time).
//!
//! Limits, said once: a config that is compressed, larger than pbo::CONFIG_MAX, built from #include
//! files, or inside an encrypted .ebo is not read, so its patches are unknown. A patch nobody installed
//! declares is reported missing; when its name says which mod it belongs to (KNOWN), that mod is named
//! with its Workshop page, otherwise the patch itself with a Workshop search.
use super::moddetail::mod_patches;
use std::collections::HashMap;
use std::path::PathBuf;

/// A mod a launch can use: its name, Workshop id ("" for a local one), folder and -mod= entry.
#[derive(Clone, Debug, PartialEq)]
pub struct Provider {
    pub name: String,
    pub workshop_id: String,
    pub path: PathBuf,
    pub arg: String,
}

/// One needed mod: installed (with its index in the provider list) or missing.
#[derive(Clone, Debug, PartialEq)]
pub struct Need {
    pub name: String,
    pub workshop_id: String,
    /// Index in the providers given to `needs`/`resolve`; None when it is not installed.
    pub installed: Option<usize>,
    /// The required patches it answers (or, missing, the ones nobody declares).
    pub patches: Vec<String>,
}

impl Need {
    /// Where the user can get it: the Workshop page, or a Workshop search for the patch name.
    pub fn link(&self) -> String {
        if !self.workshop_id.is_empty() {
            return super::game::workshop_url(&self.workshop_id);
        }
        let q: String = self
            .patches
            .first()
            .map(|p| p.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '_').take(64).collect())
            .unwrap_or_default();
        if q.is_empty() {
            String::new()
        } else {
            format!("https://steamcommunity.com/workshop/browse/?appid=107410&searchtext={}", q)
        }
    }
}

/// Patches of the game itself and of the Creator DLC: never a mod to find. (A Creator DLC needed by a
/// mod is still a real need; it is told apart by the providers list, where the DLC folders are given.)
pub fn is_vanilla(patch: &str) -> bool {
    let l = patch.to_ascii_lowercase();
    l.starts_with("a3_") || l == "3den" || l.starts_with("a3data") || l == "core"
}

/// Mods whose patches have a recognisable name, to name the mod when it is not installed. Prefix,
/// name, Workshop id. Short on purpose: only names that are unambiguous.
const KNOWN: &[(&str, &str, &str)] = &[
    ("cba_", "CBA_A3", "450814997"),
    ("ace_", "ACE", "463939057"),
    ("cup_terrains_", "CUP Terrains - Core", "583496184"),
    // The Arma 2 world classes CUP Terrains - Core brings back (CAStructures, CA_Plants2_Misc, CAData...).
    ("castructures", "CUP Terrains - Core", "583496184"),
    ("ca_", "CUP Terrains - Core", "583496184"),
    ("cadata", "CUP Terrains - Core", "583496184"),
    ("camisc", "CUP Terrains - Core", "583496184"),
    ("cabuildings", "CUP Terrains - Core", "583496184"),
    ("caroads", "CUP Terrains - Core", "583496184"),
    ("cup_weapons_", "CUP Weapons", "497660133"),
    ("cup_creatures_", "CUP Units", "497661914"),
    ("cup_units_", "CUP Units", "497661914"),
    ("cup_vehicles_", "CUP Vehicles", "541888371"),
    ("cup_airvehicles_", "CUP Vehicles", "541888371"),
    ("cup_wheeledvehicles_", "CUP Vehicles", "541888371"),
    ("cup_trackedvehicles_", "CUP Vehicles", "541888371"),
    ("cup_watervehicles_", "CUP Vehicles", "541888371"),
];

fn known(patch: &str) -> Option<(&'static str, &'static str)> {
    let l = patch.to_ascii_lowercase();
    KNOWN
        .iter()
        .find(|(p, _, _)| l.starts_with(p))
        .map(|(_, n, id)| (*n, *id))
}

/// patch (lower case) -> provider index, from every provider's PBOs. Built once per call.
fn index(providers: &[Provider]) -> HashMap<String, usize> {
    let mut m = HashMap::new();
    for (i, p) in providers.iter().enumerate() {
        for n in mod_patches(&p.path).0 {
            m.entry(n.to_ascii_lowercase()).or_insert(i);
        }
    }
    m
}

/// Group unmet patches into needs: by provider when installed, by KNOWN mod, else one per patch.
fn group(unmet: Vec<String>, idx: &HashMap<String, usize>, providers: &[Provider]) -> Vec<Need> {
    let mut out: Vec<Need> = Vec::new();
    for patch in unmet {
        let (name, id, inst) = match idx.get(&patch.to_ascii_lowercase()) {
            Some(&i) => (providers[i].name.clone(), providers[i].workshop_id.clone(), Some(i)),
            None => match known(&patch) {
                Some((n, id)) => (n.to_string(), id.to_string(), None),
                None => (patch.clone(), String::new(), None),
            },
        };
        let same = |n: &Need| match (inst, n.installed) {
            (Some(a), Some(b)) => a == b,
            (None, None) => n.name == name,
            _ => false,
        };
        match out.iter_mut().find(|n| same(n)) {
            Some(n) => n.patches.push(patch),
            None => out.push(Need {
                name,
                workshop_id: id,
                installed: inst,
                patches: vec![patch],
            }),
        }
    }
    // Missing first (what the user must act on), then by name.
    out.sort_by(|a, b| (a.installed.is_some(), a.name.to_lowercase()).cmp(&(b.installed.is_some(), b.name.to_lowercase())));
    out
}

/// What one mod (at `dir`) needs, one row per mod. `providers`: every installed mod (the one itself is skipped).
pub fn needs(dir: &std::path::Path, providers: &[Provider]) -> Vec<Need> {
    let (own, req) = mod_patches(dir);
    let others: Vec<Provider> = providers
        .iter()
        .filter(|p| super::paths::lower(&p.path) != super::paths::lower(dir))
        .cloned()
        .collect();
    let idx = index(&others);
    let unmet: Vec<String> = req
        .into_iter()
        .filter(|r| !is_vanilla(r) && !own.iter().any(|o| o.eq_ignore_ascii_case(r)))
        .take(400)
        .collect();
    // Indices refer to `others`: map them back to `providers`.
    group(unmet, &idx, &others)
        .into_iter()
        .map(|mut n| {
            n.installed = n.installed.and_then(|i| {
                let lp = super::paths::lower(&others[i].path);
                providers.iter().position(|p| super::paths::lower(&p.path) == lp)
            });
            n
        })
        .collect()
}

/// A launch's mods and everything they need, transitively. `selected`: indices into `providers` of the
/// mods on the command line. Returns the indices to add (in the order found) and what is missing.
pub fn resolve(selected: &[usize], providers: &[Provider]) -> (Vec<usize>, Vec<Need>) {
    let idx = index(providers);
    let mut on: Vec<usize> = selected.to_vec();
    let mut added: Vec<usize> = Vec::new();
    let mut have: Vec<String> = Vec::new();
    let mut todo: Vec<usize> = selected.to_vec();
    let mut unmet: Vec<String> = Vec::new();
    for &i in selected {
        have.extend(mod_patches(&providers[i].path).0.into_iter().map(|p| p.to_ascii_lowercase()));
    }
    while let Some(i) = todo.pop() {
        for r in mod_patches(&providers[i].path).1 {
            let lr = r.to_ascii_lowercase();
            if is_vanilla(&r) || have.contains(&lr) || unmet.iter().any(|u| u.eq_ignore_ascii_case(&r)) {
                continue;
            }
            match idx.get(&lr) {
                Some(&j) if !on.contains(&j) => {
                    on.push(j);
                    added.push(j);
                    todo.push(j);
                    have.extend(mod_patches(&providers[j].path).0.into_iter().map(|p| p.to_ascii_lowercase()));
                }
                Some(_) => have.push(lr),
                None => unmet.push(r),
            }
        }
    }
    (added, group(unmet, &idx, providers))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::pbo::tests::{make_pbo, rap_patches};

    fn modf(root: &std::path::Path, name: &str, patch: &str, req: &[&str]) -> Provider {
        let d = root.join(name);
        std::fs::create_dir_all(d.join("addons")).unwrap();
        std::fs::write(
            d.join("addons").join(format!("{}.pbo", patch)),
            make_pbo(&[("config.bin", &rap_patches(patch, req))]),
        )
        .unwrap();
        Provider { name: name.trim_start_matches('@').into(), workshop_id: String::new(), path: d.clone(), arg: name.into() }
    }

    // The owner's case: a CUP terrain (Ivanivka) selected alone. Its PBO requires CAStructures, which
    // CUP Terrains - Core declares. Installed: the core joins the launch, and CBA, which the core needs.
    // Not installed: the launch is refused and names "CUP Terrains - Core" with its Workshop page.
    #[test]
    fn a_terrain_brings_its_dependencies_or_names_the_missing_one() {
        let root = std::env::temp_dir().join(format!("eem-native-deps-{}", crate::core::sys::random_hex(4)));
        let ivan = modf(&root, "@Ivanivka", "ivanivka", &["CA_Plants2_Misc", "CAStructures", "A3_Map_Data", "cup_terrains_core"]);
        let core = modf(&root, "@CUP Terrains - Core", "cup_terrains_core", &["cba_main", "A3_Data_F"]);
        // The core declares the CA patches too: a second PBO.
        std::fs::write(
            core.path.join("addons").join("ca.pbo"),
            make_pbo(&[("config.bin", &rap_patches("CAStructures", &[]))]),
        )
        .unwrap();
        std::fs::write(
            core.path.join("addons").join("plants.pbo"),
            make_pbo(&[("config.bin", &rap_patches("CA_Plants2_Misc", &["CAStructures"]))]),
        )
        .unwrap();
        let cba = modf(&root, "@CBA_A3", "cba_main", &[]);
        let other = modf(&root, "@Other", "other_x", &[]);

        let all = vec![ivan.clone(), core.clone(), cba.clone(), other.clone()];
        let (add, missing) = resolve(&[0], &all);
        assert_eq!(add, vec![1, 2], "the core, then what the core needs; nothing else");
        assert!(missing.is_empty(), "{:?}", missing);

        let without = vec![ivan.clone(), cba.clone(), other.clone()];
        let (add, missing) = resolve(&[0], &without);
        assert!(add.is_empty());
        assert_eq!(missing.len(), 1, "{:?}", missing);
        assert_eq!(missing[0].name, "CUP Terrains - Core");
        assert_eq!(missing[0].installed, None);
        assert_eq!(missing[0].link(), "https://steamcommunity.com/sharedfiles/filedetails/?id=583496184");
        assert_eq!(missing[0].patches.len(), 3, "the three patches, one row");

        // The Mods tab's details: one row per mod, the missing one first, installed ones point at the list.
        let n = needs(&ivan.path, &[ivan.clone(), cba.clone(), core.clone()]);
        assert_eq!(n.iter().map(|x| (x.name.as_str(), x.installed)).collect::<Vec<_>>(), vec![("CUP Terrains - Core", Some(2))]);
        let unknown = modf(&root, "@Odd", "odd", &["zzz_mystery"]);
        let n = needs(&unknown.path, &[unknown.clone()]);
        assert_eq!(n[0].name, "zzz_mystery");
        assert_eq!(n[0].link(), "https://steamcommunity.com/workshop/browse/?appid=107410&searchtext=zzz_mystery");
        let _ = std::fs::remove_dir_all(&root);
    }

    /// This PC's real Workshop mods, when there are any: every resolution finishes, and prints what it
    /// would call missing so a false "missing" can be seen by eye. Never fails on content.
    #[test]
    #[ignore]
    fn real_workshop_mods_resolve() {
        let root = std::env::var("EEM_WORKSHOP_DIR")
            .unwrap_or_else(|_| r"C:\Program Files (x86)\Steam\steamapps\workshop\content\107410".into());
        let Ok(rd) = std::fs::read_dir(&root) else {
            eprintln!("no Workshop folder: skipped");
            return;
        };
        let all: Vec<Provider> = rd
            .flatten()
            .map(|e| {
                let cpp = crate::core::paths::read_head(&e.path().join("meta.cpp"), 4096);
                let name = crate::core::moddetail::cpp_field(&cpp, "name");
                Provider { name, workshop_id: e.file_name().to_string_lossy().into(), path: e.path(), arg: String::new() }
            })
            .collect();
        for i in 0..all.len() {
            let (add, missing) = resolve(&[i], &all);
            eprintln!("{} ({}): +{} missing {:?}", all[i].name, all[i].workshop_id, add.len(), missing.iter().map(|m| (&m.name, m.patches.len())).collect::<Vec<_>>());
        }
    }
}
