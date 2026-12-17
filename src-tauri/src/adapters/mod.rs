use crate::types::ExecutionMode;

#[derive(Debug, Clone)]
pub struct LanguageAdapter {
    pub id: &'static str,
    pub name: &'static str,
    pub category: &'static str,
    pub default_filename: &'static str,
    pub execution_mode: ExecutionMode,
    pub binaries: &'static [&'static str],
    pub default_timeout_ms: u64,
}

pub static ADAPTERS: &[LanguageAdapter] = &[
    LanguageAdapter { id: "c", name: "C", category: "systems", default_filename: "main.c", execution_mode: ExecutionMode::Compiled, binaries: &["gcc", "clang", "cc"], default_timeout_ms: 10_000 },
    LanguageAdapter { id: "cpp", name: "C++", category: "systems", default_filename: "main.cpp", execution_mode: ExecutionMode::Compiled, binaries: &["g++", "clang++", "c++"], default_timeout_ms: 10_000 },
    LanguageAdapter { id: "rust", name: "Rust", category: "systems", default_filename: "main.rs", execution_mode: ExecutionMode::Compiled, binaries: &["rustc"], default_timeout_ms: 15_000 },
    LanguageAdapter { id: "go", name: "Go", category: "systems", default_filename: "main.go", execution_mode: ExecutionMode::Compiled, binaries: &["go"], default_timeout_ms: 15_000 },
    LanguageAdapter { id: "zig", name: "Zig", category: "systems", default_filename: "main.zig", execution_mode: ExecutionMode::Compiled, binaries: &["zig"], default_timeout_ms: 15_000 },
    LanguageAdapter { id: "python", name: "Python", category: "general", default_filename: "main.py", execution_mode: ExecutionMode::Interpreted, binaries: &["python3", "python"], default_timeout_ms: 8_000 },
    LanguageAdapter { id: "java", name: "Java", category: "general", default_filename: "Main.java", execution_mode: ExecutionMode::Compiled, binaries: &["javac", "java"], default_timeout_ms: 15_000 },
    LanguageAdapter { id: "csharp", name: "C#", category: "general", default_filename: "Program.cs", execution_mode: ExecutionMode::Compiled, binaries: &["dotnet"], default_timeout_ms: 20_000 },
    LanguageAdapter { id: "php", name: "PHP", category: "general", default_filename: "main.php", execution_mode: ExecutionMode::Interpreted, binaries: &["php"], default_timeout_ms: 8_000 },
    LanguageAdapter { id: "ruby", name: "Ruby", category: "general", default_filename: "main.rb", execution_mode: ExecutionMode::Interpreted, binaries: &["ruby"], default_timeout_ms: 8_000 },
    LanguageAdapter { id: "kotlin", name: "Kotlin", category: "general", default_filename: "Main.kt", execution_mode: ExecutionMode::Compiled, binaries: &["kotlinc"], default_timeout_ms: 20_000 },
    LanguageAdapter { id: "swift", name: "Swift", category: "general", default_filename: "main.swift", execution_mode: ExecutionMode::Interpreted, binaries: &["swift"], default_timeout_ms: 15_000 },
    LanguageAdapter { id: "dart", name: "Dart", category: "general", default_filename: "main.dart", execution_mode: ExecutionMode::Interpreted, binaries: &["dart"], default_timeout_ms: 12_000 },
];

pub fn find_adapter(language_id: &str) -> Option<&'static LanguageAdapter> {
    ADAPTERS.iter().find(|a| a.id == language_id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn all_13_adapters_are_registered() {
        assert_eq!(ADAPTERS.len(), 13);
        assert!(find_adapter("c").is_some());
        assert!(find_adapter("cpp").is_some());
        assert!(find_adapter("python").is_some());
        assert!(find_adapter("rust").is_some());
        assert!(find_adapter("javascript").is_none());
        assert!(find_adapter("sql").is_none());
        assert!(find_adapter("nonexistent").is_none());
    }
}
