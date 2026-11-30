pub const HTML: &str = include_str!("../web/index.html");
pub const CSS: &str = include_str!("../web/styles.css");
pub const ICON: &str = include_str!("../web/favicon.svg");

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn page_contains_the_core_product_story() {
        for phrase in [
            "AI infrastructure,",
            "Process-tree flight recorder",
            "Inline containment",
            "Host-vs-GPU stall correlator",
            "KV-cache and memory pressure guard",
            "Behavioral side-effect diff",
            "Anonymized failure datasets",
        ] {
            assert!(HTML.contains(phrase), "missing page section: {phrase}");
        }
    }

    #[test]
    fn page_has_no_javascript_or_external_dependencies() {
        let page = HTML.to_lowercase();
        assert!(!page.contains("<script"));
        assert!(!page.contains("typescript"));
        assert!(!page.contains("react"));
        assert!(!page.contains("https://fonts."));
    }
}
