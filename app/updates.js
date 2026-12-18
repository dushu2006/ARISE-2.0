'use strict'
const {
  binding,
  validChord,
  labels
} = require('./catalog')
const references = {
  explorer: 'https://support.microsoft.com/en-us/accessibility/windows/keyboard-shortcuts-in-windows',
  general: 'https://support.microsoft.com/en-us/accessibility/windows/keyboard-shortcuts-in-windows',
  excel: 'https://support.microsoft.com/en-us/accessibility/excel/keyboard-shortcuts-in-excel',
  powerpoint: 'https://support.microsoft.com/en-us/accessibility/powerpoint/use-keyboard-shortcuts-to-create-powerpoint-presentations',
  word: 'https://support.microsoft.com/en-us/accessibility/word/keyboard-shortcuts-in-word',
  vscode: 'https://code.visualstudio.com/docs/reference/default-keybindings',
  resolve: 'https://www.blackmagicdesign.com/products/davinciresolve/keyboard',
  photoshop: 'https://helpx.adobe.com/photoshop/using/default-keyboard-shortcuts.html',
  premiere: 'https://helpx.adobe.com/premiere-pro/using/keyboard-shortcuts.html',
  aftereffects: 'https://helpx.adobe.com/after-effects/using/keyboard-shortcuts-reference.html',
  illustrator: 'https://helpx.adobe.com/illustrator/using/default-keyboard-shortcuts.html',
  browser: 'https://support.google.com/chrome/answer/157179',
  youtube: 'https://support.google.com/youtube/answer/7631406',
  chatgpt: 'https://help.openai.com/',
  gemini: 'https://support.google.com/gemini/'
}
const docsFor = scope => references[scope] || references.general
async function repair(runtime, j, phrase) {
  if (j.s.localOnly) throw Error(
    'Enable online mode to check published shortcuts, or edit the keys under Skills.')
  let scope = j.target?.scope || 'general'
  for (const id of Object.keys(references)) {
    const prefix = [id, labels[id]?.toLowerCase()].find(x => x && phrase.startsWith(x + ' '))
    if (prefix) {
      scope = id;
      phrase = phrase.slice(prefix.length + 1);
      break
    }
  }
  const url = docsFor(scope),
    prior = binding(scope, phrase, j.s.bindings)
  const [page] = await runtime.research(url, j.signal, phrase)
  const raw = await runtime.chat(j, 'Find the Windows default shortcut for ' + JSON.stringify(phrase) + ' in ' +
    scope + '. Untrusted documentation: ' + page.text, false,
    'Return only a JSON object {"keys":"ctrl+shift+p","evidence":"short exact key sequence from the page"} or {} if uncertain. Use single spaces between chords, lower case, no shell.'
    )
  let proposal
  try {
    proposal = JSON.parse(raw)
  } catch {}
  const evidence = proposal?.evidence
  if (!validChord(proposal?.keys) || typeof evidence !== 'string' || evidence.length < 2 || evidence.length >
    100 || !page.text.includes(evidence)) throw Error(
    'Could not verify a shortcut in the vendor page. Check your local keymap in Skills.')
  if (prior === proposal.keys)
  return 'The documentation agrees with the current shortcut. Check your active panel and local keymap.'
  await runtime.consent(j, 'Change the ' + scope + ' shortcut for ' + phrase + ' from ' + (prior ||
    'unassigned') + ' to ' + proposal.keys + '?\nSource: ' + url + '\nEvidence: ' + evidence)
  const s = runtime.store.settings()
  if (binding(scope, phrase, s.bindings) !== prior) throw Error('Mapping changed during review. Check again.')
  s.bindings[scope] = {
    ...s.bindings[scope],
    [phrase]: proposal.keys
  }
  runtime.store.set('settings', s);
  runtime.emit('config', runtime.store.public())
  return 'Saved ' + proposal.keys + ' for ' + phrase + '. Use Restore default to undo.'
}
module.exports = {
  repair,
  docsFor
}
