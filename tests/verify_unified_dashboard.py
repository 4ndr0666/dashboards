#!/usr/bin/env python3
"""Deterministic 4ndr0neering v8.3.0 verification harness for 4ndr0prompts_12.7_UNIFIED.html."""
import argparse
import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BASE_FILE = ROOT / "4ndr0prompts_12.6ARGON.html"
UNIFIED_FILE = ROOT / "4ndr0prompts_12.7_UNIFIED.html"
JSDOM_RUNNER = ROOT / "tests" / "verify_runtime_jsdom.js"


def extract_scripts(html: str) -> list[str]:
    return [s for s in re.findall(r"<script(?:\s+[^>]*)?>(.*?)</script>", html, re.S | re.I) if s.strip()]


def gate_static(uni_raw: str) -> dict:
    assert len(uni_raw) > 4_000_000, f"Unified deliverable too small: {len(uni_raw)} bytes"
    assert uni_raw.rstrip().endswith("</html>"), "Unified deliverable does not close cleanly with </html>"
    open_s = len(re.findall(r"<script\b", uni_raw, re.I))
    close_s = len(re.findall(r"</script>", uni_raw, re.I))
    assert open_s == close_s and open_s >= 8, f"Unbalanced script tags: {open_s} vs {close_s}"
    scripts = extract_scripts(uni_raw)
    joined_js = "\n;\n".join(scripts)
    with tempfile.NamedTemporaryFile("w", suffix=".js", delete=False) as tf:
        tf.write(joined_js)
        tp = Path(tf.name)
    try:
        res = subprocess.run(["node", "--check", str(tp)], capture_output=True, text=True, timeout=60)
        assert res.returncode == 0, f"node --check failed:\n{res.stderr}"
    finally:
        tp.unlink(missing_ok=True)
    return {"size_bytes": len(uni_raw), "script_blocks": len(scripts), "node_check": "PASS"}


def gate_wiring(uni_raw: str) -> dict:
    scripts = extract_scripts(uni_raw)
    joined_js = "\n;\n".join(scripts)
    first_script = uni_raw.find("<script")
    html_part = uni_raw[:first_script]

    # Zero orphaned static <button id="..."> elements
    btn_tags = re.findall(r"<button[^>]*>", html_part)
    btn_ids = []
    unwired_btns = []
    for tag in btn_tags:
        m_id = re.search(r'\bid=["\']([^"\']+)["\']', tag)
        if not m_id:
            continue
        bid = m_id.group(1)
        btn_ids.append(bid)
        has_data_wire = (
            ("data-open-hdl" in tag and "data-open-hdl" in joined_js)
            or ("data-close=" in tag and "data-close" in joined_js)
        )
        if bid not in joined_js and not has_data_wire:
            unwired_btns.append(bid)
    assert not unwired_btns, f"Orphaned unwired buttons found: {unwired_btns}"

    # Zero duplicate static HTML IDs
    static_ids = re.findall(r'\bid=["\']([^"\']+)["\']', html_part)
    dup_static = sorted({x for x in static_ids if static_ids.count(x) > 1})
    assert not dup_static, f"Duplicate static HTML IDs found: {dup_static}"

    # All data-open-* and data-close attributes wired
    opens = sorted(set(re.findall(r"\b(data-open-[a-z0-9-]+)", html_part)))
    unwired_opens = [a for a in opens if a not in joined_js]
    assert not unwired_opens, f"Unwired data-open-* attributes: {unwired_opens}"

    closes = sorted(set(re.findall(r'data-close=["\']([^"\']+)["\']', html_part)))
    static_id_set = set(static_ids)
    broken_closes = [c for c in closes if c not in static_id_set]
    assert not broken_closes, f"Broken data-close targets: {broken_closes}"

    # Metadata cohesion
    assert 'content="12.7.0-unified-4ndr0neering"' in uni_raw, "Missing unified 12.7.0 meta application-version"
    assert "setAttribute('content','11.6.0-canonical-7block-schema')" not in uni_raw, "Stale 11.6.0 meta overwrite still present"
    assert "window.inspectStudioAudit1147=StudioAudit.run;" in uni_raw, "window.inspectStudioAudit1147 export missing"

    return {
        "buttons_checked": len(btn_ids),
        "orphaned_buttons": 0,
        "duplicate_static_ids": 0,
        "data_open_wired": len(opens),
        "data_close_wired": len(closes),
        "metadata_cohesion": "PASS",
    }


