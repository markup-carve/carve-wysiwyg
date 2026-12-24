/** HTML pasted from other programs: what is kept, what is cleaned away, and what is reported. */
import { afterEach, describe, expect, it } from 'vitest';
import type { Editor } from '@tiptap/core';
import { carveToEditorDocument, createCarveEditor, editorToCarve, setCarveDocument } from '../src/editor';

let editor: Editor;
let losses: string[];
afterEach(() => editor.destroy());

/** The source after `html` is pasted into `source`, behind the text `behind`. */
function paste(html: string, source = '', behind = ''): string {
  losses = [];
  editor = createCarveEditor({ element: document.createElement('div'), onPaste: found => { losses = found; } });
  setCarveDocument(editor, carveToEditorDocument(source));
  if (behind) {
    let at = -1;
    editor.state.doc.descendants((node, pos) => { if (node.text?.startsWith(behind)) at = pos + behind.length; });
    editor.commands.setTextSelection(at);
  }
  editor.view.pasteHTML(html, new Event('paste') as ClipboardEvent);
  return editorToCarve(editor);
}

describe('content that a paste keeps', () => {
  it.each([
    ['a checkbox list', '<ul><li><input type="checkbox" checked> done</li><li><input type="checkbox"> open</li></ul>', '- [x] done\n- [ ] open\n'],
    ['a figure', '<figure><img src="a.png" alt="a"><figcaption>Cap <b>b</b></figcaption></figure>', '![a](a.png)\n^ Cap *b*\n'],
    ['a table caption', '<table><caption>C</caption><tr><th>a</th></tr><tr><td>b</td></tr></table>', '|= a |\n| b |\n^ C\n'],
    ['the alignment of a cell', '<table><tr><th>a</th></tr><tr><td style="text-align:right;color:red">1</td></tr></table>', '|= a |\n|{>} 1 |\n'],
    ['a definition list', '<dl><dt>T</dt><dd>D</dd></dl>', ':: T\n: D\n'],
    ['the size of an image', '<p><img src="a.png" alt="a" width="200" height="100"></p>', '![a](a.png){width=200 height=100}\n'],
    ['a list with letters', '<ol type="a"><li>a</li><li>b</li></ol>', 'a. a\nb. b\n'],
    ['a link title', '<p><a href="u" title="t">l</a></p>', '[l](u "t")\n'],
    ['inline elements', '<p><ins>i</ins> <kbd>k</kbd> <abbr title="A">b</abbr> <span lang="de">w</span></p>', '{+i+} [k]{kbd} [b]{abbr=A} [w]{:de}\n'],
    ['the language of code', '<pre><code class="hljs language-php">$a = 1;\n  b\n</code></pre>', '```php\n$a = 1;\n  b\n```\n'],
  ])('%s', (_, html, expected) => {
    expect(paste(html)).toBe(expected);
    expect(losses).toEqual([]);
  });

  it('leaves out colors, fonts, classes and layout', () => {
    expect(paste('<div class="a"><section id="s" style="columns:2"><p class="x" style="color:red;text-align:center">a <span style="font-size:20px">b</span></p><div>c</div></section></div>')).toBe('a b\n\nc\n');
  });
});

describe('the place of a paste', () => {
  it('joins words with the line, and keeps a space beside them', () => {
    expect(paste('<span> new <b>word</b> </span>', 'StartEnd\n', 'Start')).toBe('Start new *word* End\n');
  });

  it('keeps every item of a list behind a text', () => {
    expect(paste('<ul><li>a</li><li>b</li></ul>', 'StartEnd\n', 'Start')).toBe('Start\n\n- a\n- b\n\nEnd\n');
  });

  it('adds the items to a list it is pasted into', () => {
    expect(paste('<ul><li>b</li><li>c</li></ul>', '- a\n', 'a')).toBe('- ab\n- c\n');
  });

  it('puts one line into a table cell', () => {
    expect(paste('<p>x</p><p>y</p>', '|= A |\n| b |\n', 'b')).toBe('|= A |\n| bx y |\n');
  });

  it('reads a copy from an editor as it is', () => {
    expect(paste('<p data-pm-slice="1 1 []">a  <strong>b</strong></p>')).toBe('a  *b*\n');
  });
});

