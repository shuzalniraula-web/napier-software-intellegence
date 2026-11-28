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

/// 0 = healthy, 1 = watch, 2 = at-risk. Matches change-intelligence.ts.
#[no_mangle]
pub extern "C" fn health_status(score: u32) -> u32 {
    if score >= 80 {
        0
    } else if score >= 60 {
        1
    } else {
        2
    }
}

/// Recency-weighted live part score. Penalties are computed in TS.
#[no_mangle]
pub unsafe extern "C" fn part_health_score(
    penalties: *const f64,
    times: *const f64,
    len: u32,
    now_ms: f64,
) -> f64 {
    if penalties.is_null() || times.is_null() {
        return 100.0;
    }
    let values = std::slice::from_raw_parts(penalties, len as usize);
    let moments = std::slice::from_raw_parts(times, len as usize);
    let mut raw = 0.0;
    for index in 0..len as usize {
        let hours = (now_ms - moments[index]) / 3_600_000.0;
        let factor = if !hours.is_finite() || hours < 0.0 {
            1.0
        } else if hours <= 24.0 {
            1.0
        } else if hours <= 168.0 {
            0.5
        } else {
            0.25
        };
        raw += values[index] * factor;
    }
    (100.0 - raw).clamp(0.0, 100.0).round()
}

/// 0 = Low, 1 = Moderate, 2 = High, 3 = Critical. Matches impact.ts levelFor.
#[no_mangle]
pub extern "C" fn level_for(runtime_count: u32, entrypoints: u32, total_files: u32) -> u32 {
    let share = if total_files == 0 {
        0.0
    } else {
        runtime_count as f64 / total_files as f64
    };
    if runtime_count >= 50 || share >= 0.25 {
        3
    } else if runtime_count >= 15 || share >= 0.1 || entrypoints >= 8 {
        2
    } else if runtime_count >= 4 || entrypoints >= 2 {
        1
    } else {
        0
    }
}

/// Indexed impact traversal with depth, via, line, typeOnly and role.
/// edges: [from, to, line, typeOnly] x N ; output: [path, depth, via, line, typeOnly, role] x M.
#[no_mangle]
pub unsafe extern "C" fn impact_indexed(
    edges: *const u32,
    edge_count: u32,
    roles: *const u32,
    role_count: u32,
    seeds: *const u32,
    seed_count: u32,
    max_depth: u32,
    out: *mut u32,
    out_cap: u32,
) -> u32 {
    if edges.is_null() || roles.is_null() || seeds.is_null() || out.is_null() {
        return 0;
    }
    let edge_slice = std::slice::from_raw_parts(edges, edge_count as usize * 4);
    let role_slice = std::slice::from_raw_parts(roles, role_count as usize);
    let seed_slice = std::slice::from_raw_parts(seeds, seed_count as usize);
    let output = std::slice::from_raw_parts_mut(out, out_cap as usize);

    let mut reverse: Vec<Vec<(u32, u32, bool)>> = vec![Vec::new(); role_count as usize];
    for chunk in edge_slice.chunks_exact(4) {
        let from = chunk[0] as usize;
        let to = chunk[1] as usize;
        if from < reverse.len() && to < reverse.len() {
            reverse[to].push((chunk[0], chunk[2], chunk[3] != 0));
        }
    }

    let mut seen = vec![false; role_count as usize];
    let mut records: Vec<[u32; 6]> = Vec::new();
    let mut record_at: Vec<Option<usize>> = vec![None; role_count as usize];
    for seed in seed_slice {
        let index = *seed as usize;
        if index < seen.len() {
            seen[index] = true;
        }
    }

    let mut frontier: Vec<(u32, bool)> = seed_slice
        .iter()
        .copied()
        .filter(|value| (*value as usize) < seen.len())
        .map(|value| (value, false))
        .collect();

    for depth in 1..=max_depth {
        let mut next: Vec<(u32, bool)> = Vec::new();
        for (current, current_type_only) in &frontier {
            for (dependent, line, edge_type_only) in &reverse[*current as usize] {
                let type_only = *current_type_only || *edge_type_only;
                let index = *dependent as usize;
                if !seen[index] {
                    seen[index] = true;
                    let record = [
                        *dependent,
                        depth,
                        *current,
                        *line,
                        if type_only { 1 } else { 0 },
                        role_slice[index],
                    ];
                    if records.len() < output.len() / 6 {
                        record_at[index] = Some(records.len());
                        records.push(record);
                    }
                    next.push((*dependent, type_only));
                } else if let Some(position) = record_at[index] {
                    if records[position][4] == 1 && !type_only {
                        records[position][2] = *current;
                        records[position][3] = *line;
                        records[position][4] = 0;
                        next.push((*dependent, false));
                    }
                }
            }
        }
        if next.is_empty() {
            break;
        }
        frontier = next;
    }

    let total = (records.len() * 6).min(output.len());
    for index in 0..total {
        output[index] = records[index / 6][index % 6];
    }
    (total / 6) as u32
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
