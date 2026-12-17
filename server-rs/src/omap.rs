//! An insertion-ordered string map, for everything the Node server keeps in a JS Map (sessions,
//! clients, locks, branches, refs, mission-file tables). Lists and frames come out in that order,
//! and the TS suite compares the two servers: a HashMap here would shuffle them.

use std::collections::HashMap;

/// Insertion-ordered map with string keys: the iteration order of a JS Map.
#[derive(Clone, Debug)]
pub struct OMap<V> {
    items: Vec<(String, V)>,
    index: HashMap<String, usize>,
}

impl<V> Default for OMap<V> {
    fn default() -> Self {
        OMap { items: Vec::new(), index: HashMap::new() }
    }
}

impl<V> OMap<V> {
    pub fn new() -> Self {
        Self::default()
    }
    pub fn len(&self) -> usize {
        self.items.len()
    }
    pub fn is_empty(&self) -> bool {
        self.items.is_empty()
    }
    pub fn get(&self, k: &str) -> Option<&V> {
        self.index.get(k).map(|&i| &self.items[i].1)
    }
    pub fn get_mut(&mut self, k: &str) -> Option<&mut V> {
        match self.index.get(k) {
            Some(&i) => Some(&mut self.items[i].1),
            None => None,
        }
    }
    pub fn contains(&self, k: &str) -> bool {
        self.index.contains_key(k)
    }
    /// Replaces the value in place (Map.set keeps the original position).
    pub fn set(&mut self, k: &str, v: V) {
        if let Some(&i) = self.index.get(k) {
            self.items[i].1 = v;
        } else {
            self.index.insert(k.to_string(), self.items.len());
            self.items.push((k.to_string(), v));
        }
    }
    /// O(n): the tail shifts down one slot and every key after it is reindexed, so the JS order
    /// survives the removal.
    pub fn remove(&mut self, k: &str) -> Option<V> {
        let i = self.index.remove(k)?;
        let (_, v) = self.items.remove(i);
        for (j, (key, _)) in self.items.iter().enumerate().skip(i) {
            self.index.insert(key.clone(), j);
        }
        Some(v)
    }
    pub fn iter(&self) -> impl Iterator<Item = (&String, &V)> {
        self.items.iter().map(|(k, v)| (k, v))
    }
    pub fn iter_mut(&mut self) -> impl Iterator<Item = (&String, &mut V)> {
        self.items.iter_mut().map(|(k, v)| (&*k, v))
    }
    pub fn keys(&self) -> impl Iterator<Item = &String> {
        self.items.iter().map(|(k, _)| k)
    }
    pub fn key_list(&self) -> Vec<String> {
        self.items.iter().map(|(k, _)| k.clone()).collect()
    }
    pub fn values(&self) -> impl Iterator<Item = &V> {
        self.items.iter().map(|(_, v)| v)
    }
    pub fn values_mut(&mut self) -> impl Iterator<Item = &mut V> {
        self.items.iter_mut().map(|(_, v)| v)
    }
    pub fn retain(&mut self, mut f: impl FnMut(&str, &V) -> bool) {
        self.items.retain(|(k, v)| f(k, v));
        self.index = self.items.iter().enumerate().map(|(i, (k, _))| (k.clone(), i)).collect();
    }
}
