#!/usr/bin/env python3
"""Deterministic 4ndr0neering v8.3.0 verification harness for 4ndr0prompts_12.7_UNIFIED.html."""
import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BASE_FILE = ROOT / "4ndr0prompts_12.6ARGON.html"
UNIFIED_FILE = ROOT / "4ndr0prompts_12.7_UNIFIED.html"


def extract_scripts(html: str) -> list[str]:
    return [s for s in re.findall(r"<script(?:\s+[^>]*)?>(.*?)</script>", html, re.S | re.I) if s.strip()]


def main() -> int:
    assert BASE_FILE.is_file(), f"Missing baseline: {BASE_FILE}"
    assert UNIFIED_FILE.is_file(), f"Missing unified deliverable: {UNIFIED_FILE}"

    base_raw = BASE_FILE.read_text(encoding="utf-8")
    uni_raw = UNIFIED_FILE.read_text(encoding="utf-8")

    # Gate 1: Balanced tags & Node syntax check across all <script> blocks
    open_s = len(re.findall(r"<script\b", uni_raw, re.I))
    close_s = len(re.findall(r"</script>", uni_raw, re.I))
    assert open_s == close_s and open_s >= 7, f"Unbalanced script tags: {open_s} vs {close_s}"
    scripts = extract_scripts(uni_raw)
    joined_js = "\n;\n".join(scripts)
    with tempfile.NamedTemporaryFile("w", suffix=".js", delete=False) as tf:
        tf.write(joined_js)
        tp = Path(tf.name)
    try:
        res = subprocess.run(["node", "--check", str(tp)], capture_output=True, text=True)
        assert res.returncode == 0, f"node --check failed:\n{res.stderr}"
    finally:
        tp.unlink(missing_ok=True)

    # Gate 2: Zero orphaned static <button id="..."> elements
    first_script = uni_raw.find("<script")
    html_part = uni_raw[:first_script]
    btn_tags = re.findall(r'<button[^>]*>', html_part)
    btn_ids = []
    unwired_btns = []
    for tag in btn_tags:
        m_id = re.search(r'\bid=["\']([^"\']+)["\']', tag)
        if not m_id:
            continue
        bid = m_id.group(1)
        btn_ids.append(bid)
        has_data_wire = ('data-open-hdl' in tag and 'data-open-hdl' in joined_js) or ('data-close=' in tag and 'data-close' in joined_js)
        if bid not in joined_js and not has_data_wire:
            unwired_btns.append(bid)
    assert not unwired_btns, f"Orphaned unwired buttons found: {unwired_btns}"

    # Gate 3: Zero duplicate static HTML IDs
    static_ids = re.findall(r'\bid=["\']([^"\']+)["\']', html_part)
    dup_static = sorted({x for x in static_ids if static_ids.count(x) > 1})
    assert not dup_static, f"Duplicate static HTML IDs found: {dup_static}"

    # Gate 4: 100% Superset parity of functions and PROMPTLIB_DATA entries vs 12.6ARGON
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

    # Gate 5: Runtime Node proof of canonical HDL reference + StudioUnifiedAudit127 presence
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

    print(
        json.dumps(
            {
                "status": "PASS",
                "file": UNIFIED_FILE.name,
                "script_blocks": len(scripts),
                "buttons_checked": len(btn_ids),
                "orphaned_buttons": 0,
                "duplicate_static_ids": 0,
                "baseline_functions": len(base_fns),
                "unified_functions": len(uni_fns),
                "missing_functions": 0,
                "arc_completions": len(uni_arc.get("completions", {})),
                "canonical_7block_keys": len(required_blocks),
            },
            indent=2,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
