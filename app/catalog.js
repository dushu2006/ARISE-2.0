'use strict'
// Default Windows keymaps. Context-specific bindings take precedence.
const groups = {
  general: {
    copy:'ctrl+c',cut:'ctrl+x',paste:'ctrl+v','paste plain text':'ctrl+shift+v',undo:'ctrl+z',redo:'ctrl+y','select all':'ctrl+a',find:'ctrl+f',replace:'ctrl+h',save:'ctrl+s','save as':'ctrl+shift+s',print:'ctrl+p','open file':'ctrl+o','new document':'ctrl+n','close tab':'ctrl+w','close window':'alt+f4','switch apps':'alt+tab','show desktop':'meta+d','task view':'meta+tab','task manager':'ctrl+shift+escape','quick settings':'meta+a','notifications':'meta+n','clipboard history':'meta+v','emoji panel':'meta+.','screen snip':'meta+shift+s','new desktop':'meta+ctrl+d','next desktop':'meta+ctrl+right','previous desktop':'meta+ctrl+left','lock computer':'meta+l','search windows':'meta+s','cast screen':'meta+k','project display':'meta+p','accessibility settings':'meta+u','voice typing':'meta+h','volume up':'volumeup','volume down':'volumedown','mute volume':'mute','play pause':'playpause','next track':'nexttrack','previous track':'prevtrack','go to start':'ctrl+home','go to end':'ctrl+end','select line':'home shift+end','select next word':'ctrl+shift+right','select previous word':'ctrl+shift+left','move one word left':'ctrl+left','move one word right':'ctrl+right','page up':'pageup','page down':'pagedown','press escape':'escape','press enter':'enter','press tab':'tab','zoom in':'ctrl+=','zoom out':'ctrl+-','reset zoom':'ctrl+0','find next':'f3','find previous':'shift+f3','help menu':'f1','bold':'ctrl+b','italic':'ctrl+i','underline':'ctrl+u'
  },
  explorer:{'new folder':'ctrl+shift+n',rename:'f2',properties:'alt+enter','preview pane':'alt+p','go up':'alt+up','go back':'alt+left','go forward':'alt+right','new tab':'ctrl+t','address bar':'alt+d','new window':'ctrl+n','large icons':'ctrl+shift+2','details view':'ctrl+shift+6','refresh':'f5','search folder':'ctrl+e'},
  browser:{
    'new tab':'ctrl+t','new window':'ctrl+n','private window':'ctrl+shift+n','reopen closed tab':'ctrl+shift+t','next tab':'ctrl+tab','previous tab':'ctrl+shift+tab','last tab':'ctrl+9','history':'ctrl+h','downloads':'ctrl+j','bookmark page':'ctrl+d','bookmarks bar':'ctrl+shift+b','reload':'ctrl+r','hard refresh':'ctrl+shift+r','address bar':'ctrl+l','go back':'alt+left','go forward':'alt+right','full screen':'f11','find on page':'ctrl+f','search tabs':'ctrl+shift+a','next match':'ctrl+g','previous match':'ctrl+shift+g','open home page':'alt+home','stop loading':'escape'
  },
  vscode:{
    'command palette':'ctrl+shift+p','quick open':'ctrl+p','toggle terminal':'ctrl+backtick','new terminal':'ctrl+shift+backtick','toggle sidebar':'ctrl+b','toggle panel':'ctrl+j','file explorer':'ctrl+shift+e','search project':'ctrl+shift+f','source control':'ctrl+shift+g','extensions':'ctrl+shift+x','format document':'shift+alt+f','go to line':'ctrl+g','go to symbol':'ctrl+shift+o','go to definition':'f12','peek definition':'alt+f12','rename symbol':'f2','show references':'shift+f12','quick fix':'ctrl+.','toggle comment':'ctrl+/','block comment':'shift+alt+a','problems':'ctrl+shift+m','split editor':'ctrl+backslash','move line up':'alt+up','move line down':'alt+down','copy line down':'shift+alt+down','copy line up':'shift+alt+up','select next occurrence':'ctrl+d','select all occurrences':'ctrl+shift+l','toggle word wrap':'alt+z','zen mode':'ctrl+k z','fold all':'ctrl+k ctrl+0','unfold all':'ctrl+k ctrl+j','save all':'ctrl+k s','keyboard shortcuts':'ctrl+k ctrl+s','settings':'ctrl+,','new file':'ctrl+n','open folder':'ctrl+k ctrl+o','show hover':'ctrl+k ctrl+i','next error':'f8','previous error':'shift+f8','add cursor above':'ctrl+alt+up','add cursor below':'ctrl+alt+down','insert line below':'ctrl+enter','insert line above':'ctrl+shift+enter','expand selection':'shift+alt+right','shrink selection':'shift+alt+left','toggle breakpoint':'f9'
  },
  word:{
    'center text':'ctrl+e','align left':'ctrl+l','align right':'ctrl+r',justify:'ctrl+j','insert link':'ctrl+k','page break':'ctrl+enter','change case':'shift+f3','normal style':'ctrl+shift+n','heading one':'ctrl+alt+1','heading two':'ctrl+alt+2','heading three':'ctrl+alt+3','show formatting':'ctrl+shift+8','single spacing':'ctrl+1','double spacing':'ctrl+2','line and half spacing':'ctrl+5','spelling':'f7','word count':'ctrl+shift+g','track changes':'ctrl+shift+e','new comment':'ctrl+alt+m','grow font':'ctrl+]','shrink font':'ctrl+[','font dialog':'ctrl+d','superscript':'ctrl+shift+=','subscript':'ctrl+=','insert date':'alt+shift+d','bullet list':'ctrl+shift+l','save as':'f12'
  },
  excel:{
    'new workbook':'ctrl+n','new sheet':'shift+f11','next sheet':'ctrl+pagedown','previous sheet':'ctrl+pageup','format cells':'ctrl+1','edit cell':'f2','auto sum':'alt+=','fill down':'ctrl+d','fill right':'ctrl+r','select row':'shift+space','select column':'ctrl+space','insert date':'ctrl+semicolon','insert time':'ctrl+shift+semicolon','toggle filter':'ctrl+shift+l','create table':'ctrl+t','flash fill':'ctrl+e','paste special':'ctrl+alt+v','show formulas':'ctrl+backtick','insert function':'shift+f3','go to cell':'ctrl+g','create chart':'alt+f1','chart sheet':'f11','calculate workbook':'f9','format currency':'ctrl+shift+4','format percentage':'ctrl+shift+5','format number':'ctrl+shift+1','save as':'f12','insert link':'ctrl+k'
  },
  powerpoint:{
    'new slide':'ctrl+m','duplicate slide':'ctrl+shift+d','duplicate selection':'ctrl+d','start slideshow':'f5','present from here':'shift+f5','end slideshow':'escape','next slide':'pagedown','previous slide':'pageup','group objects':'ctrl+g','ungroup objects':'ctrl+shift+g','insert link':'ctrl+k','center text':'ctrl+e','align left':'ctrl+l','align right':'ctrl+r','new presentation':'ctrl+n','black screen':'b','white screen':'w','save as':'f12','bring to front':'ctrl+shift+]','send to back':'ctrl+shift+['
  },
  photoshop:{
    'new layer':'ctrl+shift+n','duplicate layer':'ctrl+j','group layers':'ctrl+g','free transform':'ctrl+t','image size':'ctrl+alt+i','canvas size':'ctrl+alt+c','fit screen':'ctrl+0','actual pixels':'ctrl+1','deselect':'ctrl+d','invert selection':'ctrl+shift+i','brush tool':'b','move tool':'v','crop tool':'c','lasso tool':'l','text tool':'t','pen tool':'p','hand tool':'h','zoom tool':'z','eyedropper':'i','default colors':'d','swap colors':'x','levels':'ctrl+l','curves':'ctrl+m','hue saturation':'ctrl+u','keyboard shortcuts':'ctrl+alt+shift+k'
  },
  illustrator:{'selection tool':'v','direct selection':'a','pen tool':'p','type tool':'t','rectangle tool':'m','ellipse tool':'l','shape builder':'shift+m','outline view':'ctrl+y','fit artboard':'ctrl+0','group objects':'ctrl+g','ungroup objects':'ctrl+shift+g','show rulers':'ctrl+r'},
  resolve:{'blade tool':'b','selection tool':'a','trim mode':'t','split clip':'ctrl+b','link clips':'ctrl+alt+l','fit timeline':'shift+z','add marker':'m','cinema viewer':'ctrl+f','keyboard customization':'ctrl+alt+k','edit page':'shift+4','color page':'shift+6','deliver page':'shift+8','fusion page':'shift+5','media page':'shift+2','cut page':'shift+3','fairlight page':'shift+7'},
  premiere:{'selection tool':'v','razor tool':'c','add edit':'ctrl+k','add marker':'m','export media':'ctrl+m','import media':'ctrl+i','new sequence':'ctrl+n','speed duration':'ctrl+r','keyboard shortcuts':'ctrl+alt+k','fit timeline':'backslash','timeline panel':'shift+3','project panel':'shift+1','effects panel':'shift+7','toggle snapping':'s'},
  aftereffects:{'new composition':'ctrl+n','composition settings':'ctrl+k','split layer':'ctrl+shift+d','duplicate layer':'ctrl+d','import media':'ctrl+i','show position':'p','show opacity':'t','show rotation':'r','show scale':'s','show keyframes':'u','preview':'space','go to start':'home','go to end':'end'},
  chatgpt:{'new chat':'ctrl+shift+o','toggle sidebar':'ctrl+shift+s','search chats':'ctrl+k','keyboard shortcuts':'ctrl+/'},
  gemini:{'new chat':'@newchat'},
  youtube:{'toggle playback':'k','full screen':'f','mute video':'m','toggle captions':'c','seek back':'j','seek forward':'l','theater mode':'t','mini player':'i','next video':'shift+n','previous video':'shift+p'}
}
for(const name of ['resolve','premiere'])Object.assign(groups[name],{
  'mark in':'i','mark out':'o','play backwards':'j','stop playback':'k','play forwards':'l','play pause':'space','next frame':'right','previous frame':'left','timeline start':'home','timeline end':'end','go to in':'shift+i','go to out':'shift+o'
})
for(let i=1;i<=8;i++)groups.browser['tab '+i]='ctrl+'+i
const labels={vscode:'VS Code',powerpoint:'PowerPoint',aftereffects:'After Effects',resolve:'DaVinci Resolve',premiere:'Premiere Pro',chatgpt:'ChatGPT',youtube:'YouTube'}
function context(exe='',title=''){
  const id=exe.toLowerCase().replace(/\.exe$/,'')
  if(['chrome','msedge','firefox','brave','opera','vivaldi'].includes(id)){
    const site=/\b(ChatGPT|Gemini|YouTube)\b/i.exec(title)
    return site?site[1].toLowerCase():'browser'
  }
  return ({'code':'vscode','code - insiders':'vscode','antigravity':'vscode',cursor:'vscode',winword:'word',excel:'excel',powerpnt:'powerpoint',explorer:'explorer',resolve:'resolve',photoshop:'photoshop',illustrator:'illustrator','adobe premiere pro':'premiere',afterfx:'aftereffects','chatgpt':'chatgpt'})[id]||'general'
}
const validChord=s=>typeof s==='string'&&s.length<100&&s.split(' ').length<=3&&s.split(' ').every(c=>/^(?:(?:ctrl|primary|alt|shift|meta)\+){0,4}(?:[a-z0-9,./=[\]-]|space|enter|tab|escape|backspace|delete|home|end|left|right|up|down|pageup|pagedown|f(?:[1-9]|1\d|2[0-4])|backtick|semicolon|quote|backslash|insert|volumeup|volumedown|mute|playpause|nexttrack|prevtrack)$/.test(c))
function binding(app,phrase,custom={}){
  for(const scope of new Set([app,...(['youtube','gemini','chatgpt'].includes(app)?['browser']:[]),'general'])){
    const map=custom[scope]||{}
    if(Object.hasOwn(map,phrase))return map[phrase]||null
    if(Object.hasOwn(groups[scope]||{},phrase))return groups[scope][phrase]
  }
}
module.exports={groups,context,binding,labels,validChord}

