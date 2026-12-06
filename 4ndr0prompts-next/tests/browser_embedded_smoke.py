#!/usr/bin/env python3
"""Chromium interaction test for restricted hosts that prohibit local URL navigation.

The real app HTML, CSS, ES modules and canonical bundle are loaded in an about:blank
page. Module imports are rewritten to data-module URLs; only fetch and browser storage
are adapted for the opaque test origin. UI code and user interactions remain unchanged.
"""
from __future__ import annotations

import base64
import json
import os
import re
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
MODULE_CACHE: dict[Path, str] = {}


def module_data_url(path: Path) -> str:
    path = path.resolve()
    if path in MODULE_CACHE:
        return MODULE_CACHE[path]
    source = path.read_text(encoding='utf-8')

    def replace_import(match: re.Match[str]) -> str:
        imported, relative = match.group(1), match.group(2)
        dependency = (path.parent / relative).resolve()
        return f"import {{{imported}}} from '{module_data_url(dependency)}';"

    source = re.sub(r"^import \{([^}]+)\} from '([^']+)';$", replace_import, source, flags=re.MULTILINE)
    if re.search(r"from ['\"]\./", source):
        raise RuntimeError(f'Unsupported or unresolved import in {path}')
    encoded = base64.b64encode(source.encode('utf-8')).decode('ascii')
    result = f'data:text/javascript;base64,{encoded}'
    MODULE_CACHE[path] = result
    return result


def choose_chromium(playwright):
    candidates = [os.environ.get('CHROMIUM_EXECUTABLE'), '/usr/bin/chromium', '/usr/bin/google-chrome', playwright.chromium.executable_path]
    for candidate in candidates:
        if candidate and Path(candidate).is_file():
            return candidate
    raise RuntimeError('No installed Chromium executable was found.')


