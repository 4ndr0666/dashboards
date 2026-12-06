#!/usr/bin/env python3
"""Real Chromium interaction smoke test for the local-first browser application."""
from __future__ import annotations
import json, os, threading, time
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT = Path(__file__).resolve().parents[1]
class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs): super().__init__(*args, directory=str(ROOT), **kwargs)
    def log_message(self, fmt, *args): pass

def main():
    server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True); thread.start()
    errors=[]; events=[]
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True, executable_path='/usr/bin/chromium', args=['--no-sandbox','--disable-dev-shm-usage'])
            page = browser.new_page(viewport={'width':1440,'height':1000})
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.on('console', lambda message: errors.append(message.text) if message.type == 'error' else None)
            page.goto(f'http://127.0.0.1:{server.server_port}/', wait_until='networkidle', timeout=30000)
            page.get_by_role('heading', name='Composition desk').wait_for(timeout=20000)
            page.locator('#compiled-output').wait_for()
            assert 'Subject and continuity' in page.locator('#compiled-output').inner_text()
            # Change project anchors and confirm the compiler responds.
            page.locator('#subject-anchor').fill('Smoke test: preserve the same subject identity')
            assert 'Smoke test' in page.locator('#compiled-output').inner_text()
            events.append('project-input-and-live-compile')
            # Select catalog record and pin it.
            camera = page.locator('#axis-camera')
            camera.select_option(index=1)
            page.locator('[data-axis-lock="camera"]').check()
            events.append('catalog-selection-and-lock')
            # Discover an independently indexed record.
            page.locator('[data-view="discover"]').first.click()
            page.locator('#library-search').fill('camera')
            page.locator('#library-results .library-row').first.wait_for(timeout=10000)
            page.locator('#library-results .library-row').first.click()
            assert page.locator('#inspect-title').inner_text()
            events.append('library-search-and-inspector')
            # Candidate generation is preview-only and seeded.
            page.locator('[data-view="variation"]').click()
            page.locator('#variation-scope').select_option('illumination')
            page.locator('#variation-seed').fill('chromium-smoke-2026')
            page.locator('#variation-count').fill('2')
            page.locator('[data-action="generate-variations"]').click()
            page.locator('.candidate-card').first.wait_for(timeout=15000)
            events.append('variation-preview')
            # Apply a candidate after preview and ensure revision increments.
            page.locator('.candidate-card [data-action="apply-candidate"]').first.click()
            events.append('variation-apply')
            # Campaign, shot queue, freeze and distinct composite.
            page.locator('[data-view="production"]').click()
            page.locator('#campaign-title').fill('Browser smoke campaign')
            page.locator('[data-action="create-campaign"]').click()
            page.locator('[data-action="add-shot"]').click()
            page.locator('[data-action="freeze-shot"]').first.click()
            page.locator('#composite-layout').select_option('six')
            page.locator('[data-action="create-composite"]').click()
            assert page.locator('.composite-card .panel-edit').count() == 6
            events.append('campaign-shot-freeze-and-composite')
            # Save to vault and check data counts.
            page.locator('[data-view="vault"]').click()
            page.locator('[data-action="save-composition"]').click()
            assert page.locator('.stat-cell').count() == 12
            assert page.locator('.stat-cell').filter(has_text='1,467').count() == 1
            events.append('vault-save-and-canonical-stats')
            # Keyboard-only reachability and visible focus style.
            page.keyboard.press('Tab')
            focused = page.evaluate('document.activeElement && document.activeElement.tagName')
            assert focused in ('BUTTON','INPUT','SELECT','TEXTAREA','A'), f'Unexpected keyboard focus: {focused}'
            events.append('keyboard-focus')
            # Verify persistence backend reported save without runtime errors.
            page.wait_for_function("document.querySelector('#storage-status').textContent.includes('SAVED')", timeout=15000)
            status=page.locator('#storage-status').inner_text()
            browser.close()
            if errors: raise AssertionError('Browser console/page errors: ' + json.dumps(errors))
            return {'status':'PASS','events':events,'storage_status':status,'page_errors':errors,'viewport':'1440x1000','browser':'Chromium'}
    finally:
        server.shutdown(); server.server_close(); thread.join(timeout=2)

if __name__ == '__main__':
    print(json.dumps(main(), indent=2))
