/** HTML pasted from other programs: what is kept, what is cleaned away, and what is reported. */
import { afterEach, describe, expect, it } from 'vitest';
import type { Editor } from '@tiptap/core';
import { Slice } from '@tiptap/pm/model';
import { Plugin } from '@tiptap/pm/state';
import { CellSelection } from '@tiptap/pm/tables';
import { carveToHtmlRaw } from '../src/carve-import';
import { carveToEditorDocument, createCarveEditor, editorToCarve, setCarveDocument } from '../src/editor';
import { cleanPaste } from '../src/paste';

let editor: Editor;
let losses: string[];
let reports: number;
afterEach(() => editor.destroy());

/** The source after `html` is pasted into `source`, behind the text `behind`. */
function paste(html: string, source = '', behind = ''): string {
  losses = [];
  reports = 0;
  editor = createCarveEditor({ element: document.createElement('div'), onPaste: found => { losses = found; reports++; } });
  setCarveDocument(editor, carveToEditorDocument(source));
  if (behind) {
    let at = -1;
    editor.state.doc.descendants((node, pos) => { if (node.text?.startsWith(behind)) at = pos + behind.length; });
    editor.commands.setTextSelection(at);
  }
  editor.view.pasteHTML(html, new Event('paste') as ClipboardEvent);
  return editorToCarve(editor);
}

