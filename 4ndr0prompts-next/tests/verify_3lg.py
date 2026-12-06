#!/usr/bin/env python3
"""Static 3lectric 6lass conformance checks against the supplied v1.0 spec."""
from pathlib import Path
import json, re, sys
ROOT=Path(__file__).resolve().parents[1]
html=(ROOT/'index.html').read_text()
css=(ROOT/'styles/threeglass.css').read_text()
checks={
 'root_metal_900':'--threeglass-metal-900:#0D1419' in css,
 'deep_recess':'--threeglass-metal-950:#080D11' in css,
 'panel_metal':'--threeglass-metal-850:#111A20' in css,
 'inactive_groove':'--threeglass-groove:#202B31' in css,
 'cyan_emitter':'--threeglass-cyan:#15FFFF' in css,
 'destructive_red':'--threeglass-danger:#E32655' in css,
 'chamfered_geometry':'clip-path:polygon(' in css,
 'flush_recessed_panels':'inset 0 1px' in css and 'box-shadow:inset' in css,
 'keyboard_focus':'button:focus-visible' in css and 'input:focus-visible' in css,
 'reduced_motion':'prefers-reduced-motion:reduce' in css,
 'wide_desktop_breakpoint':'@media(min-width:1440px)' in css,
 'desktop_tablet_breakpoint':'@media(max-width:1023px)' in css,
 'mobile_breakpoint':'@media(max-width:719px)' in css,
 'semantic_navigation':'<nav class="nav-stack"' in html,
 'accessible_live_region':'aria-live="polite"' in html,
 'no_remote_font_or_asset_dependency':'https?://' not in html and '@import' not in css and 'url(http' not in css,
 'no_large_pill_geometry':'border-radius:999px' not in css and 'border-radius:50px' not in css,
 'no_full_surface_cyan_fill':'background:#15FFFF' not in css and 'width:2px;background:var(--threeglass-cyan)' in css,
 'all_primary_buttons_have_actions': all('data-action' in x for x in re.findall(r'<button class="primary-button"[^>]*>',html))
}
# Accent may appear only in tokenized state/brand use. This check guards accidental broad surfaces.
require = [k for k,v in checks.items() if not v]
result={'status':'PASS' if not require else 'FAIL','checks':checks,'failures':require}
print(json.dumps(result,indent=2))
if require: sys.exit(1)
