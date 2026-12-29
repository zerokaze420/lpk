use std::io::{self, Read};
use yaml_rust::{Yaml, YamlLoader};

enum Verdict { Reject(String), Defer(String) }

fn parse(text: &str, label: &str, uncertain: bool) -> Result<Yaml, Verdict> {
    match YamlLoader::load_from_str(text) {
        Ok(mut docs) if docs.len() == 1 => Ok(docs.remove(0)),
        Ok(_) => Err(Verdict::Reject(format!("{label} must contain exactly one YAML document"))),
        Err(error) if uncertain => Err(Verdict::Defer(format!("{label}: {error}"))),
        Err(error) => Err(Verdict::Reject(format!("{label}: {error}"))),
    }
}

fn valid_package_id(id: &str) -> bool {
    id.split('.').all(|part| {
        let mut pieces = part.split('-');
        let Some(first) = pieces.next() else { return false; };
        let mut chars = first.chars();
        matches!(chars.next(), Some('a'..='z'))
            && chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
            && pieces.all(|piece| !piece.is_empty() && piece.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit()))
    })
}

fn lint(package: &str, manifest: &str) -> Result<(), Verdict> {
    let manifest = parse(manifest, "lzc-manifest.yml", true)?;
    let package = if package.is_empty() { &manifest } else { &parse(package, "package.yml", false)? };
    let id = package["package"].as_str().ok_or_else(|| Verdict::Reject("package is missing".into()))?;
    if !valid_package_id(id) { return Err(Verdict::Reject(format!("invalid package ID: {id}"))); }
    let version = &package["version"];
    if version.is_badvalue() || version.is_null() || version.as_str().is_some_and(str::is_empty) {
        return Err(Verdict::Reject("version is missing".into()));
    }

    let subdomain = &manifest["application"]["subdomain"];
    match subdomain {
        Yaml::String(value) if !value.trim().is_empty() => Ok(()),
        Yaml::BadValue | Yaml::Null | Yaml::String(_) => Err(Verdict::Reject("application.subdomain is missing".into())),
        _ => Err(Verdict::Defer("unusual subdomain needs lzc-cli parser".into())),
    }
}

fn main() {
    let mut input = Vec::new();
    if io::stdin().read_to_end(&mut input).is_err() { std::process::exit(2); }
    let Some(split) = input.iter().position(|byte| *byte == 0) else { std::process::exit(2); };
    let (package, manifest) = (&input[..split], &input[split + 1..]);
    let Ok(package) = std::str::from_utf8(package) else { std::process::exit(1); };
    let Ok(manifest) = std::str::from_utf8(manifest) else { std::process::exit(1); };
    match lint(package, manifest) {
        Ok(()) => {}
        Err(Verdict::Reject(message)) => { eprintln!("{message}"); std::process::exit(1); }
        Err(Verdict::Defer(message)) => { eprintln!("{message}"); std::process::exit(2); }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const PACKAGE: &str = "package: community.lazycat.app.demo\nversion: 1.0.0\n";
    const MANIFEST: &str = "application:\n  subdomain: demo\nservices:\n  app:\n    image: registry.example/app:1\n";

    #[test]
    fn inline_metadata_requires_package_and_version() {
        assert!(lint("", &format!("{PACKAGE}{MANIFEST}")).is_ok());
        assert!(lint("", MANIFEST).is_err());
        assert!(lint("", &format!("package: cloud.demo\n{MANIFEST}")).is_err());
    }

    #[test]
    fn accepts_standard_v2_metadata() { assert!(lint(PACKAGE, MANIFEST).is_ok()); }

    #[test]
    fn rejects_invalid_package_id() {
        assert!(matches!(lint("package: Invalid_ID\nversion: 1.0.0\n", MANIFEST), Err(Verdict::Reject(_))));
    }

    #[test]
    fn rejects_missing_subdomain() {
        assert!(matches!(lint(PACKAGE, "application: {}\n"), Err(Verdict::Reject(_))));
    }

    #[test]
    fn defers_template_subdomain() {
        assert!(matches!(lint(PACKAGE, "application:\n  subdomain: {{ .S.AppDomain }}\n"), Err(Verdict::Defer(_))));
    }
}
