//! Cross-team change intelligence — the pre-merge verdict layer.
//!
//! The same pure grouping the TypeScript org route computed, moved into
//! the Rust engine so every verdict Napier ships comes from one place:
//!  - collisions: simultaneous changes that interact semantically (same
//!    public contract, or a contract × downstream consumer change),
//!  - pre-flight: per-change ground truth (contracts touched, downstream
//!    consuming units, active edits on the same boundary, invariants).
//!
//! Deterministic over evidence supplied by the caller (open PR files from
//! GitHub, boundary contracts from stored analysis, consequence lessons
//! from joined CI outcomes). No I/O, no model calls.

use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet, HashMap};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrInput {
    pub repository_full_name: String,
    pub number: String,
    pub title: String,
    #[serde(default)]
    pub url: String,
    pub unit_id: String,
    #[serde(default)]
    pub touched_paths: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExternalConsumer {
    pub repository: String,
    pub unit_id: String,
    pub file: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContractInput {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub kind: String,
    pub owner: String,
    #[serde(default)]
    pub path: String,
    pub owner_unit_id: String,
    pub visibility: String,
    #[serde(default)]
    pub consumers: Vec<String>,
    #[serde(default)]
    pub external_consumers: Vec<ExternalConsumer>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LessonInput {
    pub repository: String,
    #[serde(default)]
    pub path: Option<String>,
    pub title: String,
    pub break_rate_percent: f64,
    pub confidence: f64,
    #[serde(default)]
    pub breaks: i64,
    #[serde(default)]
    pub lift: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CollisionsRequest {
    #[serde(default)]
    pub prs: Vec<PrInput>,
    #[serde(default)]
    pub contracts: Vec<ContractInput>,
    #[serde(default)]
    pub lessons: Vec<LessonInput>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContractRef {
    pub id: String,
    pub name: String,
    pub owner: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrRef {
    pub repository: String,
    pub number: String,
    pub title: String,
    pub url: String,
    pub unit_id: String,
}

impl From<&PrInput> for PrRef {
    fn from(pr: &PrInput) -> Self {
        Self {
            repository: pr.repository_full_name.clone(),
            number: pr.number.clone(),
            title: pr.title.clone(),
            url: pr.url.clone(),
            unit_id: pr.unit_id.clone(),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CollisionGroup {
    pub id: String,
    pub kind: String,
    pub contracts: Vec<ContractRef>,
    pub prs: Vec<PrRef>,
    pub affected_unit_ids: Vec<String>,
    pub verdict: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreflightContract {
    pub id: String,
    pub name: String,
    pub owner_unit_id: String,
    pub external_unit_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InvariantRef {
    pub title: String,
    pub break_rate_percent: f64,
    pub confidence: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreflightEntry {
    pub pr: PrRef,
    pub contracts: Vec<PreflightContract>,
    pub active_edits: Vec<PrRef>,
    pub invariants: Vec<InvariantRef>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CollisionsResponse {
    pub collisions: Vec<CollisionGroup>,
    pub preflight: Vec<PreflightEntry>,
}

fn normalize(path: &str) -> String {
    path.replace('\\', "/").trim_start_matches("./").to_string()
}

fn in_scope(candidate: &str, target: &str) -> bool {
    let value = normalize(candidate);
    let target = normalize(target);
    value == target
        || value.ends_with(&format!("/{target}"))
        || target.ends_with(&format!("/{value}"))
}

fn external_units(contracts: &[&ContractInput]) -> Vec<String> {
    let mut set = BTreeSet::new();
    for c in contracts {
        for x in &c.external_consumers {
            if x.unit_id != c.owner_unit_id {
                set.insert(x.unit_id.clone());
            }
        }
    }
    set.into_iter().collect()
}

struct UnionFind {
    parent: Vec<usize>,
}

impl UnionFind {
    fn new(n: usize) -> Self {
        Self {
            parent: (0..n).collect(),
        }
    }
    fn find(&mut self, x: usize) -> usize {
        if self.parent[x] != x {
            let root = self.find(self.parent[x]);
            self.parent[x] = root;
            root
        } else {
            x
        }
    }
    fn union(&mut self, a: usize, b: usize) {
        let (ra, rb) = (self.find(a), self.find(b));
        self.parent[ra] = rb;
    }
}

/// Computes collision groups and pre-flight entries. Pure and deterministic:
/// same inputs always produce byte-identical outputs (sorted everywhere).
pub fn compute_collisions(req: &CollisionsRequest) -> CollisionsResponse {
    let prs = &req.prs;
    let public: Vec<&ContractInput> = req
        .contracts
        .iter()
        .filter(|c| c.visibility == "public")
        .collect();

    let mut touched: HashMap<usize, Vec<&ContractInput>> = HashMap::new();
    for (i, pr) in prs.iter().enumerate() {
        let hits: Vec<&ContractInput> = public
            .iter()
            .copied()
            .filter(|c| {
                c.owner == pr.repository_full_name
                    && !c.path.is_empty()
                    && pr.touched_paths.iter().any(|p| in_scope(&c.path, p))
            })
            .collect();
        if !hits.is_empty() {
            touched.insert(i, hits);
        }
    }

    let mut uf = UnionFind::new(prs.len());
    let mut pair_kinds: HashMap<String, String> = HashMap::new();
    let pair_key = |a: usize, b: usize| format!("{}:{}", a.min(b), a.max(b));

    // (a) shared contract
    let mut by_contract: HashMap<String, Vec<usize>> = HashMap::new();
    for (i, contracts) in &touched {
        for c in contracts {
            by_contract.entry(c.id.clone()).or_default().push(*i);
        }
    }
    for list in by_contract.values() {
        for k in 1..list.len() {
            uf.union(list[0], list[k]);
            pair_kinds.insert(pair_key(list[0], list[k]), "shared-contract".to_string());
        }
    }

    // (b) downstream break
    for (i, pr_i) in prs.iter().enumerate() {
        let Some(contracts_i) = touched.get(&i) else {
            continue;
        };
        for c in contracts_i {
            for (j, pr_j) in prs.iter().enumerate() {
                if i == j {
                    continue;
                }
                let file_hit = c.external_consumers.iter().any(|x| {
                    x.repository == pr_j.repository_full_name
                        && pr_j
                            .touched_paths
                            .iter()
                            .any(|p| in_scope(&x.file, p) || in_scope(p, &x.file))
                });
                let unit_hit = c
                    .external_consumers
                    .iter()
                    .any(|x| x.unit_id == pr_j.unit_id && x.unit_id != c.owner_unit_id);
                if file_hit || unit_hit {
                    uf.union(i, j);
                    let k = pair_key(i, j);
                    let prev = pair_kinds.get(&k).cloned();
                    pair_kinds.insert(
                        k,
                        match prev.as_deref() {
                            Some("shared-contract") => "mixed".to_string(),
                            _ => "downstream-break".to_string(),
                        },
                    );
                }
            }
            let _ = pr_i;
        }
    }

    // Groups over EVERY pr (downstream side often touches no contract itself).
    let mut groups: BTreeMap<usize, Vec<usize>> = BTreeMap::new();
    for i in 0..prs.len() {
        groups.entry(uf.find(i)).or_default().push(i);
    }

    let mut collisions: Vec<CollisionGroup> = Vec::new();
    for members in groups.values() {
        if members.len() < 2 || !members.iter().any(|i| touched.contains_key(i)) {
            continue;
        }
        let member_set: BTreeSet<usize> = members.iter().copied().collect();
        let mut kinds: BTreeSet<String> = BTreeSet::new();
        for (k, kind) in &pair_kinds {
            let parts: Vec<usize> = k.split(':').filter_map(|p| p.parse().ok()).collect();
            if parts.len() == 2 && member_set.contains(&parts[0]) && member_set.contains(&parts[1])
            {
                kinds.insert(kind.clone());
            }
        }
        let mut contracts_map: BTreeMap<String, &ContractInput> = BTreeMap::new();
        for i in members {
            if let Some(list) = touched.get(i) {
                for c in list {
                    contracts_map.insert(c.id.clone(), c);
                }
            }
        }
        let contracts: Vec<&ContractInput> = contracts_map.values().copied().collect();
        let mut group_prs: Vec<&PrInput> = members.iter().map(|i| &prs[*i]).collect();
        group_prs.sort_by(|a, b| {
            a.repository_full_name
                .cmp(&b.repository_full_name)
                .then_with(|| a.number.cmp(&b.number))
        });
        let mut affected: BTreeSet<String> = BTreeSet::new();
        for c in &contracts {
            affected.insert(c.owner_unit_id.clone());
        }
        for u in external_units(&contracts) {
            affected.insert(u);
        }
        let kind = if kinds.len() > 1 || kinds.contains("mixed") {
            "mixed"
        } else if kinds.contains("downstream-break") {
            "downstream-break"
        } else {
            "shared-contract"
        };
        let contract_names: Vec<&str> = contracts.iter().map(|c| c.name.as_str()).collect();
        let names = contract_names.join(", ");
        let verdict = match kind {
            "shared-contract" => format!(
                "{} changes touch the same public contract ({}) at the same time. Each passes alone; together they collide. Land them as one bundle, in order.",
                group_prs.len(),
                names
            ),
            "downstream-break" => format!(
                "One change alters a contract another active change depends on ({}). Land the contract change and its consumers together, in order.",
                names
            ),
            _ => format!(
                "These changes interact through {}: shared contracts and downstream consumers. Treat them as one bundle and merge in order.",
                names
            ),
        };
        collisions.push(CollisionGroup {
            id: format!(
                "collision:{}:{}",
                contracts
                    .iter()
                    .map(|c| c.id.clone())
                    .collect::<Vec<_>>()
                    .join("+"),
                group_prs
                    .iter()
                    .map(|p| format!("{}#{}", p.repository_full_name, p.number))
                    .collect::<Vec<_>>()
                    .join(",")
            ),
            kind: kind.to_string(),
            contracts: contracts
                .iter()
                .map(|c| ContractRef {
                    id: c.id.clone(),
                    name: c.name.clone(),
                    owner: c.owner.clone(),
                })
                .collect(),
            prs: group_prs.iter().map(|p| PrRef::from(*p)).collect(),
            affected_unit_ids: affected.into_iter().collect(),
            verdict,
        });
    }
    collisions.sort_by(|a, b| a.id.cmp(&b.id));

    // Pre-flight per PR touching a contract with real consumers — same-repo
    // consumers count too (mirrors the TS layer: visibility gates collisions
    // between teams, consumer-presence gates pre-flight within any repo).
    let mut preflight = Vec::new();
    for pr in prs.iter() {
        let contracts: Vec<&ContractInput> = req
            .contracts
            .iter()
            .filter(|c| {
                c.owner == pr.repository_full_name
                    && !c.path.is_empty()
                    && (!c.consumers.is_empty() || !c.external_consumers.is_empty())
                    && pr.touched_paths.iter().any(|p| in_scope(&c.path, p))
            })
            .collect();
        if contracts.is_empty() {
            continue;
        }
        let contracts: Vec<&ContractInput> = contracts;
        let group = collisions.iter().find(|g| {
            g.prs
                .iter()
                .any(|p| p.repository == pr.repository_full_name && p.number == pr.number)
        });
        let mut invariants = Vec::new();
        for c in &contracts {
            for l in &req.lessons {
                let Some(path) = &l.path else { continue };
                if l.repository == c.owner
                    && (in_scope(&c.path, path) || in_scope(path, &c.path))
                    && (l.breaks > 0 || l.lift > 1.5)
                {
                    invariants.push(InvariantRef {
                        title: l.title.clone(),
                        break_rate_percent: l.break_rate_percent,
                        confidence: l.confidence,
                    });
                }
            }
        }
        preflight.push(PreflightEntry {
            pr: PrRef::from(pr),
            contracts: contracts
                .iter()
                .map(|c| PreflightContract {
                    id: c.id.clone(),
                    name: c.name.clone(),
                    owner_unit_id: c.owner_unit_id.clone(),
                    external_unit_ids: external_units(&[c]),
                })
                .collect(),
            active_edits: group
                .map(|g| {
                    g.prs
                        .iter()
                        .filter(|p| {
                            !(p.repository == pr.repository_full_name && p.number == pr.number)
                        })
                        .cloned()
                        .collect()
                })
                .unwrap_or_default(),
            invariants,
        });
    }

    CollisionsResponse {
        collisions,
        preflight,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn contract(
        id: &str,
        name: &str,
        owner: &str,
        path: &str,
        unit: &str,
        ext: Vec<ExternalConsumer>,
    ) -> ContractInput {
        ContractInput {
            id: id.into(),
            name: name.into(),
            kind: "export".into(),
            owner: owner.into(),
            path: path.into(),
            owner_unit_id: unit.into(),
            visibility: "public".into(),
            consumers: vec![],
            external_consumers: ext,
        }
    }

    fn pr(repo: &str, number: &str, unit: &str, paths: Vec<&str>) -> PrInput {
        PrInput {
            repository_full_name: repo.into(),
            number: number.into(),
            title: "Change".into(),
            url: String::new(),
            unit_id: unit.into(),
            touched_paths: paths.iter().map(|s| s.to_string()).collect(),
        }
    }

    fn fixture() -> Vec<ContractInput> {
        vec![contract(
            "acme/billing:export:chargeCard",
            "chargeCard",
            "acme/billing",
            "src/charge.ts",
            "pod:payments",
            vec![ExternalConsumer {
                repository: "acme/store".into(),
                unit_id: "pod:checkout".into(),
                file: "src/checkout.ts".into(),
            }],
        )]
    }

    #[test]
    fn shared_contract_collision() {
        let req = CollisionsRequest {
            prs: vec![
                pr("acme/billing", "88", "pod:payments", vec!["src/charge.ts"]),
                pr("acme/billing", "91", "pod:payments", vec!["src/charge.ts"]),
            ],
            contracts: fixture(),
            lessons: vec![],
        };
        let out = compute_collisions(&req);
        assert_eq!(out.collisions.len(), 1);
        assert_eq!(out.collisions[0].kind, "shared-contract");
        assert_eq!(out.collisions[0].prs.len(), 2);
    }

    #[test]
    fn downstream_break_collision() {
        let req = CollisionsRequest {
            prs: vec![
                pr("acme/billing", "88", "pod:payments", vec!["src/charge.ts"]),
                pr("acme/store", "12", "pod:checkout", vec!["src/checkout.ts"]),
            ],
            contracts: fixture(),
            lessons: vec![],
        };
        let out = compute_collisions(&req);
        assert_eq!(out.collisions.len(), 1);
        assert_eq!(out.collisions[0].kind, "downstream-break");
        assert!(out.collisions[0]
            .affected_unit_ids
            .contains(&"pod:checkout".to_string()));
        // Pre-flight for the contract changer names the downstream pod + active edit.
        let pf = out.preflight.iter().find(|e| e.pr.number == "88").unwrap();
        assert_eq!(
            pf.contracts[0].external_unit_ids,
            vec!["pod:checkout".to_string()]
        );
        assert_eq!(pf.active_edits.len(), 1);
    }

    #[test]
    fn preflight_covers_same_repo_consumers() {
        // Internal contract (same-repo consumers only): no collision, but
        // pre-flight must still fire — downstream impact exists in-repo.
        let mut c = contract(
            "acme/billing:export:helper",
            "helper",
            "acme/billing",
            "src/internal.ts",
            "pod:payments",
            vec![],
        );
        c.visibility = "internal".into();
        c.consumers = vec!["src/charge.ts".into()];
        let req = CollisionsRequest {
            prs: vec![pr(
                "acme/billing",
                "88",
                "pod:payments",
                vec!["src/internal.ts"],
            )],
            contracts: vec![c],
            lessons: vec![],
        };
        let out = compute_collisions(&req);
        assert!(out.collisions.is_empty());
        assert_eq!(out.preflight.len(), 1);
        assert_eq!(out.preflight[0].contracts[0].name, "helper");
    }

    #[test]
    fn solo_and_internal_changes_do_not_collide() {
        let req = CollisionsRequest {
            prs: vec![pr(
                "acme/billing",
                "88",
                "pod:payments",
                vec!["src/charge.ts"],
            )],
            contracts: fixture(),
            lessons: vec![],
        };
        assert!(compute_collisions(&req).collisions.is_empty());
    }

    #[test]
    fn preflight_carries_invariants() {
        let req = CollisionsRequest {
            prs: vec![pr(
                "acme/billing",
                "88",
                "pod:payments",
                vec!["src/charge.ts"],
            )],
            contracts: fixture(),
            lessons: vec![LessonInput {
                repository: "acme/billing".into(),
                path: Some("src/charge.ts".into()),
                title: "Treat this path as protected".into(),
                break_rate_percent: 44.0,
                confidence: 0.8,
                breaks: 4,
                lift: 4.4,
            }],
        };
        let out = compute_collisions(&req);
        assert_eq!(out.preflight.len(), 1);
        assert_eq!(out.preflight[0].invariants.len(), 1);
        assert_eq!(out.preflight[0].invariants[0].break_rate_percent, 44.0);
    }
}
