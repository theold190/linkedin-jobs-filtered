#!/usr/bin/env python3
"""Run lightweight security and packaging checks on the Chrome extension."""

from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import sys
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlsplit


SKIP_DIRS = {".git", "node_modules", "__pycache__"}
TEXT_SUFFIXES = {
    ".bash", ".conf", ".config", ".crt", ".css", ".env", ".html", ".ini", ".js",
    ".json", ".key", ".md", ".pem", ".properties", ".py", ".sh", ".svg", ".toml",
    ".txt", ".xml", ".yml", ".yaml",
}
SECRET_PATTERNS = [
    ("private-key block", re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----")),
    ("AWS access key", re.compile(r"\bAKIA[0-9A-Z]{16}\b")),
    ("GitHub token", re.compile(r"\b(?:github_pat_[A-Za-z0-9_]{20,}|gh[pousr]_[A-Za-z0-9]{30,})\b")),
    ("Google API key", re.compile(r"\bAIza[0-9A-Za-z_-]{30,}\b")),
    ("Slack token", re.compile(r"\bxox[baprs]-[A-Za-z0-9-]{10,}\b")),
    ("Stripe secret key", re.compile(r"\b(?:sk|rk)_(?:live|test)_[0-9A-Za-z]{16,}\b")),
    (
        "credential assignment",
        re.compile(
            r"(?i)\b(?:password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|"
            r"client[_-]?secret|private[_-]?key)\b\s*[\"']?\s*[:=]\s*[\"']([^\"']{4,})[\"']"
        ),
    ),
]
PLACEHOLDER_VALUES = {
    "changeme",
    "change_me",
    "example",
    "placeholder",
    "password",
    "redacted",
    "replace_me",
    "your_api_key",
    "your_secret",
}
RISKY_PERMISSIONS = {
    "cookies",
    "downloads",
    "debugger",
    "history",
    "management",
    "nativeMessaging",
    "proxy",
    "scripting",
    "tabs",
    "webRequest",
    "webRequestBlocking",
    "webNavigation",
}
FORBIDDEN_ARTIFACTS = {".ds_store", ".env", ".env.local", ".env.production"}
FORBIDDEN_SUFFIXES = {".map", ".p12", ".pfx", ".pem", ".key"}


class ReferenceParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.references: list[str] = []
        self.external_scripts: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attributes = dict(attrs)
        for attribute in ("src", "href"):
            value = attributes.get(attribute)
            if value and tag in {"script", "link", "img", "source", "audio", "video"}:
                self.references.append(value)
                if tag == "script" and attribute == "src" and is_external(value):
                    self.external_scripts.append(value)


def is_external(reference: str) -> bool:
    return urlsplit(reference).scheme in {"http", "https", "data", "chrome-extension"} or reference.startswith("//")


def source_files(root: Path) -> list[Path]:
    files = []
    for path in root.rglob("*"):
        if not path.is_file() or any(part in SKIP_DIRS for part in path.relative_to(root).parts):
            continue
        if path.suffix.lower() in TEXT_SUFFIXES or not path.suffix or path.name.lower().startswith(".env"):
            files.append(path)
    return sorted(files)


def report(level: str, path: Path, message: str, root: Path) -> None:
    print(f"{level}: {path.relative_to(root)}: {message}")


def is_placeholder_credential(value: str) -> bool:
    normalized = value.strip().lower()
    return normalized in PLACEHOLDER_VALUES or normalized.startswith(("your_", "<", "${", "process.env"))


def scan_secrets(files: list[Path], root: Path) -> int:
    findings = 0
    for path in files:
        try:
            text = path.read_text(encoding="utf-8")
        except (UnicodeDecodeError, OSError):
            continue

        for line_number, line in enumerate(text.splitlines(), start=1):
            for label, pattern in SECRET_PATTERNS:
                match = pattern.search(line)
                if not match:
                    continue
                if label == "credential assignment":
                    if is_placeholder_credential(match.group(1)):
                        continue
                report("FAIL", path, f"possible {label} at line {line_number}; value hidden", root)
                findings += 1
                break
    return findings


def manifest_references(manifest: dict) -> list[str]:
    references: list[str] = []
    references.extend(value for value in manifest.get("icons", {}).values() if isinstance(value, str))
    action = manifest.get("action", {})
    references.extend(value for value in action.get("default_icon", {}).values() if isinstance(value, str))
    popup = action.get("default_popup")
    if popup:
        references.append(popup)

    background = manifest.get("background", {})
    service_worker = background.get("service_worker") if isinstance(background, dict) else None
    if service_worker:
        references.append(service_worker)
    for section in ("options_ui", "sandbox"):
        pages = manifest.get(section, {})
        if isinstance(pages, dict):
            references.extend(value for value in pages.get("pages", []) if isinstance(value, str))
            if pages.get("page"):
                references.append(pages["page"])
    devtools_page = manifest.get("devtools_page")
    if devtools_page:
        references.append(devtools_page)
    for script in manifest.get("content_scripts", []):
        for key in ("js", "css"):
            references.extend(script.get(key, []))
    for resource_group in manifest.get("web_accessible_resources", []):
        references.extend(resource_group.get("resources", []))
    return references


def check_local_reference(reference: str, owner: Path, root: Path) -> bool:
    if is_external(reference) or reference.startswith(("#", "javascript:", "mailto:")):
        return True
    clean_reference = urlsplit(reference).path
    target = (owner.parent / clean_reference).resolve()
    try:
        target.relative_to(root.resolve())
    except ValueError:
        report("FAIL", owner, f"local reference escapes extension folder: {reference}", root)
        return False
    if not target.is_file():
        report("FAIL", owner, f"referenced file not found: {reference}", root)
        return False
    return True


def check_manifest(root: Path) -> tuple[int, int]:
    path = root / "manifest.json"
    failures = 0
    warnings = 0
    try:
        manifest = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        report("FAIL", path, f"cannot parse manifest: {error}", root)
        return 1, 0
    if not isinstance(manifest, dict):
        report("FAIL", path, "manifest root must be a JSON object", root)
        return 1, 0

    if manifest.get("manifest_version") != 3:
        report("FAIL", path, "manifest_version should be 3", root)
        failures += 1

    for reference in manifest_references(manifest):
        if not check_local_reference(reference, path, root):
            failures += 1

    permissions = set(manifest.get("permissions", []))
    risky = sorted(permissions & RISKY_PERMISSIONS)
    host_permissions = manifest.get("host_permissions", [])
    if "<all_urls>" in host_permissions or "*://*/*" in host_permissions:
        risky.append("broad host access")
    elif any(urlsplit(host).hostname and urlsplit(host).hostname.startswith("*.") for host in host_permissions):
        risky.append("wildcard subdomain host access")
    if any("file:///*" in match for script in manifest.get("content_scripts", []) for match in script.get("matches", [])):
        risky.append("all local file URLs")
    if risky:
        report("WARN", path, f"review powerful permissions/access: {', '.join(risky)}", root)
        warnings += 1

    csp = manifest.get("content_security_policy", {}).get("extension_pages", "")
    if "'unsafe-eval'" in csp or "'unsafe-inline'" in csp:
        report("WARN", path, "CSP allows unsafe-inline or unsafe-eval; review before publishing", root)
        warnings += 1
    return failures, warnings


def check_references(files: list[Path], root: Path) -> tuple[int, int]:
    failures = 0
    warnings = 0
    for path in files:
        if path.suffix.lower() == ".html":
            parser = ReferenceParser()
            try:
                parser.feed(path.read_text(encoding="utf-8"))
            except (OSError, UnicodeDecodeError) as error:
                report("FAIL", path, f"cannot read HTML: {error}", root)
                failures += 1
                continue
            for reference in parser.references:
                if not check_local_reference(reference, path, root):
                    failures += 1
            for reference in parser.external_scripts:
                report("WARN", path, f"loads executable code from an external host: {reference}", root)
                warnings += 1
        elif path.suffix.lower() == ".css":
            text = path.read_text(encoding="utf-8", errors="replace")
            references = re.findall(r"url\(\s*[\"']?([^\"')]+)", text, flags=re.IGNORECASE)
            references.extend(re.findall(r"@import\s+[\"']([^\"']+)", text, flags=re.IGNORECASE))
            for reference in references:
                if not check_local_reference(reference.strip(), path, root):
                    failures += 1
    return failures, warnings


def check_json_files(files: list[Path], root: Path) -> int:
    failures = 0
    for path in files:
        if path.suffix.lower() != ".json":
            continue
        try:
            json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as error:
            report("FAIL", path, f"invalid JSON: {error}", root)
            failures += 1
    return failures


def check_javascript(files: list[Path], root: Path) -> tuple[int, int]:
    node = shutil.which("node")
    if not node:
        report("WARN", root, "Node.js not found; JavaScript syntax checks skipped", root)
        return 0, 1
    failures = 0
    for path in files:
        if path.suffix.lower() not in {".js", ".mjs", ".cjs"}:
            continue
        result = subprocess.run([node, "--check", str(path)], capture_output=True, text=True, check=False)
        if result.returncode:
            details = result.stderr.strip().splitlines()
            report("FAIL", path, details[-1] if details else "JavaScript syntax check failed", root)
            failures += 1
    return failures, 0


def check_release_artifacts(root: Path) -> int:
    warnings = 0
    for path in root.rglob("*"):
        if not path.is_file() or any(part in SKIP_DIRS for part in path.relative_to(root).parts):
            continue
        if path.name.lower() in FORBIDDEN_ARTIFACTS or path.suffix.lower() in FORBIDDEN_SUFFIXES:
            report("WARN", path, "review whether this file should be included in the published extension", root)
            warnings += 1
    return warnings


def main() -> int:
    parser = argparse.ArgumentParser(description="Check a Chrome extension folder before publishing.")
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parent, help="extension folder (defaults to this script's folder)")
    args = parser.parse_args()
    root = args.root.resolve()
    if not root.is_dir():
        print(f"FAIL: not a directory: {root}", file=sys.stderr)
        return 2

    files = source_files(root)
    failures = scan_secrets(files, root)
    manifest_failures, manifest_warnings = check_manifest(root)
    reference_failures, reference_warnings = check_references(files, root)
    json_failures = check_json_files(files, root)
    js_failures, js_warnings = check_javascript(files, root)
    artifact_warnings = check_release_artifacts(root)
    failures += manifest_failures + reference_failures + json_failures + js_failures
    warnings = manifest_warnings + reference_warnings + js_warnings + artifact_warnings

    if failures:
        print(f"Audit failed: {failures} failure(s), {warnings} warning(s).")
        return 1
    print(f"Audit passed: {len(files)} file(s) checked, {warnings} warning(s).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())