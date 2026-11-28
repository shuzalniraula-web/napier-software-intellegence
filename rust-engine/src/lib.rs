//! Nykst compute core: dependency traversal for large code graphs.
//!
//! ABI (all indices are u32, little-endian WASM memory):
//!   edges:    [from, to, from, to, ...]
//!   seeds:    [node_index, ...]
//!   out:      caller buffer for impacted indices
//! returns the number of impacted nodes written (capped by out_cap).

#[no_mangle]
pub extern "C" fn engine_version() -> u32 {
    1
}

/// Reverse BFS: which nodes depend on the seeds, up to `hops` levels.
#[no_mangle]
pub unsafe extern "C" fn impact_paths(
    edges: *const u32,
    edge_count: u32,
    seeds: *const u32,
    seed_count: u32,
    hops: u32,
    out: *mut u32,
    out_cap: u32,
) -> u32 {
    if edges.is_null() || seeds.is_null() || out.is_null() {
        return 0;
    }
    let edge_slice = std::slice::from_raw_parts(edges, edge_count as usize * 2);
    let seed_slice = std::slice::from_raw_parts(seeds, seed_count as usize);
    let output = std::slice::from_raw_parts_mut(out, out_cap as usize);

    let mut reverse: Vec<Vec<u32>> = Vec::new();
    for pair in edge_slice.chunks_exact(2) {
        let from = pair[0] as usize;
        let to = pair[1] as usize;
        let max = from.max(to);
        if reverse.len() <= max {
            reverse.resize(max + 1, Vec::new());
        }
        reverse[to].push(from as u32);
    }

    let mut seen = vec![false; reverse.len()];
    for seed in seed_slice {
        let index = *seed as usize;
        if index < seen.len() {
            seen[index] = true;
        }
    }

    let mut frontier: Vec<u32> = seed_slice
        .iter()
        .copied()
        .filter(|value| (*value as usize) < seen.len())
        .collect();
    let mut written = 0usize;

    for _ in 0..hops {
        let mut next: Vec<u32> = Vec::new();
        for current in &frontier {
            for dependent in &reverse[*current as usize] {
                if !seen[*dependent as usize] {
                    seen[*dependent as usize] = true;
                    if written < output.len() {
                        output[written] = *dependent;
                        written += 1;
                    }
                    next.push(*dependent);
                }
            }
        }
        if next.is_empty() {
            break;
        }
        frontier = next;
    }
    written as u32
}

const EMBEDDING_DIMENSIONS: usize = 1536;

const SYNONYMS: &[(&str, &str)] = &[
    ("retry", "backoff repeat"),
    ("retries", "backoff repeat"),
    ("bug", "defect fix failure"),
    ("failure", "error break outage"),
    ("failed", "error break outage"),
    ("error", "failure break"),
    ("deploy", "deployment release ship"),
    ("deployment", "deploy release ship"),
    ("decision", "adr choice rationale"),
    ("decisions", "adr choice rationale"),
    ("adr", "decision rationale"),
    ("owner", "ownership responsibility"),
    ("owners", "ownership responsibility"),
    ("history", "past changes commits"),
    ("memory", "context knowledge decision"),
    ("architecture", "structure modules boundaries"),
    ("dependency", "depends import coupling"),
    ("dependencies", "depends import coupling"),
    ("impact", "blast consequence affected"),
    ("security", "credential secret auth"),
    ("payment", "checkout billing charge"),
    ("checkout", "payment billing charge"),
];

fn hash_word(word: &str) -> u32 {
    let mut value: u32 = 2_166_136_261;
    for byte in word.bytes() {
        value ^= byte as u32;
        value = value.wrapping_mul(16_777_619);
    }
    value
}

#[no_mangle]
pub extern "C" fn embedding_dimensions() -> u32 {
    EMBEDDING_DIMENSIONS as u32
}

/// Deterministic keyless embedding. Matches the TypeScript implementation.
#[no_mangle]
pub unsafe extern "C" fn embed_text(
    text_ptr: *const u8,
    text_len: u32,
    out_ptr: *mut f64,
    out_cap: u32,
) -> u32 {
    if text_ptr.is_null() || out_ptr.is_null() {
        return 0;
    }
    let bytes = std::slice::from_raw_parts(text_ptr, text_len as usize);
    let text = match std::str::from_utf8(bytes) {
        Ok(value) => value,
        Err(_) => return 0,
    };
    let output = std::slice::from_raw_parts_mut(out_ptr, out_cap as usize);
    let mut vector = vec![0f64; EMBEDDING_DIMENSIONS];

    let lower = text.to_lowercase();
    let tokens: Vec<&str> = lower
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|token| token.len() > 2)
        .take(400)
        .collect();

    for token in tokens {
        let mut words = vec![token.to_string()];
        if let Some((_, synonyms)) = SYNONYMS.iter().find(|(key, _)| *key == token) {
            for word in synonyms.split_whitespace() {
                words.push(word.to_string());
            }
        }
        for word in words {
            let primary = (hash_word(&word) as usize) % EMBEDDING_DIMENSIONS;
            vector[primary] += 2.0;
            let secondary_word = format!("{}#context", word);
            let secondary = (hash_word(&secondary_word) as usize) % EMBEDDING_DIMENSIONS;
            vector[secondary] += 1.0;
        }
    }

    let magnitude = vector.iter().map(|value| value * value).sum::<f64>().sqrt();
    let divisor = if magnitude == 0.0 { 1.0 } else { magnitude };
    let count = out_cap.min(EMBEDDING_DIMENSIONS as u32) as usize;
    for index in 0..count {
        output[index] = ((vector[index] / divisor) * 10_000.0).round() / 10_000.0;
    }
    count as u32
}

#[no_mangle]
pub unsafe extern "C" fn cosine_similarity(a: *const f64, b: *const f64, len: u32) -> f64 {
    if a.is_null() || b.is_null() {
        return 0.0;
    }
    let left = std::slice::from_raw_parts(a, len as usize);
    let right = std::slice::from_raw_parts(b, len as usize);
    let mut dot = 0.0;
    let mut magnitude_a = 0.0;
    let mut magnitude_b = 0.0;
    for index in 0..len as usize {
        dot += left[index] * right[index];
        magnitude_a += left[index] * left[index];
        magnitude_b += right[index] * right[index];
    }
    if magnitude_a == 0.0 || magnitude_b == 0.0 {
        return 0.0;
    }
    dot / (magnitude_a.sqrt() * magnitude_b.sqrt())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn traverses_dependents_in_reverse() {
        // edges: A->B, B->C, C->D ; seed C ; expect B, A
        let edges = [0, 1, 1, 2, 2, 3];
        let seeds = [2];
        let mut out = [0u32; 8];
        let count = unsafe {
            impact_paths(
                edges.as_ptr(),
                3,
                seeds.as_ptr(),
                1,
                3,
                out.as_mut_ptr(),
                out.len() as u32,
            )
        };
        assert_eq!(count, 2);
        assert_eq!(&out[..2], &[1, 0]);
    }

    #[test]
    fn respects_hop_limit() {
        let edges = [0, 1, 1, 2, 2, 3];
        let seeds = [3];
        let mut out = [0u32; 8];
        let count = unsafe {
            impact_paths(
                edges.as_ptr(),
                3,
                seeds.as_ptr(),
                1,
                1,
                out.as_mut_ptr(),
                out.len() as u32,
            )
        };
        assert_eq!(count, 1);
        assert_eq!(out[0], 2);
    }

    #[test]
    fn version_is_stable() {
        assert_eq!(engine_version(), 1);
    }
}
