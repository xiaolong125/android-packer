use crate::models::BuildArtifact;
use serde::Deserialize;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;
use walkdir::WalkDir;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct OutputMetadata {
    variant_name: Option<String>,
    #[serde(default)]
    elements: Vec<OutputElement>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct OutputElement {
    version_code: Option<i64>,
    version_name: Option<String>,
    output_file: Option<String>,
}

struct ApkMeta {
    version_name: Option<String>,
    version_code: Option<i64>,
    variant_name: Option<String>,
}

fn load_output_metadata_map(apk_root: &Path) -> HashMap<PathBuf, ApkMeta> {
    let mut map = HashMap::new();
    if !apk_root.is_dir() {
        return map;
    }

    for entry in WalkDir::new(apk_root).into_iter().flatten() {
        if entry.file_type().is_file() && entry.file_name() == "output-metadata.json" {
            if let Ok(content) = fs::read_to_string(entry.path()) {
                if let Ok(meta) = serde_json::from_str::<OutputMetadata>(&content) {
                    if let Some(dir) = entry.path().parent() {
                        for el in meta.elements {
                            if let Some(out_file) = el.output_file {
                                let full = dir.join(out_file);
                                map.insert(
                                    full,
                                    ApkMeta {
                                        version_name: el.version_name,
                                        version_code: el.version_code,
                                        variant_name: meta.variant_name.clone(),
                                    },
                                );
                            }
                        }
                    }
                }
            }
        }
    }

    map
}

#[derive(Debug, Default)]
struct TaskIntent {
    wants_apk: bool,
    wants_aab: bool,
    variant_hints: Vec<String>,
}

fn analyze_task_intent(tasks: &[String]) -> TaskIntent {
    let mut intent = TaskIntent::default();
    for raw in tasks {
        if raw.starts_with('-') {
            continue;
        }
        let task_name = raw.rsplit(':').next().unwrap_or(raw);
        let lower = task_name.to_ascii_lowercase();

        if lower == "clean" || lower == "signingreport" || lower.starts_with("tasks") {
            continue;
        }

        if let Some(rest) = task_name.strip_prefix("assemble") {
            if !lower.contains("test") {
                intent.wants_apk = true;
                if !rest.is_empty() {
                    intent.variant_hints.push(rest.to_ascii_lowercase());
                }
            }
        } else if let Some(rest) = task_name.strip_prefix("bundle") {
            if !lower.contains("test")
                && !lower.contains("classes")
                && !lower.contains("resources")
                && !lower.contains("prebundle")
            {
                intent.wants_aab = true;
                if !rest.is_empty() {
                    intent.variant_hints.push(rest.to_ascii_lowercase());
                }
            }
        } else if let Some(rest) = task_name.strip_prefix("package") {
            if !lower.contains("test") {
                if lower.contains("bundle") {
                    intent.wants_aab = true;
                } else {
                    intent.wants_apk = true;
                }
                if !rest.is_empty() {
                    intent.variant_hints.push(rest.to_ascii_lowercase());
                }
            }
        } else if lower == "build" || lower.starts_with("install") {
            intent.wants_apk = true;
            if let Some(rest) = task_name.strip_prefix("install") {
                if !rest.is_empty() {
                    intent.variant_hints.push(rest.to_ascii_lowercase());
                }
            }
        }
    }
    intent
}

fn artifact_matches_hint(art: &BuildArtifact, hint: &str) -> bool {
    if hint.is_empty() {
        return true;
    }
    if let Some(ref vn) = art.variant_name {
        if vn.to_ascii_lowercase() == hint {
            return true;
        }
    }
    let path_lower = art.file_path.to_ascii_lowercase().replace(['\\', '_', '-'], "/");
    if path_lower.contains(hint) {
        return true;
    }
    // Check split camelCase segments like "freeRelease" -> ["free", "release"]
    let segments: Vec<&str> = ["release", "debug", "staging", "beta", "prod", "dev"]
        .into_iter()
        .filter(|kw| hint.contains(*kw))
        .collect();
    !segments.is_empty() && segments.iter().all(|kw| path_lower.contains(kw))
}

pub fn scan_build_artifacts(
    project_path: &Path,
    module_relative_path: &str,
    build_start_ms: i64,
    executed_tasks: &[String],
) -> Vec<BuildArtifact> {
    let module_dir = if module_relative_path.is_empty() || module_relative_path == "." {
        project_path.to_path_buf()
    } else {
        project_path.join(module_relative_path)
    };

    let outputs_dir = module_dir.join("build").join("outputs");
    let apk_dir = outputs_dir.join("apk");
    let bundle_dir = outputs_dir.join("bundle");

    let metadata_map = load_output_metadata_map(&apk_dir);
    let intent = analyze_task_intent(executed_tasks);

    // Scan standard outputs plus common custom output directories
    let candidate_roots: Vec<(PathBuf, usize)> = vec![
        (apk_dir, 6),
        (bundle_dir, 6),
        (module_dir.join("release"), 3),
        (module_dir.join("debug"), 3),
        (project_path.join("outputs"), 4),
    ];

    let mut seen_paths = HashSet::new();
    let mut all_artifacts = Vec::new();

    for (root, max_depth) in candidate_roots {
        if !root.is_dir() {
            continue;
        }
        for entry in WalkDir::new(&root).max_depth(max_depth).into_iter().flatten() {
            if !entry.file_type().is_file() {
                continue;
            }
            let path = entry.path();
            let ext = path
                .extension()
                .and_then(|e| e.to_str())
                .map(|s| s.to_ascii_lowercase());
            let Some(format) = ext.filter(|e| e == "apk" || e == "aab") else {
                continue;
            };

            let canonical = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
            if !seen_paths.insert(canonical) {
                continue;
            }

            let Ok(meta) = entry.metadata() else {
                continue;
            };
            let modified_ms = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as i64)
                .unwrap_or(0);

            let extra = metadata_map.get(path);
            let file_name = path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("unknown")
                .to_string();

            all_artifacts.push(BuildArtifact {
                file_name,
                file_path: path.to_string_lossy().to_string(),
                format,
                size_bytes: meta.len(),
                modified_at: modified_ms,
                version_name: extra.and_then(|m| m.version_name.clone()),
                version_code: extra.and_then(|m| m.version_code),
                variant_name: extra.and_then(|m| m.variant_name.clone()),
            });
        }
    }

    all_artifacts.sort_by(|a, b| b.modified_at.cmp(&a.modified_at));

    // 1. Prefer freshly written artifacts during this build (with 2.5s fs slack)
    let threshold_ms = build_start_ms.saturating_sub(2500);
    let fresh: Vec<BuildArtifact> = all_artifacts
        .iter()
        .filter(|a| a.modified_at >= threshold_ms)
        .cloned()
        .collect();

    if !fresh.is_empty() {
        return fresh;
    }

    // 2. Fallback for Gradle UP-TO-DATE packaging tasks (e.g. assembleRelease / bundleRelease):
    // still surface the matching existing APK/AAB so user can reveal it in Finder/Explorer!
    if !intent.wants_apk && !intent.wants_aab {
        return vec![];
    }

    let format_filtered: Vec<BuildArtifact> = all_artifacts
        .into_iter()
        .filter(|a| {
            (intent.wants_apk && a.format == "apk") || (intent.wants_aab && a.format == "aab")
        })
        .collect();

    if !intent.variant_hints.is_empty() {
        let hinted: Vec<BuildArtifact> = format_filtered
            .iter()
            .filter(|a| {
                intent
                    .variant_hints
                    .iter()
                    .any(|h| artifact_matches_hint(a, h))
            })
            .cloned()
            .collect();
        if !hinted.is_empty() {
            return hinted;
        }
    }

    format_filtered.into_iter().take(4).collect()
}
