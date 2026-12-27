'use strict'
// Close-target resolution regressions (Windows-reported: Calculator not
// found while visibly open; wrong window closed afterwards). Pure matcher
// tests over enumerated-window rows shaped like windows.js inspect().
const test = require('node:test')
const assert = require('node:assert/strict')
const {
  resolveCloseTargets,
  windowMatchScore,
  closeExeNames
} = require('../app/windows')

const AFH = 'ApplicationFrameHost.exe'
const wins = [
  { handle: 101, pid: 1001, title: 'Calculator', exe: AFH, exePath: 'C:\\Windows\\system32\\ApplicationFrameHost.exe', className: 'Windows.UI.Core.CoreWindow' },
  { handle: 102, pid: 1002, title: 'Google Chrome', exe: 'chrome.exe', exePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', className: 'Chrome_WidgetWin_1' },
  { handle: 103, pid: 1003, title: 'Settings', exe: AFH, exePath: 'C:\\Windows\\system32\\ApplicationFrameHost.exe', className: 'Windows.UI.Core.CoreWindow' },
  { handle: 104, pid: 1004, title: 'Untitled - Paint', exe: 'mspaint.exe', exePath: 'C:\\Windows\\System32\\mspaint.exe', className: 'MSPaintApp' },
  { handle: 105, pid: 1005, title: 'Photos', exe: AFH, exePath: 'C:\\Windows\\system32\\ApplicationFrameHost.exe', className: 'Windows.UI.Core.CoreWindow' },
  { handle: 106, pid: 1006, title: 'Notes.txt - Notepad', exe: 'Notepad.exe', exePath: 'C:\\Program Files\\WindowsApps\\Microsoft.WindowsNotepad_11\\Notepad.exe', className: 'Notepad' },
  { handle: 107, pid: 1007, title: 'CalculatorApp.exe', exe: 'CalculatorApp.exe', exePath: 'C:\\Program Files\\WindowsApps\\Microsoft.WindowsCalculator_11\\CalculatorApp.exe', className: 'CalcFrame' }
]

test('Packaged Calculator (ApplicationFrameHost) resolves by exact title, never to Chrome', () => {
  const hits = resolveCloseTargets(wins, 'calculator')
  assert.equal(hits[0].handle, 107) // CalculatorApp.exe exact exe wins (100)
  const afh = hits.find(h => h.handle === 101)
  assert.ok(afh && afh.score === 95)
  assert.ok(!hits.some(h => h.handle === 102), 'Chrome must never match a Calculator query')
})

test('ApplicationFrameHost windows are identified only by their own title', () => {
  assert.deepEqual(resolveCloseTargets(wins, 'settings').map(h => h.handle), [103])
  assert.deepEqual(resolveCloseTargets(wins, 'photos').map(h => h.handle), [105])
  // A different hosted app must not be claimed for Calculator:
  assert.ok(!resolveCloseTargets(wins, 'calculator').some(h => h.handle === 105))
})

test('Classic apps resolve by executable; document titles do not steal other apps', () => {
  assert.deepEqual(resolveCloseTargets(wins, 'chrome').map(h => [h.handle, h.score]), [[102, 100]])
  assert.deepEqual(resolveCloseTargets(wins, 'paint').map(h => h.handle), [104])
  assert.deepEqual(resolveCloseTargets(wins, 'notepad').map(h => h.handle), [106])
  assert.deepEqual(resolveCloseTargets(wins, 'word'), [])
})

test('Missing app resolves to nothing (caller closes nothing, foreground untouched)', () => {
  assert.deepEqual(resolveCloseTargets(wins, 'spotify'), [])
  assert.deepEqual(resolveCloseTargets(wins, 'calculatorx'), [])
})

test('Two Calculator windows tie at the top score — caller must ask, not guess', () => {
  const two = [
    wins[0],
    { handle: 201, pid: 2001, title: 'Calculator', exe: AFH, exePath: wins[0].exePath, className: 'Windows.UI.Core.CoreWindow' }
  ]
  const hits = resolveCloseTargets(two, 'calculator')
  assert.equal(hits.length, 2)
  assert.equal(hits[0].score, hits[1].score)
})

test('Exe alias sets cover packaged and classic identities', () => {
  assert.ok(closeExeNames('calculator').has('calculatorapp.exe'))
  assert.ok(closeExeNames('calculator').has('calculator.exe'))
  assert.ok(closeExeNames('paint').has('paintapp.exe'))
  assert.ok(closeExeNames('visual studio code').has('code.exe'))
  assert.ok(closeExeNames('chrome').has('chrome.exe'))
  assert.ok(closeExeNames('customtool').has('customtool.exe'))
})

test('Title scoring gates: exact 80, leading-word 50, unrelated 0', () => {
  const exes = closeExeNames('calculator')
  const row = title => ({ handle: 1, pid: 1, title, exe: 'other.exe', exePath: 'C:\\other.exe' })
  assert.equal(windowMatchScore(row('Calculator'), 'calculator', exes), 80)
  assert.equal(windowMatchScore(row('Calculator — Standard'), 'calculator', exes), 50)
  assert.equal(windowMatchScore(row('Calculators are great'), 'calculator', exes), 0)
  assert.equal(windowMatchScore(row('Spreadsheet'), 'calculator', exes), 0)
  assert.equal(windowMatchScore(row(''), 'calculator', exes), 0)
})
