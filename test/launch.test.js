'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const {
  rankCandidates,
  candidateKind,
  isShortcutPath
} = require('../app/windows')

const catalog = [
  { name: 'Google Chrome', path: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', alias: 'chrome', known: true },
  { name: 'Chrome Remote Desktop', id: 'ChromeRemoteDesktop' },
  { name: 'Notepad', path: 'C:\\Windows\\System32\\notepad.exe', known: true },
  { name: 'Paint', path: 'C:\\Windows\\System32\\mspaint.exe', known: true },
  { name: 'My Portable Tool', path: 'D:\\Tools\\portable.lnk' },
  { name: 'Registered Thing', id: 'Some.App_8wekyb3d8bbwe!App' },
  { name: 'Duplicate', path: 'C:\\Apps\\duplicate.exe' },
  { name: 'Duplicate', id: 'Duplicate.App!App' }
]

test('rankCandidates prefers exact known executables and respects aliases', () => {
  const chrome = rankCandidates(catalog, 'chrome')
  assert.equal(chrome[0].name, 'Google Chrome')
  assert.equal(candidateKind(chrome[0]), 'known-executable')
  assert.deepEqual(rankCandidates(catalog, 'notepad')[0].name, 'Notepad')
  assert.deepEqual(rankCandidates(catalog, 'NOTEPAD.EXE')[0].name, 'Notepad')
})

test('Recovery order: manual > known > catalog exe > shortcut > registered', () => {
  const list = [
    { name: 'Tool', id: 'Tool.App!App' },
    { name: 'Tool', path: 'C:\\Start Menu\\Tool.lnk' },
    { name: 'Tool', path: 'C:\\Apps\\tool.exe' },
    { name: 'Tool', path: 'C:\\Program Files\\Tool\\tool.exe', known: true },
    { name: 'tool', path: 'D:\\mine\\tool.exe', manual: true }
  ]
  assert.deepEqual(rankCandidates(list, 'tool').map(candidateKind), [
    'manual-executable',
    'known-executable',
    'catalog-executable',
    'start-menu-shortcut',
    'registered-app'
  ])
})

test('Shortcuts and registered apps are ranked below executables', () => {
  assert.equal(isShortcutPath('C:\\Menu\\Thing.LNK'), true)
  assert.equal(isShortcutPath('C:\\Apps\\thing.exe'), false)
  assert.equal(candidateKind(catalog[4]), 'start-menu-shortcut')
  assert.equal(candidateKind(catalog[5]), 'registered-app')
  const dup = rankCandidates(catalog, 'duplicate')
  assert.equal(candidateKind(dup[0]), 'catalog-executable')
  assert.equal(candidateKind(dup[1]), 'registered-app')
})

test('Substring matches require a minimum length and unknown names match nothing', () => {
  assert.deepEqual(rankCandidates(catalog, 'chr').length >= 1, true)
  assert.deepEqual(rankCandidates(catalog, 'definitely-not-installed-xyz'), [])
  assert.deepEqual(rankCandidates(catalog, ''), [])
  assert.deepEqual(rankCandidates(catalog, 'xy'), [])
})
