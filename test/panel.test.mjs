import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildPanelApp, panelApp, panelConfigPath, panelShowPath, panelSource, startPanel } from '../src/panel.mjs';

const tmp = (p) => mkdtempSync(join(tmpdir(), p));

test('the panel source pins the window to the top and stays on this computer', () => {
  const src = panelSource();
  assert.match(src, /vis\.maxY - height/);
  assert.match(src, /loadFileURL/);
  assert.match(src, /isFileURL/);
  assert.match(src, /LSUIElement|setActivationPolicy\(\.accessory\)/);
  assert.match(src, /addGlobalMonitorForEvents/);
  assert.match(src, /leftMouseDown/);
  assert.match(src, /hidesOnDeactivate = true/);
  assert.match(src, /keyCode == 53/);
  assert.match(src, /cornerRadius = 16/);
  assert.match(src, /didFailProvisionalNavigation/);
  assert.match(src, /terminationStatus == 0/);
  assert.match(src, /refreshing = false/);
  assert.match(src, /config\.dashboard/);
  assert.match(src, /min\(400,/);
  assert.match(src, /min\(1280,/);
  assert.doesNotMatch(src, /https?:/);
});

test('a non-macOS machine is told to open the page instead', () => {
  let message = '';
  const code = startPanel({ platform: 'linux', error: (m) => (message = m) });
  assert.equal(code, 1);
  assert.match(message, /limitcast results --html/);
});

test('macOS panel app is a menu bar bundle and does not launch during the test', { skip: process.platform !== 'darwin' }, () => {
  const prevState = process.env.LIMITCAST_STATE;
  const prevXdg = process.env.XDG_STATE_HOME;
  process.env.LIMITCAST_STATE = tmp('lc-panel-');
  delete process.env.XDG_STATE_HOME;
  try {
    /** @type {string[][]} */
    const launched = [];
    const code = startPanel({
      script: '/limitcast.mjs',
      launch: (cmd, args) => launched.push([cmd, ...args]),
      log: () => {},
    });
    assert.equal(code, 0);
    assert.equal(launched.length, 1);
    assert.equal(launched[0][0], 'open');
    assert.equal(launched[0][1], '-a');
    assert.equal(launched[0][2], panelApp());
    const plist = readFileSync(join(panelApp(), 'Contents', 'Info.plist'), 'utf8');
    assert.match(plist, /<key>CFBundleIdentifier<\/key><string>dev\.limitcast\.panel<\/string>/);
    assert.match(plist, /<key>LSUIElement<\/key><true\/>/);
    const config = JSON.parse(readFileSync(panelConfigPath(), 'utf8'));
    assert.match(config.page, /menu\.html$/);
    assert.match(config.dashboard, /dashboard\.html$/);
    assert.deepEqual(config.refresh.slice(1), ['/limitcast.mjs', 'results', '--html', '--no-open']);
    assert.equal(config.env.LIMITCAST_STATE, process.env.LIMITCAST_STATE);
    assert.equal(config.env.XDG_STATE_HOME, undefined);
    assert.match(readFileSync(panelShowPath(), 'utf8'), /\d/);
    assert.equal(buildPanelApp(), true);
  } finally {
    process.env.LIMITCAST_STATE = prevState;
    if (prevXdg === undefined) delete process.env.XDG_STATE_HOME;
    else process.env.XDG_STATE_HOME = prevXdg;
  }
});
