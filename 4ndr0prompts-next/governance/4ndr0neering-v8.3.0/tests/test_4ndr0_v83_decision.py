#!/usr/bin/env python3
"""Adversarial gates for 4ndr0neering v8.3 System One decision-boundary module (4ndr0_decision.py)."""
from __future__ import annotations

import copy
import hashlib
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DECISION = ROOT / "scripts/4ndr0_decision.py"
CONVERGE = ROOT / "scripts/4ndr0_converge.py"
PY = sys.executable


def run_tool(script: Path, *args: str, cwd: Path | None = None) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [PY, "-B", str(script), *args],
        cwd=cwd,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        timeout=50,
    )


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


class DecisionBoundaryTests(unittest.TestCase):
    def base_contract(self, root: Path) -> tuple[dict, Path]:
        qmod = root / "questions.py"
        qmod.write_text("QUESTIONS = {'is_refund': 'ask', 'has_item': 'ask', 'item': 'choice'}\n", encoding="utf-8")
        doc = {
            "version": "1.0",
            "contract_id": "support-triage",
            "questions_module": {"path": "questions.py", "sha256": sha(qmod)},
            "on_api_error": "escalate",
            "log_request_payloads": True,
            "questions": [
                {
                    "id": "is_refund",
                    "primitive": "noul",
                    "prompt": "Is the customer in `message` asking for a refund?",
                    "request_group": "intake",
                    "true_criterion": "Customer asks for money back on an order.",
                    "false_criterion": "Customer asks a policy question or reports a technical bug.",
                    "low_threshold": 0.3,
                    "high_threshold": 0.7,
                },
                {
                    "id": "has_item",
                    "primitive": "noul",
                    "prompt": "Does `message` name a product from `catalog`?",
                    "request_group": "intake",
                    "true_criterion": "A specific catalog product is identified.",
                    "false_criterion": "No catalog product is named in the message.",
                    "low_threshold": 0.3,
                    "high_threshold": 0.7,
                },
                {
                    "id": "item",
                    "primitive": "choice",
                    "prompt": "Which product in `catalog` is `message` about?",
                    "request_group": "intake",
                    "speculative": True,
                    "null_guard_noul_id": "has_item",
                    "options": [
                        {"name": "router_pro", "criterion": "Message refers to Router Pro."},
                        {"name": "switch_mini", "criterion": "Message refers to Switch Mini."},
                    ],
                },
                {
                    "id": "urgency",
                    "primitive": "score",
                    "prompt": "How urgent is the customer's issue in `message`?",
                    "request_group": "intake",
                    "levels": [
                        {"name": "low", "criterion": "Customer mentions a minor question with no deadline."},
                        {"name": "medium", "criterion": "Customer reports a degraded workflow with a workaround."},
                        {"name": "high", "criterion": "Customer reports a production outage blocking work."},
                    ],
                },
            ],
            "truth_table": {
                "default_action": "human_triage",
                "rules": [
                    {
                        "id": "refund_router",
                        "when": {"is_refund": "yes", "has_item": "yes", "item": "router_pro"},
                        "action": "auto_refund_router",
                    },
                    {
                        "id": "bimodal_urgency",
                        "when": {"urgency": "bimodal"},
                        "action": "human_triage_bimodal",
                    },
                    {
                        "id": "uncertain_refund",
                        "when": {"is_refund": "uncertain"},
                        "action": "human_triage_uncertain",
                    },
                    {
                        "id": "not_refund",
                        "when": {"is_refund": "no"},
                        "action": "standard_support",
                    },
                ],
            },
        }
        cpath = root / "decision.contract.json"
        cpath.write_text(json.dumps(doc), encoding="utf-8")
        return doc, cpath

    def test_01_demo_contract_in_repo_validates(self) -> None:
        res = run_tool(
            DECISION, "validate",
            "--root", str(ROOT),
            "--contract", str(ROOT / "examples/demo-decision.contract.json"),
        )
        self.assertEqual(res.returncode, 0, res.stdout + res.stderr)
        data = json.loads(res.stdout)
        self.assertEqual(data["status"], "VERIFIED")
        self.assertEqual(data["defect_count"], 0)

    def test_02_tampered_questions_module_fingerprint_rejected(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            _, cpath = self.base_contract(root)
            (root / "questions.py").write_text("# silently drifted\n", encoding="utf-8")
            res = run_tool(DECISION, "validate", "--root", td, "--contract", str(cpath))
            self.assertEqual(res.returncode, 1)
            data = json.loads(res.stdout)
            self.assertEqual(data["status"], "DEFECT")
            self.assertIn("fingerprint mismatch", " ".join(data["defects"]))

    def test_03_positional_option_names_rejected(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            doc, cpath = self.base_contract(root)
            doc["questions"][2]["options"][0]["name"] = "option_1"
            cpath.write_text(json.dumps(doc), encoding="utf-8")
            res = run_tool(DECISION, "validate", "--root", td, "--contract", str(cpath))
            self.assertEqual(res.returncode, 1)
            self.assertIn("positional option name", res.stdout)

    def test_04_choice_without_null_guard_or_rationale_rejected(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            doc, cpath = self.base_contract(root)
            del doc["questions"][2]["null_guard_noul_id"]
            cpath.write_text(json.dumps(doc), encoding="utf-8")
            res = run_tool(DECISION, "validate", "--root", td, "--contract", str(cpath))
            self.assertEqual(res.returncode, 1)
            self.assertIn("DB-005 defect", res.stdout)

    def test_05_confidence_as_gate_rejected(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            doc, cpath = self.base_contract(root)
            doc["truth_table"]["rules"][0]["when"]["confidence"] = "high"
            cpath.write_text(json.dumps(doc), encoding="utf-8")
            res = run_tool(DECISION, "validate", "--root", td, "--contract", str(cpath))
            self.assertEqual(res.returncode, 1)
            self.assertIn("DB-008 defect", res.stdout)

    def test_06_fail_open_api_error_policy_rejected(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            doc, cpath = self.base_contract(root)
            doc["on_api_error"] = "default_no"
            cpath.write_text(json.dumps(doc), encoding="utf-8")
            res = run_tool(DECISION, "validate", "--root", td, "--contract", str(cpath))
            self.assertEqual(res.returncode, 1)
            self.assertIn("DB-009 defect", res.stdout)

    def test_07_invalid_noul_thresholds_rejected(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            doc, cpath = self.base_contract(root)
            doc["questions"][0]["low_threshold"] = 0.8
            doc["questions"][0]["high_threshold"] = 0.4
            cpath.write_text(json.dumps(doc), encoding="utf-8")
            res = run_tool(DECISION, "validate", "--root", td, "--contract", str(cpath))
            self.assertEqual(res.returncode, 1)
            self.assertIn("DB-007 defect", res.stdout)

    def test_08_eval_table_routing_middle_band_bimodal_and_fail_closed(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            _, cpath = self.base_contract(root)

            # Case A: clear refund for router_pro
            resp = root / "resp.json"
            resp.write_text(json.dumps({
                "answers": {
                    "is_refund": {"probability": 0.91},
                    "has_item": {"probability": 0.88},
                    "item": {"probabilities": {"router_pro": 0.94, "switch_mini": 0.06}},
                    "urgency": {"level_probabilities": {"low": 0.1, "medium": 0.75, "high": 0.15}},
                }
            }), encoding="utf-8")
            r_a = run_tool(DECISION, "eval-table", "--root", td, "--contract", str(cpath), "--responses", str(resp))
            self.assertEqual(r_a.returncode, 0, r_a.stdout + r_a.stderr)
            self.assertEqual(json.loads(r_a.stdout)["action"], "auto_refund_router")

            # Case B: indeterminate middle band (0.52) routes to uncertain handler
            resp.write_text(json.dumps({
                "answers": {
                    "is_refund": {"probability": 0.52},
                    "has_item": {"probability": 0.12},
                    "item": {"probabilities": {"router_pro": 0.6, "switch_mini": 0.4}},
                    "urgency": {"level_probabilities": {"low": 0.8, "medium": 0.15, "high": 0.05}},
                }
            }), encoding="utf-8")
            r_b = run_tool(DECISION, "eval-table", "--root", td, "--contract", str(cpath), "--responses", str(resp))
            self.assertEqual(r_b.returncode, 0)
            out_b = json.loads(r_b.stdout)
            self.assertEqual(out_b["derived_states"]["item"], "null_guarded")
            self.assertEqual(out_b["action"], "human_triage_uncertain")

            # Case C: bimodal score triggers warning and bimodal route
            resp.write_text(json.dumps({
                "answers": {
                    "is_refund": {"probability": 0.10},
                    "has_item": {"probability": 0.10},
                    "item": {"probabilities": {"router_pro": 0.5, "switch_mini": 0.5}},
                    "urgency": {"level_probabilities": {"low": 0.45, "medium": 0.10, "high": 0.45}},
                }
            }), encoding="utf-8")
            r_c = run_tool(DECISION, "eval-table", "--root", td, "--contract", str(cpath), "--responses", str(resp))
            self.assertEqual(r_c.returncode, 0)
            out_c = json.loads(r_c.stdout)
            self.assertEqual(out_c["action"], "human_triage_bimodal")
            self.assertEqual(len(out_c["bimodal_warnings"]), 1)

            # Case D: API error fails closed (exit 1, never coerced to "no")
            resp.write_text(json.dumps({"api_error": "HTTP 503 upstream timeout"}), encoding="utf-8")
            r_d = run_tool(DECISION, "eval-table", "--root", td, "--contract", str(cpath), "--responses", str(resp))
            self.assertEqual(r_d.returncode, 1)
            out_d = json.loads(r_d.stdout)
            self.assertEqual(out_d["status"], "API_ERROR_BLOCKED")
            self.assertEqual(out_d["action"], "escalate")

    def test_09_converge_accepts_decision_gate_end_to_end(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            _, d_contract = self.base_contract(root)
            c_contract = root / "contract.json"
            c_contract.write_text(json.dumps({
                "version": "1.0",
                "criteria": [{
                    "id": "decision_boundary",
                    "description": "System One decision contract passes DB-001..DB-012 validation",
                    "mandatory": True,
                    "gate": "decision",
                    "owner": "engineer",
                    "command": [PY, "-B", str(DECISION), "validate", "--root", str(root), "--contract", str(d_contract)],
                }],
            }), encoding="utf-8")
            ledger = root / ".4ndr0/ledger.json"
            ri = run_tool(CONVERGE, "init", "--root", td, "--contract", str(c_contract), "--ledger", str(ledger))
            self.assertEqual(ri.returncode, 0, ri.stdout + ri.stderr)
            rr = run_tool(CONVERGE, "run", "--root", td, "--contract", str(c_contract), "--ledger", str(ledger), "--all")
            self.assertEqual(rr.returncode, 0, rr.stdout + rr.stderr)
            self.assertEqual(json.loads(rr.stdout)["status"], "CERTIFIED")


if __name__ == "__main__":
    unittest.main(verbosity=2)