def main() -> dict:
    html = (ROOT / 'index.html').read_text(encoding='utf-8')
    css = (ROOT / 'styles/threeglass.css').read_text(encoding='utf-8')
    bundle = json.loads((ROOT / 'data/canonical-bundle.json').read_text(encoding='utf-8'))
    bundle_json = json.dumps(bundle, ensure_ascii=False, separators=(',', ':'))
    app_url = module_data_url(ROOT / 'src/app.mjs')
    html = html.replace('<link rel="stylesheet" href="./styles/threeglass.css">', f'<style>{css}</style>')
    html = html.replace('<script type="module" src="./src/app.mjs"></script>', '')

    bootstrap = f'''<script>
const __canonicalBundle = {bundle_json};
const __memory = new Map();
const __localStorage = {{
  get length() {{ return __memory.size; }},
  key(index) {{ return [...__memory.keys()][index] ?? null; }},
  getItem(key) {{ return __memory.has(String(key)) ? __memory.get(String(key)) : null; }},
  setItem(key, value) {{ __memory.set(String(key), String(value)); }},
  removeItem(key) {{ __memory.delete(String(key)); }},
  clear() {{ __memory.clear(); }}
}};
Object.defineProperty(window, 'localStorage', {{ configurable:true, value:__localStorage }});
Object.defineProperty(window, 'indexedDB', {{ configurable:true, value:undefined }});
Object.defineProperty(window, 'BroadcastChannel', {{ configurable:true, value:undefined }});
window.fetch = async (url) => {{
  if (!String(url).includes('canonical-bundle.json')) throw new Error(`Unexpected network request: ${{url}}`);
  return new Response(JSON.stringify(__canonicalBundle), {{ status:200, headers:{{'Content-Type':'application/json'}} }});
}};
</script><script type="module" src="{app_url}"></script>'''
    html = html.replace('</body>', bootstrap + '</body>')

    events: list[str] = []
    errors: list[str] = []
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            headless=True,
            executable_path=choose_chromium(playwright),
            args=['--no-sandbox', '--disable-dev-shm-usage'],
        )
        page = browser.new_page(viewport={'width': 1440, 'height': 1000})
        page.on('pageerror', lambda error: errors.append(f'pageerror: {error}'))
        page.on('console', lambda message: errors.append(f'console: {message.text}') if message.type == 'error' else None)
        page.set_content(html, wait_until='load', timeout=60000)
        page.wait_for_selector('#compiled-output', timeout=20000)
        page.wait_for_function("document.querySelector('#storage-status').textContent.includes('READY')", timeout=20000)
        assert 'Subject and continuity' in page.locator('#compiled-output').inner_text()
        events.append('initialize-from-actual-canonical-bundle')

        page.locator('.hdl-authoring > summary').click()
        page.locator('[data-action="load-hdl-output"]').click()
        page.locator('[data-action="inspect-hdl-ast"]').click()
        assert page.locator('.hdl-ast-block').count() == 7
        page.locator('.hdl-ast-parameter').first.click()
        assert page.locator('#hdl-cursor-telemetry').inner_text().startswith('AST MICRO-LEXER')
        page.locator('[data-action="format-hdl-json"]').click()
        assert page.locator('#hdl-editor').input_value().lstrip().startswith('{')
        assert page.locator('.hdl-ast-parameter').count() > 0
        page.locator('[data-action="validate-hdl-source"]').click()
        assert page.locator('#hdl-validation-status').inner_text().startswith('VALID')
        events.append('canonical-hdl-ast-navigation-format-and-validation')

        page.locator('#subject-anchor').fill('Embedded browser test: preserve the same subject identity')
        assert 'Embedded browser test' in page.locator('#compiled-output').inner_text()
        events.append('project-edit-and-live-compile')

        page.locator('[data-view="discover"]').first.click()
        page.locator('#library-search').fill('camera')
        first = page.locator('#library-results .library-row').first
        first.wait_for(timeout=10000)
        visible_label = first.locator('strong').inner_text()
        first.click()
        assert page.locator('#inspect-title').inner_text() == visible_label, 'Inspector did not open the exact displayed search result.'
        assert '"kind": "catalog"' in page.locator('#inspect-detail').inner_text()
        events.append('live-search-and-exact-record-inspection')

        before_revision = page.locator('#revision-value').inner_text()
        page.locator('[data-view="variation"]').click()
        page.locator('#variation-scope').select_option('illumination')
        page.locator('#variation-seed').fill('chromium-smoke-2026')
        page.locator('#variation-count').fill('2')
        page.locator('[data-action="generate-variations"]').click()
        page.locator('.candidate-card').first.wait_for(timeout=15000)
        assert page.locator('#revision-value').inner_text() == before_revision, 'Candidate preview mutated the active workspace.'
        events.append('seeded-variation-preview-is-nonmutating')
        page.locator('.candidate-card [data-action="apply-candidate"]').first.click()
        assert page.locator('#revision-value').inner_text() != before_revision
        events.append('candidate-application')

        page.locator('[data-view="production"]').click()
        page.locator('#campaign-title').fill('Browser smoke campaign')
        page.locator('[data-action="create-campaign"]').click()
        page.locator('[data-action="add-shot"]').click()
        page.locator('[data-action="freeze-shot"]').first.click()
        page.locator('#composite-layout').select_option('six')
        page.locator('[data-action="create-composite"]').click()
        assert page.locator('.composite-card .panel-edit').count() == 6
        events.append('campaign-shot-freeze-and-six-panel-composite')

        page.locator('[data-view="vault"]').click()
        page.locator('[data-action="save-composition"]').click()
        assert page.locator('.stat-cell').count() == 12
        assert page.locator('.stat-cell').filter(has_text='1,467').count() == 1
        events.append('vault-save-and-canonical-inventory')

        page.keyboard.press('Tab')
        focused = page.evaluate('document.activeElement && document.activeElement.tagName')
        assert focused in ('BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'A'), f'Unexpected keyboard focus: {focused}'
        events.append('keyboard-focus-traversal')
        page.wait_for_function("document.querySelector('#storage-status').textContent.includes('SAVED')", timeout=15000)
        storage_status = page.locator('#storage-status').inner_text()

        page.set_viewport_size({'width': 390, 'height': 844})
        page.wait_for_timeout(150)
        horizontal_overflow = page.evaluate('document.documentElement.scrollWidth > window.innerWidth')
        assert not horizontal_overflow, 'Mobile viewport introduces horizontal page overflow.'
        events.append('mobile-layout-no-horizontal-overflow')

        if errors:
            raise AssertionError('Browser runtime errors: ' + json.dumps(errors))
        browser.close()
    return {
        'status': 'PASS',
        'browser': 'Chromium',
        'mode': 'embedded ES modules on about:blank; canonical bundle injected through fetch adapter',
        'events': events,
        'storage_status': storage_status,
        'page_errors': errors,
        'module_count': len(MODULE_CACHE),
        'data_module_bytes': len(app_url),
    }


if __name__ == '__main__':
    print(json.dumps(main(), indent=2))