/** The source after `html` is dropped at `at`. */
function drop(html: string, at: number): string {
  editor.view.posAtCoords = () => ({ pos: at, inside: -1, affinity: 1 });
  const dataTransfer = new DataTransfer();
  dataTransfer.setData('text/html', html);
  const event = new Event('drop', { bubbles: true, cancelable: true });
  editor.view.dom.dispatchEvent(Object.assign(event, { dataTransfer, clientX: 0, clientY: 0 }));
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

  it.each([
    ['fills the cell when it comes alone', '', '|= A |\n| x |\n'],
    ['is text beside other content', '<p>y</p>', '|= A |\n| bx y |\n'],
  ])('a table pasted into a table cell %s', (_, beside, expected) => {
    expect(paste(`<table><tr><td>x</td></tr></table>${beside}`, '|= A |\n| b |\n', 'b')).toBe(expected);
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

describe('content that is easily lost', () => {
  const word = (list: string, marker: string, text: string) => `<p style="mso-list:${list}"><span style="mso-list:Ignore">${marker}<span>&nbsp; </span></span>${text}</p>`;

  it.each([
    ['rows without their table', '<tr><td>A</td><td>B</td></tr><tr><td>C</td><td>D</td></tr>', '| A | B |\n| C | D |\n'],
    ['breaks in code', '<pre><code>let a=1;<br>let b=2;</code></pre>', '```\nlet a=1;\nlet b=2;\n```\n'],
    ['lines of code in blocks', '<pre><div>a</div><div>  b</div></pre>', '```\na\n  b\n```\n'],
    ['a break before further text', '<div>one<br>two<p>three</p></div>', 'one\\\ntwo\n\nthree\n'],
    ['formatting of a whole block', '<p style="font-weight:bold;font-style:italic">Formatted</p>', '/*Formatted*/\n'],
    ['formatting of a block with an exception', '<div style="font-weight:700"><p>a <span style="font-weight:400">b</span></p><p>c</p></div>', '*a* b\n\n*c*\n'],
    ['the plain look of a heading', '<h2 style="font-weight:bold;font-style:italic">h</h2>', '== h\n'],
    ['the name of a button', '<p>Click <button>Review</button> then OK</p>', 'Click Review then OK\n'],
    ['two Word lists in a row', word('l0 level1 lfo1', '·', 'a') + word('l1 level1 lfo2', '1.', 'b') + word('l1 level1 lfo2', '2.', 'c'), '- a\n\n. b\n. c\n'],
    ['part of a Word list with Roman numerals', word('l0 level1 lfo1', 'v.', 'a') + word('l0 level1 lfo1', 'vi.', 'b') + word('l0 level1 lfo1', 'vii.', 'c'), '{start=5}\ni. a\nii. b\niii. c\n'],
    ['part of a Word list with letters', word('l0 level1 lfo1', 'i.', 'a') + word('l0 level1 lfo1', 'j.', 'b'), '{start=9}\na. a\nb. b\n'],
    ['the state of a task with a struck text', '<ul><li style="text-decoration:line-through"><input type="checkbox" checked> done</li></ul>', '- [x] {~done~}\n'],
    ['the state of a struck Google Docs task', '<ul><li role="checkbox" aria-checked="true" style="text-decoration:line-through"><img src="box.png"><p role="presentation">done</p></li></ul>', '- [x] {~done~}\n'],
    ['code below a toolbar', '<div><div class="toolbar"><button aria-label="Copy code">Copy</button></div><pre>code</pre></div>', '```\ncode\n```\n'],
    ['code below several buttons', '<div><button>Copy</button><span><button>Expand</button></span><pre>code</pre></div>', '```\ncode\n```\n'],
    ['a button named behind formatted text', '<p><span>Click </span><button>Run</button></p><button>Copy</button><pre>code</pre>', 'Click Run\n\n```\ncode\n```\n'],
    ['a button named right above code', '<div>Click <button>Run</button><pre>code</pre></div>', 'Click Run\n\n```\ncode\n```\n'],
    ['code between a toolbar and text', '<div><div class="toolbar"><button>Copy</button></div><pre>code</pre>End.</div>', '```\ncode\n```\n\nEnd.\n'],
    ['a button named in a wrapper above code', '<p>Click <span><button>Run</button></span> now</p><pre>code</pre>', 'Click Run now\n\n```\ncode\n```\n'],
    ['a long Word list with letters', ['z', 'aa', 'bb', 'cc'].map(marker => word('l0 level1 lfo1', `${marker}.`, marker)).join(''), 'z. z\na. aa\na. bb\na. cc\n'],
    ['a button named above code', '<div><p>Click <button>Run</button></p><pre>code</pre></div>', 'Click Run\n\n```\ncode\n```\n'],
    ['Word items with full numbers', word('l0 level1 lfo1', '1.', 'a') + word('l0 level2 lfo1', '1.1.', 'b') + word('l0 level2 lfo1', '1.2.', 'c') + word('l0 level1 lfo1', '2.', 'd'), '. a\n  . b\n  . c\n. d\n'],
  ])('%s', (_, html, expected) => {
    expect(paste(html)).toBe(expected);
    expect(losses).toEqual([]);
  });

  it('a picture and a second paragraph in a checkbox item', () => {
    const source = paste('<ul><li role="checkbox" aria-checked="true"><img src="box.png"><p role="presentation">a <img src="a.png" alt="x"></p><p role="presentation">b</p></li></ul>');
    expect(source).toBe('- [x] a ![x](a.png)\n\n  b\n');
  });

  it('a linked video is reported', () => {
    expect(paste('<p>Watch <a href="x"><video src="v.mp4"></video></a> here</p>')).toContain('Watch');
    expect(losses).toContain('video has no form in Carve and is left out');
  });

  it('nonbreaking spaces get no space beside them', () => {
    expect(paste('<span>&nbsp;w&nbsp;</span>', 'ab\n', 'a')).not.toMatch(/ /);
  });

  it('rows pasted into a table fill its cells', () => {
    expect(paste('<tr><td>1</td><td>2</td></tr>', '| a | b |\n| c | d |\n', 'a')).toBe('| 1 | 2 |\n| c | d |\n');
  });

  it('the selection stays when nothing can be pasted', () => {
    paste('', 'StartEnd\n');
    editor.commands.setTextSelection({ from: 1, to: 6 });
    editor.view.pasteHTML('<video src="v.mp4"></video>', new Event('paste') as ClipboardEvent);
    expect(editorToCarve(editor)).toBe('StartEnd\n');
    expect(losses).toEqual(['video has no form in Carve and is left out']);
    editor.view.pasteHTML('<p>x</p>', new Event('paste') as ClipboardEvent);
    expect(editorToCarve(editor)).toBe('xEnd\n');
  });

  it('a plain paste into code clears the last report', () => {
    paste('<video src="v.mp4"></video>', '```\ncode\n```\n', 'code');
    editor.view.pasteText('x', new Event('paste') as ClipboardEvent);
    expect(losses).toEqual([]);
    expect(editorToCarve(editor)).toBe('```\ncodex\n```\n');
  });

  it('a list joins the place it is dropped at, not the one of the caret', () => {
    paste('', '- item\n\nStartEnd\n');
    editor.commands.setTextSelection(4);
    let at = -1;
    editor.state.doc.descendants((node, pos) => { if (node.text === 'StartEnd') at = pos + 5; });
    const parser = editor.view.someProp('clipboardParser');
    const dom = document.createElement('div');
    dom.innerHTML = '<ul><li>a</li><li>b</li></ul>';
    let slice = parser!.parseSlice(dom, { context: editor.state.doc.resolve(at) });
    slice = Slice.maxOpen(slice.content);
    editor.view.someProp('transformPasted', transform => { slice = transform(slice, editor.view, false); });
    expect([slice.openStart, slice.openEnd]).toEqual([0, 0]);
  });
});

describe('a paste into the cell of a list table', () => {
  const TABLE = '::: list-table\n- - leftRight\n  - X\n- - Z\n  - Y\n:::\n';
  const cells = (source: string) => (carveToHtmlRaw(source).match(/<t[dh][ >]/g) ?? []).length;

  it.each([
    ['a list', '<ul><li>one</li><li>two</li></ul>', '- - left\n    - one\n    - two\n\n    Right\n  - X\n'],
    ['an ordered list', '<ol><li>one</li><li>two</li></ol>', '- - left\n    . one\n    . two\n\n    Right\n  - X\n'],
    ['a list and a text', '<ul><li>one</li></ul><p>p</p>', '- - left\n    - one\n\n    pRight\n  - X\n'],
  ])('%s stays in the cell', (_, html, expected) => {
    const source = paste(html, TABLE, 'left');
    expect(source).toContain(expected);
    expect(cells(source)).toBe(4);
  });

  it.each([
    ['a list', '<ul><li>one</li><li>two</li></ul>', '- - - one\n    - two\n\n    leftRight\n  - X\n'],
    ['a table', '<table><tr><td>a</td><td>b</td></tr></table>', '- - | a | b |\n\n    leftRight\n  - X\n'],
    ['code', '<pre>x</pre>', '- - ```\n    x\n    ```\n\n    leftRight\n  - X\n'],
  ])('%s in front of the text stays in the cell', (_, html, expected) => {
    paste('', TABLE);
    let at = -1;
    editor.state.doc.descendants((node, pos) => { if (node.text === 'leftRight') at = pos; });
    editor.commands.setTextSelection(at);
    editor.view.pasteHTML(html, new Event('paste') as ClipboardEvent);
    expect(editorToCarve(editor)).toContain(expected);
    editor.commands.undo();
    expect(editorToCarve(editor)).toBe(TABLE);
    expect(drop(html, at)).toContain(expected);
  });

  it.each([
    ['a list and a text', '<ul><li>a</li><li>b</li></ul><p>Text</p>', '- - left\n    - a\n    - b\n\n    TextRight\n  - X\n'],
    ['a text and a list', '<p>Text</p><ul><li>a</li><li>b</li></ul>', '- - leftText\n    - a\n    - b\n\n    Right\n  - X\n'],
  ])('%s stand where they are dropped', (_, html, expected) => {
    paste('', TABLE);
    let at = -1;
    editor.state.doc.descendants((node, pos) => { if (node.text === 'leftRight') at = pos + 4; });
    expect(drop(html, at)).toContain(expected);
  });

  it('a list fills an empty cell', () => {
    const source = paste('<ul><li>one</li><li>two</li></ul>', '::: list-table\n- - %%\n  - X\n:::\n');
    expect(source).toContain('- - - one\n    - two\n  - X\n');
  });

  it('a list joins the list in a cell', () => {
    expect(paste('<ul><li>b</li><li>c</li></ul>', '::: list-table\n- - x\n    - a\n  - X\n:::\n', 'a')).toContain('- - x\n    - ab\n    - c\n  - X\n');
  });
});

describe('ids in a paste', () => {
  const link = (id: string) => `<p><a href="#${id}">j</a></p>`;

  it.each([
    ['a heading', `<h2 id="here">Text</h2>${link('here')}`, '{#here}\n== Text\n\n[j](#here)\n'],
    ['a first paragraph', `<p id="here">Text</p>${link('here')}`, '{#here}\nText\n\n[j](#here)\n'],
    ['a last paragraph', `${link('here')}<p id="here">Text</p>`, '[j](#here)\n\n{#here}\nText\n'],
    ['a block of text', `<div id="here">Text</div>${link('here')}`, '{#here}\nText\n\n[j](#here)\n'],
    ['a section', `<section id="here"><h2>T</h2><p>a</p></section>${link('here')}`, '{#here}\n== T\n\na\n\n[j](#here)\n'],
    ['a list item with a paragraph', `<ul><li role="checkbox"><p id="here">a</p></li></ul>${link('here')}`, '-{#here} [ ] a\n\n[j](#here)\n'],
    ['an empty anchor in a heading', `<h2><a id="here"></a>T</h2>${link('here')}`, '{#here}\n== T\n\n[j](#here)\n'],
    ['the first of two elements', `<h2 id="here">A</h2><h2 id="here">B</h2>${link('here')}`, '{#here}\n== A\n\n== B\n\n[j](#here)\n'],
    ['an encoded target', '<h2 id="café">A</h2><p><a href="#caf%C3%A9">j</a></p>', '{id="café"}\n== A\n\n[j](#caf%C3%A9)\n'],
  ])('%s that a link leads to keeps its id', (_, html, expected) => {
    expect(paste(html)).toBe(expected);
    expect(losses).toEqual([]);
  });

  it('are left out where no link leads to them', () => {
    expect(paste('<h2 id="use">Use<a href="#use"><svg></svg></a></h2><p id="x">a</p><table><tr><td id="c">b</td></tr></table>')).toBe('== Use\n\na\n\n| b |\n');
  });

  it('are left out where the document has them, so its links stay', () => {
    expect(paste(`${link('here')}<h2 id="here">Title</h2>`, '== here\n\n[old](#here)\n\nEnd\n', 'End')).toBe('== here\n\n[old](#here)\n\nEnd[j](#here)\n\n== Title\n');
  });

  it('go from an anchor of its own to the block behind it', () => {
    expect(paste(`<a id="here"></a><h2>Title</h2>${link('here')}`)).toBe('{#here}\n== Title\n\n[j](#here)\n');
  });

  it('do not go to a block behind other text', () => {
    expect(paste(`<a id="here"></a>Text${link('here')}`)).toBe('Text\n\n[j](#here)\n');
  });

  it('stay when the paste replaces the whole line', () => {
    paste('', 'abc\n');
    editor.commands.setTextSelection({ from: 1, to: 4 });
    editor.view.pasteHTML(`<p id="here">Text</p>${link('here')}`, new Event('paste') as ClipboardEvent);
    expect(editorToCarve(editor)).toBe('{#here}\nText\n\n[j](#here)\n');
  });

  /** The source after `html` replaces the text from `first` to `last`. */
  const replace = (html: string, source: string, first: string, last = first): string => {
    paste('', source);
    let [from, to] = [-1, -1];
    editor.state.doc.descendants((node, pos) => {
      if (node.text === first) from = pos;
      if (node.text === last) to = pos + last.length;
    });
    editor.commands.setTextSelection({ from, to });
    editor.view.pasteHTML(html, new Event('paste') as ClipboardEvent);
    return editorToCarve(editor);
  };

  it.each([
    ['a heading', '{#here}\n== Old\n\nEnd\n', 'Old', '{#here}\n== New\n\n[j](#here)\n\nEnd\n'],
    ['a heading with a generated id', '== here\n\nEnd\n', 'here', '{#here}\n== New\n\n[j](#here)\n\nEnd\n'],
    ['a code block', '{#here}\n```\nOld\n```\n\nEnd\n', 'Old', '{#here}\n== New\n\n[j](#here)\n\nEnd\n'],
  ])('stay when the paste replaces %s that had the same one', (_, source, text, expected) => {
    expect(replace(`<h2 id="here">New</h2>${link('here')}`, source, text)).toBe(expected);
  });

  it('stay when the paste replaces several blocks, or a selected one', () => {
    const html = `<h2 id="here">New</h2>${link('here')}`;
    expect(replace(html, 'A\n\n{#here}\n== Old\n\nEnd\n', 'A', 'Old')).toBe('{#here}\n== New\n\n[j](#here)\n\nEnd\n');
    editor.destroy();
    paste('', '{#here}\n== Old\n\nEnd\n');
    editor.commands.setNodeSelection(0);
    editor.view.pasteHTML(html, new Event('paste') as ClipboardEvent);
    expect(editorToCarve(editor)).toBe('{#here}\n== New\n\n[j](#here)\n\nEnd\n');
  });

  it.each([
    ['the block stays', '{#here}\n== Old\n\nEnd\n', 'Old', '{#here}\n== [j](#here)\n\n== New\n\nEnd\n'],
    ['the cell stays', '|= A |\n|{#here} Old |\n', 'Old', '|= A |\n|{#here} [j](#here) New |\n'],
    ['another block has them', 'Old\n\n{#here}\nEnd\n', 'Old', '[j](#here)\n\n== New\n\n{#here}\nEnd\n'],
  ])('are left out when the paste replaces a text and %s', (_, source, text, expected) => {
    expect(replace(`${link('here')}<h2 id="here">New</h2>`, source, text)).toBe(expected);
  });

  it('stay when a pasted heading would generate the same one', () => {
    const html = `<h2 id="other">here</h2><p id="here">New</p>${link('here')}${link('other')}`;
    expect(replace(html, 'Old\n\nEnd\n', 'Old')).toBe('{#other}\n== here\n\n{#here}\nNew\n\n[j](#here)\n\n[j](#other)\n\nEnd\n');
    editor.destroy();
    expect(replace(`<blockquote><h2>here</h2></blockquote><p id="here">New</p>${link('here')}`, 'Old\n\nEnd\n', 'Old')).toContain('{#here}\nNew');
  });

  it('stay when the pasted text makes a heading of the document generate the same one', () => {
    const html = `<p>Page</p><p id="Page">New</p>${link('Page')}`;
    expect(replace(html, '== Old\n\nEnd\n', 'Old')).toBe('== Page\n\n{#Page}\nNew\n\n[j](#Page)\n\nEnd\n');
  });

  it('are left out of a drop, which replaces no selection', () => {
    paste('', '{#here}\n== Old\n\nEnd\n');
    editor.commands.setTextSelection({ from: 1, to: 4 });
    editor.view.posAtCoords = () => ({ pos: 1, inside: -1, affinity: 1 });
    const dataTransfer = new DataTransfer();
    dataTransfer.setData('text/html', `<h2 id="here">New</h2>${link('here')}`);
    const event = new Event('drop', { bubbles: true, cancelable: true });
    editor.view.dom.dispatchEvent(Object.assign(event, { dataTransfer, clientX: 0, clientY: 0 }));
    expect(editorToCarve(editor)).toBe('{#here}\n== New\n\n[j](#here)Old\n\nEnd\n');
  });

  it('do not keep a paragraph from joining a text', () => {
    expect(paste(`<p id="here">x</p>${link('here')}`, 'StartEnd\n', 'Start')).toMatch(/^Startx\n/);
  });
});

describe('the alignment of pasted cells', () => {
  it.each([
    ['left', '<tr><th style="text-align:right">H</th></tr><tr><td style="text-align:left">L</td></tr>', '|={>} H |\n|{<} L |\n'],
    ['vertical', '<tr><td style="vertical-align:bottom">B</td></tr>', '{valigns=bottom}\n| B |\n'],
    ['both, from attributes', '<tr><td align="right" valign="top">B</td></tr>', '{aligns=right valigns=top}\n| B |\n'],
  ])('%s', (_, rows, expected) => {
    expect(paste(`<table>${rows}</table>`)).toBe(expected);
    expect(losses).toEqual([]);
  });
});

it('the vertical alignment that an office program writes into every cell is left out', () => {
  expect(paste('<table style="mso-yfti-tbllook:1184"><tr><td valign="top"><p align="right">1</p></td></tr></table>')).toBe('{aligns=right}\n| 1 |\n');
  expect(paste('<b style="font-weight:normal" id="docs-internal-guid-1"><table><tr><td style="vertical-align:top"><p>a</p></td></tr></table></b>')).toBe('| a |\n');
});

describe('buttons beside code', () => {
  it.each([
    ['a button of the page', '<p>One</p><button>Download</button><pre>x</pre>', 'One\n\nDownload\n\n```\nx\n```\n'],
    ['a button named like a control', '<button>Copyright</button><pre>x</pre>', 'Copyright\n\n```\nx\n```\n'],
    ['a control known by its class', '<button class="btn-clipboard">Kopieren</button><pre>x</pre>', '```\nx\n```\n'],
    ['a button in a row with a control', '<pre>x</pre><button>Run</button><button title="Copy">C</button>', '```\nx\n```\n'],
  ])('%s', (_, html, expected) => {
    expect(paste(html)).toBe(expected);
  });
});

/** The style that Chromium writes into the first element of a copy. */
const COMPUTED = 'color: rgb(0, 0, 0); font-size: medium; font-style: normal; font-weight: 400; letter-spacing: normal; orphans: 2; text-align: start; text-indent: 0px; white-space: normal; widows: 2; word-spacing: 0px; text-decoration-thickness: initial;';

describe('a copy from a browser', () => {
  const span = (font: string, text: string, style = ' display: inline !important; float: none;') => `<span style="${COMPUTED} font-family: ${font};${style}">${text}</span>`;

  it.each([
    ['a paragraph that is only code', span('ui-monospace, Menlo, monospace', 'npm ci'), '`npm ci`\n'],
    ['code in a font without the generic name', span('Consolas, &quot;Courier New&quot;', 'npm ci'), '`npm ci`\n'],
    ['words in another font', span('Arial', 'npm ci'), 'npm ci\n'],
    ['a monospaced span that a page wrote', span('monospace', 'npm ci', ''), 'npm ci\n'],
    ['code beside code', `<code style="${COMPUTED}">a</code>${span('Arial', '<span> </span>')}<code style="${COMPUTED}">b</code>`, '`a` `b`\n'],
  ])('%s', (_, html, expected) => {
    expect(paste(html)).toBe(expected);
  });

  it.each([
    ['breaks', 'one<br>  two<br><br>three<br>', 'one\n  two\n\nthree'],
    ['spans drawn as blocks', '<code><span style="display: block;">one</span><span style="display: block;">  <b>two</b></span><span style="display: block;"><br></span><span style="display: block;">three</span></code>', 'one\n  two\n\nthree'],
    ['line feeds between spans drawn as blocks', '<span style="display:block">one</span>\n<span style="display:block">  two</span>\n\n<span style="display:block">three</span>\n', 'one\n  two\n\nthree'],
    ['line feeds in spans between blocks', '<div>one</div><span>\n</span><div>  two</div><div>\n</div><div>three</div>', 'one\n  two\n\nthree'],
    ['a break between blocks', '<div>one</div><div>  two</div><br><div>three</div>', 'one\n  two\n\nthree'],
    ['inline spans', '<code><span style="display: inline;">one</span><span> two</span></code>', 'one two'],
  ])('keeps the lines of code with %s', (_, html, expected) => {
    expect(paste(`<p>x</p><pre style="${COMPUTED}">${html}</pre>`)).toBe(`x\n\n\`\`\`\n${expected}\n\`\`\`\n`);
  });

  const table = (columns: string, style = '', rows = '<tr><th>a</th><th>b</th></tr><tr><td>1</td><td>2</td></tr>') =>
    `<table style="${COMPUTED}${style}"><colgroup>${columns}</colgroup><tbody>${rows}</tbody></table>`;

  it.each([
    ['percentages', '<col width="40%"><col style="width: 60%;">', '', '{widths=40,60}'],
    ['one for several columns', '<col span="2" style="width: 50%;">', '', '{widths=50,50}'],
    ['the pixels of percentages', '<col style="width: 314.5px;"><col style="width: 943.5px;">', ' width: 1264px;', '{widths=25,75}'],
    ['the pixels of a percentage beside a free column', '<col style="width: 377.391px;"><col>', ' width: 1264px;', '{widths=30}'],
    ['in several groups', '<col width="40%"></colgroup><colgroup><col width="60%">', '', '{widths=40,60}'],
    ['the pixels in several groups', '<col style="width: 314.5px;"></colgroup><colgroup><col style="width: 943.5px;">', '', '{widths=25,75}'],
    ['of a group without columns', '<col width="40%"></colgroup><colgroup style="width: 60%">', '', '{widths=40,60}'],
    ['in front of a group that spans the rest', '<col width="40%"></colgroup><colgroup span="2"></colgroup><colgroup><col width="30%">', '', '{widths=40}'],
    ['of more columns than the table has', '<col width="40%"><col width="60%"><col width="10%">', '', '{widths=40,60}'],
    ['the pixels of more columns than the table has', '<col style="width: 314.5px;"><col style="width: 943.5px;"><col><col style="width: 10.5px;">', '', '{widths=25,75}'],
  ])('keeps column widths: %s', (_, columns, style, expected) => {
    expect(paste(table(columns, style))).toBe(`${expected}\n|= a |= b |\n| 1 | 2 |\n`);
    expect(losses).toEqual([]);
  });

  it.each([
    ['a merged cell', '<tr><td colspan="2">a</td></tr>', false],
    ['a cell beside one merged over rows', '<tr><td rowspan="2">a</td></tr><tr><td>b</td></tr>', false],
    ['a cell below the end of one merged over rows', '<tr><td rowspan="2">a</td></tr><tr></tr><tr><td>b</td></tr>', true],
    ['a cell merged over more rows than its part of the table has', '<thead><tr><td rowspan="3">a</td></tr></thead><tbody><tr><td>b</td></tr></tbody>', true],
  ])('counts the columns of a table with %s', (_, rows, one) => {
    expect(paste(`<table><colgroup><col style="width: 312.312px"></colgroup>${rows}</table>`).includes('widths=100')).toBe(one);
  });

  it('counts no more columns than the importer takes', () => {
    const root = document.createElement('div');
    root.innerHTML = `<table><colgroup><col width="40%"></colgroup>${'<tr><td rowspan="0" colspan="1000">a</td></tr>'.repeat(2000)}</table>`;
    const start = performance.now();
    cleanPaste(root);
    expect(performance.now() - start).toBeLessThan(3000);
  }, 120_000);

  it('reads a limited number of spanned columns', () => {
    expect(paste(table('<col span="1000" style="width: 50%;">'.repeat(50))).match(/50/g)?.length).toBeLessThan(1100);
  });

  it.each([
    ['in pixels', '<col width="40"><col style="width: 60px;">', ''],
    ['of a free column without the width of the table', '<col style="width: 377.391px;"><col>', ''],
    ['of the only column that is declared', '<col style="width: 312.312px">', ''],
    ['above the whole table', '<col style="width: 150%;"><col>', ''],
  ])('leaves out column widths %s', (_, columns, style) => {
    expect(paste(table(columns, style))).toBe('|= a |= b |\n| 1 | 2 |\n');
    expect(losses).toEqual([]);
  });

  it.each([
    ['behind a free column', table('<col><col style="width: 30%;">'), 'the column widths are left out, as a column in front has none'],
    ['behind a group without one', table('<col></colgroup><colgroup><col style="width: 30%;">'), 'the column widths are left out, as a column in front has none'],
    ['of a table with blocks in its cells', table('<col width="40%"><col width="60%">', '', '<tr><td><ul><li>1</li></ul></td><td>2</td></tr>'),
      'the column widths of a table with blocks in its cells are left out'],
  ])('reports column widths %s', (_, html, loss) => {
    expect(paste(html)).not.toContain('widths');
    expect(losses).toEqual([loss]);
  });

  const PAGE = 'https://x.test/page';
  const github = `<p style="${COMPUTED}">A<sup><a href="${PAGE}#user-content-fn-1" id="user-content-fnref-1" data-footnote-ref="" aria-describedby="footnote-label">1</a></sup> and<sup><a href="${PAGE}#user-content-fn-1" id="user-content-fnref-1-2" data-footnote-ref="">1</a></sup>, b<sup><a href="${PAGE}#user-content-fn-x" id="user-content-fnref-x" data-footnote-ref="">2</a></sup>.</p>`
    + `<section data-footnotes="" class="footnotes" style="${COMPUTED}"><h2 id="footnote-label" class="sr-only">Footnotes</h2><ol><li id="user-content-fn-1"><p>One.</p><p>More. <a href="${PAGE}#user-content-fnref-1" data-footnote-backref="" class="data-footnote-backref">↩</a> <a href="${PAGE}#user-content-fnref-1-2" data-footnote-backref="" class="data-footnote-backref">↩<sup>2</sup></a></p></li><li id="user-content-fn-x"><p>Two <b>x</b>. <a href="${PAGE}#user-content-fnref-x" data-footnote-backref="">↩</a></p></li></ol></section>`;
  const note = (href: string, attributes = 'role="doc-noteref"', item = 'id="fn1"') => `<p>A<a href="${href}" ${attributes}><sup>1</sup></a>.</p><section role="doc-endnotes"><hr><ol><li ${item}><p>Note.<a href="${PAGE}#fnref1" role="doc-backlink">↩︎</a></p></li></ol></section>`;

  it.each([
    ['from GitHub', github, '', 'A[^1] and[^1], b[^x].\n\n[^1]: One.\n\n  More.\n\n[^x]: Two *x*.\n'],
    ['from Carve or Pandoc', note(`${PAGE}#fn1`), '', 'A[^1].\n\n[^1]: Note.\n'],
    ['with a link inside the page', note('#fn1'), '', 'A[^1].\n\n[^1]: Note.\n'],
    ['with an encoded address', note(`${PAGE}#fn%C3%A4`, 'class="footnote-ref"', 'id="fnä"'), '', 'A[^ä].\n\n[^ä]: Note.\n'],
    ['whose label is taken', note(`${PAGE}#fn1`), 'B[^1] c\n\n[^1]: Own.\n', 'B[^1] cA[^1-2].\n\n[^1]: Own.\n\n[^1-2]: Note.\n'],
  ])('keeps a footnote %s', (_, html, source, expected) => {
    expect(paste(html, source, source && ' c')).toBe(expected);
    expect(losses).toEqual([]);
  });

  it('keeps the label of a footnote that the paste replaces', () => {
    paste('<p>x</p>', 'B[^1]\n\n[^1]: Own.\n');
    setCarveDocument(editor, carveToEditorDocument('B[^1]\n\n[^1]: Own.\n'));
    editor.commands.selectAll();
    editor.view.pasteHTML(note(`${PAGE}#fn1`), new Event('paste') as ClipboardEvent);
    expect(editorToCarve(editor)).toBe('A[^1].\n\n[^1]: Note.\n');
  });

  it.each([
    ['inside a paragraph', 'B c\n', 'B', 'BA[^1]. c\n\n[^1]: Note.\n'],
    ['in a table cell', '|= a |\n| B |\n', 'B', '|= a |\n| BA[^1]. |\n\n[^1]: Note.\n'],
    ['in a list', '- B\n- z\n', 'B', '- BA[^1].\n- z\n\n[^1]: Note.\n'],
  ])('puts the note of a footnote %s at the end, and undoes both at once', (_, source, behind, expected) => {
    expect(paste(note(`${PAGE}#fn1`), source, behind)).toBe(expected);
    editor.commands.undo();
    expect(editorToCarve(editor)).toBe(source);
    editor.commands.redo();
    expect(editorToCarve(editor)).toBe(expected);
  });

  it('keeps the note of a footnote when the paste is applied on trial first', () => {
    paste('', 'B\n');
    editor.commands.setTextSelection(2);
    const { view } = editor;
    const dispatch = view.dispatch.bind(view);
    view.dispatch = tr => { view.state.apply(tr); view.dispatch = dispatch; dispatch(tr); };
    view.pasteHTML(note(`${PAGE}#fn1`), new Event('paste') as ClipboardEvent);
    expect(editorToCarve(editor)).toBe('BA[^1].\n\n[^1]: Note.\n');
  });

  const inCell = `<table><tr><td>${note(`${PAGE}#fn1`).replace('<section', '</td><td>y</td></tr></table><section')}`;
  const select = (from: string, to = from) => {
    const at = (text: string): number => {
      let found = -1;
      editor.state.doc.descendants((node, pos) => { if (node.text === text) found = editor.state.doc.resolve(pos).before(-1); });
      return found;
    };
    editor.view.dispatch(editor.state.tr.setSelection(CellSelection.create(editor.state.doc, at(from), at(to))));
  };
  const TABLE = '| B | c |\n| d | e |\n';
  const LOST = 'the footnotes are left out';

  it.each([
    ['into a table', TABLE, '| A[^1]. | y |\n| d | e |\n\n[^1]: Note.\n', () => editor.commands.setTextSelection(4)],
    ['over selected cells', TABLE, '| A[^1]. | y |\n| A[^1]. | y |\n\n[^1]: Note.\n', () => select('B', 'e')],
    ['into a table with a footnote', 'x[^1]\n\n| B | c |\n\n[^1]: Own.\n', 'x[^1]\n\n| A[^1-2]. | c |\n\n[^1]: Own.\n\n[^1-2]: Note.\n', () => select('B')],
  ])('keeps the note of a footnote in cells pasted %s, and undoes both without the text typed before', (_, source, expected, place) => {
    paste('', source);
    place();
    if (editor.state.selection.empty) editor.view.dispatch(editor.state.tr.insertText('typed'));
    const before = editor.getJSON();
    editor.view.pasteHTML(inCell, new Event('paste') as ClipboardEvent);
    expect(editorToCarve(editor)).toBe(expected);
    expect(losses).toEqual([]);
    editor.commands.undo();
    expect(editor.getJSON()).toEqual(before);
    editor.commands.redo();
    expect(editorToCarve(editor)).toBe(expected);
  });

  it.each([
    ['gives a footnote a label of its own when a selection that ends in a table stays', inCell, 'x[^1]\n\n[^1]: Own.\n\n| A[^1-2]. | y |\n\n[^1-2]: Note.\n'],
    ['keeps the label of a footnote that replaces a selection that ends in a table', note(`${PAGE}#fn1`), 'A[^1].\n\n| c |\n\n[^1]: Note.\n'],
  ])('%s', (_, html, expected) => {
    paste('', 'x[^1]\n\n[^1]: Own.\n\n| B | c |\n');
    let end = -1;
    editor.state.doc.descendants((node, pos) => { if (node.text === 'B') end = pos + 1; });
    editor.commands.setTextSelection({ from: 1, to: end });
    editor.view.pasteHTML(html, new Event('paste') as ClipboardEvent);
    expect(editorToCarve(editor)).toBe(expected);
  });

  it('reports the losses of cells with a footnote once', () => {
    paste('', '| B | c |\n');
    select('B');
    reports = 0;
    editor.view.pasteHTML(inCell.replace('<td>y', '<td>y<video src="v.mp4"></video>'), new Event('paste') as ClipboardEvent);
    expect(reports).toBe(1);
    expect(losses).toEqual(['video has no form in Carve and is left out']);
  });

  it('keeps only the notes whose reference stays when some of the cells do not fit', () => {
    const ref = (id: string) => `<a href="#fn${id}" role="doc-noteref">${id}</a>`;
    const notes = `<section role="doc-endnotes"><ol><li id="fn1"><p>One${ref('3')}.</p></li><li id="fn2"><p>Two${ref('4')}.</p></li><li id="fn3"><p>Three${ref('1')}.</p></li><li id="fn4"><p>Four.</p></li></ol></section>`;
    paste('', TABLE);
    select('B');
    editor.view.pasteHTML(`<table><tr><td>A${ref('1')}</td><td>C${ref('2')}</td></tr></table>${notes}`, new Event('paste') as ClipboardEvent);
    expect(editorToCarve(editor)).toBe('| A[^1] | c |\n| d | e |\n\n[^1]: One[^3].\n\n[^3]: Three[^1].\n');
    expect(losses).toEqual(['some of the footnotes are left out']);
  });

  it('does not bring back a note that is deleted after a paste into a cell', () => {
    expect(paste(note(`${PAGE}#fn1`), TABLE, 'B')).toBe('| BA[^1]. | c |\n| d | e |\n\n[^1]: Note.\n');
    const { doc, tr } = editor.state;
    doc.forEach((node, pos) => { if (node.type.name === 'carveFootnote') tr.delete(pos, pos + node.nodeSize); });
    expect(tr.docChanged).toBe(true);
    editor.view.dispatch(tr);
    expect(editorToCarve(editor)).not.toContain('Note.');
  });

  it('reports the note of a footnote in a cell that does not fit the selected ones', () => {
    paste('', TABLE);
    select('B');
    editor.view.pasteHTML(inCell.replace('<tr>', '<tr><td>x</td>'), new Event('paste') as ClipboardEvent);
    expect(editorToCarve(editor)).toBe('| x | c |\n| d | e |\n');
    expect(losses).toEqual([LOST]);
  });

  it.each([
    ['refuses', () => editor.registerPlugin(new Plugin({ filterTransaction: tr => !tr.docChanged || tr.getMeta('later') }))],
    ['takes without a change', () => editor.registerPlugin(new Plugin({ props: { handlePaste: () => true } }))],
  ])('reports the note of a footnote in a paste that a plugin %s, and keeps it out of later changes', async (_, register) => {
    paste('', 'B\n');
    register();
    editor.view.pasteHTML(note(`${PAGE}#fn1`), new Event('paste') as ClipboardEvent);
    await Promise.resolve();
    expect(losses).toEqual([LOST]);
    editor.view.dispatch(editor.state.tr.insertText('x', 1).setMeta('later', true));
    expect(editorToCarve(editor)).toBe('xB\n');
  });

  it.each([
    ['a paragraph', 'c\n', 'BA[^1].c\n\n[^1]: Note.\n'],
    ['a list table', '::: list-table\n- - c\n  - - X\n:::\n', '::: list-table\n- - BA[^1].c\n  - - X\n:::\n\n[^1]: Note.\n'],
  ])('undoes a footnote dropped into %s without the text typed before', (_, source, expected) => {
    paste('', source);
    editor.state.doc.descendants((node, pos) => { if (node.text === 'c') editor.commands.setTextSelection(pos); });
    editor.view.dispatch(editor.state.tr.insertText('B'));
    const before = editor.getJSON();
    drop(note(`${PAGE}#fn1`), editor.state.selection.from);
    expect(editorToCarve(editor)).toBe(expected);
    editor.commands.undo();
    expect(editor.getJSON()).toEqual(before);
  });

  it('keeps a reference without its note as a link', () => {
    expect(paste(`<p>A<sup><a href="${PAGE}#fn-1" data-footnote-ref="">1</a></sup>.</p>`)).toBe(`A{^[1](${PAGE}#fn-1)^}.\n`);
  });

  it('keeps notes without a reference as a list', () => {
    expect(paste('<section class="footnotes"><ol><li id="fn1"><p>Note.</p></li></ol></section>')).toBe('. Note.\n');
  });

  it('keeps the note of a reference in code as a list', () => {
    expect(paste('<pre>a<a href="#fn1" role="doc-noteref">1</a></pre><section role="doc-endnotes"><ol><li id="fn1"><p>Note.</p></li></ol></section>')).toBe('```\na1\n```\n\n.{#fn1} Note.\n');
    expect(losses).toEqual([]);
  });

  it('puts code alone into the text at the caret', () => {
    expect(paste(span('monospace', 'x'), 'Use  now\n', 'Use ')).toBe('Use `x` now\n');
  });
});

describe('a copy from a spreadsheet', () => {
  const rows = (head = '<td>Name</td><td>Count</td>') => `<tr>${head}</tr><tr><td>Ada</td><td align="right">3</td></tr>`;
  const sheets = (body: string) => `<meta charset="utf-8"><google-sheets-html-origin><table data-sheets-root="1"><colgroup><col width="100"><col width="100"></colgroup><tbody>${body}</tbody></table></google-sheets-html-origin>`;
  const excel = (body: string) => `<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head><meta http-equiv=Content-Type content="text/html; charset=utf-8"><meta name=ProgId content=Excel.Sheet><meta name=Generator content="Microsoft Excel 15"></head><body><table><!--StartFragment--><col width=64 span=2 style='width:48pt'>${body}<!--EndFragment--></table></body></html>`;
  const calc = (body: string) => `<html><head><meta http-equiv="content-type" content="text/html; charset=utf-8"/><title></title><meta name="generator" content="LibreOffice 24.2 (Linux)"/></head><body><table><colgroup span="2" width="85"></colgroup>${body}</table></body></html>`;
  const TABLE = '|= Name |= Count |\n| Ada |{>} 3 |\n';

  it.each([
    ['Google Sheets', sheets(rows())],
    ['Google Sheets with a bold first row', sheets(rows('<td style="font-weight:bold">Name</td><td style="font-weight:bold">Count</td>'))],
    ['Excel', excel(rows())],
    ['LibreOffice Calc', calc(rows())],
  ])('has its first row as the header: %s', (_, html) => {
    expect(paste(html)).toBe(TABLE);
    expect(losses).toEqual([]);
  });

  it.each([
    ['one row', sheets('<tr><td>Ada</td><td>3</td></tr>'), '| Ada | 3 |\n'],
    ['an empty first row', sheets('<tr><td></td><td></td></tr><tr><td>Ada</td><td>3</td></tr>'), '| | |\n| Ada | 3 |\n'],
    ['a table of a page', `<table>${rows()}</table>`, '| Name | Count |\n| Ada |{>} 3 |\n'],
    ['a table of LibreOffice Writer', `<title></title><meta name="generator" content="LibreOffice 24.2"><table><tr><td><p>a</p></td></tr><tr><td><p>b</p></td></tr></table>`, '| a |\n| b |\n'],
  ])('has no header row: %s', (_, html, expected) => {
    expect(paste(html)).toBe(expected);
  });

  it('fills the cells of a table and leaves them as they are', () => {
    expect(paste(sheets(rows('<td>1</td><td>2</td>')), '|= a |= b |\n| c | d |\n| e | f |\n', 'c')).toBe('|= a |= b |\n| 1 | 2 |\n| Ada |{>} 3 |\n');
  });
});

describe('undo after a paste', () => {
  it.each([
    ['code', `<span style="${COMPUTED} font-family: monospace; display: inline !important;">x</span>`],
    ['a footnote', '<p>A<a href="https://x.test/#fn1" role="doc-noteref">1</a>.</p><section role="doc-endnotes"><ol><li id="fn1"><p>Note.</p></li></ol></section>'],
    ['a table with widths', '<p>x</p><table><colgroup><col width="40%"><col width="60%"></colgroup><tr><td>1</td><td>2</td></tr></table>'],
    ['lines of code', '<pre>a<br>b</pre>'],
  ])('brings back the document with the text typed right before it: %s', (_, html) => {
    const source = '= T {#i}\n\nText  /here/\n\n- a\n';
    paste('', source);
    editor.commands.setTextSelection(editor.state.doc.content.size - 3);
    editor.view.dispatch(editor.state.tr.insertText('typed'));
    const [document, saved] = [editor.getJSON(), editorToCarve(editor)];
    editor.view.pasteHTML(html, new Event('paste') as ClipboardEvent);
    expect(editorToCarve(editor)).not.toBe(saved);
    editor.commands.undo();
    expect(editor.getJSON()).toEqual(document);
    expect(editorToCarve(editor)).toBe(saved);
  });
});