def gate_superset(base_raw: str, uni_raw: str) -> dict:
    base_fns = set(re.findall(r"\bfunction\s+([A-Za-z0-9_$]+)\s*\(", base_raw))
    uni_fns = set(re.findall(r"\bfunction\s+([A-Za-z0-9_$]+)\s*\(", uni_raw))
    missing_fns = sorted(base_fns - uni_fns)
    assert not missing_fns, f"Superset regression — missing functions: {missing_fns}"

    m_base_lib = re.search(r"const PROMPTLIB_DATA\s*=\s*(\{.*?\});", base_raw)
    m_uni_lib = re.search(r"const PROMPTLIB_DATA\s*=\s*(\{.*?\});", uni_raw)
    assert m_base_lib and m_uni_lib, "PROMPTLIB_DATA missing"
    base_lib = json.loads(m_base_lib.group(1))
    uni_lib = json.loads(m_uni_lib.group(1))
    assert set(base_lib.keys()).issubset(set(uni_lib.keys())), "PROMPTLIB_DATA keys regressed"

    m_uni_arc = re.search(r"const PROMPT_ARC_REGISTRY\s*=\s*(\{.*?\});", uni_raw)
    assert m_uni_arc, "PROMPT_ARC_REGISTRY missing"
    uni_arc = json.loads(m_uni_arc.group(1))
    assert len(uni_arc.get("completions", {})) >= 43, "PROMPT_ARC_REGISTRY completions regressed"

    assert "StudioUnifiedAudit127" in uni_raw, "StudioUnifiedAudit127 missing"
    ref_doc = uni_lib.get("canonicalHdlReference", {})
    required_blocks = {
        "!INIT_MEM_LOCK",
        "!EXEC_PHOTOMETRY",
        "!EXEC_ENVIRONMENT",
        "!EXEC_BIO_DERMAL_MAPPING",
        "!EXEC_MATERIAL_PHYSICS",
        "!EXEC_COMPOSITION_MATRIX",
        "!INIT_VALIDATION",
    }
    assert required_blocks.issubset(set(ref_doc.keys())), f"Missing canonical 7-block keys: {required_blocks - set(ref_doc.keys())}"

    return {
        "baseline_functions": len(base_fns),
        "unified_functions": len(uni_fns),
        "missing_functions": 0,
        "arc_completions": len(uni_arc.get("completions", {})),
        "canonical_7block_keys": len(required_blocks),
    }


def gate_jsdom(mode: str) -> dict:
    assert JSDOM_RUNNER.is_file(), f"Missing JSDOM runner: {JSDOM_RUNNER}"
    res = subprocess.run(
        ["node", str(JSDOM_RUNNER), mode, str(UNIFIED_FILE)],
        capture_output=True,
        text=True,
        timeout=110,
    )
    assert res.returncode == 0, f"JSDOM {mode} gate failed:\nSTDOUT:\n{res.stdout}\nSTDERR:\n{res.stderr}"
    return json.loads(res.stdout)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--gate", choices=["static", "wiring", "superset", "runtime", "persistence", "all"], default="all")
    args = parser.parse_args()

    assert BASE_FILE.is_file(), f"Missing baseline: {BASE_FILE}"
    assert UNIFIED_FILE.is_file(), f"Missing unified deliverable: {UNIFIED_FILE}"

    base_raw = BASE_FILE.read_text(encoding="utf-8")
    uni_raw = UNIFIED_FILE.read_text(encoding="utf-8")

    report = {"status": "PASS", "file": UNIFIED_FILE.name, "gate": args.gate}
    if args.gate in ("static", "all"):
        report["static"] = gate_static(uni_raw)
    if args.gate in ("wiring", "all"):
        report["wiring"] = gate_wiring(uni_raw)
    if args.gate in ("superset", "all"):
        report["superset"] = gate_superset(base_raw, uni_raw)
    if args.gate == "runtime":
        report["runtime"] = gate_jsdom("runtime")["runtime"]
    elif args.gate == "persistence":
        report["persistence"] = gate_jsdom("persistence")["persistence"]
    elif args.gate == "all":
        jsdom_out = gate_jsdom("all")
        report["runtime"] = jsdom_out["runtime"]
        report["persistence"] = jsdom_out["persistence"]

    print(json.dumps(report, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
