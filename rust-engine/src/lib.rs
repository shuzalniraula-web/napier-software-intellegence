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