describe('what office programs and web pages write', () => {
  it('Word', () => {
    const marker = (text: string) => `<!--[if !supportLists]--><span style="font-family:Symbol"><span style="mso-list:Ignore">${text}<span style="font:7pt">&nbsp;&nbsp; </span></span></span><!--[endif]-->`;
    expect(paste(`<h1>Title<o:p></o:p></h1><p class="MsoNormal"><span lang="EN-US" style="mso-ansi-language:EN-US">One <b>bold</b>\n and <span style="font-style:italic">it</span><o:p></o:p></span></p>`
      + `<p class="MsoListParagraphCxSpFirst" style="mso-list:l0 level1 lfo1">${marker('·')}First</p><p style="mso-list:l0 level2 lfo1">${marker('a)')}Sub</p><p style="mso-list:l0 level1 lfo1">${marker('·')}Second</p>`
      + `<p class="MsoNormal"><o:p>&nbsp;</o:p></p><p style="mso-list:l1 level1 lfo2">${marker('3.')}Third</p>`
      + `<table class="MsoTableGrid"><tr><td width="200"><p class="MsoNormal">A<o:p></o:p></p></td><td><p align="right" style="text-align:right">1<o:p></o:p></p></td></tr></table>`))
      .toBe('= Title\n\nOne *bold* and /it/\n\n- First\n  a. Sub\n- Second\n\n{start=3}\n. Third\n\n| A |{>} 1 |\n');
    expect(losses).toEqual([]);
  });

  it('Google Docs', () => {
    expect(paste('<b style="font-weight:normal" id="docs-internal-guid-1"><p dir="ltr" style="line-height:1.38"><span style="font-weight:700">Bold</span><span style="font-weight:400"> and </span><a href="https://x.y"><span style="text-decoration:underline">link</span></a><span style="font-style:italic"> it</span></p><br>'
      + '<ul><li dir="ltr"><p role="presentation"><span>one</span></p></li><ul><li><p role="presentation"><span>sub</span></p></li></ul></ul><p>x</p>'
      + '<ul><li role="checkbox" aria-checked="true"><img src="data:x"><p><span>done</span></p></li></ul></b><br class="Apple-interchange-newline">'))
      .toBe('*Bold* and [link](https://x.y) /it/\n\n- one\n  - sub\n\nx\n\n- [x] done\n');
    expect(losses).toEqual([]);
  });

  it('LibreOffice', () => {
    expect(paste('<title></title><meta name="generator" content="LibreOffice 24.2"><p style="line-height:100%"><font face="Serif"><span lang="en-US">Text\nwith <u>line</u></span></font></p><ol><li><p>one</p></li><li><p>two</p></li></ol>'))
      .toBe('Text with {_line_}\n\n. one\n. two\n');
  });

  it('GitHub', () => {
    expect(paste('<div class="markdown-heading"><h2>Use</h2><a class="anchor" href="#use"><svg><path d="M"/></svg></a></div><div class="highlight highlight-source-php"><pre><span class="pl">echo</span> 1;\n  x</pre><div><clipboard-copy></clipboard-copy></div></div>'))
      .toBe('== Use\n\n```php\necho 1;\n  x\n```\n');
    expect(losses).toEqual([]);
  });
});

describe('what a paste reports', () => {
  it.each([
    ['<p>a</p><video src="a.mp4"></video>', 'video has no form in Carve and is left out'],
    ['<details><summary>S</summary><p>b</p></details>', 'a collapsible section is pasted open'],
    ['<table><tr><td colspan="2" rowspan="2">a</td><td>b</td></tr><tr><td>c</td></tr></table>', 'a cell merged over rows and columns keeps only its columns'],
  ])('%s', (html, loss) => {
    paste(html);
    expect(losses).toEqual([loss]);
  });
});
